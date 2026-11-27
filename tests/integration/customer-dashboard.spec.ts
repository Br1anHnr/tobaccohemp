import { test, expect, type Page } from "@playwright/test";
import { Pool } from "pg";

const ORIGIN = "http://127.0.0.1:3210";
const password = process.env.ADMIN_PASSWORD ?? "synthetic-integration-password";

function dbPool() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL obrigatória para testes de integração.");
  return new Pool({ connectionString: url, max: 2 });
}

async function login(page: Page) {
  const pool = dbPool();
  try {
    await pool.query("DELETE FROM admin_login_attempts");
  } finally {
    await pool.end();
  }
  const response = await page.request.post("/api/admin/auth/login", {
    headers: { Origin: ORIGIN },
    data: { email: "admin@example.test", password },
  });
  expect(response.status()).toBe(200);
}

async function deleteCustomerByEmail(email: string) {
  const pool = dbPool();
  try {
    await pool.query("DELETE FROM customer_accounts WHERE email = $1", [email]);
  } finally {
    await pool.end();
  }
}

test("cadastro de cliente reflete telefone, cidade, pedidos e KPI reais no admin", async ({ page }, info) => {
  const run = `${info.project.name}-${Date.now()}`.replace(/[^a-z0-9-]/gi, "-");
  const email = `admin-view-${run}@example.test`;
  try {
    const signup = await page.request.post("/api/auth/signup", {
      headers: { Origin: ORIGIN },
      data: { name: "Cliente Admin E2E", email, phone: "11988887777", password: "senhaSegura123" },
    });
    expect(signup.status()).toBe(201);
    expect((await signup.json()).data.passwordHash).toBeUndefined();

    // Update profile city/state so /admin/clientes reflects real persisted data.
    const profRes = await page.request.patch("/api/auth/profile", {
      headers: { Origin: ORIGIN },
      data: { name: "Cliente Admin E2E", phone: "11988887777", city: "São Paulo", state: "SP" },
    });
    expect(profRes.status()).toBe(200);

    await login(page);

    // A lista de clientes do admin deriva de customer_accounts com dados reais (sem placeholders).
    const list = await page.request.get("/api/admin/customers");
    expect(list.status()).toBe(200);
    const rows = (await list.json()).data as Array<{
      email: string;
      phone: string;
      city: string;
      state: string;
      ordersCount: number;
      totalSpentCents: number;
      status: string;
      passwordHash?: string;
    }>;
    const mine = rows.find(row => row.email === email);
    expect(mine).toBeTruthy();
    expect(mine?.status).toBe("active");
    expect(mine?.phone).toBe("11988887777");
    expect(mine?.city).toBe("São Paulo");
    expect(mine?.state).toBe("SP");
    expect(mine?.ordersCount).toBe(0);
    expect(mine?.totalSpentCents).toBe(0);
    expect(mine?.passwordHash).toBeUndefined();

    // O KPI "Clientes cadastrados" bate com a contagem real de customer_accounts.
    const dashboard = (await (await page.request.get("/api/admin/dashboard")).json()).data;
    const pool = dbPool();
    let sqlCount = -1;
    try {
      const res = await pool.query(
        "SELECT count(*)::int AS n FROM customer_accounts WHERE password_hash <> 'sandbox-shadow-disabled'",
      );
      sqlCount = Number(res.rows[0].n);
    } finally {
      await pool.end();
    }
    expect(dashboard.customers).toBe(sqlCount);
    expect(dashboard.customers).toBeGreaterThanOrEqual(1);

    // UI /admin/clientes exibe telefone e cidade reais e zero resíduos demo.
    await page.goto("/admin/clientes");
    const row = page.locator(".admin-table tbody tr").filter({ hasText: email });
    await expect(row).toContainText("São Paulo / SP");
    await expect(row).toContainText("(11) 98888-7777");
    await expect(page.getByText("Dados demonstrativos")).toHaveCount(0);
    await expect(page.getByText("Dados fictícios para demonstração.")).toHaveCount(0);
  } finally {
    await deleteCustomerByEmail(email);
  }
});

test("dashboard comercial exclui pedidos demo e reflete apenas pedidos comerciais reais", async ({ page }, info) => {
  const run = `${info.project.name}-${Date.now()}`.replace(/[^A-Za-z0-9]/g, "-");
  const sku = `DSH-${run}`.toUpperCase().slice(0, 32);
  const createdOrderIds: string[] = [];
  const createdProductIds: string[] = [];

  try {
    await login(page);

    const catRes = await page.request.post("/api/admin/categories", {
      headers: { Origin: ORIGIN },
      data: { slug: "cases", name: "Cases", description: "Cases de teste", image: "" },
    });
    expect([201, 409]).toContain(catRes.status());

    // Cria um produto elegível e um pedido demo: o painel comercial NÃO deve somar volume demo.
    const productRes = await page.request.post("/api/admin/products", {
      headers: { Origin: ORIGIN },
      data: { name: `Case Dashboard ${run}`, sku, priceCents: 4990, active: true, categorySlug: "cases" },
    });
    expect(productRes.status()).toBe(201);
    const productId = String((await productRes.json()).data.id);
    createdProductIds.push(productId);

    await page.request.patch(`/api/admin/inventory/${productId}`, {
      headers: { Origin: ORIGIN },
      data: { quantity: 10, reorderPoint: 1 },
    });

    const orderRes = await page.request.post("/api/admin/orders", {
      headers: { Origin: ORIGIN },
      data: {
        customerLabel: `Dashboard ${run}`,
        channel: "site",
        paymentMethod: "pix",
        idempotencyKey: `dsh-${run}`,
        items: [{ productId, quantity: 2 }],
      },
    });
    expect(orderRes.status()).toBe(201);
    const order = (await orderRes.json()).data;
    createdOrderIds.push(order.id);

    const paidRes = await page.request.patch(`/api/admin/orders/${order.id}`, {
      headers: { Origin: ORIGIN },
      data: { status: "paid", reason: "Confirmação teste" },
    });
    expect(paidRes.status()).toBe(200);

    // Painel comercial permanece com 0 de receita confirmada (pedido demo isolado) e reflete produto/estoque reais.
    const dashboard = (await (await page.request.get("/api/admin/dashboard?environment=commercial")).json()).data;
    expect(dashboard.confirmedCents).toBe(0);
    expect(dashboard.salesSeries).toEqual([]);
    expect(dashboard.categoryPerformance).toEqual([]);
    expect(dashboard.products).toBeGreaterThanOrEqual(1);
    expect(dashboard.units).toBeGreaterThanOrEqual(8);
  } finally {
    const pool = dbPool();
    try {
      if (createdOrderIds.length) await pool.query("DELETE FROM orders WHERE id = ANY($1::text[])", [createdOrderIds]);
      if (createdProductIds.length) await pool.query("DELETE FROM products WHERE id = ANY($1::text[])", [createdProductIds]);
      await pool.query("DELETE FROM categories WHERE slug = 'cases' AND NOT EXISTS (SELECT 1 FROM products WHERE category_slug = 'cases')");
      await pool.query("DELETE FROM admin_login_attempts");
    } finally {
      await pool.end();
    }
  }
});
