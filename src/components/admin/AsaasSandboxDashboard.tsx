"use client";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/Button";
import { currency } from "@/lib/currency";
import { ShoppingCart } from "lucide-react";
import { KpiCard } from "./KpiCard";
import { OrderDetailModal } from "./OrderDetailModal";
import { ORDER_STATUS_LABEL, ORDER_STOCK_STATUS_LABEL } from "@/modules/orders/domain/order-status";
import type { AdminRole } from "@/shared/contracts/admin";
import type { OrderStatus, OrderStockStatus } from "@/shared/contracts/orders";
import type { SandboxCustomerAccessEntry } from "@/modules/orders/infrastructure/asaas-customer-access";
import type { sandboxDashboard } from "@/modules/orders/infrastructure/asaas-sandbox";

type Dashboard = Awaited<ReturnType<typeof sandboxDashboard>>;
type DashboardView = Omit<Dashboard, "products" | "canConfirmSandboxPix" | "canManageCustomerAllowlist" | "allowedProductIds"> & {
  products?: Dashboard["products"];
  canConfirmSandboxPix?: boolean;
  canManageCustomerAllowlist?: boolean;
  allowedProductIds?: string[];
};
const attemptLabel: Record<string, string> = {
  prepared: "Preparando",
  creating: "Registrando tentativa",
  uncertain: "Aguardando conciliação",
  ready: "Pronto para consulta",
  review: "Revisão necessária",
};
const dateTimeFormat = new Intl.DateTimeFormat("pt-BR", {
  dateStyle: "short",
  timeStyle: "short",
});

export function AsaasSandboxDashboard() {
  const [data, setData] = useState<DashboardView | null>(null);
  const [allowlist, setAllowlist] = useState<SandboxCustomerAccessEntry[]>([]);
  const [grantInputId, setGrantInputId] = useState("");
  const [allowlistBusyId, setAllowlistBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [role, setRole] = useState<AdminRole | null>(null);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);

  const loadAllowlist = useCallback(async () => {
    try {
      const response = await fetch("/api/admin/asaas/allowlist", { cache: "no-store" });
      if (!response.ok) return;
      const body = await response.json();
      if (Array.isArray(body?.data)) {
        setAllowlist(body.data as SandboxCustomerAccessEntry[]);
      }
    } catch {
      /* Allowlist panel is Preview-only and optional. */
    }
  }, []);

  const refresh = useCallback(async () => {
    try {
      const response = await fetch("/api/admin/asaas", { cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error?.message ?? "Falha ao carregar Sandbox.");
      const next = body.data as DashboardView;
      setData(next);
      setError("");
      if (next.canManageCustomerAllowlist) {
        await loadAllowlist();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falha ao carregar.");
    }
  }, [loadAllowlist]);

  useEffect(() => {
    void Promise.resolve().then(refresh);
    void fetch("/api/admin/auth/session", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((body) => {
        const userRole = body?.data?.role;
        if (userRole === "admin" || userRole === "operator") setRole(userRole);
      })
      .catch(() => {});
  }, [refresh]);

  async function reconcile(orderId: string) {
    setBusyId(orderId);
    setNotice("");
    try {
      const response = await fetch("/api/admin/asaas/reconcile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId }),
      });
      const body = await response.json().catch(() => null);
      await refresh();
      if (!response.ok || body?.data?.warning) {
        throw new Error(body?.error?.message ?? "Conciliação pendente; confira o estado do pedido.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falha na conciliação.");
    } finally {
      setBusyId(null);
    }
  }

  async function confirmPixInSandbox(orderId: string) {
    setBusyId(orderId);
    setNotice("");
    setError("");
    try {
      const response = await fetch("/api/admin/asaas/confirm-pix", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId }),
      });
      const body = await response.json().catch(() => null);
      await refresh();
      if (!response.ok) {
        throw new Error(body?.error?.message ?? "Não foi possível confirmar o Pix no Asaas Sandbox.");
      }
      setNotice("Pix confirmado oficialmente no Asaas Sandbox e reconciliado no pedido.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falha ao confirmar Pix no Asaas Sandbox.");
    } finally {
      setBusyId(null);
    }
  }

  async function cancelAttempt(orderId: string) {
    setBusyId(orderId);
    setNotice("");
    try {
      const response = await fetch("/api/admin/asaas/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId }),
      });
      const body = await response.json().catch(() => null);
      await refresh();
      if (!response.ok) {
        throw new Error(body?.error?.message ?? "Não foi possível cancelar a tentativa.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falha ao cancelar tentativa.");
    } finally {
      setBusyId(null);
    }
  }

  async function grantCustomer(customerAccountId: string) {
    const trimmed = customerAccountId.trim();
    if (!trimmed) return;
    setAllowlistBusyId(trimmed);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/admin/asaas/allowlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ customerAccountId: trimmed }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(body?.error?.message ?? "Não foi possível liberar o cliente no Sandbox.");
      }
      setGrantInputId("");
      setNotice(`Acesso Sandbox liberado para a conta ${trimmed}.`);
      await loadAllowlist();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falha ao liberar acesso Sandbox.");
    } finally {
      setAllowlistBusyId(null);
    }
  }

  async function revokeCustomer(customerAccountId: string) {
    setAllowlistBusyId(customerAccountId);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/admin/asaas/allowlist", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ customerAccountId }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(body?.error?.message ?? "Não foi possível revogar o acesso Sandbox.");
      }
      setNotice(`Concessão Sandbox revogada para a conta ${customerAccountId}.`);
      await loadAllowlist();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falha ao revogar acesso Sandbox.");
    } finally {
      setAllowlistBusyId(null);
    }
  }

  function handleManualGrant(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void grantCustomer(grantInputId);
  }

  return (
    <div className="asaas-dashboard">
      <div className="order-actions-row">
        {role === "admin" && (
          <>
            <Link className="button button-primary" href="/admin/teste-pagamento">
              Abrir área de teste de pagamento
            </Link>
            <Link className="button button-secondary" href="/checkout">
              Testar no checkout da loja
            </Link>
          </>
        )}
        <Button onClick={refresh} variant="secondary">Atualizar painel Sandbox</Button>
      </div>
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
      {data && (
        <>
          <div className="kpi-grid">
            {data.summary.map(row => (
              <KpiCard
                key={row.status}
                label={ORDER_STATUS_LABEL[row.status as OrderStatus] ?? row.status}
                value={currency(Number(row.total_cents) / 100)}
                delta={null}
                direction="up"
                hint={`${row.count} ${row.count === 1 ? "pedido" : "pedidos"} de teste`}
                icon={<ShoppingCart size={20} />}
              />
            ))}
          </div>
          {role === "admin" && data.canManageCustomerAllowlist && (
            <section className="table-card" aria-label="Acesso de clientes ao checkout Sandbox">
              <div style={{ padding: "1rem 1.25rem" }}>
                <h2>Acesso de clientes ao checkout Sandbox (por ID)</h2>
                <p className="muted">
                  Visitantes e novas contas ficam bloqueados por padrão. Libere explicitamente por ID apenas contas sintéticas ou de homologação neste Preview.
                </p>
                <form className="order-actions-row" onSubmit={handleManualGrant} style={{ marginTop: "0.75rem" }}>
                  <label className="sr-only" htmlFor="sandbox-grant-customer-id">
                    ID da conta de cliente
                  </label>
                  <input
                    id="sandbox-grant-customer-id"
                    type="text"
                    value={grantInputId}
                    onChange={(event) => setGrantInputId(event.target.value)}
                    placeholder="Cole o ID da conta de cliente"
                    style={{ minWidth: "260px" }}
                  />
                  <Button
                    type="submit"
                    variant="secondary"
                    disabled={!grantInputId.trim() || allowlistBusyId !== null}
                  >
                    Liberar por ID
                  </Button>
                </form>
              </div>
              {allowlist.length > 0 && (
                <div className="table-wrap">
                  <table className="admin-table">
                    <thead>
                      <tr>
                        <th>Cliente</th>
                        <th>ID da conta</th>
                        <th>Acesso Sandbox</th>
                        <th>Ação</th>
                      </tr>
                    </thead>
                    <tbody>
                      {allowlist.map((entry) => (
                        <tr key={entry.id}>
                          <td>
                            <span className="cell-primary">{entry.name}</span>
                            <span className="cell-sub">{entry.email}</span>
                          </td>
                          <td><code>{entry.id}</code></td>
                          <td>
                            {entry.allowedByEnv && entry.allowedByGrant
                              ? "Autorizado (env + admin)"
                              : entry.allowedByEnv
                                ? "Autorizado (env)"
                                : entry.allowedByGrant
                                  ? "Autorizado (admin)"
                                  : "Bloqueado"}
                          </td>
                          <td>
                            {entry.allowedByGrant ? (
                              <Button
                                type="button"
                                variant="secondary"
                                disabled={allowlistBusyId !== null}
                                onClick={() => void revokeCustomer(entry.id)}
                              >
                                Revogar acesso
                              </Button>
                            ) : (
                              <Button
                                type="button"
                                variant="secondary"
                                disabled={allowlistBusyId !== null}
                                onClick={() => void grantCustomer(entry.id)}
                              >
                                Liberar teste Sandbox
                              </Button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}
          {data.products && data.products.length > 0 && (
            <>
              <h2>Estoque isolado (Sandbox)</h2>
              <div className="table-card">
                <div className="table-wrap">
                  <table className="admin-table">
                    <thead>
                      <tr>
                        <th>Produto</th>
                        <th>SKU</th>
                        <th className="num">Preço</th>
                        <th className="num">Estoque</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.products.map((prod) => (
                        <tr key={prod.id}>
                          <td className="primary">{prod.name}</td>
                          <td className="secondary">{prod.sku}</td>
                          <td className="num">{currency(prod.price_cents / 100)}</td>
                          <td className="num">{prod.stock}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
          <h2>Pedidos e estoque de teste</h2>
          {!data.attempts.length && <p>Nenhum pedido Sandbox registrado.</p>}
          {data.attempts.map(row => {
            const canCancel = role === "admin" && !["paid", "refunded", "canceled", "expired"].includes(row.status);
            const canConfirmPix =
              role === "admin" &&
              data.canConfirmSandboxPix &&
              row.payment_method === "pix" &&
              row.status === "pending_payment";
            return (
              <section className="summary-panel asaas-order-card" key={row.id}>
                <h3>{row.order_number}</h3>
                <p>
                  {ORDER_STATUS_LABEL[row.status as OrderStatus] ?? row.status} ·{" "}
                  {currency(Number(row.total_cents) / 100)}
                  {row.payment_method ? ` · ${row.payment_method === "pix" ? "Pix" : "Cartão"}` : ""}
                </p>
                <p>{ORDER_STOCK_STATUS_LABEL[row.stock_status as OrderStockStatus] ?? row.stock_status}</p>
                <p>{attemptLabel[row.state] ?? "Revisão necessária"} · Provedor: {row.last_provider_status ?? "aguardando"}</p>
                {row.last_error_code && (
                  <p className="muted">
                    Último diagnóstico: {row.last_error_code}
                    {row.last_error_status ? ` (HTTP ${row.last_error_status})` : ""}
                  </p>
                )}
                {role === "admin" && (
                  <div className="order-actions-row">
                    <Button variant="secondary" onClick={() => setDetailId(row.id)}>Ver pedido</Button>
                    {canConfirmPix && (
                      <Button
                        variant="primary"
                        disabled={busyId === row.id}
                        onClick={() => void confirmPixInSandbox(row.id)}
                      >
                        Confirmar Pix no Asaas Sandbox
                      </Button>
                    )}
                    <Button variant="secondary" disabled={busyId === row.id} onClick={() => reconcile(row.id)}>
                      Reconciliar pedido
                    </Button>
                    {canCancel && (
                      <Button variant="secondary" disabled={busyId === row.id} onClick={() => cancelAttempt(row.id)}>
                        Cancelar e liberar estoque
                      </Button>
                    )}
                  </div>
                )}
                <Link className="text-link" href={`/admin/teste-pagamento?asaasOrder=${encodeURIComponent(row.id)}`}>
                  Abrir na área de teste
                </Link>
              </section>
            );
          })}
          <h2>Histórico Sandbox</h2>
          <ul>
            {data.history.map((row, index) => (
              <li key={index}>
                {row.order_number ? `${row.order_number} · ` : ""}
                {ORDER_STATUS_LABEL[row.to_status as OrderStatus] ?? row.to_status}
                {row.created_at ? ` (${dateTimeFormat.format(new Date(row.created_at))})` : ""}
                {" — "}
                {row.reason}
              </li>
            ))}
          </ul>
        </>
      )}
      <OrderDetailModal orderId={detailId} sandbox onClose={() => setDetailId(null)} onUpdated={refresh} />
    </div>
  );
}
