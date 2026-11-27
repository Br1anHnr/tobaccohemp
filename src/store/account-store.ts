"use client";
import { create } from "zustand";
import {
  authClient,
  fetchCustomerSessionResult,
  type SignInInput,
  type SignUpInput,
} from "@/lib/auth";
import type {
  AuthResult,
  CustomerAddress,
  CustomerAddressInput,
  CustomerProfile,
} from "@/types/account";

const emptyProfile: CustomerProfile = {
  name: "",
  email: "",
  phone: "",
  city: "",
  state: "",
  addresses: [],
};

interface AccountState {
  hydrated: boolean;
  sessionPending: boolean;
  sessionChecked: boolean;
  addressesLoaded: boolean;
  addressesLoading: boolean;
  addressesError: string | null;
  /** Signed-in customer, or null for guests. */
  customer: CustomerProfile | null;
  /** Profile shown in the authenticated customer area. */
  profile: CustomerProfile;
  loadSession: () => Promise<void>;
  refreshAddresses: () => Promise<AuthResult>;
  signIn: (input: SignInInput) => Promise<AuthResult>;
  signUp: (input: SignUpInput) => Promise<AuthResult>;
  signOut: () => Promise<void>;
  saveProfile: (profile: CustomerProfile) => Promise<AuthResult>;
  saveAddress: (input: CustomerAddressInput) => Promise<AuthResult>;
  updateAddress: (id: string, input: CustomerAddressInput) => Promise<AuthResult>;
  deleteAddress: (id: string) => Promise<AuthResult>;
}

let inflightSession: Promise<void> | null = null;
let inflightAddresses: Promise<AuthResult> | null = null;
let addressRevision = 0;

function applyAddresses(
  customer: CustomerProfile,
  addresses: CustomerAddress[],
): CustomerProfile {
  const primary = addresses.find((a) => a.isDefault) ?? addresses[0];
  return {
    ...customer,
    city: customer.city || primary?.city || "",
    state: customer.state || primary?.state || "",
    addresses,
  };
}

export const useAccount = create<AccountState>()((set, get) => ({
  hydrated: false,
  sessionPending: false,
  sessionChecked: false,
  addressesLoaded: false,
  addressesLoading: false,
  addressesError: null,
  customer: null,
  profile: emptyProfile,
  loadSession: async () => {
    if (inflightSession) return inflightSession;
    set({ sessionPending: true });
    inflightSession = fetchCustomerSessionResult()
      .then((result) => {
        if (!result.ok) {
          set({ sessionPending: false, sessionChecked: true });
          return;
        }
        if (result.account) {
          set({
            customer: result.account,
            profile: result.account,
            sessionChecked: true,
            sessionPending: false,
            addressesLoaded: true,
            addressesError: null,
          });
        } else {
          set({
            customer: null,
            profile: emptyProfile,
            sessionChecked: true,
            sessionPending: false,
            addressesLoaded: false,
            addressesError: null,
          });
        }
      })
      .catch(() => {
        set({ sessionPending: false, sessionChecked: true });
      })
      .finally(() => {
        inflightSession = null;
      });
    return inflightSession;
  },
  refreshAddresses: async () => {
    const current = get().customer;
    if (!current) {
      return {
        ok: false,
        code: "unauthorized",
        message: "Entre na sua conta para carregar seus endereços.",
      };
    }
    if (inflightAddresses) return inflightAddresses;
    const revision = addressRevision;
    set({ addressesLoading: true, addressesError: null });
    inflightAddresses = authClient
      .fetchAddresses()
      .then((result): AuthResult => {
        const latest = get().customer;
        if (latest?.email !== current.email || revision !== addressRevision) {
          set({ addressesLoading: false });
          return { ok: true };
        }
        if (result.ok && Array.isArray(result.addresses)) {
          const next = applyAddresses(latest, result.addresses);
          set({
            customer: next,
            profile: next,
            addressesLoaded: true,
            addressesLoading: false,
            addressesError: null,
          });
          return result;
        }
        if (!result.ok && result.code === "unauthorized") {
          set({
            customer: null,
            profile: emptyProfile,
            sessionChecked: true,
            addressesLoaded: false,
            addressesLoading: false,
            addressesError:
              "Sua sessão expirou. Entre novamente para carregar seus endereços.",
          });
          return result;
        }
        const failureMessage = !result.ok
          ? result.message
          : "Não foi possível carregar seus endereços salvos.";
        set({
          addressesLoading: false,
          addressesError: failureMessage,
        });
        return result.ok
          ? { ok: false, code: "server", message: failureMessage }
          : result;
      })
      .catch((): AuthResult => {
        const message = "Não foi possível carregar seus endereços salvos.";
        if (get().customer?.email === current.email && revision === addressRevision) {
          set({ addressesLoading: false, addressesError: message });
        }
        return { ok: false, code: "network", message };
      })
      .finally(() => {
        inflightAddresses = null;
      });
    return inflightAddresses;
  },
  signIn: async (input) => {
    const result = await authClient.signIn(input);
    if (result.ok && result.account) {
      addressRevision++;
      set({
        customer: result.account,
        profile: result.account,
        sessionChecked: true,
        sessionPending: false,
        addressesLoaded: true,
        addressesLoading: false,
        addressesError: null,
      });
    }
    return result;
  },
  signUp: async (input) => {
    const result = await authClient.signUp(input);
    if (result.ok && result.account) {
      addressRevision++;
      set({
        customer: result.account,
        profile: result.account,
        sessionChecked: true,
        sessionPending: false,
        addressesLoaded: true,
        addressesLoading: false,
        addressesError: null,
      });
    }
    return result;
  },
  signOut: async () => {
    await authClient.signOut();
    addressRevision++;
    set({
      customer: null,
      profile: emptyProfile,
      sessionChecked: true,
      sessionPending: false,
      addressesLoaded: false,
      addressesLoading: false,
      addressesError: null,
    });
  },
  saveProfile: async (profile) => {
    if (!get().customer) {
      return {
        ok: false,
        code: "unauthorized",
        message: "Entre na sua conta para atualizar seus dados.",
      };
    }
    const result = await authClient.updateProfile(profile);
    if (result.ok && result.account) {
      set({ customer: result.account, profile: result.account });
    }
    return result;
  },
  saveAddress: async (input) => {
    const current = get().customer;
    if (!current) {
      return {
        ok: false,
        code: "unauthorized",
        message: "Entre na sua conta para salvar endereços.",
      };
    }
    const result = await authClient.saveAddress(input);
    const latest = get().customer;
    if (latest?.email !== current.email) return result;
    if (result.ok && Array.isArray(result.addresses)) {
      addressRevision++;
      const next = applyAddresses(latest, result.addresses);
      set({
        customer: next,
        profile: next,
        addressesLoaded: true,
        addressesError: null,
      });
      return result;
    }
    if (!result.ok && result.code === "unauthorized") {
      set({
        customer: null,
        profile: emptyProfile,
        addressesLoaded: false,
        addressesError: result.message,
      });
      return result;
    }
    return result.ok
      ? {
          ok: false,
          code: "server",
          message: "Não foi possível confirmar o endereço salvo. Tente novamente.",
        }
      : result;
  },
  updateAddress: async (id, input) => {
    const current = get().customer;
    if (!current) {
      return {
        ok: false,
        code: "unauthorized",
        message: "Entre na sua conta para editar endereços.",
      };
    }
    const result = await authClient.updateAddress(id, input);
    const latest = get().customer;
    if (latest?.email !== current.email) return result;
    if (result.ok && Array.isArray(result.addresses)) {
      addressRevision++;
      const next = applyAddresses(latest, result.addresses);
      set({
        customer: next,
        profile: next,
        addressesLoaded: true,
        addressesError: null,
      });
      return result;
    }
    if (!result.ok && result.code === "unauthorized") {
      set({
        customer: null,
        profile: emptyProfile,
        addressesLoaded: false,
        addressesError: result.message,
      });
      return result;
    }
    return result.ok
      ? {
          ok: false,
          code: "server",
          message:
            "Não foi possível confirmar a atualização do endereço. Tente novamente.",
        }
      : result;
  },
  deleteAddress: async (id) => {
    const current = get().customer;
    if (!current) {
      return {
        ok: false,
        code: "unauthorized",
        message: "Entre na sua conta para remover endereços.",
      };
    }
    const result = await authClient.deleteAddress(id);
    const latest = get().customer;
    if (latest?.email !== current.email) return result;
    if (result.ok && Array.isArray(result.addresses)) {
      addressRevision++;
      const next = applyAddresses(latest, result.addresses);
      set({
        customer: next,
        profile: next,
        addressesLoaded: true,
        addressesError: null,
      });
      return result;
    }
    if (!result.ok && result.code === "unauthorized") {
      set({
        customer: null,
        profile: emptyProfile,
        addressesLoaded: false,
        addressesError: result.message,
      });
      return result;
    }
    return result.ok
      ? {
          ok: false,
          code: "server",
          message:
            "Não foi possível confirmar a remoção do endereço. Tente novamente.",
        }
      : result;
  },
}));
