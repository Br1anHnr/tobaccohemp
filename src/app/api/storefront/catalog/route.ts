import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getStorefrontCatalog } from "@/lib/storefront";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const headers = { "Cache-Control": "no-store" };
  const catalog = await getStorefrontCatalog();
  if (catalog.status === "error") {
    return NextResponse.json(
      { error: { code: "CATALOG_UNAVAILABLE", message: "Catálogo temporariamente indisponível." } },
      { status: 503, headers },
    );
  }
  const version = createHash("sha256")
    .update(JSON.stringify({ products: catalog.products, categories: catalog.categories }))
    .digest("hex")
    .slice(0, 24);
  const clientVersion = request.nextUrl.searchParams.get("version")?.trim() ?? "";
  if (clientVersion && clientVersion === version) {
    return NextResponse.json({ data: { changed: false, version } }, { headers });
  }
  return NextResponse.json(
    {
      data: {
        changed: true,
        version,
        status: catalog.status,
        products: catalog.products,
        categories: catalog.categories,
      },
    },
    { headers },
  );
}
