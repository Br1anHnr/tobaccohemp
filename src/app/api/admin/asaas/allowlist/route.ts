import { previewOnlySandboxActionEnabled } from "@/modules/orders/infrastructure/asaas-client";
import {
  grantSandboxCustomerAccess,
  listSandboxCustomerAccess,
  revokeSandboxCustomerAccess,
} from "@/modules/orders/infrastructure/asaas-customer-access";
import { adminRoute, jsonInput } from "@/shared/server/admin-http";
import { ensureSandboxSchema } from "@/shared/server/migrate";
import { AdminError, objectInput, textInput, textInputAllowEmpty } from "@/shared/server/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function assertPreviewOnly() {
  if (!previewOnlySandboxActionEnabled()) {
    throw new AdminError(
      403,
      "SANDBOX_ALLOWLIST_FORBIDDEN",
      "Gerenciamento de acesso Sandbox por ID é restrito ao Preview isolado.",
    );
  }
}

export const GET = adminRoute(
  async () => {
    assertPreviewOnly();
    await ensureSandboxSchema();
    return listSandboxCustomerAccess();
  },
  { role: "admin" },
);

export const POST = adminRoute(
  async (request, user) => {
    assertPreviewOnly();
    const input = objectInput(await jsonInput(request), ["customerAccountId", "note"], true);
    const customerAccountId = textInput(input.customerAccountId, 128);
    const note = "note" in input ? textInputAllowEmpty(input.note, 160) : "";
    await ensureSandboxSchema();
    return grantSandboxCustomerAccess(customerAccountId, user!.id, note);
  },
  { role: "admin", status: 201 },
);

export const DELETE = adminRoute(
  async (request) => {
    assertPreviewOnly();
    const input = objectInput(await jsonInput(request), ["customerAccountId"]);
    const customerAccountId = textInput(input.customerAccountId, 128);
    await ensureSandboxSchema();
    return revokeSandboxCustomerAccess(customerAccountId);
  },
  { role: "admin" },
);
