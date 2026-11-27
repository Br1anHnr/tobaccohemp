"use client";

import { createContext, useContext } from "react";
import type { AdminUser } from "@/shared/contracts/admin";

export interface AdminContextValue {
  user: AdminUser | null;
  sandboxEnabled: boolean;
  environmentLabel: string;
}

export const AdminSessionContext = createContext<AdminContextValue>({
  user: null,
  sandboxEnabled: false,
  environmentLabel: "Operação",
});

export function useAdminSession() {
  return useContext(AdminSessionContext);
}
