import { Container } from "@/components/layout/Container";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { ProductGrid } from "@/components/commerce/ProductGrid";
import { Reveal } from "@/components/ui/Reveal";
import { ButtonLink } from "@/components/ui/Button";
import { getStorefrontCatalog } from "@/lib/storefront";

export async function FeaturedProducts() {
  const { status, products } = await getStorefrontCatalog();
  const featured = products.filter((p) => p.isFeatured);
  const displayed = featured.length > 0 ? featured : products.slice(0, 4);

  return (
    <section className="section featured-section">
      <Container>
        <Reveal>
          <SectionHeading
            eyebrow="Nossa seleção"
            title="PRODUTOS EM DESTAQUE"
            action={{ label: "Ver todos os produtos", href: "/loja" }}
          />
          {status === "error" ? (
            <div className="empty-state compact" role="alert">
              <h3>Catálogo temporariamente indisponível.</h3>
              <p>Não foi possível consultar os produtos no momento. Tente novamente em instantes.</p>
            </div>
          ) : displayed.length > 0 ? (
            <ProductGrid products={displayed} />
          ) : (
            <div className="empty-state compact">
              <h3>Catálogo em preparação.</h3>
              <p>Novos acessórios serão publicados em breve pela loja.</p>
              <ButtonLink href="/contato" variant="secondary">
                Falar com a loja
              </ButtonLink>
            </div>
          )}
        </Reveal>
      </Container>
    </section>
  );
}
