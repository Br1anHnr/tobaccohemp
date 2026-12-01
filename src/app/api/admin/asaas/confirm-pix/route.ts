import { revalidateStorefrontCatalog } from "@/lib/storefront";
import { previewOnlySandboxActionEnabled } from "@/modules/orders/infrastructure/asaas-client";
import { adminConfirmSandboxPix } from "@/modules/orders/infrastructure/asaas-sandbox";
import { adminRoute, jsonInput } from "@/shared/server/admin-http";
import { ensureSandboxSchema } from "@/shared/server/migrate";
import { AdminError, objectInput, textInput } from "@/shared/server/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const POST = adminRoute(
  async (request) => {
    if (!previewOnlySandboxActionEnabled()) {
      throw new AdminError(
        403,
        "SANDBOX_CONFIRM_FORBIDDEN",
        "A confirmação oficial de Pix Sandbox é restrita ao Preview isolado.",
      );
    }
    const input = objectInput(await jsonInput(request), ["orderId"]);
    const orderId = textInput(input.orderId, 80);
    await ensureSandboxSchema();
    const result = await adminConfirmSandboxPix(orderId);
    revalidateStorefrontCatalog();
    return result;
  },
  { role: "admin" },
);
