import { NextRequest } from "next/server";
import { listOrderHistory } from "@/modules/orders";
import { sandboxConfig } from "@/modules/orders/infrastructure/asaas-client";
import { adminRoute } from "@/shared/server/admin-http";
import { sandboxPool } from "@/shared/server/database";
import { ensureSandboxSchema } from "@/shared/server/migrate";
import { AdminError, invalid } from "@/shared/server/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = adminRoute(async (request: NextRequest, user) => {
  const rawLimit = request.nextUrl.searchParams.get("limit");
  const parsed = rawLimit ? Number.parseInt(rawLimit, 10) : 50;
  const limit = Number.isSafeInteger(parsed) ? parsed : 50;
  const environment = request.nextUrl.searchParams.get("environment") ?? "commercial";
  if (environment === "commercial") {
    return listOrderHistory(limit, "commercial");
  }
  if (environment === "sandbox") {
    if (user?.role !== "admin") {
      throw new AdminError(403, "FORBIDDEN", "Acesso restrito a administradores.");
    }
    sandboxConfig("admin");
    await ensureSandboxSchema();
    return listOrderHistory(limit, "sandbox", sandboxPool());
  }
  if (environment === "demo" && !process.env.VERCEL && ["development", "test"].includes(process.env.NODE_ENV ?? "")) {
    return listOrderHistory(limit, "demo");
  }
  return invalid();
}, { role: "operator" });
