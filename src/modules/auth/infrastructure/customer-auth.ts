import { createHash, randomUUID } from "node:crypto";
import type { CustomerAccount, CustomerAddress } from "@/shared/contracts/customer";
import { pool, type Db } from "@/shared/server/database";
import { AdminError, duplicate } from "@/shared/server/validation";
import { addressInput, profileInput, resetInput, signInInput, signUpInput } from "@/modules/customers/domain/customer-account-input";
import * as accounts from "@/modules/customers/infrastructure/customer-accounts";
import { hashPassword, verifyPassword } from "@/modules/customers/infrastructure/password";
import { localAuthEnabled } from "@/shared/server/preview";
import { deliverPasswordReset, passwordMailEndpoint } from "./password-mail";

export const customerSessionCookie = "th_customer_session";
export const customerSessionSeconds = 7 * 24 * 60 * 60; // 7 days
export const passwordResetSeconds = 30 * 60; // 30 minutes

const RATE_WINDOW_MS = 15 * 60_000;
const LOGIN_EMAIL_LIMIT = 5;
const LOGIN_IP_LIMIT = 25;
const SIGNUP_IP_LIMIT = 20;
const RESET_EMAIL_LIMIT = 5;
const RESET_IP_LIMIT = 20;

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;

export interface CustomerAuthRequestContext {
  ipHash?: string;
}

export function hashClientIp(rawIp: string | null | undefined): string | undefined {
  const first = (rawIp ?? "").split(",")[0]?.trim();
  if (!first) return undefined;
  return sha256(`ip:${first}`).slice(0, 32);
}

function toAccount(record: accounts.CustomerRecord, addresses: CustomerAddress[]): CustomerAccount {
  return {
    id: record.id,
    name: record.name,
    email: record.email,
    phone: record.phone,
    city: record.city,
    state: record.state,
    addresses,
    createdAt: record.createdAt,
  };
}

/**
 * Distributed PostgreSQL-backed rate limiting across serverless instances.
 * Uses the main pool directly for recording failed attempts so rolled-back
 * transactions still count toward brute-force throttling.
 */
async function checkDistributedLimit(
  action: "login_email" | "login_ip" | "signup_ip" | "reset_email" | "reset_ip",
  scopeKey: string,
  limit: number,
  db: Db = pool(),
): Promise<void> {
  const cutoff = new Date(Date.now() - RATE_WINDOW_MS).toISOString();
  const result = await db.query(
    `SELECT count(*)::int AS count
       FROM customer_auth_attempts
      WHERE action = $1 AND scope_key = $2 AND attempted_at >= $3`,
    [action, scopeKey, cutoff],
  );
  if (Number(result.rows[0]?.count ?? 0) >= limit) {
    throw new AdminError(429, "RATE_LIMIT", "Muitas tentativas. Aguarde antes de tentar novamente.");
  }
}

async function recordDistributedAttempt(
  action: "login_email" | "login_ip" | "signup_ip" | "reset_email" | "reset_ip",
  scopeKey: string,
  db: Db = pool(),
): Promise<void> {
  const now = new Date();
  const pruneBefore = new Date(now.getTime() - 24 * 60 * 60_000).toISOString();
  await db.query(
    "DELETE FROM customer_auth_attempts WHERE attempted_at < $1",
    [pruneBefore],
  );
  await db.query(
    `INSERT INTO customer_auth_attempts (id, action, scope_key, attempted_at)
     VALUES ($1, $2, $3, $4)`,
    [randomUUID(), action, scopeKey, now.toISOString()],
  );
}

export async function signUpCustomer(
  value: unknown,
  db: Db = pool(),
  context: CustomerAuthRequestContext = {},
): Promise<{ account: CustomerAccount; token: string }> {
  if (context.ipHash) {
    await checkDistributedLimit("signup_ip", context.ipHash, SIGNUP_IP_LIMIT, pool());
    await recordDistributedAttempt("signup_ip", context.ipHash, pool());
  }
  const input = signUpInput(value);
  if (await accounts.findCustomerByEmail(input.email, db)) duplicate();
  const record = await accounts.createCustomerAccount(
    { name: input.name, email: input.email, phone: input.phone, passwordHash: await hashPassword(input.password) },
    db,
  );
  const token = accounts.newOpaqueToken();
  await accounts.createCustomerSession(record.id, sha256(token), new Date(Date.now() + customerSessionSeconds * 1000), db);
  return { account: toAccount(record, []), token };
}

export async function signInCustomer(
  value: unknown,
  db: Db = pool(),
  context: CustomerAuthRequestContext = {},
): Promise<{ account: CustomerAccount; token: string }> {
  const input = signInInput(value);
  const emailKey = sha256(`email:${input.email}`);
  await checkDistributedLimit("login_email", emailKey, LOGIN_EMAIL_LIMIT, pool());
  if (context.ipHash) {
    await checkDistributedLimit("login_ip", context.ipHash, LOGIN_IP_LIMIT, pool());
  }
  const record = await accounts.findCustomerByEmail(input.email, db);
  const valid = record ? await verifyPassword(input.password, record.passwordHash) : false;
  if (!record || !valid) {
    await recordDistributedAttempt("login_email", emailKey, pool());
    if (context.ipHash) {
      await recordDistributedAttempt("login_ip", context.ipHash, pool());
    }
    throw new AdminError(401, "INVALID_CREDENTIALS", "Credenciais inválidas.");
  }
  const token = accounts.newOpaqueToken();
  await accounts.createCustomerSession(record.id, sha256(token), new Date(Date.now() + customerSessionSeconds * 1000), db);
  const addresses = await accounts.listCustomerAddresses(record.id, db);
  return { account: toAccount(record, addresses), token };
}

export async function customerSessionUser(token: string | undefined, db: Db = pool()): Promise<CustomerAccount | null> {
  if (!token) return null;
  const hash = sha256(token);
  const session = await accounts.findCustomerSession(hash, db);
  if (!session) return null;
  if (session.expiresAt.getTime() <= Date.now()) {
    await accounts.deleteCustomerSession(hash, db);
    return null;
  }
  return toAccount(session.account, session.addresses);
}

export async function invalidateCustomerSession(token: string | undefined, db: Db = pool()): Promise<void> {
  if (token) await accounts.deleteCustomerSession(sha256(token), db);
}

export async function updateCustomerProfile(accountId: string, value: unknown, db: Db = pool()): Promise<CustomerAccount> {
  const record = await accounts.updateCustomerProfile(accountId, profileInput(value), db);
  const addresses = await accounts.listCustomerAddresses(accountId, db);
  return toAccount(record, addresses);
}

export async function listCustomerAccountAddresses(accountId: string, db: Db = pool()): Promise<CustomerAddress[]> {
  return accounts.listCustomerAddresses(accountId, db);
}

export async function createCustomerAccountAddress(
  accountId: string,
  value: unknown,
  db: Db = pool(),
): Promise<{ address: CustomerAddress; addresses: CustomerAddress[] }> {
  const input = addressInput(value);
  await accounts.lockCustomerAddressBook(accountId, db);
  const address = await accounts.createCustomerAddress(accountId, input, db);
  const addresses = await accounts.listCustomerAddresses(accountId, db);
  return { address, addresses };
}

export async function updateCustomerAccountAddress(
  accountId: string,
  addressId: string,
  value: unknown,
  db: Db = pool(),
): Promise<{ address: CustomerAddress; addresses: CustomerAddress[] }> {
  const input = addressInput(value);
  await accounts.lockCustomerAddressBook(accountId, db);
  const address = await accounts.updateCustomerAddress(accountId, addressId, input, db);
  const addresses = await accounts.listCustomerAddresses(accountId, db);
  return { address, addresses };
}

export async function deleteCustomerAccountAddress(
  accountId: string,
  addressId: string,
  db: Db = pool(),
): Promise<CustomerAddress[]> {
  await accounts.lockCustomerAddressBook(accountId, db);
  await accounts.deleteCustomerAddress(accountId, addressId, db);
  return accounts.listCustomerAddresses(accountId, db);
}

export async function requestCustomerPasswordReset(
  value: unknown,
  db: Db = pool(),
  context: CustomerAuthRequestContext = {},
): Promise<{ message: string; resetToken?: string; expiresInSeconds: number }> {
  const generic = { message: "Se este e-mail estiver cadastrado, enviamos as instruções de redefinição.", expiresInSeconds: passwordResetSeconds };
  const raw = value as { email?: unknown } | null | undefined;
  const email = raw && typeof raw.email === "string" ? raw.email.trim().toLowerCase() : "";
  if (context.ipHash) {
    await checkDistributedLimit("reset_ip", context.ipHash, RESET_IP_LIMIT, pool());
    await recordDistributedAttempt("reset_ip", context.ipHash, pool());
  }
  if (!emailRe.test(email)) return generic;
  const emailKey = sha256(`reset:${email}`);
  await checkDistributedLimit("reset_email", emailKey, RESET_EMAIL_LIMIT, pool());
  await recordDistributedAttempt("reset_email", emailKey, pool());
  const local = localAuthEnabled();
  if (!local) passwordMailEndpoint();
  const record = await accounts.findCustomerByEmail(email, db);
  if (!record) return generic;
  const token = accounts.newOpaqueToken();
  await accounts.createPasswordReset(record.id, sha256(token), new Date(Date.now() + passwordResetSeconds * 1000), db);
  if (!local) await deliverPasswordReset(email, token);
  return local ? { ...generic, resetToken: token } : generic;
}

export async function resetCustomerPassword(value: unknown, db: Db = pool()): Promise<void> {
  const input = resetInput(value);
  const accountId = await accounts.consumePasswordReset(sha256(input.token), db);
  if (!accountId) throw new AdminError(400, "INVALID_TOKEN", "Link de redefinição inválido ou expirado.");
  await accounts.updateCustomerPassword(accountId, await hashPassword(input.password), db);
  await accounts.deleteCustomerSessionsForAccount(accountId, db); // revoke all sessions
}
