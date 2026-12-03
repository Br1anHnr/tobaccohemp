import { randomUUID } from "node:crypto";
import type { AdminAccount, AdminRole, AdminUser } from "@/shared/contracts/admin";
import { pool, type Db } from "@/shared/server/database";
import { previewOrigin } from "@/shared/server/preview";
import { duplicate, missing } from "@/shared/server/validation";
import { hashAdminPassword, verifyAdminPassword } from "./admin-password";

export interface AdminAccountRecord {
  id: string;
  name: string;
  email: string;
  passwordHash: string;
  role: AdminRole;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

interface AdminAccountRow {
  id: string;
  name: string;
  email: string;
  password_hash: string;
  role: AdminRole;
  active: boolean;
  created_at: Date | string;
  updated_at: Date | string;
}

function toRecord(row: AdminAccountRow): AdminAccountRecord {
  return {
    id: String(row.id),
    name: String(row.name),
    email: String(row.email),
    passwordHash: String(row.password_hash),
    role: row.role === "admin" ? "admin" : "operator",
    active: Boolean(row.active),
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
  };
}

/** Wire view never leaks the password hash. */
export function toAdminUser(record: AdminAccountRecord): AdminUser {
  return { id: record.id, name: record.name, email: record.email, role: record.role };
}

export function toAdminAccount(record: AdminAccountRecord): AdminAccount {
  return {
    id: record.id, name: record.name, email: record.email, role: record.role,
    active: record.active, createdAt: record.createdAt, updatedAt: record.updatedAt,
  };
}

export async function findAdminByEmail(email: string, db: Db = pool()): Promise<AdminAccountRecord | null> {
  const result = await db.query(
    `SELECT id, name, email, password_hash, role, active, created_at, updated_at
     FROM admin_accounts WHERE lower(email) = lower($1)`,
    [email],
  );
  return result.rows[0] ? toRecord(result.rows[0]) : null;
}

export async function findAdminById(id: string, db: Db = pool()): Promise<AdminAccountRecord | null> {
  const result = await db.query(
    `SELECT id, name, email, password_hash, role, active, created_at, updated_at
     FROM admin_accounts WHERE id = $1`,
    [id],
  );
  return result.rows[0] ? toRecord(result.rows[0]) : null;
}

export async function listAdminAccounts(db: Db = pool()): Promise<AdminAccount[]> {
  const result = await db.query(
    `SELECT id, name, email, password_hash, role, active, created_at, updated_at
     FROM admin_accounts ORDER BY lower(email) ASC`,
  );
  return result.rows.map((row) => toAdminAccount(toRecord(row)));
}

export async function createAdminAccount(
  input: { name: string; email: string; passwordHash: string; role: AdminRole },
  db: Db = pool(),
): Promise<AdminAccount> {
  if (await findAdminByEmail(input.email, db)) duplicate();
  const now = new Date().toISOString();
  const result = await db.query(
    `INSERT INTO admin_accounts (id, name, email, password_hash, role, active, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, true, $6, $6)
     RETURNING id, name, email, password_hash, role, active, created_at, updated_at`,
    [randomUUID(), input.name, input.email, input.passwordHash, input.role, now],
  );
  return toAdminAccount(toRecord(result.rows[0]));
}

export async function updateAdminAccount(
  id: string,
  input: { name?: string; passwordHash?: string; role?: AdminRole; active?: boolean },
  db: Db = pool(),
): Promise<AdminAccount> {
  const existing = await findAdminById(id, db);
  if (!existing) missing();

  const name = input.name ?? existing.name;
  const role = input.role ?? existing.role;
  const active = input.active ?? existing.active;
  const passwordHash = input.passwordHash ?? existing.passwordHash;
  const updatedAt = new Date().toISOString();

  const result = await db.query(
    `UPDATE admin_accounts
     SET name = $2, role = $3, active = $4, password_hash = $5, updated_at = $6
     WHERE id = $1
     RETURNING id, name, email, password_hash, role, active, created_at, updated_at`,
    [id, name, role, active, passwordHash, updatedAt],
  );
  return toAdminAccount(toRecord(result.rows[0]));
}

/** Revoke every live session for an account (password rotation / deactivation). */
export async function deleteAdminSessionsForAccount(accountId: string, db: Db = pool()): Promise<void> {
  await db.query("DELETE FROM admin_sessions WHERE admin_id = $1", [accountId]);
}

/** Persist only the digest of an opaque session token, bound to a real account. */
export async function createAdminSession(accountId: string, tokenHash: string, expiresAt: Date, db: Db = pool()): Promise<void> {
  await db.query(
    "INSERT INTO admin_sessions (token_hash, admin_id, expires_at, created_at) VALUES ($1, $2, $3, $4)",
    [tokenHash, accountId, expiresAt.toISOString(), new Date().toISOString()],
  );
}

function bootstrapAdminEmail(): string {
  const configured = (process.env.ADMIN_EMAIL ?? "").trim().toLowerCase();
  if (configured) return configured;
  if (!process.env.VERCEL && ["development", "test"].includes(process.env.NODE_ENV ?? "")) {
    return "admin@example.test";
  }
  return "";
}

/**
 * Idempotently seed the bootstrap admin account from deployment configuration.
 * Runs after migrations inside `ensureSchema`; only creates the account when it
 * does not exist yet, so later deployments never reset a real password.
 * Outside local development/test, ADMIN_EMAIL must be explicitly provided.
 */
export async function bootstrapAdminAccount(db: Db = pool()): Promise<void> {
  const email = bootstrapAdminEmail();
  const password = process.env.ADMIN_PASSWORD ?? "";
  if (!email || !password) return;
  if (await findAdminByEmail(email, db)) return;
  await createAdminAccount(
    { name: "Administrador", email, passwordHash: await hashAdminPassword(password), role: "admin" },
    db,
  );
}

/**
 * Strictly Preview-only (`sandbox/asaas-preview`) secondary admin provisioning.
 * Impossible in Production; never disables or modifies existing admin accounts.
 */
export function previewTestAdminBootstrapEnabled(): boolean {
  if (process.env.VERCEL_ENV === "production") return false;
  if (process.env.VERCEL === "1") {
    return previewOrigin() !== null && process.env.VERCEL_GIT_COMMIT_REF === "sandbox/asaas-preview";
  }
  return process.env.NODE_ENV === "test";
}

export type PreviewAdminBootstrapOutcome =
  | "disabled"
  | "not_configured"
  | "missing_email"
  | "invalid_email_format"
  | "missing_password"
  | "password_too_short"
  | "existing_active"
  | "existing_inactive"
  | "created";

const PREVIEW_ADMIN_MIN_PASSWORD_LENGTH = 12;

function logPreviewBootstrap(
  outcome: Exclude<PreviewAdminBootstrapOutcome, "disabled" | "not_configured">,
  extra: Record<string, boolean | number | string> = {},
): void {
  // Sanitized telemetry only: never log email, password, hash, or exact password length.
  console.info("[preview-admin-bootstrap]", JSON.stringify({
    outcome,
    minPasswordLength: PREVIEW_ADMIN_MIN_PASSWORD_LENGTH,
    ...extra,
  }));
}

export async function bootstrapPreviewTestAdminAccount(
  db: Db = pool(),
): Promise<PreviewAdminBootstrapOutcome> {
  if (!previewTestAdminBootstrapEnabled()) return "disabled";
  const rawEmail = process.env.PREVIEW_TEST_ADMIN_EMAIL ?? "";
  const password = process.env.PREVIEW_TEST_ADMIN_PASSWORD ?? "";
  if (!rawEmail && !password) return "not_configured";

  const email = rawEmail.trim().toLowerCase();
  if (!email) {
    logPreviewBootstrap("missing_email", { hasEmail: false, hasPassword: password.length > 0 });
    return "missing_email";
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    logPreviewBootstrap("invalid_email_format", { hasEmail: true, emailValid: false });
    return "invalid_email_format";
  }
  if (!password) {
    logPreviewBootstrap("missing_password", { hasEmail: true, emailValid: true, hasPassword: false });
    return "missing_password";
  }
  if (password.length < PREVIEW_ADMIN_MIN_PASSWORD_LENGTH) {
    logPreviewBootstrap("password_too_short", {
      hasEmail: true,
      emailValid: true,
      hasPassword: true,
      passwordMeetsMinLength: false,
    });
    return "password_too_short";
  }

  const existing = await findAdminByEmail(email, db);
  if (existing) {
    const outcome = existing.active ? "existing_active" : "existing_inactive";
    const configuredPasswordMatchesHash = await verifyAdminPassword(password, existing.passwordHash);
    const passwordHasEdgeWhitespace = password !== password.trim();
    logPreviewBootstrap(outcome, {
      hasEmail: true,
      emailValid: true,
      passwordMeetsMinLength: true,
      existingActive: existing.active,
      existingRole: existing.role,
      configuredPasswordMatchesHash,
      passwordHasEdgeWhitespace,
    });
    return outcome;
  }

  await createAdminAccount(
    {
      name: "Admin de Teste (Preview)",
      email,
      passwordHash: await hashAdminPassword(password),
      role: "admin",
    },
    db,
  );
  const counts = await db.query<{ total: number; active: number }>(
    "SELECT count(*)::int AS total, count(*) FILTER (WHERE active)::int AS active FROM admin_accounts",
  );
  logPreviewBootstrap("created", {
    hasEmail: true,
    emailValid: true,
    passwordMeetsMinLength: true,
    totalAdminAccounts: Number(counts.rows[0]?.total ?? 0),
    activeAdminAccounts: Number(counts.rows[0]?.active ?? 0),
  });
  return "created";
}
