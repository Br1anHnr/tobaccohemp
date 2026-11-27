import { Suspense } from "react";
import type { Metadata } from "next";
import { connection } from "next/server";
import { Container } from "@/components/layout/Container";
import { PageIntro } from "@/components/layout/PageIntro";
import { Catalog } from "@/components/commerce/Catalog";
import { ProductGridSkeleton } from "@/components/ui/Skeleton";
import { getStorefrontCatalog } from "@/lib/storefront";

export const revalidate = 60;

export const metadata: Metadata = {
  title: "Loja",
  description:
    "Encontre acessórios selecionados para acompanhar a sua rotina.",
};
export default async function ShopPage() {
  const catalog = await getStorefrontCatalog();
  if (catalog.status === "error") await connection();
  return (
    <Container className="page-container">
      <PageIntro
        title="SEUS PRÓXIMOS ESSENCIAIS"
        text="Escolha os detalhes que acompanham o seu estilo."
        eyebrow="Explore a seleção"
        breadcrumbs={[{ label: "Loja" }]}
      />
      <Suspense fallback={<ProductGridSkeleton label="Carregando catálogo…" />}>
        <Catalog
          initialProducts={catalog.products}
          initialCategories={catalog.categories}
          initialStatus={catalog.status}
        />
      </Suspense>
    </Container>
  );
}
