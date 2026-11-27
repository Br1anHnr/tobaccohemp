function envText(value: string | undefined): string {
  return (value ?? "").trim();
}

function safePublicUrl(value: string | undefined): string {
  const trimmed = envText(value);
  if (!trimmed) return "";
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) return trimmed;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" ? parsed.href : "";
  } catch {
    return "";
  }
}

export const STORE = {
  name: "Tobacco Hemp",
  logo: "/brand/tobacco-hemp-logo.png",
  legalName: envText(process.env.NEXT_PUBLIC_STORE_LEGAL_NAME),
  cnpj: envText(process.env.NEXT_PUBLIC_STORE_CNPJ),
  instagramHandle: envText(process.env.NEXT_PUBLIC_STORE_INSTAGRAM_HANDLE) || "@tobaccohemp",
  whatsapp: envText(process.env.NEXT_PUBLIC_STORE_WHATSAPP),
  instagramUrl: safePublicUrl(process.env.NEXT_PUBLIC_STORE_INSTAGRAM_URL),
  tiktokUrl: safePublicUrl(process.env.NEXT_PUBLIC_STORE_TIKTOK_URL),
  address: envText(process.env.NEXT_PUBLIC_STORE_ADDRESS),
  hours: envText(process.env.NEXT_PUBLIC_STORE_HOURS),
  email: envText(process.env.NEXT_PUBLIC_STORE_EMAIL),
  dpoEmail: envText(process.env.NEXT_PUBLIC_STORE_DPO_EMAIL),
};

/** Optional real editorial photos configured by the owner (never AI mock defaults). */
export const STORE_MEDIA = {
  heroImage: safePublicUrl(process.env.NEXT_PUBLIC_STORE_HERO_IMAGE_URL),
  promoImage: safePublicUrl(process.env.NEXT_PUBLIC_STORE_PROMO_IMAGE_URL),
  aboutImage: safePublicUrl(process.env.NEXT_PUBLIC_STORE_ABOUT_IMAGE_URL),
};

export const ASAAS_SANDBOX = {
  apiBase: "https://api-sandbox.asaas.com/v3",
  checkoutBase: "https://sandbox.asaas.com/checkoutSession/show",
  checkoutMinutes: 30,
  notice: "Asaas Sandbox · teste sintético sem valor financeiro",
};

export const STORAGE = {
  cart: "th-cart-v1",
  age: "th-age-confirmed",
  favorites: "th-favorites-v1",
  order: "th-demo-order",
  storefrontSandboxAttempt: "th-asaas-sandbox-attempt",
  adminSandboxAttempt: "th-admin-asaas-sandbox-attempt",
};

// Customer authentication is backed by the `/api/auth/*` routes and PostgreSQL/Neon.
export const AUTH = {
  enabled: true,
};

export const BRAZIL_STATES = [
  "AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT", "MS", "MG", "PA",
  "PB", "PR", "PE", "PI", "RJ", "RN", "RS", "RO", "RR", "SC", "SP", "SE", "TO",
] as const;
