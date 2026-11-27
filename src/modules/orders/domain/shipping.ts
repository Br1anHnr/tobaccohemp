import { STORE } from "@/lib/constants";

export type ShippingMethod = "delivery" | "pickup";

export interface ShippingOption {
  method: ShippingMethod;
  label: string;
  costCents: number;
  estimatedDays: string;
  description: string;
}

export interface ShippingQuote {
  configured: boolean;
  options: ShippingOption[];
  selected: ShippingOption | null;
  summaryLabel: string;
}

export interface ShippingConfig {
  pickupEnabled: boolean;
  pickupLabel: string;
  flatRateCents: number | null;
  freeAboveCents: number | null;
  estimatedDays: string;
  ratesByState: Record<string, number>;
}

function parseNonNegativeCents(raw: string | undefined): number | null {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return null;
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number.parseInt(trimmed, 10);
  return Number.isSafeInteger(value) && value >= 0 && value <= 10_000_000 ? value : null;
}

function parseRatesByState(raw: string | undefined): Record<string, number> {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return {};
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, number> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      const uf = key.trim().toUpperCase();
      if (!/^[A-Z]{2}$/.test(uf)) continue;
      if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= 10_000_000) {
        out[uf] = value;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function readShippingConfig(env: Record<string, string | undefined> = process.env): ShippingConfig {
  return {
    pickupEnabled: env.SHIPPING_PICKUP_ENABLED === "1",
    pickupLabel: (env.SHIPPING_PICKUP_LABEL ?? "").trim() || "Retirada na loja",
    flatRateCents: parseNonNegativeCents(env.SHIPPING_FLAT_RATE_CENTS),
    freeAboveCents: parseNonNegativeCents(env.SHIPPING_FREE_ABOVE_CENTS),
    estimatedDays: (env.SHIPPING_ESTIMATED_DAYS ?? "").trim(),
    ratesByState: parseRatesByState(env.SHIPPING_RATES_BY_STATE),
  };
}

/**
 * Authoritative shipping/pickup quotation based strictly on explicit store configuration.
 * Never fabricates freight prices when commercial shipping rules have not been configured.
 */
export function quoteShipping(
  input: {
    subtotalCents: number;
    state?: string | null;
    method?: ShippingMethod | null;
  },
  env: Record<string, string | undefined> = process.env,
): ShippingQuote {
  const config = readShippingConfig(env);
  const subtotalCents = Math.max(0, Math.round(input.subtotalCents));
  const uf = (input.state ?? "").trim().toUpperCase();
  const options: ShippingOption[] = [];

  const stateRate = uf && Object.prototype.hasOwnProperty.call(config.ratesByState, uf)
    ? config.ratesByState[uf]
    : null;
  const baseDeliveryRate = stateRate ?? config.flatRateCents;

  if (baseDeliveryRate !== null) {
    const isFree = config.freeAboveCents !== null && subtotalCents >= config.freeAboveCents;
    const costCents = isFree ? 0 : baseDeliveryRate;
    options.push({
      method: "delivery",
      label: isFree ? "Entrega padrão (Frete grátis)" : "Entrega padrão",
      costCents,
      estimatedDays: config.estimatedDays || "Prazo informado na confirmação",
      description: uf ? `Entrega para ${uf}` : "Entrega no endereço informado",
    });
  }

  if (config.pickupEnabled) {
    options.push({
      method: "pickup",
      label: config.pickupLabel,
      costCents: 0,
      estimatedDays: "Disponível após confirmação do pedido",
      description: STORE.address || "Retirada presencial na loja",
    });
  }

  if (options.length === 0) {
    return {
      configured: false,
      options: [],
      selected: null,
      summaryLabel: "Definido antes da ativação comercial",
    };
  }

  const selected =
    (input.method ? options.find((option) => option.method === input.method) : null) ??
    options[0];

  return {
    configured: true,
    options,
    selected,
    summaryLabel: selected.label,
  };
}
