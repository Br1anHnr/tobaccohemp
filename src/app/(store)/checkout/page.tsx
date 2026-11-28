import type { Metadata } from "next";
import { Suspense } from "react";
import { Container } from "@/components/layout/Container";
import { PageIntro } from "@/components/layout/PageIntro";
import { CheckoutForm } from "@/components/commerce/CheckoutForm";
import { sandboxEnabled } from "@/modules/orders/infrastructure/asaas-client";
import { previewAllowlistRequired } from "@/modules/orders/infrastructure/asaas-customer-access";

export const metadata: Metadata = { title: "Checkout" };
export const revalidate = 60;

export default function Page() {
  return (
    <Container className="page-container">
      <PageIntro
        title="FINALIZAR PEDIDO"
        eyebrow="Checkout"
        breadcrumbs={[
          { label: "Carrinho", href: "/carrinho" },
          { label: "Checkout" },
        ]}
      />
      <Suspense fallback={<p role="status">Carregando sua seleção…</p>}>
        <CheckoutForm initialSandboxAvailable={sandboxEnabled() && !previewAllowlistRequired()} />
      </Suspense>
    </Container>
  );
}
