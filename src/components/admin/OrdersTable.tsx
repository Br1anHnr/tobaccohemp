"use client";

import { useCallback, useMemo, useState } from "react";
import {
  CheckCircle2,
  CircleDollarSign,
  Clock,
  Eye,
  ShoppingCart,
} from "lucide-react";
import { currency } from "@/lib/currency";
import { fetchOrders } from "@/lib/admin-service";
import { useResource } from "@/lib/use-resource";
import {
  ORDER_CHANNEL_LABEL,
  ORDER_PAYMENT_METHOD_LABEL,
  ORDER_STATUS_LABEL,
} from "@/modules/orders/domain/order-status";
import { ORDER_STATUSES, type Order } from "@/shared/contracts/orders";
import { Button } from "@/components/ui/Button";
import { useAdminSession } from "./AdminSessionContext";
import { DataTable, type Column, type Filter } from "./DataTable";
import { StatusBadge } from "./Badge";
import { KpiCard } from "./KpiCard";
import { OrderDetailModal } from "./OrderDetailModal";

const dateFormat = new Intl.DateTimeFormat("pt-BR", {
  dateStyle: "short",
  timeStyle: "short",
});

const filters: Filter<Order>[] = [
  {
    key: "status",
    label: "Status",
    allLabel: "Todos os status",
    options: ORDER_STATUSES.map((status) => ({
      value: status,
      label: ORDER_STATUS_LABEL[status],
    })),
    match: (row, value) => row.status === value,
  },
  {
    key: "channel",
    label: "Canal",
    allLabel: "Todos os canais",
    options: [
      { value: "site", label: ORDER_CHANNEL_LABEL.site },
      { value: "whatsapp_link", label: ORDER_CHANNEL_LABEL.whatsapp_link },
    ],
    match: (row, value) => row.channel === value,
  },
];

export function OrdersTable() {
  const { user, sandboxEnabled } = useAdminSession();
  const canSwitchSandbox = sandboxEnabled && user?.role === "admin";
  const [environment, setEnvironment] = useState<"commercial" | "sandbox">("commercial");
  const activeEnvironment = canSwitchSandbox ? environment : "commercial";
  const sandbox = activeEnvironment === "sandbox";

  const fetcher = useCallback(
    () => fetchOrders(activeEnvironment),
    [activeEnvironment],
  );
  const { status, data, retry } = useResource(fetcher);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);

  const rows = useMemo(() => data ?? [], [data]);

  const summary = useMemo(() => {
    const pending = rows.filter((o) => o.status === "pending_payment").length;
    const paid = rows.filter((o) => o.status === "paid").length;
    const confirmedCents = rows
      .filter((o) => o.status === "paid")
      .reduce((acc, o) => acc + o.totalCents, 0);
    return {
      total: rows.length,
      pending,
      paid,
      confirmedCents,
    };
  }, [rows]);

  const columns: Column<Order>[] = [
    {
      key: "orderNumber",
      header: "Pedido",
      searchText: (o) => `${o.orderNumber} ${o.customerLabel} ${o.providerReference ?? ""}`,
      sortValue: (o) => o.orderNumber,
      render: (o) => (
        <>
          <span className="cell-primary">{o.orderNumber}</span>
          <span className="cell-sub">{o.customerLabel}</span>
        </>
      ),
    },
    {
      key: "channel",
      header: "Canal & Forma",
      searchText: (o) =>
        `${ORDER_CHANNEL_LABEL[o.channel]} ${ORDER_PAYMENT_METHOD_LABEL[o.paymentMethod]} ${o.paymentProvider}`,
      render: (o) => (
        <>
          <span>{ORDER_CHANNEL_LABEL[o.channel]}</span>
          <span className="cell-sub">
            {ORDER_PAYMENT_METHOD_LABEL[o.paymentMethod]} · {o.paymentProvider}
          </span>
        </>
      ),
    },
    {
      key: "totalCents",
      header: "Total",
      numeric: true,
      sortValue: (o) => o.totalCents,
      render: (o) => currency(o.totalCents / 100),
    },
    {
      key: "status",
      header: "Status",
      sortValue: (o) => o.status,
      render: (o) => <StatusBadge status={o.status} />,
    },
    {
      key: "createdAt",
      header: "Criado em",
      sortValue: (o) => o.createdAt,
      render: (o) => dateFormat.format(new Date(o.createdAt)),
    },
    {
      key: "actions",
      header: "Ações",
      render: (o) => (
        <button
          type="button"
          className="admin-action-btn"
          onClick={() => setSelectedOrderId(o.id)}
          aria-label={`Ver detalhes do pedido ${o.orderNumber}`}
        >
          <Eye size={14} aria-hidden="true" />
          Detalhes
        </button>
      ),
    },
  ];

  const hint = sandbox
    ? "Asaas Sandbox · banco isolado, sem receita comercial"
    : "Operação comercial no ambiente selecionado";

  return (
    <>
      {canSwitchSandbox && (
        <div className="order-actions-row" role="group" aria-label="Ambiente de pedidos">
          <Button
            variant={sandbox ? "secondary" : "primary"}
            aria-pressed={!sandbox}
            onClick={() => {
              setSelectedOrderId(null);
              setEnvironment("commercial");
            }}
          >
            Operação comercial
          </Button>
          <Button
            variant={sandbox ? "primary" : "secondary"}
            aria-pressed={sandbox}
            onClick={() => {
              setSelectedOrderId(null);
              setEnvironment("sandbox");
            }}
          >
            Ambiente de testes (Sandbox)
          </Button>
        </div>
      )}

      <section className="kpi-grid orders-kpi-grid" aria-label="Resumo de pedidos">
        <KpiCard
          label="Pedidos registrados"
          value={String(summary.total)}
          delta={null}
          direction="up"
          hint={hint}
          icon={<ShoppingCart size={20} aria-hidden="true" />}
        />
        <KpiCard
          label="Aguardando pagamento"
          value={String(summary.pending)}
          delta={null}
          direction="up"
          hint={hint}
          icon={<Clock size={20} aria-hidden="true" />}
        />
        <KpiCard
          label="Pagos"
          value={String(summary.paid)}
          delta={null}
          direction="up"
          hint={hint}
          icon={<CheckCircle2 size={20} aria-hidden="true" />}
        />
        <KpiCard
          label={sandbox ? "Receita de teste confirmada" : "Receita confirmada"}
          value={currency(summary.confirmedCents / 100)}
          delta={null}
          direction="up"
          hint={hint}
          icon={<CircleDollarSign size={20} aria-hidden="true" />}
        />
      </section>

      <DataTable<Order>
        columns={columns}
        rows={rows}
        filters={filters}
        searchPlaceholder="Buscar por número, referência ou cliente"
        caption={sandbox ? "Lista de pedidos do Asaas Sandbox" : "Lista de pedidos comerciais"}
        status={status}
        onRetry={retry}
        emptyTitle={sandbox ? "Nenhum pedido Sandbox registrado." : "Nenhum pedido comercial registrado."}
        emptyText={
          sandbox
            ? "Os pedidos sintéticos criados no Asaas Sandbox aparecerão aqui."
            : "Os pedidos confirmados da operação comercial aparecerão aqui assim que o checkout comercial for habilitado."
        }
        footerNote={sandbox ? "Ambiente de testes isolado (Asaas Sandbox)." : undefined}
      />

      <OrderDetailModal
        orderId={selectedOrderId}
        onClose={() => setSelectedOrderId(null)}
        onUpdated={retry}
        sandbox={sandbox}
      />
    </>
  );
}
