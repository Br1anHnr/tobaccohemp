"use client";

import { create } from "zustand";
import type { Product } from "@/types/product";
import type { Category } from "@/types/category";
import type { StorefrontCatalogStatus } from "@/lib/storefront";

interface CatalogState {
  products: Product[];
  categories: Category[];
  status: StorefrontCatalogStatus;
  hydrated: boolean;
  setCatalog: (products: Product[], categories: Category[], status?: StorefrontCatalogStatus) => void;
}

export const useCatalog = create<CatalogState>()(set => ({
  products: [],
  categories: [],
  status: "ok",
  hydrated: false,
  setCatalog: (products, categories, status = "ok") =>
    set({ products, categories, status, hydrated: true }),
}));

export const findProduct = (id: string): Product | undefined =>
  useCatalog.getState().products.find(product => product.id === id);

export const getProduct = (slug: string): Product | undefined =>
  useCatalog.getState().products.find(product => product.slug === slug);

export const getCategory = (slug: string): Category | undefined =>
  useCatalog.getState().categories.find(category => category.slug === slug);
