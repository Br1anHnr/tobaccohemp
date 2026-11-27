import Image from "next/image";
import { Container } from "@/components/layout/Container";
import { PageIntro } from "@/components/layout/PageIntro";
import { ButtonLink } from "@/components/ui/Button";
import { STORE, STORE_MEDIA } from "@/lib/constants";

export const metadata = { title: "Sobre nós" };

export default function Page() {
  return (
    <Container className="page-container">
      <PageIntro
        title="ATITUDE NOS DETALHES"
        eyebrow="Sobre a Tobacco Hemp"
        breadcrumbs={[{ label: "Sobre nós" }]}
      />
      <div className="editorial-layout">
        <div className={`editorial-photo ${STORE_MEDIA.aboutImage ? "" : "editorial-photo--brand"}`}>
          {STORE_MEDIA.aboutImage ? (
            <Image
              src={STORE_MEDIA.aboutImage}
              alt="Composição editorial da Tobacco Hemp"
              fill
              sizes="(max-width: 767px) 100vw, 50vw"
            />
          ) : (
            <div className="editorial-brand-frame">
              <Image
                src={STORE.logo}
                alt="Tobacco Hemp"
                width={320}
                height={400}
                sizes="260px"
              />
            </div>
          )}
        </div>
        <div className="editorial-copy">
          <h2>
            Seu estilo encontra
            <br />
            seus essenciais.
          </h2>
          <p>
            A Tobacco Hemp é uma loja focada em variedade, novidades, acessórios
            e experiência de compra.
          </p>
          <p>
            Do case que organiza seus objetos à bolsa que acompanha seu dia,
            nossa seleção reúne pequenos detalhes para a sua rotina.
          </p>
          <ButtonLink href="/loja">Conhecer a seleção</ButtonLink>
        </div>
      </div>
    </Container>
  );
}
