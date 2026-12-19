"use client";

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import type { Producto } from "@/types/producto";
import { applyBulkRebajaWebClient } from "@/services/producto.service";
import { getProductWebDiscountIssues } from "@/schemas/producto.schema";
import { formatMoney, getWebVariantPricing } from "@/utils/pricing";
import ProductGroupSelector from "./ProductGroupSelector";

interface Props {
  isOpen: boolean;
  onClose: () => void;
  productos: Producto[];
  loadingProductos?: boolean;
  initialSelectedIds?: string[];
  initialAccion?: "ACTIVAR" | "DESACTIVAR";
  onApplied: () => Promise<void> | void;
}

export default function RebajaWebMasivaModal({
  isOpen,
  onClose,
  productos,
  loadingProductos = false,
  initialSelectedIds,
  initialAccion = "ACTIVAR",
  onApplied,
}: Props) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [accion, setAccion] = useState<"ACTIVAR" | "DESACTIVAR">("ACTIVAR");
  const [tipo, setTipo] = useState<"PORCENTAJE" | "PRECIO_FIJO">("PORCENTAJE");
  const [valor, setValor] = useState<number>(20);
  const [fechaInicio, setFechaInicio] = useState("");
  const [fechaFin, setFechaFin] = useState("");
  const [limpiarOfertasVariante, setLimpiarOfertasVariante] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    setSelectedIds(initialSelectedIds ? [...initialSelectedIds] : []);
    setAccion(initialAccion);
    setTipo("PORCENTAJE");
    setValor(20);
    setFechaInicio("");
    setFechaFin("");
    setLimpiarOfertasVariante(initialAccion === "DESACTIVAR");
  }, [isOpen, initialSelectedIds, initialAccion]);

  const selectedProducts = useMemo(() => {
    const idSet = new Set(selectedIds);
    return productos.filter((p) => idSet.has(p._id));
  }, [productos, selectedIds]);

  const previewAnalysis = useMemo(() => {
    if (accion !== "ACTIVAR" || selectedProducts.length === 0) {
      return { validCount: selectedProducts.length, issues: [] as Array<{ product: Producto; message: string }>, samples: [] as Array<{ product: Producto; lista: number; oferta: number; pct: number }> };
    }

    const issues: Array<{ product: Producto; message: string }> = [];
    const samples: Array<{ product: Producto; lista: number; oferta: number; pct: number }> = [];

    for (const product of selectedProducts) {
      const productIssues = getProductWebDiscountIssues({
        precioVenta: product.precioVenta,
        precioCosto: product.precioCosto,
        rebajaWeb: {
          activa: true,
          tipo,
          valor: Number(valor || 0),
        },
      });

      if (productIssues.length > 0) {
        issues.push({ product, message: productIssues[0].message });
      } else if (samples.length < 5) {
        const pricing = getWebVariantPricing(
          {
            precioVenta: product.precioVenta,
            precioCosto: product.precioCosto,
            rebajaWeb: {
              activa: true,
              tipo,
              valor: Number(valor || 0),
              fechaInicio: null,
              fechaFin: null,
            },
          },
          null
        );
        samples.push({
          product,
          lista: pricing.precioLista,
          oferta: pricing.precioVenta,
          pct: pricing.porcentajeDescuento,
        });
      }
    }

    return {
      validCount: selectedProducts.length - issues.length,
      issues,
      samples,
    };
  }, [accion, selectedProducts, tipo, valor]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (selectedIds.length === 0) {
      setError("Selecciona al menos un producto o modelo.");
      return;
    }

    if (accion === "ACTIVAR") {
      if (!valor || valor <= 0) {
        setError("Ingresa un valor de rebaja mayor a 0.");
        return;
      }
      if (tipo === "PORCENTAJE" && valor > 95) {
        setError("El porcentaje no puede superar el 95%.");
        return;
      }
      if (fechaInicio && fechaFin && new Date(fechaFin) < new Date(fechaInicio)) {
        setError("La fecha fin debe ser posterior o igual a la fecha inicio.");
        return;
      }
      if (previewAnalysis.issues.length > 0) {
        setError(
          `Hay ${previewAnalysis.issues.length} ${
            previewAnalysis.issues.length === 1 ? "modelo" : "modelos"
          } con error de precio o margen. Ajusta el descuento o desmárcalos.`
        );
        return;
      }
    }

    setSaving(true);
    try {
      const res = await applyBulkRebajaWebClient({
        productoIds: selectedIds,
        accion,
        tipo,
        valor: accion === "ACTIVAR" ? Number(valor) : 0,
        fechaInicio:
          accion === "ACTIVAR" && fechaInicio
            ? new Date(fechaInicio).toISOString()
            : null,
        fechaFin:
          accion === "ACTIVAR" && fechaFin
            ? new Date(fechaFin).toISOString()
            : null,
        limpiarOfertasVariante,
      });

      toast.success(res.message);
      await onApplied();
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Error al aplicar rebaja web masiva"
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
      <div className="w-full max-w-3xl max-h-[92vh] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-white/10 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-white/10">
          <div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
              Rebaja de Catálogo Web Masiva (&quot;Antes / Ahora&quot;)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Aplica o quita precios rebajados en la tienda online a un producto y todos sus modelos a la vez. El POS físico no se modifica.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-2.5 py-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-white/10"
          >
            ✕
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          {error && (
            <div className="rounded-xl border border-red-300 bg-red-50 p-3 text-xs text-red-700 dark:border-red-500/30 dark:bg-red-950/30 dark:text-red-300">
              {error}
            </div>
          )}

          {/* Selector de acción */}
          <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-100 p-1 dark:bg-slate-800/80">
            <button
              type="button"
              onClick={() => {
                setAccion("ACTIVAR");
                setLimpiarOfertasVariante(false);
              }}
              className={`rounded-lg px-3 py-2 text-xs font-bold transition ${
                accion === "ACTIVAR"
                  ? "bg-amber-500 text-white shadow-sm"
                  : "text-slate-600 hover:text-slate-900 dark:text-slate-300"
              }`}
            >
              Activar / actualizar rebaja web
            </button>
            <button
              type="button"
              onClick={() => {
                setAccion("DESACTIVAR");
                setLimpiarOfertasVariante(true);
              }}
              className={`rounded-lg px-3 py-2 text-xs font-bold transition ${
                accion === "DESACTIVAR"
                  ? "bg-rose-600 text-white shadow-sm"
                  : "text-slate-600 hover:text-slate-900 dark:text-slate-300"
              }`}
            >
              Quitar rebaja web
            </button>
          </div>

          {/* Selector agrupado por nombre de producto y modelos */}
          <ProductGroupSelector
            productos={productos}
            selectedIds={selectedIds}
            onChange={setSelectedIds}
            loading={loadingProductos}
            accent={accion === "ACTIVAR" ? "amber" : "rose"}
            showOnlyWithRebajaFilter
            title="Selecciona los productos y modelos"
            helperText="Marca el nombre del producto (ej. Chompas Navideñas) para seleccionar todos sus modelos a la vez, o despliega 'Modelos' para elegir puntualmente."
          />

          {accion === "ACTIVAR" ? (
            <div className="rounded-xl border border-amber-200/80 bg-amber-50/40 p-4 space-y-3 dark:border-amber-500/30 dark:bg-amber-950/20">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="label text-xs">Tipo de rebaja</label>
                  <select
                    value={tipo}
                    onChange={(e) =>
                      setTipo(e.target.value as "PORCENTAJE" | "PRECIO_FIJO")
                    }
                    className="input w-full text-sm"
                  >
                    <option value="PORCENTAJE">Porcentaje (% OFF)</option>
                    <option value="PRECIO_FIJO">Precio oferta fijo (Bs)</option>
                  </select>
                </div>
                <div>
                  <label className="label text-xs">
                    {tipo === "PORCENTAJE" ? "Descuento (%)" : "Precio Ahora (Bs)"}
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={tipo === "PORCENTAJE" ? 95 : undefined}
                    step="0.01"
                    value={valor || ""}
                    onChange={(e) => setValor(Number(e.target.value) || 0)}
                    placeholder={tipo === "PORCENTAJE" ? "Ej: 20" : "Ej: 150.00"}
                    className="input w-full text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="label text-xs">Desde (opcional)</label>
                  <input
                    type="datetime-local"
                    value={fechaInicio}
                    onChange={(e) => setFechaInicio(e.target.value)}
                    className="input w-full text-xs"
                  />
                </div>
                <div>
                  <label className="label text-xs">Hasta (opcional)</label>
                  <input
                    type="datetime-local"
                    value={fechaFin}
                    onChange={(e) => setFechaFin(e.target.value)}
                    className="input w-full text-xs"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={limpiarOfertasVariante}
                  onChange={(e) => setLimpiarOfertasVariante(e.target.checked)}
                />
                <span>
                  Limpiar precios oferta individuales por variante para que prevalezca esta rebaja
                </span>
              </label>

              {/* Vista previa en vivo */}
              {selectedProducts.length > 0 && valor > 0 && (
                <div className="rounded-lg border border-amber-200/80 bg-white/80 p-3 space-y-2 text-xs dark:border-white/10 dark:bg-slate-900/60">
                  <p className="font-semibold text-slate-800 dark:text-slate-100">
                    Vista previa web ({selectedProducts.length}{" "}
                    {selectedProducts.length === 1 ? "modelo" : "modelos"})
                  </p>

                  {previewAnalysis.issues.length > 0 && (
                    <div className="rounded-lg border border-red-200 bg-red-50/90 p-2.5 text-[11px] text-red-700 space-y-1 dark:border-red-500/30 dark:bg-red-950/40 dark:text-red-300">
                      <p className="font-bold">
                        ⚠️ {previewAnalysis.issues.length}{" "}
                        {previewAnalysis.issues.length === 1
                          ? "modelo no cumple"
                          : "modelos no cumplen"}{" "}
                        las reglas de precio/costo:
                      </p>
                      <ul className="list-disc pl-4 space-y-0.5">
                        {previewAnalysis.issues.slice(0, 4).map(({ product, message }) => (
                          <li key={product._id}>
                            <strong>
                              {product.nombre} ({product.modelo})
                            </strong>{" "}
                            [Lista: {formatMoney(product.precioVenta)}
                            {product.precioCosto > 0
                              ? `, Costo: ${formatMoney(product.precioCosto)}`
                              : ""}
                            ]: {message}
                          </li>
                        ))}
                        {previewAnalysis.issues.length > 4 && (
                          <li>
                            ...y {previewAnalysis.issues.length - 4} más.
                          </li>
                        )}
                      </ul>
                    </div>
                  )}

                  {previewAnalysis.samples.length > 0 && (
                    <div className="space-y-1">
                      {previewAnalysis.samples.map(({ product, lista, oferta, pct }) => (
                        <div
                          key={product._id}
                          className="flex items-center justify-between gap-2 text-[11px]"
                        >
                          <span className="truncate text-slate-700 dark:text-slate-300">
                            {product.nombre} — <strong>{product.modelo}</strong>
                          </span>
                          <span className="shrink-0">
                            <span className="line-through text-slate-400 mr-1.5">
                              {formatMoney(lista)}
                            </span>
                            <strong className="text-emerald-600 dark:text-emerald-400">
                              {formatMoney(oferta)} (-{pct}%)
                            </strong>
                          </span>
                        </div>
                      ))}
                      {previewAnalysis.validCount > previewAnalysis.samples.length && (
                        <p className="text-[11px] text-slate-400">
                          + {previewAnalysis.validCount - previewAnalysis.samples.length}{" "}
                          modelos más con esta misma rebaja.
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="rounded-xl border border-rose-200/80 bg-rose-50/40 p-4 space-y-2 dark:border-rose-500/30 dark:bg-rose-950/20">
              <p className="text-xs text-rose-800 dark:text-rose-200">
                Se desactivará la rebaja &quot;Antes / Ahora&quot; de los{" "}
                <strong>{selectedIds.length}</strong>{" "}
                {selectedIds.length === 1 ? "modelo seleccionado" : "modelos seleccionados"}{" "}
                y volverán a mostrarse con su precio normal en la web.
              </p>
              <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={limpiarOfertasVariante}
                  onChange={(e) => setLimpiarOfertasVariante(e.target.checked)}
                />
                <span>
                  Limpiar también precios oferta específicos configurados en variantes
                </span>
              </label>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 dark:border-white/10 dark:text-slate-300 dark:hover:bg-white/10"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={
                saving ||
                selectedIds.length === 0 ||
                (accion === "ACTIVAR" && previewAnalysis.issues.length > 0)
              }
              className={`rounded-xl px-5 py-2 text-sm font-semibold text-white transition disabled:opacity-50 ${
                accion === "ACTIVAR"
                  ? "bg-amber-600 hover:bg-amber-700"
                  : "bg-rose-600 hover:bg-rose-700"
              }`}
            >
              {saving
                ? "Aplicando..."
                : accion === "ACTIVAR"
                  ? `Aplicar rebaja a ${selectedIds.length} ${selectedIds.length === 1 ? "modelo" : "modelos"}`
                  : `Quitar rebaja a ${selectedIds.length} ${selectedIds.length === 1 ? "modelo" : "modelos"}`}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
