import { createOrder, listOrders } from "@/modules/orders";
import { sandboxConfig } from "@/modules/orders/infrastructure/asaas-client";
import { revalidateStorefrontCatalog } from "@/lib/storefront";
import { adminRoute, isAdminProduction, jsonInput } from "@/shared/server/admin-http";
import { adminMutation } from "@/shared/server/admin-mutation";
import { sandboxPool } from "@/shared/server/database";
import { ensureSandboxSchema } from "@/shared/server/migrate";
import { previewOrigin } from "@/shared/server/preview";
import { AdminError, invalid } from "@/shared/server/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = adminRoute(async (request, user) => {
  const environment = request.nextUrl.searchParams.get("environment") ?? "commercial";
  if (environment === "commercial") {
    return listOrders("commercial");
  }
  if (environment === "sandbox") {
    if (user?.role !== "admin") {
      throw new AdminError(403, "FORBIDDEN", "Acesso restrito a administradores.");
    }
    sandboxConfig("admin");
    await ensureSandboxSchema();
    return listOrders("sandbox", sandboxPool());
  }
  return invalid();
}, { role: "operator" });

export const POST = adminRoute(
  async (request, user) => {
    if (isAdminProduction() && !previewOrigin()) {
      throw new AdminError(
        403,
        "DEMO_ORDERS_DISABLED",
        "Criação manual de pedidos demonstrativos está desabilitada em produção.",
      );
    }
    const raw = await jsonInput(request);
    const headerKey = request.headers.get("idempotency-key")?.trim();
    let payload = raw;
    if (headerKey && raw && typeof raw === "object" && !Array.isArray(raw)) {
      const record = raw as Record<string, unknown>;
      if (
        typeof record.idempotencyKey === "string" &&
        record.idempotencyKey.trim() &&
        record.idempotencyKey.trim() !== headerKey
      ) {
        throw new AdminError(
          409,
          "IDEMPOTENCY_CONFLICT",
          "Cabeçalho Idempotency-Key diverge da chave informada no corpo.",
        );
      }
      payload = { ...record, idempotencyKey: record.idempotencyKey || headerKey };
    }
    const order = await adminMutation((db) =>
      createOrder(payload, { actorType: "admin", actorId: user?.id }, db),
    );
    revalidateStorefrontCatalog();
    return order;
  },
  { status: 201 },
);
