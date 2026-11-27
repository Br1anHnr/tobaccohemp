import {
  MessageCircle,
  Camera as Instagram,
  MapPin,
  Clock3,
  Mail,
  Building2,
} from "lucide-react";
import { Container } from "@/components/layout/Container";
import { PageIntro } from "@/components/layout/PageIntro";
import { STORE } from "@/lib/constants";

export const metadata = { title: "Contato" };

export default function Page() {
  const contacts = [
    {
      icon: MessageCircle,
      title: "WhatsApp",
      value: STORE.whatsapp || "Canal oficial em configuração pela loja",
      href: STORE.whatsapp
        ? `https://wa.me/${STORE.whatsapp.replace(/\D/g, "")}`
        : "",
    },
    {
      icon: Instagram,
      title: "Instagram",
      value: STORE.instagramHandle,
      href: STORE.instagramUrl,
    },
    {
      icon: MapPin,
      title: "Loja física",
      value: STORE.address || "Endereço físico em configuração pela loja",
      href: "",
    },
    {
      icon: Clock3,
      title: "Horário",
      value: STORE.hours || "Horário de atendimento em configuração pela loja",
      href: "",
    },
    ...(STORE.email
      ? [
          {
            icon: Mail,
            title: "E-mail",
            value: STORE.email,
            href: `mailto:${STORE.email}`,
          },
        ]
      : []),
    ...(STORE.legalName || STORE.cnpj
      ? [
          {
            icon: Building2,
            title: "Identificação",
            value: [STORE.legalName, STORE.cnpj ? `CNPJ ${STORE.cnpj}` : ""]
              .filter(Boolean)
              .join(" · "),
            href: "",
          },
        ]
      : []),
  ];

  return (
    <Container className="page-container">
      <PageIntro
        title="CONVERSE COM A GENTE"
        text="Dúvidas sobre um acessório ou sobre sua conta?"
        eyebrow="Atendimento"
        breadcrumbs={[{ label: "Contato" }]}
      />
      <div className="contact-grid">
        {contacts.map((c) => (
          <section key={c.title}>
            <c.icon size={28} strokeWidth={1.3} />
            <h2>{c.title}</h2>
            {c.href ? (
              <a
                href={c.href}
                target={c.href.startsWith("http") ? "_blank" : undefined}
                rel={c.href.startsWith("http") ? "noopener noreferrer" : undefined}
              >
                {c.value} {c.href.startsWith("http") ? "↗" : ""}
              </a>
            ) : (
              <p>{c.value}</p>
            )}
          </section>
        ))}
      </div>
    </Container>
  );
}
