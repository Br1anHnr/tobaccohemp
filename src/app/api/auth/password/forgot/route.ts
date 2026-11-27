import { requestCustomerPasswordReset } from "@/modules/auth";
import { hashClientIp } from "@/modules/auth/infrastructure/customer-auth";
import { adminMutation } from "@/shared/server/admin-mutation";
import { customerRoute, jsonInput } from "@/shared/server/customer-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = customerRoute(async request => {
  const input = await jsonInput(request);
  const ipHash = hashClientIp(request.headers.get("x-forwarded-for") ?? request.headers.get("x-real-ip"));
  return adminMutation(db => requestCustomerPasswordReset(input, db, { ipHash }));
}, { public: true });
