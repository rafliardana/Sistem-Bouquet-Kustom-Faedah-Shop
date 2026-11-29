import { useEffect } from "react";
import { useNavigate, useParams } from "react-router";
import { ProductCustomizer } from "../components/ProductCustomizer";
import { Button } from "../components/ui/Button";
import { Loading } from "./Loading";
import { useStore } from "../lib/store";
import type { Customization } from "../components/types";

export function CustomizePage() {
  const { id } = useParams();
  const { selectedProduct, loadProducts, startCustomization, setPendingCustomization } = useStore();
  const navigate = useNavigate();

  // Derive the product from the route on every render, so /product/A -> /product/B
  // never keeps showing A when the route element is reused without a remount.
  const product = selectedProduct?.id === id ? selectedProduct : null;

  useEffect(() => {
    if (product) return;
    let active = true;
    loadProducts()
      .then((list) => {
        if (!active) return;
        const found = list.find((p) => p.id === id);
        if (found) {
          startCustomization(found);
        } else {
          navigate("/", { replace: true });
        }
      })
      .catch((e) => {
        console.error("Failed to load product for customization:", e);
        if (active) navigate("/", { replace: true });
      });
    return () => {
      active = false;
    };
  }, [id, product, loadProducts, startCustomization, navigate]);

  if (!product) return <Loading label="Memuat produk…" />;

  if (!Array.isArray(product.sizes) || product.sizes.length === 0) {
    return (
      <div className="min-h-screen bg-brand-tertiary font-sans flex items-center justify-center p-6">
        <div role="alert" className="bg-surface-bg rounded-corner-lg p-6 text-center max-w-sm">
          <h2 className="text-heading text-text-primary mb-1">Produk belum bisa dipesan</h2>
          <p className="text-label-sm text-text-secondary mb-4">
            {product.name} belum memiliki pilihan ukuran. Silakan pilih produk lain.
          </p>
          <Button variant="primary" onClick={() => navigate("/")}>Kembali ke katalog</Button>
        </div>
      </div>
    );
  }

  const onNext = (customization: Customization) => {
    setPendingCustomization(customization);
    navigate("/checkout");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  return (
    <ProductCustomizer
      key={product.id}
      product={product}
      onBack={() => navigate("/")}
      onNext={onNext}
    />
  );
}
