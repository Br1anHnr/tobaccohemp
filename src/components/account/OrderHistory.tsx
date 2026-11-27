"use client";
import { useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { RotateCcw } from "lucide-react";
import { useCatalog } from "@/store/catalog-store";
import { useAccount } from "@/store/account-store";
import { currency } from "@/lib/currency";
import { useCart } from "@/store/cart-store";
import { ORDER_STATUSES, type OrderStatus as RealOrderStatus } from "@/shared/contracts/orders";
import { ORDER_STATUS_LABEL, ORDER_STOCK_STATUS_LABEL } from "@/modules/orders/domain/order-status";
import type { CustomerOrderDetail } from "@/modules/orders";

const dateTimeFormat = new Intl.DateTimeFormat("pt-BR", {
  dateStyle: "short",
  timeStyle: "short",
});

const realStatusClass: Record<RealOrderStatus, string> = {
  draft: "status-em-separacao",
  pending_payment: "status-em-separacao",
  paid: "status-entregue",
  expired: "status-cancelado",
  canceled: "status-cancelado",
  refunded: "status-cancelado",
};

export function RealOrderCard({ order }: { order: CustomerOrderDetail }) {
  const products = useCatalog((s) => s.products);
  const add = useCart((s) => s.add);
  const totalItems = order.items.reduce((sum, item) => sum + item.quantity, 0);
  const available = order.items.filter(
    (item) => (products.find((p) => p.id === item.productId)?.stock ?? 0) > 0,
  );

  return (
    <article className="order-card">
      <header>
        <div>
          <p className="eyebrow">
            {order.paymentProvider === "asaas"
              ? "Asaas Sandbox · teste sintético"
              : order.isDemo
                ? "Registro de teste"
                : "Pedido na loja"}
          </p>
          <h3>{order.orderNumber}</h3>
          <p className="muted">
            {dateTimeFormat.format(new Date(order.createdAt))} · {totalItems}{" "}
            {totalItems === 1 ? "item" : "itens"} ·{" "}
            {ORDER_STOCK_STATUS_LABEL[order.stockStatus ?? "none"]}
          </p>
        </div>
        <span className={`status-badge ${realStatusClass[order.status]}`}>
          {ORDER_STATUS_LABEL[order.status]}
        </span>
      </header>
      <details>
        <summary>Ver itens, valores e histórico</summary>
        <ul className="order-items">
          {order.items.map((item) => {
            const product = products.find((p) => p.id === item.productId);
            return (
              <li key={item.id}>
                {product?.image ? (
                  <Image src={product.image} alt="" width={56} height={56} />
                ) : null}
                <span>
                  {product ? (
                    <Link href={`/produto/${product.slug}`}>{item.productName}</Link>
                  ) : (
                    <strong>{item.productName}</strong>
                  )}
                  <small>
                    {item.quantity} × {currency(item.unitPriceCents / 100)}
                    {item.variant ? ` · ${item.variant}` : ""}
                  </small>
                </span>
                <b>{currency(item.lineTotalCents / 100)}</b>
              </li>
            );
          })}
        </ul>
        <dl className="order-totals">
          <div>
            <dt>Subtotal</dt>
            <dd>{currency(order.subtotalCents / 100)}</dd>
          </div>
          <div>
            <dt>Entrega</dt>
            <dd>
              {order.shippingCents > 0
                ? `${currency(order.shippingCents / 100)}${order.shippingLabel ? ` · ${order.shippingLabel}` : ""}`
                : order.shippingLabel || "Sem frete cobrado"}
            </dd>
          </div>
          <div className="order-grand">
            <dt>Total</dt>
            <dd>{currency(order.totalCents / 100)}</dd>
          </div>
        </dl>
        {order.history.length > 0 && (
          <ul className="confirmation-history">
            {order.history.map((entry) => (
              <li key={entry.id}>
                <strong>
                  {ORDER_STATUS_LABEL[entry.toStatus]} ·{" "}
                  {dateTimeFormat.format(new Date(entry.createdAt))}
                </strong>
              </li>
            ))}
          </ul>
        )}
      </details>
      <footer>
        <strong>{currency(order.totalCents / 100)}</strong>
        <div className="account-gate-actions">
          {order.paymentProvider === "asaas" && (
            <Link
              href={order.detailPath ?? `/checkout?asaasOrder=${encodeURIComponent(order.id)}`}
              className="text-link"
            >
              {order.detailPath?.startsWith("/pedido-confirmado") ? "Acompanhar pedido" : "Consultar no checkout"}
            </Link>
          )}
          <button
            type="button"
            className="button button-secondary"
            disabled={!available.length}
            onClick={() =>
              available.forEach((item) =>
                add(item.productId, item.quantity, item.variant || undefined),
              )
            }
          >
            <RotateCcw size={15} aria-hidden="true" /> Comprar novamente
          </button>
        </div>
      </footer>
    </article>
  );
}

export function useCustomerOrders(email?: string) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ email: string; attempt: number; orders: CustomerOrderDetail[]; error: boolean }>();
  useEffect(() => {
    if (!email) return;
    const controller = new AbortController();
    const update = async () => {
      try {
        const response = await fetch("/api/auth/orders", { cache: "no-store", signal: controller.signal });
        const body = await response.json();
        if (!response.ok || !Array.isArray(body?.data)) throw new Error();
        if (!controller.signal.aborted) setResult({ email, attempt, orders: body.data, error: false });
      } catch {
        if (!controller.signal.aborted) setResult({ email, attempt, orders: [], error: true });
      }
    };
    void update();
    return () => controller.abort();
  }, [attempt, email]);
  const current = result?.email === email && result?.attempt === attempt ? result : undefined;
  return {
    loading: Boolean(email && !current),
    error: current?.error ?? false,
    orders: current?.orders ?? [],
    retry: () => setAttempt(value => value + 1),
  };
}

export function OrderHistory() {
  const customer = useAccount((s) => s.customer);
  const [realStatus, setRealStatus] = useState<RealOrderStatus | "">("");
  const { loading, error, orders: realOrders, retry } = useCustomerOrders(customer?.email);

  const visibleReal = realOrders.filter((o) => !realStatus || o.status === realStatus);

  return (
    <section className="account-section" aria-labelledby="orders-title">
      <div className="account-section-head">
        <h2 id="orders-title">Histórico de pedidos</h2>
        <label className="status-filter">
          Status
          <select
            value={realStatus}
            onChange={(e) => setRealStatus(e.target.value as RealOrderStatus | "")}
          >
            <option value="">Todos</option>
            {ORDER_STATUSES.map((value) => (
              <option key={value} value={value}>
                {ORDER_STATUS_LABEL[value]}
              </option>
            ))}
          </select>
        </label>
      </div>
      {error ? (
        <div className="error-summary" role="alert">
          <p>Não foi possível carregar seus pedidos.</p>
          <button type="button" className="text-link" onClick={retry}>Tentar novamente</button>
        </div>
      ) : (
        <p className="muted" role="status">
          {loading
            ? "Carregando seus pedidos…"
            : `${visibleReal.length} ${visibleReal.length === 1 ? "pedido" : "pedidos"}`}
        </p>
      )}
      {!loading && !error && visibleReal.length > 0 && (
        <div className="order-list">
          {visibleReal.map((order) => (
            <RealOrderCard key={order.id} order={order} />
          ))}
        </div>
      )}
      {!loading && !error && visibleReal.length === 0 && (
        <div className="empty-state compact">
          <h3>
            {realStatus
              ? "Nenhum pedido com este status."
              : "Você ainda não possui pedidos registrados nesta conta."}
          </h3>
          {realStatus ? (
            <button
              type="button"
              className="button button-secondary"
              onClick={() => setRealStatus("")}
            >
              Ver todos os pedidos
            </button>
          ) : (
            <Link href="/loja" className="button button-secondary">
              Explorar a loja
            </Link>
          )}
        </div>
      )}
    </section>
  );
}
