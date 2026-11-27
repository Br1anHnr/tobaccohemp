import { Container } from "@/components/layout/Container";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { CategoryCard } from "@/components/commerce/CategoryCard";
import { Reveal } from "@/components/ui/Reveal";
import { getStorefrontCatalog } from "@/lib/storefront";

export async function CategoriesSection() {
  const { status, categories } = await getStorefrontCatalog();
  return (
    <section id="categorias" className="section categories-section">
      <Container>
        <Reveal>
          <SectionHeading
            eyebrow="Encontre o seu"
            title="ESCOLHA SEU ESTILO"
            action={{ label: "Todas as categorias", href: "/categorias" }}
          />
          {status === "error" ? (
            <div className="empty-state compact" role="alert">
              <h3>Catálogo temporariamente indisponível.</h3>
              <p>Não foi possível carregar as categorias agora. Tente novamente em instantes.</p>
            </div>
          ) : categories.length > 0 ? (
            <div className="categories-row">
              {categories.map((category) => (
                <CategoryCard key={category.slug} category={category} />
              ))}
            </div>
          ) : (
            <div className="empty-state compact">
              <h3>Categorias em preparação.</h3>
              <p>As categorias aparecerão aqui assim que os produtos forem publicados no catálogo.</p>
            </div>
          )}
        </Reveal>
      </Container>
    </section>
  );
}
