"use client";
import { useEffect, useRef, type ReactNode } from "react";
import { MotionConfig } from "motion/react";
import { useCart } from "@/store/cart-store";
import { useAccount } from "@/store/account-store";
import { useCatalog } from "@/store/catalog-store";
import type { StorefrontCatalogStatus } from "@/lib/storefront";
import type { Product } from "@/types/product";
import type { Category } from "@/types/category";
import type { CustomerProfile } from "@/types/account";
import { CartDrawer } from "@/components/commerce/CartDrawer";
import { SearchOverlay } from "@/components/search/SearchOverlay";
import { AgeGate } from "@/components/age/AgeGate";
import { MobileMenu } from "./MobileMenu";
import { Modal } from "@/components/ui/Modal";
import { ButtonLink } from "@/components/ui/Button";

function AccountPreview() {
  const overlay = useCart((s) => s.overlay);
  const open = useCart((s) => s.setOverlay);
  const customer = useAccount((s) => s.customer);
  return (
    <Modal
      open={overlay === "account"}
      onClose={() => open(null)}
      title="Sua seleção, do seu jeito."
      description={
        customer
          ? `Você está conectado como ${customer.name} (${customer.email}).`
          : "Entre para acompanhar seus dados e pedidos, ou continue explorando como visitante."
      }
    >
      <div
        className="account-links"
        onClick={(e) => {
          if ((e.target as HTMLElement).closest("a")) open(null);
        }}
      >
        {customer ? (
          <ButtonLink href="/conta">Ir para minha conta</ButtonLink>
        ) : (
          <>
            <ButtonLink href="/conta/entrar">Entrar</ButtonLink>
            <ButtonLink href="/conta/cadastro" variant="secondary">
              Criar conta
            </ButtonLink>
          </>
        )}
        <ButtonLink href="/favoritos" variant="secondary">
          Ver meus favoritos
        </ButtonLink>
        <ButtonLink href="/carrinho" variant="ghost">
          Ver meu carrinho
        </ButtonLink>
      </div>
    </Modal>
  );
}

export function Providers({
  children,
  products,
  categories,
  catalogStatus = "ok",
  initialCustomer = null,
  authAvailable = false,
}: {
  children: ReactNode;
  products: Product[];
  categories: Category[];
  catalogStatus?: StorefrontCatalogStatus;
  initialCustomer?: CustomerProfile | null;
  authAvailable?: boolean;
}) {
  const storageError = useCart((s) => s.storageError);
  const appliedCustomerKey = useRef<string | null>(null);
  const sessionInitialized = useRef(false);
  const cartBooted = useRef(false);
  const initialCustomerKey = initialCustomer
    ? JSON.stringify([
        initialCustomer.name,
        initialCustomer.email,
        initialCustomer.phone,
        initialCustomer.city,
        initialCustomer.state,
        initialCustomer.addresses ?? [],
      ])
    : null;
  useEffect(() => {
    // Seed the runtime catalog before rehydrating the cart, whose `merge`
    // validates persisted items against the product list.
    useCatalog.getState().setCatalog(products, categories, catalogStatus);
    if (!cartBooted.current) {
      cartBooted.current = true;
      Promise.resolve(useCart.persist.rehydrate()).finally(() =>
        useCart.setState({ hydrated: true }),
      );
    }
    if (sessionInitialized.current && !initialCustomer) {
      return;
    }
    if (initialCustomer && appliedCustomerKey.current !== initialCustomerKey) {
      appliedCustomerKey.current = initialCustomerKey;
      sessionInitialized.current = true;
      useAccount.setState({
        customer: initialCustomer,
        profile: initialCustomer,
        hydrated: true,
        sessionChecked: true,
        sessionPending: false,
      });
      return;
    }
    if (sessionInitialized.current) {
      return;
    }
    sessionInitialized.current = true;
    const state = useAccount.getState();
    if (authAvailable && !state.customer && !state.sessionChecked) {
      useAccount.setState({ hydrated: true, sessionPending: true });
      void state.loadSession();
      return;
    }
    useAccount.setState({ hydrated: true });
  }, [products, categories, catalogStatus, initialCustomer, initialCustomerKey, authAvailable]);
  return (
    <MotionConfig reducedMotion="user">
      {children}
      {storageError && (
        <p className="storage-notice" role="status">
          O navegador não pôde salvar seu carrinho. Sua seleção permanece
          disponível nesta sessão.
        </p>
      )}
      <CartDrawer />
      <SearchOverlay />
      <MobileMenu />
      <AccountPreview />
      <AgeGate />
    </MotionConfig>
  );
}
