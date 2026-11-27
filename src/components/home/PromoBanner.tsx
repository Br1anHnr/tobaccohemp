import Image from "next/image";
import { Container } from "@/components/layout/Container";
import { ButtonLink } from "@/components/ui/Button";
import { Reveal } from "@/components/ui/Reveal";
import { STORE_MEDIA } from "@/lib/constants";

export function PromoBanner() {
  return (
    <section className="promo-section">
      <Container>
        <Reveal className="promo-banner">
          {STORE_MEDIA.promoImage ? (
            <Image src={STORE_MEDIA.promoImage} alt="" fill sizes="100vw" />
          ) : (
            <div className="editorial-backdrop editorial-backdrop--banner" aria-hidden="true" />
          )}
          <div className="promo-copy">
            <p className="eyebrow">Tudo no seu lugar</p>
            <h2>
              TUDO PARA
              <br />
              SUA <span>ROTINA.</span>
            </h2>
            <p>
              Os acessórios certos, juntos.
              <br />
              Conheça a seleção disponível na loja.
            </p>
            <ButtonLink href="/loja" variant="secondary">
              Explorar a loja
            </ButtonLink>
          </div>
          <span className="promo-caption">Organize. Leve. Repita.</span>
        </Reveal>
      </Container>
    </section>
  );
}
