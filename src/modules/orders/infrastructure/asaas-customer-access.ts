import { sandboxPool, type Db } from "@/shared/server/database";
import { AdminError } from "@/shared/server/validation";
import {
  isProductionAdminSandbox,
  previewOnlySandboxActionEnabled,
  sandboxEnabled,
} from "./asaas-client";

const OPAQUE_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

export interface SandboxCustomerAccessEntry {
  id: string;
  name: string;
  email: string;
  createdAt: string;
  allowedByEnv: boolean;
  allowedByGrant: boolean;
  allowed: boolean;
  grantedAt: string | null;
  grantedBy: string | null;
  note: string;
}

/**
 * Explicit server-only allowlist of customer account IDs permitted to exercise
 * Asaas Sandbox in an isolated database. Never grants access via hardcoded
 * order numbers or e-mail addresses.
 */
export function allowedSandboxCustomerIds(
  raw = process.env.ASAAS_SANDBOX_ALLOWED_CUSTOMER_IDS,
): Set<string> {
  const ids = new Set<string>();
  for (const part of (raw ?? "").split(",")) {
    const trimmed = part.trim();
    if (!trimmed || trimmed.startsWith("admin-sandbox-") || !OPAQUE_ID_RE.test(trimmed)) {
      continue;
    }
    ids.add(trimmed);
  }
  return ids;
}

/**
 * Enforces explicit server-only allowlist in Vercel Preview (fail-closed) or
 * whenever ASAAS_SANDBOX_ALLOWED_CUSTOMER_IDS is explicitly configured.
 */
export function previewAllowlistRequired(): boolean {
  return (
    (process.env.VERCEL === "1" && process.env.VERCEL_ENV === "preview") ||
    (process.env.ASAAS_SANDBOX_ALLOWED_CUSTOMER_IDS ?? "").trim().length > 0
  );
}

async function hasPreviewCustomerGrant(accountId: string, db: Db = sandboxPool()): Promise<boolean> {
  if (!previewOnlySandboxActionEnabled()) return false;
  try {
    const res = await db.query(
      "SELECT 1 FROM asaas_sandbox_customer_grants WHERE customer_account_id = $1 LIMIT 1",
      [accountId],
    );
    return res.rows.length > 0;
  } catch (error) {
    const code = (error as { code?: string } | null)?.code;
    if (code === "42P01") return false;
    throw error;
  }
}

export async function sandboxCustomerAllowed(accountId: string): Promise<boolean> {
  if (!accountId || accountId.startsWith("admin-sandbox-")) return false;
  if (sandboxEnabled()) {
    if (!previewAllowlistRequired()) return true;
    if (allowedSandboxCustomerIds().has(accountId)) return true;
    return hasPreviewCustomerGrant(accountId);
  }
  if (!isProductionAdminSandbox()) return false;
  return allowedSandboxCustomerIds().has(accountId);
}

export async function requireSandboxCustomer(accountId: string) {
  if (!(await sandboxCustomerAllowed(accountId))) {
    throw new AdminError(403, "SANDBOX_ACCESS_DENIED", "Teste de pagamento indisponível para esta conta.");
  }
}

function assertPreviewAllowlistManagement() {
  if (!previewOnlySandboxActionEnabled()) {
    throw new AdminError(
      403,
      "SANDBOX_ALLOWLIST_FORBIDDEN",
      "Gerenciamento de acesso Sandbox por ID é restrito ao Preview isolado.",
    );
  }
}

function validateCustomerAccountId(value: string): string {
  const trimmed = value.trim();
  if (!trimmed || trimmed.startsWith("admin-sandbox-") || !OPAQUE_ID_RE.test(trimmed)) {
    throw new AdminError(422, "VALIDATION", "Informe um ID de conta de cliente válido.");
  }
  return trimmed;
}

export async function listSandboxCustomerAccess(
  db: Db = sandboxPool(),
): Promise<SandboxCustomerAccessEntry[]> {
  assertPreviewAllowlistManagement();
  const envIds = allowedSandboxCustomerIds();
  const result = await db.query<{
    id: string;
    name: string;
    email: string;
    created_at: Date | string;
    granted_at: Date | string | null;
    granted_by: string | null;
    note: string | null;
  }>(
    `SELECT c.id, c.name, c.email, c.created_at,
            g.created_at AS granted_at, g.granted_by, g.note
       FROM customer_accounts c
       LEFT JOIN asaas_sandbox_customer_grants g ON g.customer_account_id = c.id
      WHERE c.password_hash <> 'sandbox-shadow-disabled'
        AND NOT starts_with(c.id, 'admin-sandbox-')
      ORDER BY (g.created_at IS NOT NULL) DESC, c.created_at DESC, c.id`,
  );
  return result.rows.map((row) => {
    const allowedByEnv = envIds.has(row.id);
    const allowedByGrant = row.granted_at !== null;
    return {
      id: row.id,
      name: row.name,
      email: row.email,
      createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
      allowedByEnv,
      allowedByGrant,
      allowed: allowedByEnv || allowedByGrant,
      grantedAt: row.granted_at
        ? row.granted_at instanceof Date
          ? row.granted_at.toISOString()
          : String(row.granted_at)
        : null,
      grantedBy: row.granted_by ?? null,
      note: row.note ?? "",
    };
  });
}

export async function grantSandboxCustomerAccess(
  customerAccountId: string,
  adminId: string,
  note = "",
  db: Db = sandboxPool(),
): Promise<SandboxCustomerAccessEntry> {
  assertPreviewAllowlistManagement();
  const id = validateCustomerAccountId(customerAccountId);
  const existing = await db.query<{ id: string }>(
    "SELECT id FROM customer_accounts WHERE id = $1 AND password_hash <> 'sandbox-shadow-disabled'",
    [id],
  );
  if (!existing.rows.length) {
    throw new AdminError(404, "CUSTOMER_NOT_FOUND", "Conta de cliente não encontrada neste Preview.");
  }
  await db.query(
    `INSERT INTO asaas_sandbox_customer_grants (customer_account_id, granted_by, note, created_at)
     VALUES ($1, $2, $3, now())
     ON CONFLICT (customer_account_id) DO UPDATE SET
       granted_by = EXCLUDED.granted_by,
       note = EXCLUDED.note,
       created_at = now()`,
    [id, adminId, note.trim().slice(0, 160)],
  );
  const list = await listSandboxCustomerAccess(db);
  const entry = list.find((item) => item.id === id);
  if (!entry) throw new AdminError(404, "CUSTOMER_NOT_FOUND", "Conta de cliente não encontrada.");
  return entry;
}

export async function revokeSandboxCustomerAccess(
  customerAccountId: string,
  db: Db = sandboxPool(),
): Promise<{ customerAccountId: string; revoked: boolean }> {
  assertPreviewAllowlistManagement();
  const id = validateCustomerAccountId(customerAccountId);
  const result = await db.query(
    "DELETE FROM asaas_sandbox_customer_grants WHERE customer_account_id = $1",
    [id],
  );
  return { customerAccountId: id, revoked: (result.rowCount ?? 0) > 0 };
}
