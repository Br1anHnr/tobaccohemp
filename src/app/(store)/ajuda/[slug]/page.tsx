import { notFound } from "next/navigation";
import { Container } from "@/components/layout/Container";
import { PageIntro } from "@/components/layout/PageIntro";
import { ButtonLink } from "@/components/ui/Button";
import { STORE } from "@/lib/constants";

interface HelpPageContent {
  title: string;
  paragraphs: string[];
}

function buildPages(): Record<string, HelpPageContent> {
  const identification = [
    STORE.legalName || STORE.name,
    STORE.cnpj ? `CNPJ ${STORE.cnpj}` : "",
    STORE.address,
  ]
    .filter(Boolean)
    .join(" · ");

  const dpoContact = STORE.dpoEmail || STORE.email;

  return {
    trocas: {
      title: "Trocas e devoluções",
      paragraphs: [
        "As vendas online comerciais ainda não estão ativas neste ambiente. A política definitiva de trocas, devoluções e direito de arrependimento (7 dias corridos após o recebimento, conforme o Código de Defesa do Consumidor e o Decreto nº 7.962/2013) será publicada pela loja antes da liberação comercial.",
        "Para dúvidas sobre produtos ou atendimento, consulte os canais disponíveis na página de Contato.",
      ],
    },
    pagamentos: {
      title: "Formas de pagamento",
      paragraphs: [
        "As cobranças comerciais online permanecem desabilitadas até a conclusão da aprovação do gateway de pagamento e das etapas de liberação comercial.",
        "Nenhum dado completo de cartão é digitado ou armazenado neste site. Quando os pagamentos forem habilitados, a confirmação de pedidos dependerá exclusivamente de validação autenticada do provedor de pagamento.",
      ],
    },
    privacidade: {
      title: "Política de privacidade",
      paragraphs: [
        "Quando você cria uma conta ou salva endereços na Tobacco Hemp, os dados informados (nome, e-mail, telefone, senha armazenada exclusivamente em hash criptográfico e endereços de entrega) são persistidos em banco de dados PostgreSQL para autenticação, gestão cadastral e acompanhamento de pedidos.",
        "A autenticação utiliza cookies HttpOnly de sessão. Itens do carrinho, favoritos e confirmação de acesso 18+ ficam salvos localmente no navegador e podem ser removidos nas configurações do seu dispositivo.",
        dpoContact
          ? `Você pode exercer seus direitos como titular de dados (acesso, correção, portabilidade e solicitação de eliminação, observadas obrigações legais e fiscais, nos termos da LGPD — Lei nº 13.709/2018) pelo canal ${dpoContact}.`
          : "Os direitos previstos na LGPD (Lei nº 13.709/2018 — acesso, correção e solicitação de eliminação/anonimização, observadas obrigações legais) e o contato definitivo do encarregado de dados (DPO) serão formalizados e publicados antes da liberação comercial.",
      ],
    },
    termos: {
      title: "Termos de uso",
      paragraphs: [
        `Este ambiente pertence à ${identification}. O catálogo publicado é administrado pela loja e as vendas online comerciais permanecem pausadas até a liberação formal do checkout e das condições logísticas.`,
        "Nenhum pedido comercial é considerado confirmado sem aprovação efetiva pelo provedor de pagamento habilitado. Os termos comerciais completos serão disponibilizados antes da ativação das vendas online.",
      ],
    },
  };
}

export function generateStaticParams() {
  return ["trocas", "pagamentos", "privacidade", "termos"].map((slug) => ({ slug }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const pages = buildPages();
  return { title: pages[(await params).slug]?.title ?? "Ajuda" };
}

export default async function Page({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const pages = buildPages();
  const page = pages[(await params).slug];
  if (!page) notFound();
  return (
    <Container className="page-container">
      <PageIntro
        title={page.title.toUpperCase()}
        breadcrumbs={[{ label: page.title }]}
      />
      <div className="help-content">
        {page.paragraphs.map((paragraph, index) => (
          <p key={index}>{paragraph}</p>
        ))}
        <ButtonLink href="/contato" variant="secondary">
          Falar com a loja
        </ButtonLink>
      </div>
    </Container>
  );
}
