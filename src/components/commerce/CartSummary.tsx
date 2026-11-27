"use client";
import { currency } from "@/lib/currency";
import { cartTotal, useCart } from "@/store/cart-store";
import { useCatalog } from "@/store/catalog-store";
import { ButtonLink } from "@/components/ui/Button";

export function CartSummary({
  checkout = false,
  shippingCents,
  shippingLabel,
}: {
  checkout?: boolean;
  shippingCents?: number | null;
  shippingLabel?: string;
}) {
  const items = useCart((s) => s.items);
  useCatalog((s) => s.products);
  const subtotal = cartTotal(items);
  const hasShipping = typeof shippingCents === "number" && shippingCents >= 0;
  const total = subtotal + (hasShipping ? shippingCents / 100 : 0);

  return (
    <div className="cart-summary">
      <p>
        <span>Subtotal</span>
        <strong>{currency(subtotal)}</strong>
      </p>
      <p>
        <span>Entrega</span>
        <span>
          {hasShipping
            ? shippingCents === 0
              ? shippingLabel || "Grátis"
              : currency(shippingCents / 100)
            : shippingLabel || "Calculada no checkout"}
        </span>
      </p>
      <div className="summary-total">
        <span>{hasShipping ? "Total" : "Total dos produtos"}</span>
        <strong>{currency(total)}</strong>
      </div>
      {!checkout && (
        <ButtonLink href="/checkout" className="w-full">
          Finalizar pedido
        </ButtonLink>
      )}
      <small>
        {hasShipping
          ? shippingLabel || "Frete calculado no servidor."
          : "As opções de entrega ou retirada configuradas pela loja são exibidas no checkout."}
      </small>
    </div>
  );
}
