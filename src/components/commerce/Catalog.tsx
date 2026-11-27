"use client";
import { startTransition, useMemo, useOptimistic, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Search, SlidersHorizontal, X } from "lucide-react";
import { useCatalog } from "@/store/catalog-store";
import type { StorefrontCatalogStatus } from "@/lib/storefront";
import type { Product } from "@/types/product";
import type { Category } from "@/types/category";
import { currency } from "@/lib/currency";
import { normalize } from "@/lib/utils";
import { ButtonLink } from "@/components/ui/Button";
import { ProductGrid } from "./ProductGrid";

export function Catalog({
  categorySlug,
  initialProducts,
  initialCategories,
  initialStatus,
}: {
  categorySlug?: string;
  initialProducts?: Product[];
  initialCategories?: Category[];
  initialStatus?: StorefrontCatalogStatus;
}) {
  const storeHydrated = useCatalog((s) => s.hydrated);
  const storeProducts = useCatalog((s) => s.products);
  const storeCategories = useCatalog((s) => s.categories);
  const storeStatus = useCatalog((s) => s.status);
  const products = storeHydrated || !initialProducts ? storeProducts : initialProducts;
  const categories = storeHydrated || !initialCategories ? storeCategories : initialCategories;
  const catalogStatus = storeHydrated || !initialStatus ? storeStatus : initialStatus;
  const brands = [...new Set(products.map((p) => p.brand))];
  const router = useRouter();
  const searchParams = useSearchParams();
  const [optimisticQuery, setOptimisticQuery] = useOptimistic(
    searchParams.toString(),
  );
  const params = new URLSearchParams(optimisticQuery);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const category = categorySlug ?? params.get("categoria") ?? "";
  const brand = params.get("marca") ?? "";
  const onlyNew = params.get("novidades") === "1";
  const sort = params.get("ordem") ?? "destaques";
  const query = params.get("q") ?? "";
  const needle = normalize(query.trim());
  const catalogMaxPrice = useMemo(
    () => Math.max(200, Math.ceil(Math.max(0, ...products.map((p) => p.price)) / 10) * 10),
    [products],
  );
  const requestedMax = Number(params.get("preco") ?? catalogMaxPrice);
  const maxPrice = Number.isFinite(requestedMax)
    ? Math.max(0, Math.min(catalogMaxPrice, requestedMax))
    : catalogMaxPrice;
  const change = (key: string, value: string) => {
    const next = new URLSearchParams(params.toString());
    if (value) next.set(key, value);
    else next.delete(key);
    startTransition(() => {
      setOptimisticQuery(next.toString());
      router.replace(
        `${categorySlug ? `/categoria/${categorySlug}` : "/loja"}${next.size ? `?${next.toString()}` : ""}`,
        { scroll: false },
      );
    });
  };
  const clearAll = () => {
    startTransition(() => {
      setOptimisticQuery("");
      router.replace(categorySlug ? `/categoria/${categorySlug}` : "/loja", {
        scroll: false,
      });
    });
  };

  const activeFilters = [
    ...(!categorySlug && category
      ? [
          {
            key: "categoria",
            label: `Categoria: ${categories.find((c) => c.slug === category)?.name ?? category}`,
            onClear: () => change("categoria", ""),
          },
        ]
      : []),
    ...(brand
      ? [
          {
            key: "marca",
            label: `Coleção: ${brand}`,
            onClear: () => change("marca", ""),
          },
        ]
      : []),
    ...(onlyNew
      ? [
          {
            key: "novidades",
            label: "Apenas novidades",
            onClear: () => change("novidades", ""),
          },
        ]
      : []),
    ...(maxPrice < catalogMaxPrice
      ? [
          {
            key: "preco",
            label: `Até ${currency(maxPrice)}`,
            onClear: () => change("preco", ""),
          },
        ]
      : []),
    ...(query.trim()
      ? [
          {
            key: "q",
            label: `Busca: “${query.trim()}”`,
            onClear: () => change("q", ""),
          },
        ]
      : []),
  ];
  const sidebarFilterCount = activeFilters.filter((f) => f.key !== "q").length;
  const visible = useMemo(
    () =>
      products
        .filter(
          (p) =>
            (!category || p.categorySlug === category) &&
            (!brand || p.brand === brand) &&
            (!onlyNew || p.isNew) &&
            p.price <= maxPrice &&
            (!needle ||
              normalize(
                [p.name, p.brand, p.category, p.description, ...p.tags].join(" "),
              ).includes(needle)),
        )
        .sort((a, b) =>
          sort === "menor"
            ? a.price - b.price
            : sort === "maior"
              ? b.price - a.price
              : sort === "novidades"
                ? Number(b.isNew) - Number(a.isNew)
                : Number(b.isFeatured) - Number(a.isFeatured),
        ),
    [category, brand, onlyNew, maxPrice, sort, needle, products],
  );

  if (catalogStatus === "error") {
    return (
      <div className="empty-state compact" role="alert">
        <h2>Catálogo temporariamente indisponível.</h2>
        <p>Não foi possível carregar os produtos do banco de dados no momento. Tente novamente em instantes.</p>
        <button
          type="button"
          className="button button-secondary"
          onClick={() => router.refresh()}
        >
          Tentar novamente
        </button>
      </div>
    );
  }

  if (products.length === 0) {
    return (
      <div className="empty-state compact">
        <h2>Catálogo em preparação.</h2>
        <p>Ainda não há produtos publicados na vitrine. Novos acessórios aparecerão aqui assim que cadastrados pela loja.</p>
        <ButtonLink href="/contato" variant="secondary">
          Falar com a loja
        </ButtonLink>
      </div>
    );
  }

  return (
    <div className="catalog">
      <div className="catalog-toolbar">
        <form
          role="search"
          className="catalog-search"
          onSubmit={(e) => e.preventDefault()}
        >
          <Search size={16} aria-hidden="true" />
          <label htmlFor="catalog-q" className="sr-only">
            Buscar no catálogo
          </label>
          <input
            id="catalog-q"
            type="search"
            placeholder="Buscar no catálogo"
            value={query}
            maxLength={80}
            onChange={(e) => change("q", e.target.value)}
          />
          {query && (
            <button
              type="button"
              aria-label="Limpar busca"
              onClick={() => change("q", "")}
            >
              <X size={15} />
            </button>
          )}
        </form>
        <span role="status">
          {visible.length} {visible.length === 1 ? "produto" : "produtos"}
        </span>
        <button
          type="button"
          className="filter-toggle button button-secondary"
          aria-expanded={filtersOpen}
          aria-controls="catalog-filters"
          onClick={() => setFiltersOpen(!filtersOpen)}
        >
          <SlidersHorizontal size={16} aria-hidden="true" /> Filtros
          {sidebarFilterCount > 0 && (
            <span className="filter-count">{sidebarFilterCount}</span>
          )}
        </button>
        <label className="sort-label">
          Ordenar por{" "}
          <select
            aria-label="Ordenar por"
            value={sort}
            onChange={(e) => change("ordem", e.target.value)}
          >
            <option value="destaques">Destaques</option>
            <option value="menor">Menor preço</option>
            <option value="maior">Maior preço</option>
            <option value="novidades">Novidades</option>
          </select>
        </label>
      </div>
      {activeFilters.length > 0 && (
        <div className="active-filters" aria-label="Filtros ativos">
          {activeFilters.map((filter) => (
            <button
              key={filter.key}
              type="button"
              className="filter-chip"
              onClick={filter.onClear}
            >
              <span>{filter.label}</span>
              <X size={13} aria-hidden="true" />
            </button>
          ))}
          {activeFilters.length > 1 && (
            <button type="button" className="text-link" onClick={clearAll}>
              Limpar tudo
            </button>
          )}
        </div>
      )}
      <div className="catalog-layout">
        <aside
          id="catalog-filters"
          className={`filters ${filtersOpen ? "is-open" : ""}`}
        >
          <h2>
            <SlidersHorizontal size={17} /> Filtrar seleção
          </h2>
          {!categorySlug && (
            <label>
              Categoria
              <select
                aria-label="Categoria"
                value={category}
                onChange={(e) => change("categoria", e.target.value)}
              >
                <option value="">Todas as categorias</option>
                {categories.map((c) => (
                  <option key={c.slug} value={c.slug}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            Coleção
            <select
              aria-label="Coleção"
              value={brand}
              onChange={(e) => change("marca", e.target.value)}
            >
              <option value="">Todas as coleções</option>
              {brands.map((b) => (
                <option key={b}>{b}</option>
              ))}
            </select>
          </label>
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={onlyNew}
              onChange={(e) => change("novidades", e.target.checked ? "1" : "")}
            />{" "}
            Apenas novidades
          </label>
          <label>
            Até {currency(maxPrice)}
            <input
              type="range"
              min="0"
              max={catalogMaxPrice}
              step="5"
              value={maxPrice}
              onChange={(e) => change("preco", e.target.value)}
            />
          </label>
          <button type="button" className="text-link" onClick={clearAll}>
            <X size={14} aria-hidden="true" /> Limpar filtros
          </button>
        </aside>
        <div>
          {visible.length ? (
            <ProductGrid products={visible} />
          ) : (
            <div className="empty-state compact">
              <h2>
                {query
                  ? `Nenhum resultado para “${query}”.`
                  : "Nenhum produto nesta seleção."}
              </h2>
              <p>
                {query
                  ? "Revise a grafia ou tente outro termo do catálogo."
                  : "Experimente outra categoria ou ajuste os filtros."}
              </p>
              <button
                type="button"
                className="button button-secondary"
                onClick={clearAll}
              >
                Limpar filtros
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
