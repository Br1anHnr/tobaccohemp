#!/usr/bin/env node
/**
 * Targeted, reversible, verifiable removal of confirmed demonstrative catalog
 * fixtures from PostgreSQL/Neon.
 *
 * Safety invariants:
 * - Default mode is --dry-run (strictly read-only).
 * - Never touches customer_accounts, customer_addresses, orders, order_items,
 *   order_status_history, admin_accounts, or real user-created products/categories.
 * - Only acts on exact known demo product IDs/SKUs whose media/SKU confirm demo origin.
 * - Demo products referenced by order_items are NEVER hard-deleted: they are
 *   soft-archived (active=false, archived_at=now()) and only illustrative
 *   `/products/*.webp` rows are stripped from product_images.
 * - Unreferenced demo products and empty demo categories are removed only after
 *   writing a complete transactional JSON backup (--backup <path>) that can be
 *   reverted identically with --restore <path>.
 *
 * Usage:
 *   DATABASE_URL=... node scripts/cleanup-demo-catalog.mjs --dry-run
 *   DATABASE_URL=... node scripts/cleanup-demo-catalog.mjs --apply --confirm-demo-cleanup --backup ./demo-backup.json
 *   DATABASE_URL=... node scripts/cleanup-demo-catalog.mjs --restore ./demo-backup.json
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { Client } from "pg";

export const DEMO_PRODUCT_SEED_MAP = new Map([
  ["case-01", "CASE-COMPACT-PRETO"],
  ["case-02", "CASE-ESSENTIAL-GRAFITE"],
  ["bag-01", "SHOULDER-BAG-URBAN"],
  ["bag-02", "SHOULDER-BAG-COMPACT"],
  ["tray-01", "BANDEJA-BLACK"],
  ["tray-02", "BANDEJA-POCKET"],
  ["org-01", "PORTA-OBJETOS-METAL"],
  ["org-02", "ORGANIZADOR-ESSENTIAL"],
  ["kit-01", "KIT-ROTINA"],
  ["kit-02", "KIT-URBAN"],
]);

export const DEMO_CATEGORY_SLUGS = new Set([
  "cases",
  "shoulder-bags",
  "bandejas",
  "organizadores",
  "kits",
]);

const ILLUSTRATIVE_IMAGE_RE = /^\/products\/[a-z0-9_-]+\.webp$/i;

function isIllustrativeImage(url) {
  return typeof url === "string" && ILLUSTRATIVE_IMAGE_RE.test(url.trim());
}

export async function analyzeDemoCatalog(client) {
  const productIds = [...DEMO_PRODUCT_SEED_MAP.keys()];
  const categorySlugs = [...DEMO_CATEGORY_SLUGS];

  const [productsRes, imagesRes, inventoryRes, orderRefsRes, categoriesRes, remainingCategoryProductsRes] =
    await Promise.all([
      client.query(
        `SELECT id, slug, sku, name, description, brand, category_slug, price_cents,
                active, is_new, is_featured, tags, variants, archived_at, created_at, updated_at
           FROM products
          WHERE id = ANY($1::text[]) OR upper(sku) = ANY($2::text[])
          ORDER BY id`,
        [productIds, [...DEMO_PRODUCT_SEED_MAP.values()]],
      ),
      client.query(
        `SELECT id, product_id, url, alt, position, created_at
           FROM product_images
          WHERE product_id = ANY($1::text[]) OR url LIKE '/products/%.webp'
          ORDER BY product_id, position, created_at`,
        [productIds],
      ),
      client.query(
        `SELECT product_id, quantity, reorder_point, updated_at
           FROM inventory
          WHERE product_id = ANY($1::text[])
          ORDER BY product_id`,
        [productIds],
      ),
      client.query(
        `SELECT DISTINCT product_id
           FROM order_items
          WHERE product_id = ANY($1::text[])`,
        [productIds],
      ),
      client.query(
        `SELECT slug, name, description, image, created_at
           FROM categories
          WHERE slug = ANY($1::text[])
          ORDER BY slug`,
        [categorySlugs],
      ),
      client.query(
        `SELECT category_slug, id
           FROM products
          WHERE category_slug = ANY($1::text[])`,
        [categorySlugs],
      ),
    ]);

  const imagesByProduct = new Map();
  for (const row of imagesRes.rows) {
    const list = imagesByProduct.get(row.product_id) ?? [];
    list.push(row);
    imagesByProduct.set(row.product_id, list);
  }
  const inventoryByProduct = new Map(inventoryRes.rows.map((row) => [row.product_id, row]));
  const referencedProductIds = new Set(orderRefsRes.rows.map((row) => String(row.product_id)));

  const toDeleteProducts = [];
  const toArchiveProducts = [];
  const protectedProducts = [];

  for (const product of productsRes.rows) {
    const expectedSku = DEMO_PRODUCT_SEED_MAP.get(product.id);
    const productImages = imagesByProduct.get(product.id) ?? [];
    const hasRealRemoteImage = productImages.some(
      (img) => typeof img.url === "string" && img.url.startsWith("https://"),
    );
    const hasOnlyIllustrativeOrEmptyImages = productImages.every((img) => isIllustrativeImage(img.url));
    const skuMatchesDemo = Boolean(expectedSku && String(product.sku).toUpperCase() === expectedSku);

    if (!DEMO_PRODUCT_SEED_MAP.has(product.id) || hasRealRemoteImage || (!skuMatchesDemo && !hasOnlyIllustrativeOrEmptyImages)) {
      protectedProducts.push({
        id: product.id,
        sku: product.sku,
        name: product.name,
        reason: hasRealRemoteImage
          ? "possui foto real remota (R2/HTTPS)"
          : "registro alterado ou fora da lista exata de IDs demo",
      });
      continue;
    }

    const bundle = {
      product,
      inventory: inventoryByProduct.get(product.id) ?? null,
      images: productImages,
    };

    if (referencedProductIds.has(product.id)) {
      toArchiveProducts.push(bundle);
    } else {
      toDeleteProducts.push(bundle);
    }
  }

  const deletedProductIds = new Set(toDeleteProducts.map((entry) => entry.product.id));
  const productsRemainingByCategory = new Map();
  for (const row of remainingCategoryProductsRes.rows) {
    if (deletedProductIds.has(row.id)) continue;
    const count = productsRemainingByCategory.get(row.category_slug) ?? 0;
    productsRemainingByCategory.set(row.category_slug, count + 1);
  }

  const toDeleteCategories = [];
  const toStripCategoryImages = [];
  const protectedCategories = [];

  for (const category of categoriesRes.rows) {
    const remaining = productsRemainingByCategory.get(category.slug) ?? 0;
    if (remaining === 0 && (isIllustrativeImage(category.image) || category.image === "")) {
      toDeleteCategories.push(category);
    } else if (isIllustrativeImage(category.image)) {
      toStripCategoryImages.push(category);
    } else {
      protectedCategories.push({
        slug: category.slug,
        name: category.name,
        remainingProducts: remaining,
        reason: remaining > 0 ? "possui produtos preservados" : "imagem não ilustrativa",
      });
    }
  }

  return {
    toDeleteProducts,
    toArchiveProducts,
    protectedProducts,
    toDeleteCategories,
    toStripCategoryImages,
    protectedCategories,
  };
}

export async function applyDemoCleanup(client, backupPath) {
  const plan = await analyzeDemoCatalog(client);
  const backup = {
    version: 1,
    createdAt: new Date().toISOString(),
    deletedProducts: plan.toDeleteProducts,
    archivedProducts: plan.toArchiveProducts,
    deletedCategories: plan.toDeleteCategories,
    strippedCategoryImages: plan.toStripCategoryImages,
  };

  if (backupPath) {
    const resolved = resolve(backupPath);
    mkdirSync(dirname(resolved), { recursive: true });
    writeFileSync(resolved, JSON.stringify(backup, null, 2), "utf8");
  }

  await client.query("BEGIN");
  try {
    const now = new Date().toISOString();
    for (const entry of plan.toDeleteProducts) {
      await client.query("DELETE FROM products WHERE id = $1", [entry.product.id]);
    }
    for (const entry of plan.toArchiveProducts) {
      await client.query(
        `UPDATE products
            SET active = false,
                archived_at = COALESCE(archived_at, $2),
                updated_at = $2
          WHERE id = $1`,
        [entry.product.id, now],
      );
      const demoImageIds = entry.images
        .filter((img) => isIllustrativeImage(img.url))
        .map((img) => img.id);
      if (demoImageIds.length > 0) {
        await client.query("DELETE FROM product_images WHERE id = ANY($1::text[])", [demoImageIds]);
      }
    }
    for (const category of plan.toDeleteCategories) {
      await client.query("DELETE FROM categories WHERE slug = $1", [category.slug]);
    }
    for (const category of plan.toStripCategoryImages) {
      await client.query("UPDATE categories SET image = '' WHERE slug = $1", [category.slug]);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }

  return {
    deletedProducts: plan.toDeleteProducts.length,
    archivedProducts: plan.toArchiveProducts.length,
    protectedProducts: plan.protectedProducts.length,
    deletedCategories: plan.toDeleteCategories.length,
    strippedCategoryImages: plan.toStripCategoryImages.length,
    protectedCategories: plan.protectedCategories.length,
    backup,
  };
}

export async function restoreDemoCleanup(client, backup) {
  await client.query("BEGIN");
  try {
    for (const category of backup.deletedCategories ?? []) {
      await client.query(
        `INSERT INTO categories (slug, name, description, image, created_at)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (slug) DO UPDATE SET
           name = EXCLUDED.name,
           description = EXCLUDED.description,
           image = EXCLUDED.image`,
        [category.slug, category.name, category.description, category.image, category.created_at],
      );
    }
    for (const category of backup.strippedCategoryImages ?? []) {
      await client.query("UPDATE categories SET image = $2 WHERE slug = $1", [
        category.slug,
        category.image,
      ]);
    }
    for (const entry of backup.deletedProducts ?? []) {
      const p = entry.product;
      await client.query(
        `INSERT INTO products
           (id, slug, sku, name, description, brand, category_slug, price_cents,
            active, is_new, is_featured, tags, variants, archived_at, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
         ON CONFLICT (id) DO NOTHING`,
        [
          p.id, p.slug, p.sku, p.name, p.description, p.brand, p.category_slug, p.price_cents,
          p.active, p.is_new, p.is_featured, p.tags, p.variants, p.archived_at, p.created_at, p.updated_at,
        ],
      );
      if (entry.inventory) {
        await client.query(
          `INSERT INTO inventory (product_id, quantity, reorder_point, updated_at)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (product_id) DO NOTHING`,
          [
            entry.inventory.product_id,
            entry.inventory.quantity,
            entry.inventory.reorder_point,
            entry.inventory.updated_at,
          ],
        );
      }
      for (const img of entry.images ?? []) {
        await client.query(
          `INSERT INTO product_images (id, product_id, url, alt, position, created_at)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (id) DO NOTHING`,
          [img.id, img.product_id, img.url, img.alt, img.position, img.created_at],
        );
      }
    }
    for (const entry of backup.archivedProducts ?? []) {
      const p = entry.product;
      await client.query(
        `UPDATE products
            SET active = $2, archived_at = $3, updated_at = $4
          WHERE id = $1`,
        [p.id, p.active, p.archived_at, p.updated_at ?? p.created_at],
      );
      for (const img of entry.images ?? []) {
        await client.query(
          `INSERT INTO product_images (id, product_id, url, alt, position, created_at)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (id) DO NOTHING`,
          [img.id, img.product_id, img.url, img.alt, img.position, img.created_at],
        );
      }
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}

async function main() {
  const args = process.argv.slice(2);
  const isApply = args.includes("--apply");
  const isConfirmed = args.includes("--confirm-demo-cleanup");
  const restoreIndex = args.indexOf("--restore");
  const backupIndex = args.indexOf("--backup");
  const restorePath = restoreIndex >= 0 ? args[restoreIndex + 1] : null;
  const backupPath = backupIndex >= 0 ? args[backupIndex + 1] : null;

  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    console.error("Defina DATABASE_URL explicitamente para inspecionar ou limpar registros demo.");
    process.exit(2);
  }
  if (isApply && (!isConfirmed || !backupPath)) {
    console.error("Para --apply, informe --confirm-demo-cleanup e --backup <caminho.json>.");
    process.exit(2);
  }

  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    if (restorePath) {
      const backup = JSON.parse(readFileSync(resolve(restorePath), "utf8"));
      await restoreDemoCleanup(client, backup);
      console.log(JSON.stringify({ mode: "restore", restored: true, backupCreatedAt: backup.createdAt }, null, 2));
      return;
    }

    if (isApply) {
      const summary = await applyDemoCleanup(client, backupPath);
      console.log(
        JSON.stringify(
          {
            mode: "apply",
            backupPath: resolve(backupPath),
            deletedProducts: summary.deletedProducts,
            archivedProducts: summary.archivedProducts,
            protectedProducts: summary.protectedProducts,
            deletedCategories: summary.deletedCategories,
            strippedCategoryImages: summary.strippedCategoryImages,
            protectedCategories: summary.protectedCategories,
          },
          null,
          2,
        ),
      );
      return;
    }

    const plan = await analyzeDemoCatalog(client);
    console.log(
      JSON.stringify(
        {
          mode: "dry-run",
          toDeleteProducts: plan.toDeleteProducts.map((e) => ({ id: e.product.id, sku: e.product.sku, name: e.product.name })),
          toArchiveProducts: plan.toArchiveProducts.map((e) => ({ id: e.product.id, sku: e.product.sku, name: e.product.name })),
          protectedProducts: plan.protectedProducts,
          toDeleteCategories: plan.toDeleteCategories.map((c) => c.slug),
          toStripCategoryImages: plan.toStripCategoryImages.map((c) => c.slug),
          protectedCategories: plan.protectedCategories,
        },
        null,
        2,
      ),
    );
  } finally {
    await client.end();
  }
}

const isCli = process.argv[1] && resolve(process.argv[1]).endsWith("cleanup-demo-catalog.mjs");
if (isCli) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
