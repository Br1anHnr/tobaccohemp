import { cache } from "react";
import { revalidatePath, revalidateTag, unstable_cache } from "next/cache";
import { pool } from "@/shared/server/database";
import { ensureSchema } from "@/shared/server/migrate";
import { products as fixtureProducts } from "@/data/products";
import { categories as fixtureCategories } from "@/data/categories";
import type { Product } from "@/types/product";
import type { Category } from "@/types/category";

export const STOREFRONT_CATALOG_TAG = "storefront-catalog";

export type StorefrontCatalogStatus = "ok" | "error";

export interface StorefrontCatalogResult {
  status: StorefrontCatalogStatus;
  products: Product[];
  categories: Category[];
}

interface ProductRow {
  id: string; slug: string; name: string; description: string; brand: string;
  category_slug: string | null; category_name: string | null; price_cents: number;
  is_new: boolean; is_featured: boolean; tags: unknown; variants: unknown; stock: number;
  gallery: unknown;
}

interface CategoryRow {
  slug: string; name: string; description: string; image: string;
}

function asArray(value: unknown): string[] {
  return Array.isArray(value) ? value.map(item => String(item)) : [];
}

function isolatedTestFixturesEnabled(): boolean {
  return !process.env.VERCEL && process.env.STOREFRONT_TEST_FIXTURES === "1";
}

function mapProduct(row: ProductRow): Product {
  const gallery = asArray(row.gallery);
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    brand: row.brand,
    category: row.category_name ?? "Sem categoria",
    categorySlug: row.category_slug ?? "sem-categoria",
    price: Number(row.price_cents) / 100,
    image: gallery[0] ?? "",
    gallery,
    description: row.description,
    isNew: row.is_new === true,
    isFeatured: row.is_featured === true,
    stock: Number(row.stock),
    variants: asArray(row.variants),
    tags: asArray(row.tags),
  };
}

/**
 * Fetches the public storefront catalog (products, R2/local images, stock and
 * active categories) in a single parallel DB round-trip. Never reads cookies,
 * headers or customer session data.
 */
async function queryPublicCatalog(): Promise<{ products: Product[]; categories: Category[] }> {
  await ensureSchema();
  const db = pool();

  const [productsResult, categoriesResult] = await Promise.all([
    db.query(
      `SELECT p.id, p.slug, p.name, p.description, p.brand, p.category_slug,
              c.name AS category_name, p.price_cents, p.is_new, p.is_featured,
              p.tags, p.variants, COALESCE(i.quantity, 0)::int AS stock,
              COALESCE(img.gallery, '{}'::text[]) AS gallery
       FROM products p
       LEFT JOIN categories c ON c.slug = p.category_slug
       LEFT JOIN inventory i ON i.product_id = p.id
       LEFT JOIN (
         SELECT product_id, array_agg(url ORDER BY position, created_at) AS gallery
         FROM product_images
         GROUP BY product_id
       ) img ON img.product_id = p.id
       WHERE p.active = true AND p.archived_at IS NULL
       ORDER BY p.created_at, p.id`,
    ),
    // Only categories with at least one visible product are surfaced in the
    // storefront navigation; fallback to the first active product image when blank.
    db.query(
      `SELECT c.slug, c.name, c.description,
              COALESCE(
                NULLIF(c.image, ''),
                (SELECT pi.url
                 FROM products p2
                 JOIN product_images pi ON pi.product_id = p2.id
                 WHERE p2.category_slug = c.slug AND p2.active = true AND p2.archived_at IS NULL
                 ORDER BY p2.created_at, pi.position, pi.created_at
                 LIMIT 1),
                ''
              ) AS image
       FROM categories c
       WHERE EXISTS (
         SELECT 1 FROM products p
         WHERE p.category_slug = c.slug AND p.active = true AND p.archived_at IS NULL
       )
       ORDER BY c.name`,
    ),
  ]);

  return {
    products: (productsResult.rows as ProductRow[]).map(mapProduct),
    categories: (categoriesResult.rows as CategoryRow[]).map(row => ({
      slug: row.slug,
      name: row.name,
      description: row.description,
      image: row.image,
    })),
  };
}

const getCachedPublicCatalog = unstable_cache(
  queryPublicCatalog,
  ["storefront-public-catalog-v3"],
  {
    tags: [STOREFRONT_CATALOG_TAG],
    revalidate: 60,
  },
);

/** Immediately invalidates the public catalog cache after admin/stock mutations. */
export function revalidateStorefrontCatalog(): void {
  try {
    revalidateTag(STOREFRONT_CATALOG_TAG, { expire: 0 });
    revalidatePath("/", "layout");
  } catch {
    // Outside a Next.js request lifecycle (e.g. standalone scripts).
  }
}

async function readCatalogUncached(): Promise<StorefrontCatalogResult> {
  if (!process.env.DATABASE_URL) {
    if (isolatedTestFixturesEnabled()) {
      return {
        status: "ok",
        products: fixtureProducts,
        categories: fixtureCategories,
      };
    }
    return { status: "error", products: [], categories: [] };
  }
  try {
    const data = await getCachedPublicCatalog();
    return { status: "ok", products: data.products, categories: data.categories };
  } catch (error) {
    // Never fall back to demonstrative/static products or prices on DB failure.
    console.error("[storefront] falha ao ler o catálogo do banco:", error);
    return { status: "error", products: [], categories: [] };
  }
}

export const getStorefrontCatalog = cache(readCatalogUncached);

export const getStorefrontProducts = cache(async (): Promise<Product[]> => {
  return (await getStorefrontCatalog()).products;
});

export const getStorefrontCategories = cache(async (): Promise<Category[]> => {
  return (await getStorefrontCatalog()).categories;
});
