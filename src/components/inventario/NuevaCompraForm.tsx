"use client";

import { useEffect, useState, useMemo } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { crearCompra, getCompra, reemplazarCompra } from "@/services/compras.service";
import { getProductosInventario } from "@/services/inventario.service";
import { getAjustesAdmin } from "@/services/ajustes.service";
import type { ProductoInventario } from "@/types/inventario";
import type { Variante } from "@/types/producto";
import type { Compra } from "@/types/compra";
import { calcularCostoPromedioPonderado, formatMoney } from "@/utils/pricing";
import { getVarianteImagenPrincipal } from "@/utils/varianteImagen";
import CloudinaryImage from "@/components/ui/CloudinaryImage";

interface FormItem {
  productoId: string;
  varianteId: string;
  color: string;
  colorSecundario?: string;
  talla: string;
  cantidad: number;
  costoUnitarioOrigen: number;
  imagen?: string;
}

export default function NuevaCompraForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const corregirId = searchParams.get("corregirId");

  const [productos, setProductos] = useState<ProductoInventario[]>([]);
  const [loadingProductos, setLoadingProductos] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  // Modo corrección
  const [compraOriginal, setCompraOriginal] = useState<Compra | null>(null);
  const [loadingCorregir, setLoadingCorregir] = useState(false);

  // Cabecera
  const [fecha, setFecha] = useState(() => new Date().toISOString().slice(0, 10));
  const [proveedor, setProveedor] = useState("");
  const [comprobanteReferencia, setComprobanteReferencia] = useState("");
  const [monedaOrigen, setMonedaOrigen] = useState<"PEN" | "BOB" | "USD">("PEN");
  const [tipoCambio, setTipoCambio] = useState<number>(2.1);
  const [notas, setNotas] = useState("");

  // Items
  const [items, setItems] = useState<FormItem[]>([]);

  // Item en proceso de adición
  const [selectedProductoId, setSelectedProductoId] = useState("");
  const [selectedVarianteKey, setSelectedVarianteKey] = useState("");
  const [itemCantidad, setItemCantidad] = useState<number>(10);
  const [itemCostoOrigen, setItemCostoOrigen] = useState<number>(0);

  useEffect(() => {
    const load = async () => {
      try {
        const [prods, ajustes] = await Promise.all([
          getProductosInventario(),
          getAjustesAdmin().catch(() => null),
        ]);
        setProductos(prods);
        if (!corregirId && ajustes?.finanzas?.tipoCambioPEN_BOB) {
          setTipoCambio(ajustes.finanzas.tipoCambioPEN_BOB);
        }
      } catch {
        toast.error("Error al cargar productos");
      } finally {
        setLoadingProductos(false);
      }
    };
    load();
  }, [corregirId]);

  // Cargar datos de la compra original si estamos en modo corrección
  useEffect(() => {
    if (!corregirId) return;
    let isMounted = true;
    setLoadingCorregir(true);
    getCompra(corregirId)
      .then((compra) => {
        if (!isMounted) return;
        setCompraOriginal(compra);
        if (compra.fecha) {
          setFecha(new Date(compra.fecha).toISOString().slice(0, 10));
        }
        if (compra.proveedor) setProveedor(compra.proveedor);
        if (compra.comprobanteReferencia) setComprobanteReferencia(compra.comprobanteReferencia);
        if (compra.monedaOrigen) setMonedaOrigen(compra.monedaOrigen);
        if (compra.tipoCambio) setTipoCambio(compra.tipoCambio);
        if (compra.notas) setNotas(compra.notas);

        if (compra.items && compra.items.length > 0) {
          const itemsClonados: FormItem[] = compra.items.map((it) => ({
            productoId: it.productoId,
            varianteId: it.varianteId,
            color: it.varianteSnapshot.color,
            colorSecundario: it.varianteSnapshot.colorSecundario,
            talla: it.varianteSnapshot.talla,
            cantidad: it.cantidad,
            costoUnitarioOrigen: it.costoUnitarioOrigen,
            imagen: it.varianteSnapshot.imagen,
          }));
          setItems(itemsClonados);
        }
        toast.info(`Compra #${compra.numeroCompra} cargada para corrección`);
      })
      .catch((err) => {
        toast.error(err instanceof Error ? err.message : "Error al cargar la compra a corregir");
      })
      .finally(() => {
        if (isMounted) setLoadingCorregir(false);
      });

    return () => {
      isMounted = false;
    };
  }, [corregirId]);

  // Producto seleccionado para el selector
  const activeProducto = useMemo(
    () => productos.find((p) => p._id === selectedProductoId),
    [productos, selectedProductoId]
  );

  // Variantes del producto seleccionado
  const availableVariantes = useMemo(
    () => (activeProducto?.variantes || []) as Variante[],
    [activeProducto]
  );

  // Variante seleccionada
  const activeVariante = useMemo(() => {
    if (!selectedVarianteKey) return undefined;
    return availableVariantes.find(
      (v) => (v.varianteId || `${v.color}-${v.talla}`) === selectedVarianteKey
    );
  }, [availableVariantes, selectedVarianteKey]);

  const resolveSuggestedOriginCost = (
    prod: ProductoInventario | undefined,
    variante: Variante | undefined,
    moneda: "PEN" | "BOB" | "USD",
    tc: number
  ): number => {
    if (!prod) return 0;

    const varCostBob = Number(variante?.precioCosto || 0);
    const prodCostBob = Number(prod.precioCosto || 0);
    const hasCustomVariantCost = varCostBob > 0 && varCostBob !== prodCostBob;

    // Si la variante tiene un costo propio distinto al base del producto, usar ese costo
    if (hasCustomVariantCost) {
      if (moneda === "PEN" && tc > 0) {
        return Number((varCostBob / tc).toFixed(2));
      }
      return Number(varCostBob.toFixed(2));
    }

    // Si se compra en PEN y el producto guardó su costo original en PEN, usarlo directamente
    if (
      moneda === "PEN" &&
      prod.costoOrigen?.moneda === "PEN" &&
      Number(prod.costoOrigen.montoOriginal || 0) > 0
    ) {
      return Number(Number(prod.costoOrigen.montoOriginal).toFixed(2));
    }

    const costoBob = varCostBob || prodCostBob || 0;
    if (costoBob <= 0) return 0;

    if (moneda === "PEN" && tc > 0) {
      return Number((costoBob / tc).toFixed(2));
    }
    return Number(costoBob.toFixed(2));
  };

  // Al cambiar producto, resetear selección de variante y prellenar costo sugerido
  const handleProductoChange = (id: string) => {
    setSelectedProductoId(id);
    const prod = productos.find((p) => p._id === id);
    if (prod && prod.variantes?.length > 0) {
      const firstV = prod.variantes[0];
      setSelectedVarianteKey(firstV.varianteId || `${firstV.color}-${firstV.talla}`);
      setItemCostoOrigen(
        resolveSuggestedOriginCost(prod, firstV, monedaOrigen, tipoCambio)
      );
    } else {
      setSelectedVarianteKey("");
      setItemCostoOrigen(
        resolveSuggestedOriginCost(prod, undefined, monedaOrigen, tipoCambio)
      );
    }
  };

  const handleVarianteChange = (nextKey: string) => {
    setSelectedVarianteKey(nextKey);
    const nextV = availableVariantes.find(
      (v) => (v.varianteId || `${v.color}-${v.talla}`) === nextKey
    );
    if (activeProducto) {
      const suggested = resolveSuggestedOriginCost(
        activeProducto,
        nextV,
        monedaOrigen,
        tipoCambio
      );
      if (suggested > 0) {
        setItemCostoOrigen(suggested);
      }
    }
  };

  const handleMonedaChange = (nextMoneda: "PEN" | "BOB") => {
    if (nextMoneda === monedaOrigen) return;
    setMonedaOrigen(nextMoneda);

    if (activeProducto) {
      const suggested = resolveSuggestedOriginCost(
        activeProducto,
        activeVariante,
        nextMoneda,
        tipoCambio
      );
      if (suggested > 0) {
        setItemCostoOrigen(suggested);
        return;
      }
    }

    // Si el producto no tenía costo previo pero el usuario ya escribió un monto, convertirlo
    if (itemCostoOrigen > 0 && tipoCambio > 0) {
      if (monedaOrigen === "PEN" && nextMoneda === "BOB") {
        setItemCostoOrigen(Number((itemCostoOrigen * tipoCambio).toFixed(2)));
      } else if (monedaOrigen === "BOB" && nextMoneda === "PEN") {
        setItemCostoOrigen(Number((itemCostoOrigen / tipoCambio).toFixed(2)));
      }
    }
  };

  // Preview del CPP para el ítem que se está por agregar
  const previewCPPItem = useMemo(() => {
    if (!activeProducto || !activeVariante) return null;
    const stockPrevio = activeVariante.stock || 0;
    const costoPrevioBOB = Number(
      activeVariante.precioCosto || activeProducto.precioCosto || 0
    );
    const costoNuevoBOB =
      monedaOrigen === "PEN" || monedaOrigen === "USD"
        ? Number((itemCostoOrigen * tipoCambio).toFixed(2))
        : Number(itemCostoOrigen.toFixed(2));

    const nuevoCPP = calcularCostoPromedioPonderado(
      stockPrevio,
      costoPrevioBOB,
      itemCantidad,
      costoNuevoBOB
    );

    return {
      stockPrevio,
      costoPrevioBOB,
      costoNuevoBOB,
      nuevoStock: stockPrevio + itemCantidad,
      nuevoCPP,
      imagen: getVarianteImagenPrincipal(activeVariante),
    };
  }, [
    activeProducto,
    activeVariante,
    itemCantidad,
    itemCostoOrigen,
    monedaOrigen,
    tipoCambio,
  ]);

  const handleAddItem = () => {
    if (!activeProducto || !activeVariante) {
      toast.error("Selecciona un producto y una variante");
      return;
    }
    if (itemCantidad <= 0) {
      toast.error("La cantidad debe ser mayor a 0");
      return;
    }
    if (itemCostoOrigen <= 0) {
      toast.error("El costo debe ser mayor a 0");
      return;
    }

    const varianteId = activeVariante.varianteId || `${activeVariante.color}-${activeVariante.talla}`;

    // Verificar si ya está en la lista de items
    const existingIndex = items.findIndex(
      (i) => i.productoId === activeProducto._id && i.varianteId === varianteId
    );

    if (existingIndex >= 0) {
      toast.error("Esta variante ya está en la lista. Puedes editar su cantidad o eliminarla.");
      return;
    }

    const imagen = getVarianteImagenPrincipal(activeVariante);

    setItems([
      ...items,
      {
        productoId: activeProducto._id,
        varianteId,
        color: activeVariante.color,
        colorSecundario: activeVariante.colorSecundario,
        talla: activeVariante.talla,
        cantidad: itemCantidad,
        costoUnitarioOrigen: itemCostoOrigen,
        imagen,
      },
    ]);

    toast.success(`Agregado: ${activeProducto.nombre} (${activeVariante.color} - ${activeVariante.talla})`);
  };

  const handleRemoveItem = (index: number) => {
    setItems(items.filter((_, idx) => idx !== index));
  };

  // Totales generales
  const resumenTotales = useMemo(() => {
    let totalPrendas = 0;
    let totalOrigen = 0;
    let totalBOB = 0;

    for (const it of items) {
      totalPrendas += it.cantidad;
      const subtotalOrigen = it.cantidad * it.costoUnitarioOrigen;
      totalOrigen += subtotalOrigen;

      const costoBOB =
        monedaOrigen === "BOB"
          ? it.costoUnitarioOrigen
          : it.costoUnitarioOrigen * tipoCambio;
      totalBOB += it.cantidad * costoBOB;
    }

    return {
      totalPrendas,
      totalOrigen: Number(totalOrigen.toFixed(2)),
      totalBOB: Number(totalBOB.toFixed(2)),
    };
  }, [items, monedaOrigen, tipoCambio]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (items.length === 0) {
      toast.error("Debes agregar al menos un ítem a la compra");
      return;
    }

    setSubmitting(true);
    try {
      if (corregirId) {
        const res = await reemplazarCompra(corregirId, {
          fecha,
          proveedor: proveedor.trim() || undefined,
          comprobanteReferencia: comprobanteReferencia.trim() || undefined,
          monedaOrigen,
          tipoCambio,
          notas: notas.trim() || undefined,
          items,
          motivo: "Corrección y reemplazo desde formulario",
        });

        toast.success(res.message || "Compra corregida y reemplazada exitosamente");
      } else {
        const res = await crearCompra({
          fecha,
          proveedor: proveedor.trim() || undefined,
          comprobanteReferencia: comprobanteReferencia.trim() || undefined,
          monedaOrigen,
          tipoCambio,
          notas: notas.trim() || undefined,
          items,
        });

        toast.success(res.message || "Compra registrada correctamente");
      }

      router.push("/dashboard/admin/inventario/compras");
    } catch (err: unknown) {
      toast.error(
        err instanceof Error ? err.message : "Error al procesar la compra"
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-8">
      {/* BANNER MODO CORRECCIÓN */}
      {loadingCorregir && (
        <div className="h-16 animate-pulse rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 flex items-center gap-3">
          <span className="text-sm font-semibold text-amber-300">
            ⏳ Precargando datos de la compra original para corrección...
          </span>
        </div>
      )}

      {compraOriginal && (
        <div className="rounded-2xl border border-amber-500/40 bg-gradient-to-r from-amber-950/40 via-amber-900/20 to-slate-900/60 p-4 sm:p-5 shadow-xl backdrop-blur-md flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start sm:items-center gap-3.5">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-amber-500/20 text-2xl text-amber-400 border border-amber-500/30">
              ✏️
            </span>
            <div>
              <div className="flex items-center gap-2">
                <p className="font-bold text-amber-200 text-sm sm:text-base">
                  Modo Corrección: Compra #{compraOriginal.numeroCompra}
                </p>
                <span className="rounded-md bg-amber-500/20 px-2 py-0.5 text-[10px] font-bold text-amber-300 border border-amber-500/30">
                  REEMPLAZO ATÓMICO
                </span>
              </div>
              <p className="text-xs text-amber-300/80 mt-0.5">
                Modifica variantes, cantidades, costos o tipo de cambio con libertad. Al guardar, el sistema anulará la anterior y registrará esta nueva versión en una sola transacción protegida.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => router.push("/dashboard/admin/inventario/compras/nueva")}
            className="shrink-0 px-3 py-1.5 rounded-lg border border-white/10 bg-white/5 hover:bg-white/10 text-xs text-gray-300 transition cursor-pointer"
          >
            ✕ Descartar y empezar de cero
          </button>
        </div>
      )}

      {/* SECCIÓN 1: DATOS GENERALES DE LA COMPRA */}
      <div className="rounded-2xl border border-white/10 bg-white/5 p-6 shadow-[0_0_20px_rgba(0,180,255,0.08)] space-y-6">
        <h2 className="text-lg font-bold text-cyan-400 flex items-center gap-2">
          <span>1. Información de la Compra / Factura</span>
        </h2>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <label className="block text-xs font-medium text-gray-300 mb-1">
              Fecha de Compra
            </label>
            <input
              type="date"
              value={fecha}
              onChange={(e) => setFecha(e.target.value)}
              className="w-full rounded-xl bg-gray-900 border border-white/10 px-3.5 py-2.5 text-sm text-white focus:border-cyan-500 focus:outline-none"
              required
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-gray-300 mb-1">
              Proveedor / Taller
            </label>
            <input
              type="text"
              placeholder="Ej: Gamarra Lima / Taller Central"
              value={proveedor}
              onChange={(e) => setProveedor(e.target.value)}
              className="w-full rounded-xl bg-gray-900 border border-white/10 px-3.5 py-2.5 text-sm text-white focus:border-cyan-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-gray-300 mb-1">
              Nº Comprobante / Guía / Lote
            </label>
            <input
              type="text"
              placeholder="Ej: Guía #5841 / Fardo #2"
              value={comprobanteReferencia}
              onChange={(e) => setComprobanteReferencia(e.target.value)}
              className="w-full rounded-xl bg-gray-900 border border-white/10 px-3.5 py-2.5 text-sm text-white focus:border-cyan-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-gray-300 mb-1">
              Moneda de Compra
            </label>
            <div className="inline-flex w-full rounded-xl bg-gray-900 p-1 border border-white/10">
              <button
                type="button"
                onClick={() => handleMonedaChange("PEN")}
                className={`flex-1 py-1.5 rounded-lg text-xs font-bold transition ${
                  monedaOrigen === "PEN"
                    ? "bg-cyan-600 text-white shadow-sm"
                    : "text-gray-400 hover:text-white"
                }`}
              >
                🇵🇪 Soles (PEN)
              </button>
              <button
                type="button"
                onClick={() => handleMonedaChange("BOB")}
                className={`flex-1 py-1.5 rounded-lg text-xs font-bold transition ${
                  monedaOrigen === "BOB"
                    ? "bg-cyan-600 text-white shadow-sm"
                    : "text-gray-400 hover:text-white"
                }`}
              >
                🇧🇴 Bs (BOB)
              </button>
            </div>
          </div>
        </div>

        {monedaOrigen === "PEN" && (
          <div className="p-4 rounded-xl bg-cyan-950/30 border border-cyan-800/40 flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-sm font-semibold text-cyan-200">
                Tipo de cambio aplicado para esta compra
              </p>
              <p className="text-xs text-cyan-400/80">
                1 Sol (PEN) se convertirá automáticamente a Bolivianos al valor indicado.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-sm font-bold text-white">1 S/. =</span>
              <input
                type="number"
                step="0.01"
                min="0.01"
                value={tipoCambio}
                onChange={(e) => setTipoCambio(parseFloat(e.target.value) || 0)}
                className="w-24 rounded-lg bg-gray-900 border border-cyan-500/50 px-3 py-1.5 text-sm font-bold text-cyan-300 text-center focus:outline-none"
              />
              <span className="text-sm font-bold text-white">Bs</span>
            </div>
          </div>
        )}

        <div>
          <label className="block text-xs font-medium text-gray-300 mb-1">
            Notas u Observaciones (Opcional)
          </label>
          <input
            type="text"
            placeholder="Detalles sobre el transporte, lote, confección, etc."
            value={notas}
            onChange={(e) => setNotas(e.target.value)}
            className="w-full rounded-xl bg-gray-900 border border-white/10 px-3.5 py-2 text-sm text-white focus:border-cyan-500 focus:outline-none"
          />
        </div>
      </div>

      {/* SECCIÓN 2: SELECTOR Y AGREGADOR DE PRENDAS */}
      <div className="rounded-2xl border border-white/10 bg-white/5 p-6 shadow-[0_0_20px_rgba(0,180,255,0.08)] space-y-6">
        <h2 className="text-lg font-bold text-cyan-400 flex items-center gap-2">
          <span>2. Agregar Prendas / Modelos a la Compra</span>
        </h2>

        {loadingProductos ? (
          <div className="h-24 animate-pulse rounded-xl bg-gray-800" />
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {/* Producto */}
              <div>
                <label className="block text-xs font-medium text-gray-300 mb-1">
                  Seleccionar Producto
                </label>
                <select
                  value={selectedProductoId}
                  onChange={(e) => handleProductoChange(e.target.value)}
                  className="w-full rounded-xl bg-gray-900 border border-white/10 px-3.5 py-2.5 text-sm text-white focus:border-cyan-500 focus:outline-none"
                >
                  <option value="">-- Elige un producto --</option>
                  {productos.map((p) => (
                    <option key={p._id} value={p._id}>
                      {p.nombre} {p.modelo ? `(${p.modelo})` : ""}
                    </option>
                  ))}
                </select>
              </div>

              {/* Variante */}
              <div>
                <label className="block text-xs font-medium text-gray-300 mb-1">
                  Variante (Color & Talla)
                </label>
                <select
                  value={selectedVarianteKey}
                  onChange={(e) => handleVarianteChange(e.target.value)}
                  disabled={!selectedProductoId || availableVariantes.length === 0}
                  className="w-full rounded-xl bg-gray-900 border border-white/10 px-3.5 py-2.5 text-sm text-white focus:border-cyan-500 focus:outline-none disabled:opacity-50"
                >
                  {availableVariantes.length === 0 ? (
                    <option value="">Sin variantes</option>
                  ) : (
                    availableVariantes.map((v) => {
                      const key = v.varianteId || `${v.color}-${v.talla}`;
                      return (
                        <option key={key} value={key}>
                          {v.color}
                          {v.colorSecundario ? ` / ${v.colorSecundario}` : ""} - Talla {v.talla} (Stock actual: {v.stock} u.)
                        </option>
                      );
                    })
                  )}
                </select>
              </div>

              {/* Cantidad */}
              <div>
                <label className="block text-xs font-medium text-gray-300 mb-1">
                  Cantidad que entra (u.)
                </label>
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={itemCantidad || ""}
                  onChange={(e) => setItemCantidad(parseInt(e.target.value) || 0)}
                  className="w-full rounded-xl bg-gray-900 border border-white/10 px-3.5 py-2.5 text-sm text-white font-bold focus:border-cyan-500 focus:outline-none"
                />
              </div>

              {/* Costo Unitario */}
              <div>
                <label className="block text-xs font-medium text-gray-300 mb-1">
                  Costo Unitario ({monedaOrigen})
                </label>
                <div className="relative">
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    value={itemCostoOrigen || ""}
                    onChange={(e) => setItemCostoOrigen(parseFloat(e.target.value) || 0)}
                    className="w-full rounded-xl bg-gray-900 border border-white/10 px-3.5 py-2.5 text-sm text-white font-bold focus:border-cyan-500 focus:outline-none"
                  />
                  {monedaOrigen === "PEN" && (
                    <span className="absolute right-3 top-2.5 text-xs text-cyan-400 font-semibold">
                      ≈ Bs {(itemCostoOrigen * tipoCambio).toFixed(2)}
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* PREVIEW EN TIEMPO REAL DEL CPP PARA ESTE ÍTEM CON IMAGEN */}
            {previewCPPItem && (
              <div className="rounded-xl border border-cyan-500/30 bg-gradient-to-r from-cyan-950/40 to-slate-900/50 p-4 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
                <div className="flex items-center gap-4">
                  {previewCPPItem.imagen ? (
                    <CloudinaryImage
                      src={previewCPPItem.imagen}
                      alt={`${activeVariante?.color} - ${activeVariante?.talla}`}
                      width={64}
                      height={64}
                      className="w-16 h-16 rounded-xl object-cover border border-cyan-500/40 shadow-sm shrink-0"
                    />
                  ) : (
                    <div className="w-16 h-16 rounded-xl bg-gray-800 border border-white/10 flex items-center justify-center text-2xl shrink-0">
                      👕
                    </div>
                  )}

                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] font-bold text-cyan-400 uppercase tracking-wider">
                        Previsualización
                      </span>
                      <span className="text-xs font-semibold text-white">
                        {activeProducto?.nombre} ({activeVariante?.color} - Talla {activeVariante?.talla})
                      </span>
                    </div>
                    <p className="text-xs text-gray-300">
                      Stock actual:{" "}
                      <span className="font-semibold text-white">
                        {previewCPPItem.stockPrevio} u.
                      </span>{" "}
                      a{" "}
                      <span className="font-semibold text-white">
                        {formatMoney(previewCPPItem.costoPrevioBOB)}
                      </span>{" "}
                      | Nueva entrada:{" "}
                      <span className="font-semibold text-cyan-300">
                        +{itemCantidad} u.
                      </span>{" "}
                      a{" "}
                      <span className="font-semibold text-cyan-300">
                        {formatMoney(previewCPPItem.costoNuevoBOB)}
                      </span>
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-4 self-end md:self-center">
                  <div className="text-right">
                    <span className="text-[10px] text-gray-400 block">
                      Nuevo Costo Promedio (CPP):
                    </span>
                    <span className="text-base font-extrabold text-cyan-300">
                      {formatMoney(previewCPPItem.nuevoCPP)}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={handleAddItem}
                    className="px-4 py-2.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white font-semibold text-xs transition shadow-md whitespace-nowrap"
                  >
                    + Agregar a la Compra
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* SECCIÓN 3: LISTADO DE PRENDAS DE ESTA COMPRA */}
      <div className="rounded-2xl border border-white/10 bg-white/5 p-6 shadow-[0_0_20px_rgba(0,180,255,0.08)] space-y-4">
        <div className="flex justify-between items-center">
          <h2 className="text-lg font-bold text-cyan-400">
            3. Resumen de Prendas en la Compra ({items.length})
          </h2>
          {items.length > 0 && (
            <button
              type="button"
              onClick={() => setItems([])}
              className="text-xs text-red-400 hover:underline"
            >
              Vaciar lista
            </button>
          )}
        </div>

        {items.length === 0 ? (
          <div className="p-8 text-center text-gray-400 border border-dashed border-white/10 rounded-xl">
            Aún no has agregado prendas. Selecciona el modelo y presiona &quot;+ Agregar a la Compra&quot;.
          </div>
        ) : (
          <div className="rounded-xl border border-white/10 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-gray-300">
                <thead className="bg-white/5 border-b border-white/10 text-gray-400 uppercase text-[10px]">
                  <tr>
                    <th className="px-3 py-3 text-center">Imagen</th>
                    <th className="px-4 py-3 text-left">Producto / Modelo</th>
                    <th className="px-4 py-3 text-left">Variante</th>
                    <th className="px-4 py-3 text-center">Cantidad</th>
                    <th className="px-4 py-3 text-right">Costo ({monedaOrigen})</th>
                    <th className="px-4 py-3 text-right">Costo (Bs)</th>
                    <th className="px-4 py-3 text-right">Subtotal (Bs)</th>
                    <th className="px-4 py-3 text-center">Acción</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {items.map((it, idx) => {
                    const prod = productos.find((p) => p._id === it.productoId);
                    const costoBOB =
                      monedaOrigen === "BOB"
                        ? it.costoUnitarioOrigen
                        : it.costoUnitarioOrigen * tipoCambio;
                    const subtotalBOB = it.cantidad * costoBOB;

                    return (
                      <tr key={idx} className="hover:bg-white/[0.02]">
                        <td className="px-3 py-2.5 text-center">
                          {it.imagen ? (
                            <CloudinaryImage
                              src={it.imagen}
                              alt={`${it.color} - ${it.talla}`}
                              width={44}
                              height={44}
                              className="w-11 h-11 rounded-lg object-cover border border-white/20 mx-auto"
                            />
                          ) : (
                            <div className="w-11 h-11 rounded-lg bg-gray-800 border border-white/10 flex items-center justify-center text-base mx-auto">
                              👕
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 font-semibold text-white">
                          {prod?.nombre || "Producto"}
                          {prod?.modelo && (
                            <span className="text-[10px] text-gray-400 ml-1">
                              ({prod.modelo})
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <span className="text-cyan-300 font-medium">
                            {it.color}
                            {it.colorSecundario ? ` / ${it.colorSecundario}` : ""} - Talla {it.talla}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-center font-bold text-white">
                          +{it.cantidad} u.
                        </td>
                        <td className="px-4 py-3 text-right text-gray-300">
                          {monedaOrigen} {it.costoUnitarioOrigen.toFixed(2)}
                        </td>
                        <td className="px-4 py-3 text-right font-medium text-gray-200">
                          {formatMoney(costoBOB)}
                        </td>
                        <td className="px-4 py-3 text-right font-bold text-emerald-400">
                          {formatMoney(subtotalBOB)}
                        </td>
                        <td className="px-4 py-3 text-center">
                          <button
                            type="button"
                            onClick={() => handleRemoveItem(idx)}
                            className="text-red-400 hover:text-red-300 p-1"
                            title="Eliminar de la lista"
                          >
                            ✕
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* BARRA DE TOTALES Y BOTÓN DE CONFIRMACIÓN */}
        {items.length > 0 && (
          <div className="p-5 rounded-xl bg-gray-900 border border-white/10 flex flex-col sm:flex-row items-center justify-between gap-4">
            <div className="flex items-center gap-6">
              <div>
                <span className="text-xs text-gray-400 block">Total Prendas</span>
                <span className="text-lg font-bold text-white">
                  {resumenTotales.totalPrendas} unidades
                </span>
              </div>
              {monedaOrigen !== "BOB" && (
                <div>
                  <span className="text-xs text-gray-400 block">
                    Total {monedaOrigen}
                  </span>
                  <span className="text-lg font-bold text-cyan-300">
                    {monedaOrigen} {resumenTotales.totalOrigen.toFixed(2)}
                  </span>
                </div>
              )}
              <div>
                <span className="text-xs text-gray-400 block">
                  Inversión Total (BOB)
                </span>
                <span className="text-2xl font-extrabold text-emerald-400">
                  {formatMoney(resumenTotales.totalBOB)}
                </span>
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full sm:w-auto px-6 py-3 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-bold text-sm shadow-lg shadow-emerald-900/30 transition disabled:opacity-50 cursor-pointer"
            >
              {submitting
                ? (corregirId ? "Reemplazando compra..." : "Registrando compra...")
                : (corregirId ? "💾 Confirmar y Reemplazar Compra" : "💾 Confirmar Compra y Actualizar Inventario")}
            </button>
          </div>
        )}
      </div>
    </form>
  );
}
