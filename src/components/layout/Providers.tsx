"use client";
import { useEffect, useRef, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { MotionConfig } from "motion/react";
import { useCart } from "@/store/cart-store";
import { useAccount } from "@/store/account-store";
import { useCatalog } from "@/store/catalog-store";
import {
  CATALOG_SYNC_CHANNEL,
  CATALOG_SYNC_STORAGE_KEY,
  computeCatalogSignature,
} from "@/lib/catalog-sync";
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
  const router = useRouter();
  const pathname = usePathname();
  const appliedCustomerKey = useRef<string | null>(null);
  const sessionInitialized = useRef(false);
  const cartBooted = useRef(false);
  const catalogSignature = useRef<string>(computeCatalogSignature(products, categories));
  const catalogServerVersion = useRef<string>("");
  const syncingCatalog = useRef(false);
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
    catalogSignature.current = computeCatalogSignature(products, categories);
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

  useEffect(() => {
    const controller = new AbortController();
    const skipRouterRefresh =
      pathname === "/checkout" ||
      pathname === "/conta/entrar" ||
      pathname === "/conta/cadastro" ||
      pathname === "/conta/redefinir-senha";

    const syncCatalog = async (force = false) => {
      if (syncingCatalog.current) return;
      if (!force && document.visibilityState !== "visible") return;
      syncingCatalog.current = true;
      try {
        const query = catalogServerVersion.current
          ? `?version=${encodeURIComponent(catalogServerVersion.current)}`
          : "";
        const response = await fetch(`/api/storefront/catalog${query}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok || controller.signal.aborted) return;
        const body = await response.json().catch(() => null);
        const data = body?.data as
          | {
              changed?: boolean;
              version?: string;
              status?: StorefrontCatalogStatus;
              products?: Product[];
              categories?: Category[];
            }
          | undefined;
        if (!data || controller.signal.aborted) return;
        if (typeof data.version === "string" && data.version) {
          catalogServerVersion.current = data.version;
        }
        if (
          data.changed &&
          data.status === "ok" &&
          Array.isArray(data.products) &&
          Array.isArray(data.categories)
        ) {
          const nextSig = computeCatalogSignature(data.products, data.categories);
          if (nextSig !== catalogSignature.current) {
            catalogSignature.current = nextSig;
            useCatalog.getState().setCatalog(data.products, data.categories, "ok");
            if (!skipRouterRefresh) {
              router.refresh();
            }
          }
        }
      } catch {
        /* Background catalog sync is best-effort. */
      } finally {
        syncingCatalog.current = false;
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === "visible") void syncCatalog();
    };
    const onFocus = () => {
      void syncCatalog();
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === CATALOG_SYNC_STORAGE_KEY) {
        catalogServerVersion.current = "";
        void syncCatalog(true);
      }
    };

    let channel: BroadcastChannel | null = null;
    try {
      if ("BroadcastChannel" in window) {
        channel = new BroadcastChannel(CATALOG_SYNC_CHANNEL);
        channel.onmessage = () => {
          catalogServerVersion.current = "";
          void syncCatalog(true);
        };
      }
    } catch {
      channel = null;
    }

    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", onFocus);
    window.addEventListener("storage", onStorage);
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") void syncCatalog();
    }, 15_000);

    return () => {
      controller.abort();
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("storage", onStorage);
      try {
        channel?.close();
      } catch {
        /* Ignore close errors. */
      }
    };
  }, [pathname, router]);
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
