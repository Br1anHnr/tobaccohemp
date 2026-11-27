import type { Customer } from "@/shared/contracts/admin";
import { pool, type Db } from "@/shared/server/database";

function toIso(value: unknown): string {
  return value instanceof Date ? value.toISOString() : String(value);
}

/**
 * Registered customers are the single source of truth for the admin "customers"
 * list and the dashboard KPI. Excludes internal Sandbox shadow accounts and
 * aggregates real commercial orders (`is_demo = false` and not a Sandbox attempt).
 * The password hash is never selected.
 */
export async function listCustomers(db: Db = pool()): Promise<Customer[]> {
  const result = await db.query(
    `SELECT c.id,
            c.name,
            c.email,
            c.phone,
            COALESCE(NULLIF(c.city, ''), addr.city, '') AS city,
            COALESCE(NULLIF(c.state, ''), addr.state, '') AS state,
            COALESCE(ord.orders_count, 0)::int AS orders_count,
            COALESCE(ord.total_spent_cents, 0)::bigint AS total_spent_cents,
            c.created_at
       FROM customer_accounts c
       LEFT JOIN LATERAL (
         SELECT a.city, a.state
           FROM customer_addresses a
          WHERE a.account_id = c.id
          ORDER BY a.is_default DESC, a.updated_at DESC
          LIMIT 1
       ) addr ON true
       LEFT JOIN LATERAL (
         SELECT COUNT(*) FILTER (WHERE o.status <> 'draft')::int AS orders_count,
                COALESCE(SUM(o.total_cents) FILTER (WHERE o.status = 'paid'), 0)::bigint AS total_spent_cents
           FROM orders o
          WHERE o.customer_account_id = c.id
            AND NOT o.is_demo
            AND NOT EXISTS (
              SELECT 1 FROM asaas_sandbox_attempts s WHERE s.order_id = o.id
            )
       ) ord ON true
      WHERE c.password_hash <> 'sandbox-shadow-disabled'
      ORDER BY c.created_at DESC, c.id`,
  );
  return result.rows.map(row => ({
    id: String(row.id),
    name: String(row.name),
    email: String(row.email),
    phone: String(row.phone ?? ""),
    city: String(row.city ?? ""),
    state: String(row.state ?? ""),
    ordersCount: Number(row.orders_count ?? 0),
    totalSpentCents: Number(row.total_spent_cents ?? 0),
    status: "active",
    createdAt: toIso(row.created_at),
  }));
}
