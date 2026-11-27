"use client";

import { useEffect, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { MotionConfig } from "motion/react";
import type { AdminUser } from "@/shared/contracts/admin";
import { AdminSidebar } from "./AdminSidebar";
import { AdminTopbar } from "./AdminTopbar";
import { AdminSessionGate } from "./AdminSessionGate";
import { AdminSessionContext } from "./AdminSessionContext";

const sectionFor = (pathname: string) => {
  if (pathname === "/admin") return "Visão geral";
  if (pathname.startsWith("/admin/clientes")) return "Clientes";
  if (pathname.startsWith("/admin/produtos")) return "Produtos & estoque";
  if (pathname.startsWith("/admin/categorias")) return "Categorias";
  if (pathname.startsWith("/admin/teste-pagamento")) return "Teste de pagamento (Sandbox)";
  if (pathname.startsWith("/admin/asaas")) return "Asaas Sandbox";
  if (pathname.startsWith("/admin/pedidos")) return "Pedidos";
  return "Painel administrativo";
};

export function AdminShell({
  children,
  sandboxEnabled = false,
  environmentLabel = "Operação",
}: {
  children: ReactNode;
  sandboxEnabled?: boolean;
  environmentLabel?: string;
}) {
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);
  const [user, setUser] = useState<AdminUser | null>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const canUseSandbox = sandboxEnabled && user?.role === "admin";

  if (pathname === "/admin/login") {
    return (
      <main id="admin-main" className="admin-login">
        <AdminSessionGate onUserChange={setUser}>{children}</AdminSessionGate>
      </main>
    );
  }

  return (
    <AdminSessionContext.Provider value={{ user, sandboxEnabled, environmentLabel }}>
      <MotionConfig reducedMotion="user">
        <a href="#admin-main" className="skip-link">
          Pular para o conteúdo
        </a>
        <div className="admin-shell">
          <AdminSidebar
            open={menuOpen}
            onClose={() => setMenuOpen(false)}
            sandboxEnabled={canUseSandbox}
          />
          {menuOpen && (
            <button
              type="button"
              className="admin-backdrop"
              aria-label="Fechar menu"
              onClick={() => setMenuOpen(false)}
            />
          )}
          <div className="admin-main">
            <AdminTopbar
              section={sectionFor(pathname)}
              environmentLabel={environmentLabel}
              onMenu={() => setMenuOpen(true)}
            />
            <main id="admin-main" tabIndex={-1}>
              <div className="admin-content">
                <AdminSessionGate onUserChange={setUser}>{children}</AdminSessionGate>
              </div>
            </main>
          </div>
        </div>
      </MotionConfig>
    </AdminSessionContext.Provider>
  );
}
