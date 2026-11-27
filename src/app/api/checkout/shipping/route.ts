import { NextRequest, NextResponse } from "next/server";
import { quoteShipping, type ShippingMethod } from "@/modules/orders/domain/shipping";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const rawSubtotal = Number.parseInt(params.get("subtotalCents") ?? "0", 10);
  const subtotalCents = Number.isSafeInteger(rawSubtotal) && rawSubtotal >= 0 ? rawSubtotal : 0;
  const state = (params.get("state") ?? "").trim().toUpperCase().slice(0, 2);
  const rawMethod = params.get("method");
  const method: ShippingMethod | null =
    rawMethod === "delivery" || rawMethod === "pickup" ? rawMethod : null;

  const quote = quoteShipping({ subtotalCents, state, method });
  return NextResponse.json(
    { data: quote },
    { headers: { "Cache-Control": "no-store" } },
  );
}
