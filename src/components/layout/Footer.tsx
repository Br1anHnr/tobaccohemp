import Link from "next/link";
import { ArrowUpRight, Camera as Instagram } from "lucide-react";
import { Container } from "./Container";
import { Logo } from "./Logo";
import { getStorefrontCategories } from "@/lib/storefront";
import { STORE } from "@/lib/constants";

export async function Footer() {
  const categories = await getStorefrontCategories();
  const legalDetails = [STORE.legalName, STORE.cnpj ? `CNPJ ${STORE.cnpj}` : "", STORE.address]
    .filter(Boolean)
    .join(" · ");

  return (
    <footer className="footer">
      <Container>
        <div className="footer-grid">
          <div className="footer-brand">
            <Link href="/" prefetch={false} aria-label="Tobacco Hemp — início">
              <Logo />
            </Link>
            <p>
              Seu estilo.
              <br />
              Seus essenciais.
            </p>
            {STORE.instagramUrl ? (
              <a
                href={STORE.instagramUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="footer-social"
              >
                <Instagram size={16} /> {STORE.instagramHandle}{" "}
                <ArrowUpRight size={14} />
              </a>
            ) : (
              <Link href="/contato" prefetch={false} className="footer-social">
                <Instagram size={16} /> {STORE.instagramHandle}{" "}
                <ArrowUpRight size={14} />
              </Link>
            )}
          </div>
          <div>
            <h3>Institucional</h3>
            <Link href="/sobre" prefetch={false}>Sobre nós</Link>
            <Link href="/contato" prefetch={false}>Nossa loja</Link>
            <Link href="/contato" prefetch={false}>Contato</Link>
          </div>
          <div>
            <h3>Ajuda</h3>
            <Link href="/ajuda/trocas" prefetch={false}>Trocas e devoluções</Link>
            <Link href="/ajuda/pagamentos" prefetch={false}>Formas de pagamento</Link>
            <Link href="/ajuda/privacidade" prefetch={false}>Política de privacidade</Link>
            <Link href="/ajuda/termos" prefetch={false}>Termos de uso</Link>
          </div>
          <div>
            <h3>Categorias</h3>
            {categories.length > 0 ? (
              categories.map((c) => (
                <Link key={c.slug} href={`/categoria/${c.slug}`} prefetch={false}>
                  {c.name}
                </Link>
              ))
            ) : (
              <Link href="/loja" prefetch={false}>Ver loja</Link>
            )}
          </div>
          <div>
            <h3>Atendimento</h3>
            {STORE.whatsapp ? (
              <a
                href={`https://wa.me/${STORE.whatsapp.replace(/\D/g, "")}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                WhatsApp: {STORE.whatsapp}
              </a>
            ) : (
              <Link href="/contato" prefetch={false}>Canais de atendimento</Link>
            )}
            {STORE.email && <a href={`mailto:${STORE.email}`}>{STORE.email}</a>}
            {STORE.hours && <p>{STORE.hours}</p>}
          </div>
        </div>
        <div className="footer-bottom">
          <p>
            © {new Date().getFullYear()} {STORE.name}. Todos os direitos reservados.
            {legalDetails ? ` ${legalDetails}.` : ""}
          </p>
          <span>Feito para acompanhar o seu estilo.</span>
        </div>
      </Container>
    </footer>
  );
}
