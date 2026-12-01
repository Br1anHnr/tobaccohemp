import type { Category } from "@/types/category";
import type { Product } from "@/types/product";

export const CATALOG_SYNC_CHANNEL = "tobacco-hemp-catalog-sync";
export const CATALOG_SYNC_STORAGE_KEY = "th-catalog-sync-ping";

/** Deterministic lightweight signature for detecting storefront catalog mutations. */
export function computeCatalogSignature(
  products: readonly Product[],
  categories: readonly Category[],
): string {
  const prodPart = products.map((p) =>
    [
      p.id,
      p.slug,
      p.name,
      p.categorySlug,
      p.category,
      p.price,
      p.stock,
      p.image,
      (p.gallery ?? []).join("|"),
      (p.variants ?? []).join("|"),
      p.isFeatured ? "1" : "0",
      p.isNew ? "1" : "0",
    ].join("~"),
  );
  const catPart = categories.map((c) => [c.slug, c.name, c.description, c.image].join("~"));
  return `${prodPart.join(";")}##${catPart.join(";")}`;
}

/** Notifies any open storefront tabs in the same browser that the catalog changed. */
export function notifyCatalogMutated(): void {
  if (typeof window === "undefined") return;
  const at = Date.now();
  try {
    if ("BroadcastChannel" in window) {
      const channel = new BroadcastChannel(CATALOG_SYNC_CHANNEL);
      channel.postMessage({ type: "catalog-updated", at });
      channel.close();
    }
  } catch {
    /* BroadcastChannel is optional. */
  }
  try {
    window.localStorage.setItem(CATALOG_SYNC_STORAGE_KEY, String(at));
  } catch {
    /* Storage may be blocked in private contexts. */
  }
}
