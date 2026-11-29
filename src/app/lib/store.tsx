import { createContext, useContext, useState, useCallback, useRef } from "react";
import type { Product, Customization } from "../components/types";
import { listProducts } from "./api";

interface StoreContextValue {
  products: Product[];
  productsLoaded: boolean;
  loadProducts: (force?: boolean) => Promise<Product[]>;
  // Cache maintenance after admin CRUD, so the catalog in the same SPA session stays fresh.
  upsertProduct: (product: Product) => void;
  removeProduct: (id: string) => void;
  invalidateProducts: () => void;
  // Customization flow carried between catalog → customize → checkout
  selectedProduct: Product | null;
  pendingCustomization: Customization | null;
  startCustomization: (product: Product) => void;
  setPendingCustomization: (c: Customization) => void;
  clearFlow: () => void;
}

const StoreContext = createContext<StoreContextValue | undefined>(undefined);

// Admin mutations recorded while a catalog fetch is in flight, replayed onto its response
// so a stale snapshot can never undo a newer upsert/delete (R-16).
type CacheOp = { kind: "upsert"; product: Product } | { kind: "remove"; id: string };

function applyOps(list: Product[], ops: CacheOp[]): Product[] {
  let next = list;
  for (const op of ops) {
    if (op.kind === "remove") {
      next = next.filter((p) => p.id !== op.id);
    } else {
      const exists = next.some((p) => p.id === op.product.id);
      next = exists
        ? next.map((p) => (p.id === op.product.id ? op.product : p))
        : [...next, op.product];
    }
  }
  return next;
}

// Keep a pending draft consistent with the latest product data (R-15): drop addons that
// no longer exist. A removed size is kept on purpose so Checkout can show an explicit
// "choose again" message instead of silently switching the customer's choice.
function reconcileDraft(draft: Customization, product: Product): Customization {
  const addonIds = new Set((product.addons ?? []).map((a) => a.id));
  const selectedAddonIds = draft.selectedAddonIds.filter((id) => addonIds.has(id));
  return selectedAddonIds.length === draft.selectedAddonIds.length
    ? draft
    : { ...draft, selectedAddonIds };
}

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const [products, setProducts] = useState<Product[]>([]);
  const [productsLoaded, setProductsLoaded] = useState(false);
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [pendingCustomization, setPending] = useState<Customization | null>(null);

  // Refs keep loadProducts stable while still reading the latest cache.
  const productsRef = useRef<Product[]>([]);
  const loadedRef = useRef(false);
  const selectedProductIdRef = useRef<string | null>(null);
  selectedProductIdRef.current = selectedProduct?.id ?? null;
  const opsRef = useRef<CacheOp[]>([]);
  const inflightRef = useRef(0);
  const loadSeqRef = useRef(0);
  const committedSeqRef = useRef(0);

  const recordOp = useCallback((op: CacheOp) => {
    if (inflightRef.current > 0) opsRef.current.push(op);
  }, []);

  const commitProducts = useCallback((list: Product[], loaded: boolean) => {
    productsRef.current = list;
    loadedRef.current = loaded;
    setProducts(list);
    setProductsLoaded(loaded);
  }, []);

  const loadProducts = useCallback(async (force = false) => {
    if (loadedRef.current && !force) return productsRef.current;
    const seq = ++loadSeqRef.current;
    const opStart = opsRef.current.length;
    inflightRef.current += 1;
    try {
      const fresh = await listProducts();
      // A newer load already committed: this response is older, keep the current cache.
      if (seq < committedSeqRef.current) return productsRef.current;
      const list = applyOps(fresh, opsRef.current.slice(opStart));
      committedSeqRef.current = seq;
      commitProducts(list, true);
      return list;
    } finally {
      inflightRef.current -= 1;
      if (inflightRef.current === 0) opsRef.current = [];
    }
  }, [commitProducts]);

  const upsertProduct = useCallback((product: Product) => {
    const prev = productsRef.current;
    const exists = prev.some((p) => p.id === product.id);
    const next = exists ? prev.map((p) => (p.id === product.id ? product : p)) : [...prev, product];
    commitProducts(next, loadedRef.current);
    recordOp({ kind: "upsert", product });
    if (selectedProductIdRef.current === product.id) {
      setSelectedProduct(product);
      setPending((cur) => (cur ? reconcileDraft(cur, product) : cur));
    }
  }, [commitProducts, recordOp]);

  const removeProduct = useCallback((id: string) => {
    commitProducts(productsRef.current.filter((p) => p.id !== id), loadedRef.current);
    recordOp({ kind: "remove", id });
    // A deleted product cannot be checked out: drop it and its pending customization.
    if (selectedProductIdRef.current === id) {
      setSelectedProduct(null);
      setPending(null);
    }
  }, [commitProducts, recordOp]);

  const invalidateProducts = useCallback(() => {
    loadedRef.current = false;
    setProductsLoaded(false);
  }, []);

  const startCustomization = useCallback((product: Product) => {
    setSelectedProduct(product);
    setPending(null);
  }, []);

  const setPendingCustomization = useCallback((c: Customization) => setPending(c), []);

  const clearFlow = useCallback(() => {
    setSelectedProduct(null);
    setPending(null);
  }, []);

  return (
    <StoreContext.Provider
      value={{
        products,
        productsLoaded,
        loadProducts,
        upsertProduct,
        removeProduct,
        invalidateProducts,
        selectedProduct,
        pendingCustomization,
        startCustomization,
        setPendingCustomization,
        clearFlow,
      }}
    >
      {children}
    </StoreContext.Provider>
  );
}

export function useStore() {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error("useStore must be used within StoreProvider");
  return ctx;
}
