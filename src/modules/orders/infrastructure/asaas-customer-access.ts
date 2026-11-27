import { AdminError } from "@/shared/server/validation";
import { isProductionAdminSandbox, sandboxEnabled } from "./asaas-client";

const OPAQUE_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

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

export async function sandboxCustomerAllowed(accountId: string): Promise<boolean> {
  if (!accountId || accountId.startsWith("admin-sandbox-")) return false;
  if (sandboxEnabled()) return true;
  if (!isProductionAdminSandbox()) return false;
  return allowedSandboxCustomerIds().has(accountId);
}

export async function requireSandboxCustomer(accountId: string) {
  if (!(await sandboxCustomerAllowed(accountId))) {
    throw new AdminError(403, "SANDBOX_ACCESS_DENIED", "Teste de pagamento indisponível para esta conta.");
  }
}
