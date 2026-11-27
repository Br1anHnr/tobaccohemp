import type { Metadata } from "next";
import { Container } from "@/components/layout/Container";
import { PageIntro } from "@/components/layout/PageIntro";
import { CategoryCard } from "@/components/commerce/CategoryCard";
import { ButtonLink } from "@/components/ui/Button";
import { getStorefrontCatalog } from "@/lib/storefront";

export const metadata: Metadata = { title: "Categorias" };
export const revalidate = 60;

export default async function CategoriesPage() {
  const { status, categories } = await getStorefrontCatalog();
  return (
    <Container className="page-container">
      <PageIntro
        title="ESCOLHA SEU ESTILO"
        text="Cada categoria, uma forma de acompanhar sua rotina."
        breadcrumbs={[{ label: "Categorias" }]}
      />
      {status === "error" ? (
        <div className="empty-state compact" role="alert">
          <h2>Catálogo temporariamente indisponível.</h2>
          <p>Não foi possível carregar as categorias no momento. Tente novamente em instantes.</p>
        </div>
      ) : categories.length > 0 ? (
        <div className="category-index">
          {categories.map((c) => (
            <div key={c.slug}>
              <CategoryCard category={c} />
              <p>{c.description}</p>
            </div>
          ))}
        </div>
      ) : (
        <div className="empty-state compact">
          <h2>Nenhuma categoria publicada no momento.</h2>
          <p>Assim que os produtos forem cadastrados e ativados, as categorias aparecerão aqui.</p>
          <ButtonLink href="/contato" variant="secondary">
            Falar com a loja
          </ButtonLink>
        </div>
      )}
    </Container>
  );
}
