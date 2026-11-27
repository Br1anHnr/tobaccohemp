import type { Metadata } from "next";
import { AdminShell } from "@/components/admin/AdminShell";
import { adminSandboxEnabled, sandboxEnabled } from "@/modules/orders/infrastructure/asaas-client";
import "@/styles/admin.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Painel administrativo",
};

function resolveEnvironmentLabel(): string {
  if (process.env.VERCEL_ENV === "preview") return "Homologação";
  if (process.env.VERCEL_ENV === "production") return "Produção";
  return "Ambiente local";
}

export default function AdminLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <AdminShell
      sandboxEnabled={sandboxEnabled() || adminSandboxEnabled()}
      environmentLabel={resolveEnvironmentLabel()}
    >
      {children}
    </AdminShell>
  );
}
