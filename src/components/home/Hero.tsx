import Image from "next/image";
import Link from "next/link";
import { ArrowRight, ArrowDown } from "lucide-react";
import { Container } from "@/components/layout/Container";
import { STORE_MEDIA } from "@/lib/constants";

export function Hero() {
  return (
    <section className="hero" aria-labelledby="hero-title">
      <div className={`hero-photo ${STORE_MEDIA.heroImage ? "" : "hero-photo--editorial"}`}>
        {STORE_MEDIA.heroImage ? (
          <Image
            src={STORE_MEDIA.heroImage}
            alt="Seleção editorial Tobacco Hemp em composição escura com iluminação quente"
            fill
            priority
            sizes="(max-width: 767px) 100vw, 70vw"
          />
        ) : (
          <div className="editorial-backdrop" aria-hidden="true" />
        )}
      </div>
      <div className="hero-shade" />
      <Container>
        <div className="hero-copy">
          <p className="eyebrow">
            Qualidade · Variedade · Sempre com você
          </p>
          <h1 id="hero-title">
            SEU ESTILO.
            <br />
            SEUS <span>ESSENCIAIS.</span>
          </h1>
          <p className="hero-text">
            Acessórios que fazem parte da sua rotina.
            <br className="desktop-break" /> Escolha o que vai com você.
          </p>
          <div>
            <Link
              href="/loja"
              className="button button-primary"
            >
              Explorar catálogo <ArrowRight size={18} />
            </Link>
          </div>
          <div className="hero-detail">
            <span className="brand-line" />
            <span>Atitude nos detalhes.</span>
          </div>
        </div>
        <div className="hero-index">
          <span>01 / ESSENCIAIS</span>
          <a href="#categorias" aria-label="Explorar categorias">
            <ArrowDown size={18} />
          </a>
        </div>
      </Container>
    </section>
  );
}
