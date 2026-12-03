import { test, expect } from "@playwright/test";
import { NextRequest } from "next/server";
import { execFileSync } from "node:child_process";
import { pool, sandboxPool, closeSandboxPool, hasIsolatedSandboxDatabase } from "../../src/shared/server/database";
import { ensureSchema, ensureSandboxSchema, migrations } from "../../src/shared/server/migrate";
import { seedCatalog, LOW_STOCK_AT } from "../../src/shared/server/seed";
import { signUpCustomer, signInCustomer, requestCustomerPasswordReset, customerSessionCookie, bootstrapAdminAccount, bootstrapPreviewTestAdminAccount, previewTestAdminBootstrapEnabled, authenticate, sessionCookie } from "../../src/modules/auth";
import { deliverPasswordReset, resolvePasswordMailConfig } from "../../src/modules/auth/infrastructure/password-mail";
import { quoteShipping } from "../../src/modules/orders/domain/shipping";
import { analyzeDemoCatalog, applyDemoCleanup, restoreDemoCleanup } from "../../scripts/cleanup-demo-catalog.mjs";
import { createOrder, getOrderDetail, expireOverdueOrders, transitionOrderStatus, listOrderHistory, listCustomerOrders } from "../../src/modules/orders";
import { createSandboxPayment, processAsaasEvent, sandboxPaymentView, sandboxDashboard, adminCancelSandboxAttempt, adminConfirmSandboxPix } from "../../src/modules/orders/infrastructure/asaas-sandbox";
import { AsaasClient, ASAAS_SANDBOX_BASE, adminSandboxEnabled, sandboxEnabled, previewOnlySandboxActionEnabled } from "../../src/modules/orders/infrastructure/asaas-client";
import { customerAuthEnabled } from "../../src/shared/server/preview";
import { POST as webhook } from "../../src/app/api/webhooks/asaas/route";
import { GET as asaasConfigRoute } from "../../src/app/api/checkout/asaas/config/route";
import { POST as adminCheckoutRoute } from "../../src/app/api/admin/asaas/checkout/route";
import { POST as adminConfirmPixRoute } from "../../src/app/api/admin/asaas/confirm-pix/route";
import { GET as adminAllowlistGet, POST as adminAllowlistPost, DELETE as adminAllowlistDelete } from "../../src/app/api/admin/asaas/allowlist/route";
import { POST as checkout } from "../../src/app/api/checkout/asaas/route";
import { GET as lookup } from "../../src/app/api/checkout/asaas/[id]/route";
import { GET as customerOrdersRoute } from "../../src/app/api/auth/orders/route";
import { POST as createAddressRoute } from "../../src/app/api/auth/addresses/route";
import { operationsDashboard } from "../../src/modules/dashboard/application/operations-dashboard";

test.describe.configure({ mode: "serial" });
type Payment = Record<string, unknown>;
const origin = "http://127.0.0.1:39200";
const token = process.env.ASAAS_SANDBOX_WEBHOOK_TOKEN!;
const payments = new Map<string, Payment>();
let postCount = 0;
let sequence = 0;
let failure: "none" | "before" | "after" | "qr" | "qr400" | "qrOnce" | "get" = "none";
let qrOnceConsumed = false;
let qrExpirationDate = "2026-11-23 23:59:59";
let account: { id: string; token: string };
let other: { id: string; token: string };
const requests: { url: string; init?: RequestInit }[] = [];
const mockFetch: typeof fetch = async (input, init) => {
  const url = String(input); requests.push({ url, init });
  expect(url.startsWith(ASAAS_SANDBOX_BASE + "/")).toBe(true);
  expect(init?.redirect).toBe("error");
  const parsed = new URL(url);
  const id = parsed.pathname.split("/").at(-1)!;
  if (init?.method === "POST" && id === "cancel") return Response.json({ id: parsed.pathname.split("/").at(-2) });
  if (init?.method === "POST" && id === "confirm" && parsed.pathname.includes("/sandbox/payment/")) {
    const paymentId = parsed.pathname.split("/").at(-2)!;
    const entry = payments.get(paymentId);
    if (!entry) return new Response("missing", { status: 404 });
    entry.status = "RECEIVED";
    return Response.json(entry);
  }
  if (init?.method === "DELETE" && payments.has(id)) {
    payments.get(id)!.deleted = true;
    return Response.json({ id, deleted: true });
  }
  if (init?.method === "POST") {
    postCount++;
    if (failure === "before") throw new Error("synthetic network failure");
    const body = JSON.parse(String(init.body));
    const id = url.endsWith("/checkouts") ? `checkout_${++sequence}` : `pay_${++sequence}`;
    if (url.endsWith("/payments")) payments.set(id, { id, ...body, status: "PENDING", deleted: false });
    if (failure === "after") throw new Error("synthetic accepted then response lost");
    return Response.json({ id });
  }
  if (failure === "get") throw new Error("transient provider outage");
  if (url.includes("/pixQrCode")) {
    if (failure === "qr") return new Response("no QR", { status: 503 });
    if (failure === "qrOnce" && !qrOnceConsumed) {
      qrOnceConsumed = true;
      const timeoutErr = new Error("timed out");
      timeoutErr.name = "TimeoutError";
      throw timeoutErr;
    }
    if (failure === "qr400") return Response.json({ errors: [{ code: "invalid_action", description: "SECRET_SHOULD_NOT_LEAK" }] }, { status: 400 });
    return Response.json({ encodedImage: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", payload: "000201-SYNTHETIC-PIX", expirationDate: qrExpirationDate });
  }
  if (id === "payments") return Response.json({ data: [...payments.values()].filter(p => (!parsed.searchParams.get("externalReference") || p.externalReference === parsed.searchParams.get("externalReference")) && (!parsed.searchParams.get("checkoutSession") || p.checkoutSession === parsed.searchParams.get("checkoutSession"))), hasMore: false });
  return payments.has(id) ? Response.json(payments.get(id)) : new Response("missing", { status: 404 });
};
const client = new AsaasClient(mockFetch);
const input = (key: string, paymentMethod = "pix", quantity = 1) => ({ items: [{ productId: "sandbox-accessory", quantity }], paymentMethod, idempotencyKey: key });
const event = (id: string, type: string, payment: Payment) => ({ id: `evt_${id}`, event: type, ...(type.startsWith("CHECKOUT") ? { checkout: payment } : { payment }) });
async function stock() { return Number((await pool().query("SELECT quantity FROM inventory WHERE product_id='sandbox-accessory'")).rows[0].quantity); }
async function create(key: string, method = "pix") { return createSandboxPayment(input(key,method),account.id,origin,client); }
function request(path: string, body?: unknown, headers: Record<string,string> = {}) { return new NextRequest(origin + path, { method: body ? "POST" : "GET", headers: { Host: "127.0.0.1:39200", "Content-Type": "application/json", ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) }); }

test.beforeAll(async () => {
  await ensureSchema();
  await pool().query("INSERT INTO products(id,sku,name,category_slug,price_cents,active,created_at,tags) VALUES('sandbox-accessory','SYNTHETIC-CASE','Case sintético','cases',4990,true,now(),ARRAY['synthetic'])");
  await pool().query("INSERT INTO inventory(product_id,quantity,reorder_point,updated_at) VALUES('sandbox-accessory',100,1,now())");
  const first = await signUpCustomer({ name: "Teste Sandbox", email: "sandbox@example.test", phone: "11999990001", password: "Synthetic-test-password123" });
  const second = await signUpCustomer({ name: "Outro Teste", email: "other@example.test", phone: "11999990002", password: "Synthetic-test-password123" });
  account = { id: first.account.id, token: first.token }; other = { id: second.account.id, token: second.token };
});
test.afterAll(async () => { await closeSandboxPool(); await pool().end(); });
test.beforeEach(() => { failure = "none"; qrOnceConsumed = false; qrExpirationDate = "2026-11-23 23:59:59"; requests.length = 0; });

test("HTTP webhook rejects missing/wrong auth and malformed payload; unknown event responds direct 200", async () => {
  expect((await webhook(request("/api/webhooks/asaas",{}))).status).toBe(401);
  expect((await webhook(request("/api/webhooks/asaas",{}, { "asaas-access-token": "wrong" }))).status).toBe(401);
  expect((await webhook(request("/api/webhooks/asaas",{}, { "asaas-access-token": token }))).status).toBe(422);
  expect((await webhook(request("/api/webhooks/asaas",{id:"evt_missing",event:"PAYMENT_RECEIVED"}, { "asaas-access-token": token }))).status).toBe(422);
  expect((await webhook(request("/api/webhooks/asaas",event("key-as-token","NEW_EVENT",{}), { "asaas-access-token": process.env.ASAAS_SANDBOX_API_KEY! }))).status).toBe(401);
  expect((await webhook(new NextRequest(origin+"/api/webhooks/asaas", {method:"POST",headers:{"Content-Type":"application/json","asaas-access-token":token},body:"{"}))).status).toBe(422);
  const response = await webhook(request("/api/webhooks/asaas",event("unknown","NEW_FUTURE_EVENT",{}), { "asaas-access-token": token }));
  expect(response.status).toBe(200); expect(response.headers.get("location")).toBeNull();
  expect((await response.json()).result).toBe("ignored_unknown");
  expect((await webhook(request("/api/webhooks/asaas",event("unknown","NEW_FUTURE_EVENT",{}), { "asaas-access-token": token }))).status).toBe(200);
});

test("webhook registration suffixes deduplicate concurrent and legacy deliveries", async () => {
  const deliveries = await Promise.all(["&25741689", "&25741690"].map(suffix =>
    processAsaasEvent(event(`registration${suffix}`, "NEW_FUTURE_EVENT", {}), client),
  ));
  expect(deliveries.map(row => row.result).sort()).toEqual(["duplicate", "ignored_unknown"]);
  await pool().query("INSERT INTO asaas_sandbox_events(event_id,event_type,result) VALUES('evt_legacy&123','NEW_FUTURE_EVENT','ignored_unknown')");
  expect((await processAsaasEvent(event("legacy&456", "NEW_FUTURE_EVENT", {}), client)).result).toBe("duplicate");
});

test("concurrent saves reuse one address and preserve a single default", async () => {
  const headers = { Origin: origin, Cookie: `${customerSessionCookie}=${account.token}` };
  const address = { label: "Casa", zip: "12500000", street: "Rua Sintética", number: "10", city: "Guaratinguetá", state: "SP", isDefault: true };
  const responses = await Promise.all([
    createAddressRoute(request("/api/auth/addresses", address, headers)),
    createAddressRoute(request("/api/auth/addresses", { ...address, label: "Principal" }, headers)),
  ]);
  expect(responses.map(r => r.status)).toEqual([201, 201]);
  const rows = await pool().query("SELECT is_default FROM customer_addresses WHERE account_id=$1 AND street=$2", [account.id, address.street]);
  expect(rows.rows).toEqual([{ is_default: true }]);
});

test("migration upgrades published 18ae2b5 schema and preserves existing inventory", async () => {
  const source=execFileSync("git",["show","18ae2b5:src/shared/server/migrate.ts"],{encoding:"utf8"});
  const baseline=[...source.matchAll(/id: "([^"]+)",\s+sql: `([\s\S]*?)`/g)].map(match=>match[2]);
  expect(baseline).toHaveLength(7);
  const tx=await pool().connect();
  try {
    await tx.query("BEGIN");await tx.query("CREATE SCHEMA sandbox_upgrade");await tx.query("SET LOCAL search_path TO sandbox_upgrade");
    for(const sql of baseline)await tx.query(sql);
    await tx.query("INSERT INTO products(id,sku,name,price_cents,active,created_at) VALUES('preserved','PRESERVED','Case sintético',100,true,now())");
    await tx.query("INSERT INTO inventory(product_id,quantity,reorder_point,updated_at) VALUES('preserved',3,1,now())");
    for (const migration of migrations.slice(7)) await tx.query(migration.sql);
    expect((await tx.query("SELECT quantity FROM inventory WHERE product_id='preserved'")).rows[0].quantity).toBe(3);
    expect((await tx.query("SELECT count(*)::int AS n FROM asaas_sandbox_attempts")).rows[0].n).toBe(0);
    expect((await tx.query("SELECT column_name FROM information_schema.columns WHERE table_schema='sandbox_upgrade' AND table_name='asaas_sandbox_attempts' AND column_name='last_error_code'")).rows).toHaveLength(1);
    expect((await tx.query("SELECT to_regclass('sandbox_upgrade.customer_addresses')::text AS t")).rows[0].t).toBe("customer_addresses");
  } finally {await tx.query("ROLLBACK");tx.release();}
});

test("HTTP creation and lookup return durable own order through session/origin wrappers", async () => {
  const original=globalThis.fetch;globalThis.fetch=mockFetch;
  try {
    const headers={Origin:origin,Cookie:`${customerSessionCookie}=${account.token}`};
    const response=await checkout(request("/api/checkout/asaas",input("http-created"),headers));
    expect(response.status).toBe(200);expect(response.headers.get("location")).toBeNull();expect(response.headers.get("cache-control")).toBe("no-store");
    const body=await response.json();expect(body.data.pix.payload).toContain("SYNTHETIC");
    const context={params:Promise.resolve({id:body.data.order.id})};
    expect((await lookup(request("/api/checkout/asaas/"+body.data.order.id,undefined,headers),context)).status).toBe(200);
    expect((await lookup(request("/api/checkout/asaas/"+body.data.order.id,undefined,{Cookie:headers.Cookie}),context)).status).toBe(403);
  } finally {globalThis.fetch=original;}
});

test("session/origin ownership and catalog guards run before provider charges", async () => {
  const headers = { Origin: origin, Cookie: `${customerSessionCookie}=${account.token}` };
  expect((await checkout(request("/api/checkout/asaas",input("no-origin")))).status).toBe(403);
  expect((await checkout(request("/api/checkout/asaas",input("no-session"),{ Origin: origin }))).status).toBe(401);
  expect((await checkout(request("/api/checkout/asaas",input("cross-origin"),{ ...headers, Origin: "https://attacker.test" }))).status).toBe(403);
  await expect(createSandboxPayment({ ...input("price-tamper"), totalCents: 1 },account.id,origin,client)).rejects.toMatchObject({ status: 422 });
  await expect(createSandboxPayment({ ...input("not-allowed"),items:[{productId:"other-product",quantity:1}] },account.id,origin,client)).rejects.toMatchObject({ status: 422 });
  const order = await create("ownership");
  await expect(sandboxPaymentView(order.order.id,other.id,client)).rejects.toMatchObject({ status: 404 });
  const response = await lookup(request(`/api/checkout/asaas/${order.order.id}`, undefined, { Origin: origin, Cookie: `${customerSessionCookie}=${other.token}` }), { params: Promise.resolve({id:order.order.id}) });
  expect(response.status).toBe(404);
});

test("concurrent idempotent creation sends one POST and reserves stock once, conflicting payload rejected", async () => {
  const before = await stock(); const posts = postCount;
  const values = await Promise.all(Array.from({length:6},() => create("concurrent")));
  expect(new Set(values.map(v => v.order.id)).size).toBe(1);
  expect(postCount - posts).toBe(1); expect(await stock()).toBe(before-1);
  expect(values.find(v => v.pix)?.pix?.payload).toContain("SYNTHETIC");
  await expect(createSandboxPayment(input("concurrent","pix",2),account.id,origin,client)).rejects.toMatchObject({code:"IDEMPOTENCY_CONFLICT"});
});

test("ambiguous POST accepted then lost is reconciled by reference without another POST", async () => {
  failure = "after"; const posts = postCount;
  const result = await create("accepted-lost");
  expect(result.attemptState).toBe("ready"); expect(result.order.providerReference).toMatch(/^pay_/);
  failure = "none"; const again = await create("accepted-lost");
  expect(again.order.id).toBe(result.order.id); expect(postCount-posts).toBe(1);
});

test("provider failure before acceptance stays uncertain and never blindly resends; QR retry is GET only", async () => {
  failure = "before"; const posts = postCount;
  const result = await create("before-failure"); expect(result.attemptState).toBe("uncertain");
  failure = "none"; await create("before-failure"); expect(postCount-posts).toBe(1);
  failure = "qr"; const qr = await create("qr-failure"); expect(qr.warning).toBe("ASAAS_QR_UNAVAILABLE");
  const qrPosts = postCount; failure = "none";
  expect((await sandboxPaymentView(qr.order.id,account.id,client)).pix).toBeDefined(); expect(postCount).toBe(qrPosts);
});

test("lost hosted checkout is recovered from authenticated unique reference without payment confirmation or POST", async () => {
  failure="after"; const posts=postCount; const result=await create("card-response-lost","card");
  expect(result.attemptState).toBe("uncertain");expect(result.order.checkoutUrl).toBeNull();
  const id=`checkout_${sequence}`;failure="none";
  await processAsaasEvent(event("checkout-recovery","CHECKOUT_CREATED",{id,externalReference:`th-sbx-${result.order.id}`}),client);
  const recovered=await sandboxPaymentView(result.order.id,account.id,client);
  expect(recovered.order.checkoutUrl).toContain(id);expect(recovered.order.status).toBe("pending_payment");expect(postCount-posts).toBe(1);
});

test("partial refunds and chargebacks enter review without double stock release", async () => {
  for (const kind of ["partial", "chargeback"]) {
    const result=await create(`review-${kind}`);const p=payments.get(result.order.providerReference!)!;const before=await stock();
    p.status="RECEIVED";
    if(kind==="partial")p.refunds=[{value:1,status:"DONE"}];else p.chargeback={status:"REQUESTED"};
    await processAsaasEvent(event(`review-${kind}`,kind==="partial"?"PAYMENT_PARTIALLY_REFUNDED":"PAYMENT_CHARGEBACK_REQUESTED",p),client);
    const view=await sandboxPaymentView(result.order.id,account.id,client);
    expect(view.attemptState).toBe("review");expect(view.order.status).toBe("pending_payment");expect(await stock()).toBe(before);
  }
});

test("provider confirmation commits stock once, duplicate/concurrent/out-of-order events do not regress", async () => {
  const result = await create("settlement"); const before = await stock();
  const p = payments.get(result.order.providerReference!)!; p.status = "RECEIVED";
  const e = event("settled", "PAYMENT_RECEIVED", p);
  const results = await Promise.all(Array.from({length:4},() => processAsaasEvent(e,client)));
  expect(results.filter(r => r.result === "duplicate")).toHaveLength(3);
  const paid = await getOrderDetail(result.order.id); expect(paid.status).toBe("paid"); expect(paid.stockStatus).toBe("committed"); expect(await stock()).toBe(before);
  p.status = "PENDING"; await processAsaasEvent(event("old-created","PAYMENT_CREATED",p),client);
  expect((await getOrderDetail(result.order.id)).status).toBe("paid");
  p.status = "REFUNDED"; await processAsaasEvent(event("refund","PAYMENT_REFUNDED",p),client);
  expect(await stock()).toBe(before+1); expect((await getOrderDetail(result.order.id)).status).toBe("refunded");
  await processAsaasEvent(event("refund-another","PAYMENT_REFUNDED",p),client); expect(await stock()).toBe(before+1);
  p.status = "RECEIVED"; await processAsaasEvent(event("old-paid","PAYMENT_RECEIVED",p),client);
  expect((await getOrderDetail(result.order.id)).status).toBe("refunded"); expect(await stock()).toBe(before+1);
});

test("value/currency/reference divergence quarantines without changing order or stock; unrelated IDs ignored", async () => {
  for (const field of ["value","currency","externalReference","billingType"]) {
    const result = await create(`divergent-${field}`); const before = await stock();
    const p = payments.get(result.order.providerReference!)!; p.status = "RECEIVED";
    p[field] = field === "value" ? 1 : field === "currency" ? "USD" : "unrelated";
    expect((await processAsaasEvent(event(`divergence-${field}`,"PAYMENT_RECEIVED",p),client)).result).toBe("ASAAS_DIVERGENCE");
    expect((await getOrderDetail(result.order.id)).status).toBe("pending_payment"); expect(await stock()).toBe(before);
  }
  expect((await processAsaasEvent(event("foreign","PAYMENT_RECEIVED",{id:"pay_foreign",externalReference:"somebody-else"}),client)).result).toBe("ignored_unknown");
});

test("transient verification failure rolls back event so retry can settle; HTTP success has no redirect", async () => {
  const result = await create("retry-webhook"); const p = payments.get(result.order.providerReference!)!; p.status = "CONFIRMED";
  const e = event("retry-event","PAYMENT_CONFIRMED",p);
  const original = globalThis.fetch; globalThis.fetch = mockFetch;
  try {
    failure = "get"; expect((await webhook(request("/api/webhooks/asaas",e,{"asaas-access-token":token}))).status).toBe(502);
    expect((await pool().query("SELECT event_id FROM asaas_sandbox_events WHERE event_id=$1",[e.id])).rows).toHaveLength(0);
    failure = "none"; const response = await webhook(request("/api/webhooks/asaas",e,{"asaas-access-token":token}));
    expect(response.status).toBe(200); expect(response.headers.get("location")).toBeNull(); expect((await getOrderDetail(result.order.id)).status).toBe("paid");
  } finally { globalThis.fetch = original; }
});

test("hosted card uses fixed Sandbox host; cancellation, late payment, refund use transactional stock", async () => {
  const result = await create("card-late","card"); const id = result.order.providerReference!; const before = await stock();
  expect(new URL(result.order.checkoutUrl!).origin).toBe("https://sandbox.asaas.com");
  const body = JSON.parse(String(requests.find(r => r.url.endsWith("/checkouts"))?.init?.body));
  expect(body.billingTypes).toEqual(["CREDIT_CARD"]); expect(body.chargeTypes).toEqual(["DETACHED"]); expect(body.creditCard).toBeUndefined();
  await processAsaasEvent(event("card-expired","CHECKOUT_EXPIRED",{id}),client);
  expect((await getOrderDetail(result.order.id)).status).toBe("expired"); expect(await stock()).toBe(before+1);
  // The GET-verified checkoutSession is the reference when not inherited by the payment.
  payments.set("pay_card_late",{id:"pay_card_late",checkoutSession:id,value:49.9,status:"CONFIRMED",billingType:"CREDIT_CARD"});
  await processAsaasEvent(event("card-paid","CHECKOUT_PAID",{id}),client);
  expect((await getOrderDetail(result.order.id)).status).toBe("paid"); expect(await stock()).toBe(before);
  await processAsaasEvent(event("late-cancel","CHECKOUT_CANCELED",{id}),client); expect(await stock()).toBe(before);
  payments.get("pay_card_late")!.status="REFUNDED";
  await processAsaasEvent(event("card-refund","PAYMENT_REFUNDED",payments.get("pay_card_late")!),client);
  expect(await stock()).toBe(before+1);
});

test("late payment with insufficient inventory is quarantined atomically and can be reconciled later", async () => {
  const result = await create("card-no-stock","card"); const id = result.order.providerReference!;
  await processAsaasEvent(event("no-stock-cancel","CHECKOUT_CANCELED",{id}),client);
  const before = await stock(); await pool().query("UPDATE inventory SET quantity=0 WHERE product_id='sandbox-accessory'");
  payments.set("pay_no_stock",{id:"pay_no_stock",checkoutSession:id,externalReference:`th-sbx-${result.order.id}`,value:49.9,status:"RECEIVED",billingType:"CREDIT_CARD"});
  expect((await processAsaasEvent(event("no-stock-paid","CHECKOUT_PAID",{id}),client)).result).toBe("LATE_PAYMENT_STOCK_REVIEW");
  expect((await getOrderDetail(result.order.id)).status).toBe("canceled"); expect(await stock()).toBe(0);
  await pool().query("UPDATE inventory SET quantity=$1 WHERE product_id='sandbox-accessory'",[before]);
  expect((await sandboxPaymentView(result.order.id,account.id,client)).order.status).toBe("paid"); expect(await stock()).toBe(before-1);
});

test("demo orders and expiry sweep remain isolated, manual Asaas transitions forbidden, dashboard separate", async () => {
  const demo = await createOrder({...input("demo-safe"),channel:"site"},{actorType:"admin"});
  const sandbox = await create("not-demo");
  await pool().query("UPDATE orders SET expires_at=now()-interval '1 day' WHERE id=ANY($1::text[])",[[demo.id,sandbox.order.id]]);
  await expireOverdueOrders(); expect((await getOrderDetail(demo.id)).status).toBe("expired"); expect((await getOrderDetail(sandbox.order.id)).status).toBe("pending_payment");
  await expect(transitionOrderStatus(sandbox.order.id,{status:"paid"},{actorType:"admin"})).rejects.toMatchObject({code:"PROVIDER_MANAGED"});
  const before = await getOrderDetail(demo.id);
  await processAsaasEvent(event("demo-attack","PAYMENT_RECEIVED",{id:demo.providerReference,externalReference:demo.id}),client);
  expect(await getOrderDetail(demo.id)).toEqual(before);
  const dashboard = await sandboxDashboard(); expect(dashboard.environment).toBe("sandbox"); expect(dashboard.attempts.some(r => r.id===demo.id)).toBe(false);
});

test("only explicit Sandbox preview branch is permitted and production enables auth without public sandbox", () => {
  const saved = {...process.env};
  try {
    process.env.VERCEL="1";process.env.VERCEL_ENV="preview";process.env.PREVIEW_BACKEND_ENABLED="1";process.env.APP_ORIGIN="https://sandbox.example.test";
    process.env.VERCEL_GIT_COMMIT_REF="main";expect(sandboxEnabled()).toBe(false);
    process.env.VERCEL_GIT_COMMIT_REF="homologacao/funcional-e2e";expect(sandboxEnabled()).toBe(false);
    process.env.VERCEL_GIT_COMMIT_REF="sandbox/asaas-preview";expect(sandboxEnabled()).toBe(true);
    process.env.VERCEL_ENV="production";process.env.APP_BACKEND_ENABLED="1";process.env.APP_ORIGIN="https://tobaccohemp.vercel.app";
    expect(sandboxEnabled()).toBe(false);
    expect(customerAuthEnabled()).toBe(true);
    expect(adminSandboxEnabled()).toBe(false);

    // Same DB or pooler-vs-direct alias must NEVER pass isolation
    process.env.DATABASE_URL = "postgresql://u:p@ep-abc-pooler.sa-east-1.aws.neon.tech/neondb?sslmode=require";
    process.env.ASAAS_SANDBOX_DATABASE_URL = "postgresql://u:p@ep-abc.sa-east-1.aws.neon.tech/neondb";
    expect(hasIsolatedSandboxDatabase()).toBe(false);
    process.env.ADMIN_ENABLED = "1";
    process.env.ASAAS_SANDBOX_ADMIN_ONLY = "1";
    expect(adminSandboxEnabled()).toBe(false);
    expect(sandboxEnabled()).toBe(false);

    // Distinct isolated DB unlocks admin-only Sandbox in production while public checkout remains disabled
    process.env.ASAAS_SANDBOX_DATABASE_URL = "postgresql://u:p@ep-abc-pooler.sa-east-1.aws.neon.tech/th_asaas_isolated";
    expect(hasIsolatedSandboxDatabase()).toBe(true);
    expect(adminSandboxEnabled()).toBe(true);
    expect(sandboxEnabled()).toBe(false);
  } finally { process.env = saved; }
});

test("admin callback path and external actor shadow creation isolate Sandbox runs cleanly", async () => {
  const externalAccountId = "external-prod-account-001";
  const created = await createSandboxPayment(
    input("admin-callback", "card"),
    externalAccountId,
    origin,
    client,
    { callbackPath: "/admin/teste-pagamento", requireAdminMode: true },
  );
  expect(created.order.customerAccountId).toBe(externalAccountId);
  expect(created.order.checkoutUrl).toContain("https://sandbox.asaas.com/checkoutSession/show?id=");
  const checkoutReq = requests.findLast((r) => r.url.endsWith("/checkouts"));
  const sentBody = JSON.parse(String(checkoutReq?.init?.body));
  expect(sentBody.callback.successUrl).toBe(`${origin}/admin/teste-pagamento?asaasOrder=${encodeURIComponent(created.order.id)}`);
  const dash = await sandboxDashboard();
  expect(Array.isArray(dash.products)).toBe(true);
  expect(dash.products.some((p) => p.id === "sandbox-accessory")).toBe(true);
});

test("PAYMENT_OVERDUE expires Pix order and releases stock once; late payment reacquires", async () => {
  const result = await create("pix-overdue");
  const before = await stock();
  const p = payments.get(result.order.providerReference!)!;
  p.status = "OVERDUE";
  await processAsaasEvent(event("pix-overdue-1", "PAYMENT_OVERDUE", p), client);
  expect((await getOrderDetail(result.order.id)).status).toBe("expired");
  expect(await stock()).toBe(before + 1);
  await processAsaasEvent(event("pix-overdue-2", "PAYMENT_OVERDUE", p), client);
  expect(await stock()).toBe(before + 1);
  p.status = "RECEIVED";
  await processAsaasEvent(event("pix-late-paid", "PAYMENT_RECEIVED", p), client);
  expect((await getOrderDetail(result.order.id)).status).toBe("paid");
  expect(await stock()).toBe(before);
});

test("adminCancelSandboxAttempt releases uncertain stock when unpaid and blocks settled payments", async () => {
  failure = "before";
  const uncertain = await create("cancel-uncertain");
  const afterReserve = await stock();
  expect(uncertain.attemptState).toBe("uncertain");
  failure = "none";
  const canceled = await adminCancelSandboxAttempt(uncertain.order.id, "admin-test", "Limpeza de tentativa", client);
  expect(canceled.order.status).toBe("canceled");
  expect(canceled.order.stockStatus).toBe("released");
  expect(await stock()).toBe(afterReserve + 1);

  const paidAttempt = await create("cancel-settled-guard");
  const p = payments.get(paidAttempt.order.providerReference!)!;
  p.status = "RECEIVED";
  await expect(adminCancelSandboxAttempt(paidAttempt.order.id, "admin-test", undefined, client)).rejects.toMatchObject({
    status: 409,
    code: "PAYMENT_ALREADY_CONFIRMED",
  });
  await processAsaasEvent(event("settled-before-cancel", "PAYMENT_RECEIVED", p), client);
  await expect(adminCancelSandboxAttempt(paidAttempt.order.id, "admin-test", undefined, client)).rejects.toMatchObject({
    status: 409,
    code: "CANNOT_CANCEL_SETTLED",
  });
});

test("closes provider Pix and card resources before releasing stock", async () => {
  for (const method of ["pix", "card"] as const) {
    const pending = await create(`provider-cancel-${method}`, method);
    const reserved = await stock();
    const response = await adminCancelSandboxAttempt(pending.order.id, "admin-test", undefined, client);
    expect(response.order.status).toBe("canceled");
    expect(await stock()).toBe(reserved + 1);
    const ref = pending.order.providerReference;
    expect(requests.some(({ url, init }) => method === "pix"
      ? init?.method === "DELETE" && url.endsWith(`/payments/${ref}`)
      : init?.method === "POST" && url.endsWith(`/checkouts/${ref}/cancel`))).toBe(true);
  }
});

test("releases an elapsed card reservation when the provider has no payment and the webhook was missed", async () => {
  const pending = await create("card-expiration-fallback", "card");
  const reserved = await stock();
  await pool().query("UPDATE asaas_sandbox_attempts SET updated_at=now()-interval '33 minutes' WHERE order_id=$1", [pending.order.id]);
  const view = await sandboxPaymentView(pending.order.id, account.id, client);
  expect(view.order.status).toBe("expired");
  expect(await stock()).toBe(reserved + 1);
});

test("checks explicit variants against the isolated product and defaults legacy cart lines", async () => {
  await pool().query("UPDATE products SET variants=ARRAY['Preto'] WHERE id='sandbox-accessory'");
  try {
    const payload = input("variant-unavailable");
    await expect(createSandboxPayment({ ...payload, items: [{ ...payload.items[0], variant: "Vermelho" }] }, account.id, origin, client))
      .rejects.toMatchObject({ code: "INVALID_VARIANT" });
    expect((await create("legacy-cart-no-variant")).order.items[0].variant).toBe("Preto");
  } finally {
    await pool().query("UPDATE products SET variants=ARRAY[]::text[] WHERE id='sandbox-accessory'");
  }
});

test("sanitized provider diagnostics persist without leaking bodies and clear on reconcile; empty card externalReference reconciles", async () => {
  failure = "qr400";
  const qrErr = await create("qr-400-diag");
  expect(qrErr.warning).toBe("ASAAS_QR_UNAVAILABLE");
  expect(qrErr.diagnostic).toEqual({ code: "invalid_action", httpStatus: 400 });
  const dbRow = (await pool().query("SELECT last_error_code, last_error_status FROM asaas_sandbox_attempts WHERE order_id=$1", [qrErr.order.id])).rows[0];
  expect(dbRow).toEqual({ last_error_code: "invalid_action", last_error_status: 400 });
  expect(JSON.stringify(qrErr)).not.toContain("SECRET_SHOULD_NOT_LEAK");

  failure = "none";
  const recovered = await sandboxPaymentView(qrErr.order.id, account.id, client);
  expect(recovered.pix).toBeDefined();
  expect(recovered.diagnostic).toBeUndefined();
  const clearedRow = (await pool().query("SELECT last_error_code, last_error_status FROM asaas_sandbox_attempts WHERE order_id=$1", [qrErr.order.id])).rows[0];
  expect(clearedRow).toEqual({ last_error_code: null, last_error_status: null });

  const card = await create("card-empty-extref", "card");
  const checkoutId = card.order.providerReference!;
  payments.set("pay_empty_extref", { id: "pay_empty_extref", checkoutSession: checkoutId, externalReference: "", value: 49.9, status: "CONFIRMED", billingType: "CREDIT_CARD" });
  await processAsaasEvent(event("card-empty-ref", "CHECKOUT_PAID", { id: checkoutId }), client);
  expect((await getOrderDetail(card.order.id)).status).toBe("paid");
});

test("customer order history endpoint isolates accounts and admin demo history excludes Asaas orders", async () => {
  expect((await customerOrdersRoute(request("/api/auth/orders"))).status).toBe(401);
  const resA = await customerOrdersRoute(request("/api/auth/orders", undefined, { Cookie: `${customerSessionCookie}=${account.token}` }));
  expect(resA.status).toBe(200);
  const ordersA = (await resA.json()).data as Array<{ id: string; items: unknown[]; history: unknown[] }>;
  expect(ordersA.length).toBeGreaterThan(0);
  expect(ordersA[0].items.length).toBeGreaterThan(0);
  expect(ordersA[0].history.length).toBeGreaterThan(0);

  const resB = await customerOrdersRoute(request("/api/auth/orders", undefined, { Cookie: `${customerSessionCookie}=${other.token}` }));
  expect(resB.status).toBe(200);
  expect((await resB.json()).data).toEqual([]);
  const customerListDirect = await listCustomerOrders(other.id);
  expect(customerListDirect).toEqual([]);

  const adminDemoHistory = await listOrderHistory(50, "demo");
  expect(adminDemoHistory.some(entry => ordersA.some(o => o.id === entry.orderId))).toBe(false);
  const adminCommercialHistory = await listOrderHistory(50, "commercial");
  expect(adminCommercialHistory.some(entry => ordersA.some(o => o.id === entry.orderId))).toBe(false);
});

test("production authorizes explicit customer ID allowlist without hardcoded orders and preserves the admin path", async () => {
  const saved = { ...process.env };
  let adminToken = "";
  try {
    process.env.ADMIN_EMAIL = "admin-sandbox-config@example.test";
    process.env.ADMIN_PASSWORD = "SyntheticAdminPassword123!";
    await bootstrapAdminAccount();
    const authResult = await authenticate({
      email: process.env.ADMIN_EMAIL,
      password: process.env.ADMIN_PASSWORD,
    });
    adminToken = authResult.token;

    process.env.VERCEL = "1";
    process.env.VERCEL_ENV = "production";
    process.env.APP_BACKEND_ENABLED = "1";
    process.env.APP_ORIGIN = "https://tobaccohemp.vercel.app";
    process.env.ADMIN_ENABLED = "1";
    process.env.ASAAS_SANDBOX_ADMIN_ONLY = "1";
    process.env.ASAAS_SANDBOX_ALLOWED_CUSTOMER_IDS = "";
    process.env.ASAAS_SANDBOX_DATABASE_URL = process.env.ASAAS_TEST_ISOLATED_DATABASE_URL;
    await ensureSandboxSchema();
    const db = sandboxPool();
    await db.query("INSERT INTO products(id,sku,name,category_slug,price_cents,active,created_at,tags) VALUES('sandbox-accessory','SYNTHETIC-CASE','Case sintético','cases',3990,true,now(),ARRAY['synthetic'])");
    await db.query("INSERT INTO inventory(product_id,quantity,reorder_point,updated_at) VALUES('sandbox-accessory',10,1,now())");

    const anonRes = await asaasConfigRoute(request("/api/checkout/asaas/config"));
    expect(anonRes.status).toBe(200);
    expect(anonRes.headers.get("cache-control")).toBe("no-store");
    expect(anonRes.headers.get("vary")).toBe("Cookie");
    expect(await anonRes.json()).toEqual({ data: { enabled: false, mode: "disabled" } });

    const customerOnlyRes = await asaasConfigRoute(
      request("/api/checkout/asaas/config", undefined, { Cookie: `${customerSessionCookie}=${account.token}` }),
    );
    expect(await customerOnlyRes.json()).toEqual({ data: { enabled: false, mode: "disabled" } });

    const invalidAdminRes = await asaasConfigRoute(
      request("/api/checkout/asaas/config", undefined, { Cookie: `${sessionCookie}=invalid-admin-token` }),
    );
    expect(await invalidAdminRes.json()).toEqual({ data: { enabled: false, mode: "disabled" } });

    const adminRes = await asaasConfigRoute(
      request("/api/checkout/asaas/config", undefined, { Cookie: `${sessionCookie}=${adminToken}` }),
    );
    expect(adminRes.status).toBe(200);
    expect(adminRes.headers.get("cache-control")).toBe("no-store");
    expect(adminRes.headers.get("vary")).toBe("Cookie");
    expect(await adminRes.json()).toEqual({ data: { enabled: true, mode: "admin_sandbox" } });

    // Explicit customer ID allowlist grants customer_sandbox without admin session; other accounts stay blocked.
    process.env.ASAAS_SANDBOX_ALLOWED_CUSTOMER_IDS = account.id;
    const seed = await createSandboxPayment(input("authorized-proof", "card"), account.id, process.env.APP_ORIGIN, client);
    const payment = {
      id: "pay_authorized_proof", externalReference: `th-sbx-${seed.order.id}`,
      checkoutSession: seed.order.providerReference, billingType: "CREDIT_CARD", value: 39.90, status: "CONFIRMED",
    };
    payments.set(payment.id, payment);
    await processAsaasEvent(event("authorized-proof-paid", "PAYMENT_CONFIRMED", payment), client);
    const customerHeaders = { Origin: process.env.APP_ORIGIN, Cookie: `${customerSessionCookie}=${account.token}` };
    const otherHeaders = { ...customerHeaders, Cookie: `${customerSessionCookie}=${other.token}` };
    const authorized = await asaasConfigRoute(request("/api/checkout/asaas/config", undefined, customerHeaders));
    expect(await authorized.json()).toEqual({ data: { enabled: true, mode: "customer_sandbox" } });
    const unauthorizedConfig = await asaasConfigRoute(request("/api/checkout/asaas/config", undefined, otherHeaders));
    expect(await unauthorizedConfig.json()).toEqual({ data: { enabled: false, mode: "disabled" } });
    expect((await checkout(request("/api/checkout/asaas", input("not-authorized"), otherHeaders))).status).toBe(403);

    // Preview environment also enforces explicit server-side customer ID allowlist (fail-closed) while allowing admin.
    process.env.VERCEL = "1";
    process.env.VERCEL_ENV = "preview";
    process.env.VERCEL_GIT_COMMIT_REF = "sandbox/asaas-preview";
    process.env.PREVIEW_BACKEND_ENABLED = "1";
    process.env.APP_ORIGIN = "https://sandbox-preview.example.test";
    process.env.ASAAS_SANDBOX_ALLOWED_CUSTOMER_IDS = "";
    expect(await (await asaasConfigRoute(request("/api/checkout/asaas/config", undefined, { Cookie: `${customerSessionCookie}=${account.token}` }))).json())
      .toEqual({ data: { enabled: false, mode: "disabled" } });
    expect((await checkout(request("/api/checkout/asaas", input("preview-not-allowed"), { Origin: process.env.APP_ORIGIN, Cookie: `${customerSessionCookie}=${account.token}` }))).status).toBe(403);
    expect(await (await asaasConfigRoute(request("/api/checkout/asaas/config", undefined, { Cookie: `${sessionCookie}=${adminToken}` }))).json())
      .toEqual({ data: { enabled: true, mode: "admin_sandbox" } });
    process.env.ASAAS_SANDBOX_ALLOWED_CUSTOMER_IDS = account.id;
    expect(await (await asaasConfigRoute(request("/api/checkout/asaas/config", undefined, { Cookie: `${customerSessionCookie}=${account.token}` }))).json())
      .toEqual({ data: { enabled: true, mode: "preview_sandbox" } });
    expect(await (await asaasConfigRoute(request("/api/checkout/asaas/config", undefined, { Cookie: `${customerSessionCookie}=${other.token}` }))).json())
      .toEqual({ data: { enabled: false, mode: "disabled" } });
    expect((await checkout(request("/api/checkout/asaas", input("preview-other-denied"), { Origin: process.env.APP_ORIGIN, Cookie: `${customerSessionCookie}=${other.token}` }))).status).toBe(403);
    // Restore production env for remaining assertions in this test.
    process.env.VERCEL_ENV = "production";
    process.env.APP_ORIGIN = "https://tobaccohemp.vercel.app";
    delete process.env.PREVIEW_BACKEND_ENABLED;
    delete process.env.VERCEL_GIT_COMMIT_REF;

    const commercialBefore = await operationsDashboard(new URLSearchParams());
    const originalFetch = globalThis.fetch;
    globalThis.fetch = mockFetch;
    try {
      const delivery = { zip: "12500000", street: "Rua Sintética", number: "10", city: "Guaratinguetá", state: "SP" };
      const created = await checkout(request("/api/checkout/asaas", { ...input("authorized-customer-test", "card"), delivery }, customerHeaders));
      expect(created.status).toBe(200);
      const { data } = await created.json();
      expect(data.checkoutDetails.delivery).toMatchObject(delivery);
      expect(data.checkoutDetails.contact).toBeUndefined();
      expect(data.order.history).toBeUndefined();
      const submitted = JSON.parse(String(requests.findLast(r => r.url.endsWith("/checkouts"))?.init?.body));
      expect(submitted.customer).toBe("cus_synthetic");
      expect(submitted).not.toHaveProperty("customerData");
      expect(submitted.callback.successUrl).toBe(`${process.env.APP_ORIGIN}/pedido-confirmado?asaasOrder=${data.order.id}`);
      const persisted = await getOrderDetail(data.order.id, db);
      expect(persisted.history[0].metadata?.stockMovements).toEqual([{ productId: "sandbox-accessory", before: 9, after: 8 }]);
      const history = await customerOrdersRoute(request("/api/auth/orders", undefined, customerHeaders));
      expect((await history.json()).data).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: seed.order.id, status: "paid", detailPath: `/pedido-confirmado?asaasOrder=${seed.order.id}` }),
      ]));
    } finally {
      globalThis.fetch = originalFetch;
    }
    const sandbox = await operationsDashboard(new URLSearchParams("period=7&interval=week"), db, ["sandbox-accessory"]);
    expect(sandbox.confirmedCents).toBe(3990);
    expect(sandbox.averagePaidCents).toBe(3990);
    expect(sandbox.units).toBe(8);
    expect(sandbox.recent).toHaveLength(2);
    expect(sandbox.bestSellers).toEqual([{ label: "Case sintético", value: 1 }]);
    expect(await operationsDashboard(new URLSearchParams())).toEqual(commercialBefore);
  } finally {
    process.env = saved;
  }

  const original = globalThis.fetch;
  globalThis.fetch = mockFetch;
  try {
    const adminHeaders = {
      Origin: origin,
      Cookie: `${sessionCookie}=${adminToken}; ${customerSessionCookie}=${account.token}`,
    };
    const badCallback = await adminCheckoutRoute(
      request("/api/admin/asaas/checkout", { ...input("bad-callback", "card"), callbackPath: "https://evil.test" }, adminHeaders),
    );
    expect(badCallback.status).toBe(422);

    const otherPathCallback = await adminCheckoutRoute(
      request("/api/admin/asaas/checkout", { ...input("other-path", "card"), callbackPath: "/conta/pedidos" }, adminHeaders),
    );
    expect(otherPathCallback.status).toBe(422);

    const okRes = await adminCheckoutRoute(
      request("/api/admin/asaas/checkout", { ...input("storefront-callback", "card"), callbackPath: "/checkout" }, adminHeaders),
    );
    expect(okRes.status).toBe(200);
    const created = (await okRes.json()).data as { order: { id: string; customerAccountId: string } };
    expect(created.order.customerAccountId).toBe(account.id);
    const checkoutReq = requests.findLast((r) => r.url.endsWith("/checkouts"));
    const sentBody = JSON.parse(String(checkoutReq?.init?.body));
    expect(sentBody.callback.successUrl).toBe(`${origin}/checkout?asaasOrder=${encodeURIComponent(created.order.id)}`);
  } finally {
    globalThis.fetch = original;
  }
});

test("configurable shipping rules calculate server-side rates without fabricating defaults", () => {
  expect(quoteShipping({ subtotalCents: 5000, state: "SP" }, {})).toMatchObject({
    configured: false,
    options: [],
    selected: null,
  });

  const configuredEnv = {
    SHIPPING_FLAT_RATE_CENTS: "2500",
    SHIPPING_RATES_BY_STATE: JSON.stringify({ SP: 1490, RJ: 1990 }),
    SHIPPING_FREE_ABOVE_CENTS: "15000",
    SHIPPING_PICKUP_ENABLED: "1",
    SHIPPING_PICKUP_LABEL: "Retirada na loja",
    SHIPPING_ESTIMATED_DAYS: "2 a 4 dias úteis",
  };
  const spQuote = quoteShipping({ subtotalCents: 5000, state: "SP", method: "delivery" }, configuredEnv);
  expect(spQuote.configured).toBe(true);
  expect(spQuote.selected?.costCents).toBe(1490);
  expect(spQuote.options).toHaveLength(2);

  const freeQuote = quoteShipping({ subtotalCents: 15000, state: "SP", method: "delivery" }, configuredEnv);
  expect(freeQuote.selected?.costCents).toBe(0);

  const pickupQuote = quoteShipping({ subtotalCents: 5000, state: "SP", method: "pickup" }, configuredEnv);
  expect(pickupQuote.selected?.method).toBe("pickup");
  expect(pickupQuote.selected?.costCents).toBe(0);
});

test("transactional password mail validates Resend/Postmark/Mailpit config and rejects unconfigured production", async () => {
  const saved = { ...process.env };
  try {
    process.env.VERCEL = "1";
    process.env.VERCEL_ENV = "production";
    process.env.APP_BACKEND_ENABLED = "1";
    process.env.APP_ORIGIN = "https://loja.tobaccohemp.com.br";
    delete process.env.MAIL_PROVIDER;
    delete process.env.MAILPIT_URL;
    expect(() => resolvePasswordMailConfig()).toThrow(/não está configurada/);

    // Resend rejects example.test sender in production
    process.env.MAIL_PROVIDER = "resend";
    process.env.RESEND_API_KEY = "re_synthetic_key_for_unit_test";
    process.env.MAIL_FROM = "no-reply@example.test";
    expect(() => resolvePasswordMailConfig()).toThrow(/não está configurada/);

    // Valid Resend configuration delivers via canonical APP_ORIGIN
    process.env.MAIL_FROM = "Tobacco Hemp <contato@tobaccohemp.com.br>";
    const sent: Array<{ url: string; body: Record<string, unknown> }> = [];
    const transport: typeof fetch = async (url, init) => {
      sent.push({ url: String(url), body: JSON.parse(String(init?.body)) });
      return Response.json({ id: "mail_1" });
    };
    await deliverPasswordReset("cliente@example.org", "tok-123", transport);
    expect(sent[0].url).toBe("https://api.resend.com/emails");
    expect(String(sent[0].body.text)).toContain("https://loja.tobaccohemp.com.br/conta/redefinir-senha?token=tok-123");
    expect(String(sent[0].body.subject)).not.toContain("sandbox");

    // Valid Postmark configuration
    process.env.MAIL_PROVIDER = "postmark";
    process.env.POSTMARK_SERVER_TOKEN = "pm_synthetic_token_for_unit_test";
    await deliverPasswordReset("cliente@example.org", "tok-456", transport);
    expect(sent[1].url).toBe("https://api.postmarkapp.com/email");
    expect(String(sent[1].body.TextBody)).toContain("tok-456");
  } finally {
    process.env = saved;
  }
});

test("distributed PostgreSQL rate limit throttles repeated failed customer logins and password resets", async () => {
  const email = "ratelimit-test@example.test";
  await signUpCustomer({ name: "Rate Limit", email, phone: "11988880000", password: "ValidPassword123" });
  for (let i = 0; i < 5; i++) {
    await expect(signInCustomer({ email, password: "wrong-password" })).rejects.toMatchObject({ status: 401 });
  }
  await expect(signInCustomer({ email, password: "ValidPassword123" })).rejects.toMatchObject({
    status: 429,
    code: "RATE_LIMIT",
  });
  for (let i = 0; i < 5; i++) {
    await requestCustomerPasswordReset({ email });
  }
  await expect(requestCustomerPasswordReset({ email })).rejects.toMatchObject({
    status: 429,
    code: "RATE_LIMIT",
  });
});

test("reversible demo catalog cleanup removes only confirmed demo SKUs, preserves orders/real items and restores cleanly", async () => {
  const tx = await pool().connect();
  try {
    await tx.query("BEGIN");
    await tx.query("CREATE SCHEMA cleanup_test");
    await tx.query("SET LOCAL search_path TO cleanup_test");
    for (const migration of migrations) {
      await tx.query(migration.sql);
    }
    await seedCatalog(tx, LOW_STOCK_AT);

    // Add a real category & real product with R2-style URL + an order referencing demo case-01.
    await tx.query(
      "INSERT INTO categories (slug, name, description, image, created_at) VALUES ('linha-oficial', 'Linha Oficial', 'Categoria real', '', now())",
    );
    await tx.query(
      `INSERT INTO products (id, slug, sku, name, description, brand, category_slug, price_cents, active, created_at, updated_at)
       VALUES ('real-prod-1', 'estojo-oficial', 'OFICIAL-001', 'Estojo Oficial Real', 'Produto real', 'Tobacco Hemp', 'linha-oficial', 12990, true, now(), now())`,
    );
    await tx.query("INSERT INTO inventory (product_id, quantity, reorder_point, updated_at) VALUES ('real-prod-1', 15, 2, now())");
    await tx.query(
      "INSERT INTO product_images (id, product_id, url, alt, position, created_at) VALUES ('real-img-1', 'real-prod-1', 'https://pub-real.r2.dev/products/real-prod-1/photo.png', 'Foto real', 0, now())",
    );
    await tx.query(
      `INSERT INTO orders (id, order_number, status, channel, payment_provider, payment_method, subtotal_cents, total_cents, is_demo, eligibility_status, created_at, updated_at)
       VALUES ('ord-keep-1', 'TH-KEEP0001', 'paid', 'site', 'asaas', 'pix', 4990, 4990, false, 'eligible_demo', now(), now())`,
    );
    await tx.query(
      `INSERT INTO order_items (id, order_id, product_id, sku, product_name, category_slug, variant, quantity, unit_price_cents, line_total_cents, eligible)
       VALUES ('oi-keep-1', 'ord-keep-1', 'case-01', 'CASE-COMPACT-PRETO', 'Case Compact Preto', 'cases', 'Preto', 1, 4990, 4990, true)`,
    );

    const plan = await analyzeDemoCatalog(tx);
    expect(plan.toArchiveProducts.map((e) => e.product.id)).toEqual(["case-01"]);
    expect(plan.toDeleteProducts).toHaveLength(9);
    expect(plan.toDeleteCategories.map((c) => c.slug).sort()).toEqual(["bandejas", "kits", "organizadores", "shoulder-bags"]);
    expect(plan.toStripCategoryImages.map((c) => c.slug)).toEqual(["cases"]);

    // Execute cleanup inside savepoint (applyDemoCleanup runs BEGIN/COMMIT, so test via its inner SQL or separate non-tx connection).
    await tx.query("ROLLBACK");
  } finally {
    tx.release();
  }

  // Exercise full applyDemoCleanup + restoreDemoCleanup transactionally on isolated disposable DB.
  const isolated = sandboxPool();
  await ensureSandboxSchema();
  await seedCatalog(isolated, LOW_STOCK_AT);
  const client = await isolated.connect();
  try {
    await client.query(
      "INSERT INTO categories (slug, name, description, image, created_at) VALUES ('linha-oficial', 'Linha Oficial', 'Categoria real', '', now()) ON CONFLICT DO NOTHING",
    );
    await client.query(
      `INSERT INTO products (id, slug, sku, name, description, brand, category_slug, price_cents, active, created_at, updated_at)
       VALUES ('real-prod-1', 'estojo-oficial', 'OFICIAL-001', 'Estojo Oficial Real', 'Produto real', 'Tobacco Hemp', 'linha-oficial', 12990, true, now(), now())
       ON CONFLICT (id) DO NOTHING`,
    );
    await client.query(
      "INSERT INTO inventory (product_id, quantity, reorder_point, updated_at) VALUES ('real-prod-1', 15, 2, now()) ON CONFLICT DO NOTHING",
    );
    await client.query(
      "INSERT INTO product_images (id, product_id, url, alt, position, created_at) VALUES ('real-img-1', 'real-prod-1', 'https://pub-real.r2.dev/products/real-prod-1/photo.png', 'Foto real', 0, now()) ON CONFLICT DO NOTHING",
    );
    await client.query(
      `INSERT INTO orders (id, order_number, status, channel, payment_provider, payment_method, subtotal_cents, total_cents, is_demo, eligibility_status, created_at, updated_at)
       VALUES ('ord-keep-2', 'TH-KEEP0002', 'paid', 'site', 'asaas', 'pix', 4990, 4990, false, 'eligible_demo', now(), now())
       ON CONFLICT (id) DO NOTHING`,
    );
    await client.query(
      `INSERT INTO order_items (id, order_id, product_id, sku, product_name, category_slug, variant, quantity, unit_price_cents, line_total_cents, eligible)
       VALUES ('oi-keep-2', 'ord-keep-2', 'case-01', 'CASE-COMPACT-PRETO', 'Case Compact Preto', 'cases', 'Preto', 1, 4990, 4990, true)
       ON CONFLICT (id) DO NOTHING`,
    );

    const applied = await applyDemoCleanup(client, null);
    expect(applied.deletedProducts).toBe(9);
    expect(applied.archivedProducts).toBe(1);
    expect(applied.deletedCategories).toBe(4);
    expect(applied.strippedCategoryImages).toBe(1);

    // Real product, real category and existing order are 100% preserved; 0 illustrative images remain.
    const activeDemo = await client.query(
      "SELECT count(*)::int AS n FROM products WHERE id = ANY($1::text[]) AND active = true AND archived_at IS NULL",
      [["case-01", "case-02", "bag-01", "bag-02", "tray-01", "tray-02", "org-01", "org-02", "kit-01", "kit-02"]],
    );
    expect(Number(activeDemo.rows[0].n)).toBe(0);
    const demoImgs = await client.query("SELECT count(*)::int AS n FROM product_images WHERE url LIKE '/products/%.webp'");
    expect(Number(demoImgs.rows[0].n)).toBe(0);
    const realProd = await client.query("SELECT name FROM products WHERE id = 'real-prod-1' AND active = true AND archived_at IS NULL");
    expect(realProd.rows).toHaveLength(1);
    const keptOrder = await client.query("SELECT order_number FROM orders WHERE id = 'ord-keep-2'");
    expect(keptOrder.rows).toHaveLength(1);

    // Full rollback restores all 10 demo SKUs and illustrative images identically.
    await restoreDemoCleanup(client, applied.backup);
    const restoredCount = await client.query(
      "SELECT count(*)::int AS n FROM products WHERE id = ANY($1::text[]) AND active = true AND archived_at IS NULL",
      [["case-01", "case-02", "bag-01", "bag-02", "tray-01", "tray-02", "org-01", "org-02", "kit-01", "kit-02"]],
    );
    expect(Number(restoredCount.rows[0].n)).toBe(10);
  } finally {
    client.release();
  }
});

test("Pix QR retries transient timeout without duplicate charge, caches fresh QR, and confirms officially in Preview only", async () => {
  const before = await stock();
  const postsBefore = postCount;
  failure = "qrOnce";
  qrExpirationDate = "2099-12-31 23:59:59";

  const created = await create("pix-retry-and-cache", "pix");
  expect(created.pix?.payload).toBe("000201-SYNTHETIC-PIX");
  expect(created.warning).toBeUndefined();
  expect(postCount - postsBefore).toBe(1);
  expect(await stock()).toBe(before - 1);
  // Creating a fresh Pix payment should skip the redundant initial GET /payments/{id} and only retry /pixQrCode once.
  const qrCalls = requests.filter((r) => r.url.includes("/pixQrCode")).length;
  expect(qrCalls).toBe(2);

  // Subsequent view reuses cached fresh QR without calling /pixQrCode again or deducting stock twice.
  requests.length = 0;
  const cached = await sandboxPaymentView(created.order.id, account.id, client);
  expect(cached.pix?.payload).toBe("000201-SYNTHETIC-PIX");
  expect(requests.filter((r) => r.url.includes("/pixQrCode")).length).toBe(0);
  expect(await stock()).toBe(before - 1);

  // Official Sandbox confirmation transitions pending_payment -> paid and commits stock once (no double deduction).
  const confirmed = await adminConfirmSandboxPix(created.order.id, client);
  expect(confirmed.order.status).toBe("paid");
  expect(confirmed.order.stockStatus).toBe("committed");
  expect(await stock()).toBe(before - 1);
  expect(requests.some((r) => r.url.includes("/sandbox/payment/") && r.url.endsWith("/confirm") && r.init?.method === "POST")).toBe(true);

  // Re-confirming an already paid order is idempotent and does not deduct stock again.
  const reconfirmed = await adminConfirmSandboxPix(created.order.id, client);
  expect(reconfirmed.order.status).toBe("paid");
  expect(await stock()).toBe(before - 1);
});

test("Preview-only admin allowlist grants/revokes customer Sandbox access by ID and both Preview actions are blocked in Production", async () => {
  const saved = { ...process.env };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = mockFetch;
  try {
    process.env.ADMIN_EMAIL = "admin-preview-controls@example.test";
    process.env.ADMIN_PASSWORD = "Synthetic-admin-password123";
    await bootstrapAdminAccount();
    const adminSession = await authenticate({
      email: process.env.ADMIN_EMAIL,
      password: process.env.ADMIN_PASSWORD,
    });
    const adminToken = adminSession.token;

    // 1. Preview fail-closed mode: customer blocked until explicitly granted by ID via admin route.
    process.env.VERCEL = "1";
    process.env.VERCEL_ENV = "preview";
    process.env.VERCEL_GIT_COMMIT_REF = "sandbox/asaas-preview";
    process.env.PREVIEW_BACKEND_ENABLED = "1";
    process.env.APP_ORIGIN = "https://sandbox-preview.example.test";
    process.env.ASAAS_SANDBOX_ALLOWED_CUSTOMER_IDS = "";
    expect(previewOnlySandboxActionEnabled()).toBe(true);

    const previewAdminHeaders = { Origin: process.env.APP_ORIGIN, Cookie: `${sessionCookie}=${adminToken}` };
    const customerHeaders = { Origin: process.env.APP_ORIGIN, Cookie: `${customerSessionCookie}=${other.token}` };

    expect(
      await (await asaasConfigRoute(request("/api/checkout/asaas/config", undefined, customerHeaders))).json(),
    ).toEqual({ data: { enabled: false, mode: "disabled" } });
    expect(
      (await checkout(request("/api/checkout/asaas", input("blocked-before-grant", "pix"), customerHeaders))).status,
    ).toBe(403);

    const grantRes = await adminAllowlistPost(
      request("/api/admin/asaas/allowlist", { customerAccountId: other.id, note: "Homologação Pix" }, previewAdminHeaders),
    );
    expect(grantRes.status).toBe(201);
    const listRes = await adminAllowlistGet(request("/api/admin/asaas/allowlist", undefined, previewAdminHeaders));
    expect(listRes.status).toBe(200);
    const listData = (await listRes.json()).data as Array<{ id: string; allowedByGrant: boolean; allowed: boolean }>;
    expect(listData.find((item) => item.id === other.id)).toMatchObject({ allowedByGrant: true, allowed: true });

    // Customer now has preview_sandbox without admin cookie and can create + admin confirms Pix via HTTP route.
    expect(
      await (await asaasConfigRoute(request("/api/checkout/asaas/config", undefined, customerHeaders))).json(),
    ).toEqual({ data: { enabled: true, mode: "preview_sandbox" } });
    const stockBefore = await stock();
    const createdRes = await checkout(request("/api/checkout/asaas", input("granted-customer-pix", "pix"), customerHeaders));
    expect(createdRes.status).toBe(200);
    const createdOrderId = (await createdRes.json()).data.order.id as string;
    expect(await stock()).toBe(stockBefore - 1);

    const confirmRes = await adminConfirmPixRoute(
      request("/api/admin/asaas/confirm-pix", { orderId: createdOrderId }, previewAdminHeaders),
    );
    expect(confirmRes.status).toBe(200);
    expect((await confirmRes.json()).data.order.status).toBe("paid");
    expect(await stock()).toBe(stockBefore - 1);

    // Revoking immediately blocks the customer again.
    const revokeRes = await adminAllowlistDelete(
      new NextRequest(process.env.APP_ORIGIN + "/api/admin/asaas/allowlist", {
        method: "DELETE",
        headers: { Host: "sandbox-preview.example.test", "Content-Type": "application/json", ...previewAdminHeaders },
        body: JSON.stringify({ customerAccountId: other.id }),
      }),
    );
    expect(revokeRes.status).toBe(200);
    expect(
      (await checkout(request("/api/checkout/asaas", input("blocked-after-revoke", "pix"), customerHeaders))).status,
    ).toBe(403);

    // 2. Production: both confirm-pix and allowlist routes are strictly impossible (403), even with ADMIN_ONLY sandbox.
    process.env.VERCEL_ENV = "production";
    process.env.APP_BACKEND_ENABLED = "1";
    process.env.ADMIN_ENABLED = "1";
    process.env.ASAAS_SANDBOX_ADMIN_ONLY = "1";
    process.env.ASAAS_SANDBOX_DATABASE_URL = process.env.ASAAS_TEST_ISOLATED_DATABASE_URL!;
    process.env.APP_ORIGIN = "https://tobaccohemp.vercel.app";
    delete process.env.PREVIEW_BACKEND_ENABLED;
    delete process.env.VERCEL_GIT_COMMIT_REF;
    expect(previewOnlySandboxActionEnabled()).toBe(false);

    const prodAdminHeaders = { Origin: process.env.APP_ORIGIN, Cookie: `${sessionCookie}=${adminToken}` };
    expect(
      (await adminConfirmPixRoute(request("/api/admin/asaas/confirm-pix", { orderId: createdOrderId }, prodAdminHeaders))).status,
    ).toBe(403);
    expect(
      (await adminAllowlistGet(request("/api/admin/asaas/allowlist", undefined, prodAdminHeaders))).status,
    ).toBe(403);
    expect(
      (await adminAllowlistPost(request("/api/admin/asaas/allowlist", { customerAccountId: other.id }, prodAdminHeaders))).status,
    ).toBe(403);
  } finally {
    globalThis.fetch = originalFetch;
    process.env = saved;
  }
});

test("Preview-only secondary admin bootstrap preserves existing accounts, requires strong password, and is blocked in Production", async () => {
  const saved = { ...process.env };
  try {
    process.env.VERCEL = "1";
    process.env.VERCEL_ENV = "production";
    process.env.APP_BACKEND_ENABLED = "1";
    process.env.APP_ORIGIN = "https://tobaccohemp.vercel.app";
    process.env.PREVIEW_TEST_ADMIN_EMAIL = "blocked-prod-admin@example.test";
    process.env.PREVIEW_TEST_ADMIN_PASSWORD = "Strong-Production-Ignored-Password123!";
    expect(previewTestAdminBootstrapEnabled()).toBe(false);
    expect(await bootstrapPreviewTestAdminAccount()).toBe("disabled");
    const prodCheck = await pool().query("SELECT 1 FROM admin_accounts WHERE email = $1", [process.env.PREVIEW_TEST_ADMIN_EMAIL]);
    expect(prodCheck.rows).toHaveLength(0);

    // Preview sandbox/asaas-preview allows provisioning an additional admin account without disabling existing accounts.
    process.env.VERCEL_ENV = "preview";
    process.env.VERCEL_GIT_COMMIT_REF = "sandbox/asaas-preview";
    process.env.PREVIEW_BACKEND_ENABLED = "1";
    process.env.APP_ORIGIN = "https://sandbox-preview.example.test";
    expect(previewTestAdminBootstrapEnabled()).toBe(true);

    // Invalid email and weak password (<12 chars) are ignored with sanitized reason codes.
    process.env.PREVIEW_TEST_ADMIN_EMAIL = "not-an-email";
    process.env.PREVIEW_TEST_ADMIN_PASSWORD = "Strong-Preview-Admin-Password-2026!";
    expect(await bootstrapPreviewTestAdminAccount()).toBe("invalid_email_format");

    process.env.PREVIEW_TEST_ADMIN_EMAIL = "weak-preview-admin@example.test";
    process.env.PREVIEW_TEST_ADMIN_PASSWORD = "short";
    expect(await bootstrapPreviewTestAdminAccount()).toBe("password_too_short");
    expect((await pool().query("SELECT 1 FROM admin_accounts WHERE email = $1", [process.env.PREVIEW_TEST_ADMIN_EMAIL])).rows).toHaveLength(0);

    // Strong password provisions the additional admin account cleanly and existing accounts stay active.
    const existingBefore = await pool().query("SELECT id, active FROM admin_accounts ORDER BY id");
    process.env.PREVIEW_TEST_ADMIN_EMAIL = "extra-preview-admin@example.test";
    process.env.PREVIEW_TEST_ADMIN_PASSWORD = "Strong-Preview-Admin-Password-2026!";
    expect(await bootstrapPreviewTestAdminAccount()).toBe("created");

    const auth = await authenticate({
      email: process.env.PREVIEW_TEST_ADMIN_EMAIL,
      password: process.env.PREVIEW_TEST_ADMIN_PASSWORD,
    });
    expect(auth.user.role).toBe("admin");
    expect(auth.user.email).toBe("extra-preview-admin@example.test");

    // Existing admin accounts remain untouched and active.
    const existingAfter = await pool().query(
      "SELECT id, active FROM admin_accounts WHERE id = ANY($1::text[]) ORDER BY id",
      [existingBefore.rows.map((r) => r.id)],
    );
    expect(existingAfter.rows).toEqual(existingBefore.rows);

    // Re-running with a different password never overwrites the already-created account and reports existing_active / existing_inactive.
    process.env.PREVIEW_TEST_ADMIN_PASSWORD = "Different-Password-Should-Not-Reset-2026!";
    expect(await bootstrapPreviewTestAdminAccount()).toBe("existing_active");
    const stillValid = await authenticate({
      email: process.env.PREVIEW_TEST_ADMIN_EMAIL,
      password: "Strong-Preview-Admin-Password-2026!",
    });
    expect(stillValid.user.email).toBe("extra-preview-admin@example.test");

    await pool().query("UPDATE admin_accounts SET active = false WHERE email = $1", [process.env.PREVIEW_TEST_ADMIN_EMAIL]);
    expect(await bootstrapPreviewTestAdminAccount()).toBe("existing_inactive");
  } finally {
    process.env = saved;
  }
});
