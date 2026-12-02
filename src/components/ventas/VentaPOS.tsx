"use client";

import { useMemo, useState, useEffect } from "react";
import { toast } from "sonner";
import { useFieldArray, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import CloudinaryImage from "@/components/ui/CloudinaryImage";
import CajaPosWidget from "@/components/pos/CajaPosWidget";
import { createPosSaleSchema } from "@/schemas/pos.schema";
import { createVenta } from "@/services/pedidos.service";
import { getSucursales } from "@/services/sucursales.service";
import type { Producto } from "@/types/producto";
import type { Sucursal } from "@/types/sucursal";
import { useAuth } from "@/context/AuthContext";
import { getVarianteImagenPrincipal } from "@/utils/varianteImagen";
import { getVariantPricing, formatProductPriceDisplay } from "@/utils/pricing";

type VentaFormValues = z.input<typeof createPosSaleSchema>;
type VentaFormSubmitValues = z.output<typeof createPosSaleSchema>;
type VentaFormItem = VentaFormValues["items"][number];
type VentaVariant = Producto["variantes"][number];
type VentaMode = "TIENDA" | "FACEBOOK" | "TIKTOK";

const POS_MODES: Array<{
  value: VentaMode;
  label: string;
  shortLabel: string;
  icon: string;
  hint: string;
  activeClass: string;
}> = [
  {
    value: "TIENDA",
    label: "Mostrador",
    shortLabel: "Mostrador",
    icon: "🏬",
    hint: "Venta inmediata en tienda",
    activeClass: "border-blue-500 bg-blue-600 text-white shadow-sm",
  },
  {
    value: "FACEBOOK",
    label: "Facebook / Marketplace",
    shortLabel: "Facebook",
    icon: "📘",
    hint: "Reserva pendiente de pago",
    activeClass: "border-indigo-500 bg-indigo-600 text-white shadow-sm",
  },
  {
    value: "TIKTOK",
    label: "TikTok",
    shortLabel: "TikTok",
    icon: "🎵",
    hint: "Reserva pendiente de pago",
    activeClass: "border-fuchsia-500 bg-fuchsia-600 text-white shadow-sm",
  },
];

const getStockEnSucursal = (variant: VentaVariant, targetSucursalId?: string): number => {
  if (targetSucursalId && variant.sucursalesStock && variant.sucursalesStock.length > 0) {
    const nivel = variant.sucursalesStock.find((s) => s.sucursalId === targetSucursalId);
    return nivel ? Math.max(0, nivel.stockDisponible) : 0;
  }
  return Math.max(0, variant.stockDisponible ?? variant.stock ?? 0);
};

const getOtrasSucursalesConStock = (variant: VentaVariant, targetSucursalId?: string) => {
  if (!variant.sucursalesStock) return [];
  return variant.sucursalesStock.filter(
    (s) => s.sucursalId !== targetSucursalId && s.stockDisponible > 0
  );
};

const getVariantKey = (variant: Pick<VentaVariant, "varianteId" | "color" | "colorSecundario" | "talla">) =>
  variant.varianteId || [variant.color, variant.colorSecundario || "", variant.talla].join("|");

const getItemKey = (item: Partial<Pick<VentaFormItem, "varianteId" | "color" | "colorSecundario" | "talla">>) =>
  item.varianteId || [item.color || "", item.colorSecundario || "", item.talla || ""].join("|");

const matchesVariant = (
  variant: VentaVariant,
  item: Partial<Pick<VentaFormItem, "varianteId" | "color" | "colorSecundario" | "talla">>
) => {
  if (item.varianteId && variant.varianteId) return variant.varianteId === item.varianteId;

  return (
    variant.color === item.color &&
    variant.talla === item.talla &&
    (variant.colorSecundario || "") === (item.colorSecundario || "")
  );
};

const getProductoImage = (producto: Producto) => {
  const variantWithImage = producto.variantes.find((variant) => getVarianteImagenPrincipal(variant));
  return variantWithImage ? getVarianteImagenPrincipal(variantWithImage) : undefined;
};

const formatMoney = (value: number) => `Bs ${value.toFixed(2)}`;

export default function VentaPOS({
  productos,
  onSuccess,
}: {
  productos: Producto[];
  onSuccess: () => void;
}) {
  const { user } = useAuth();

  const [sucursales, setSucursales] = useState<Sucursal[]>([]);
  const [sucursalSeleccionadaId, setSucursalSeleccionadaId] = useState<string>("");
  const [loadingSucursales, setLoadingSucursales] = useState<boolean>(true);

  useEffect(() => {
    setLoadingSucursales(true);
    getSucursales()
      .then((data) => {
        const activas = data.filter((s) => s.activa);
        setSucursales(activas);

        // Preseleccionar sucursal: 1) asignada al usuario si existe, 2) principal o primera activa
        if (activas.length > 0) {
          const rawUserBranchId = user?.sucursalAsignadaId;
          const userBranchId =
            typeof rawUserBranchId === "object" && rawUserBranchId !== null
              ? (rawUserBranchId as { _id?: string })._id
              : rawUserBranchId;

          const matchUserBranch = activas.find((s) => s._id === userBranchId);
          if (matchUserBranch) {
            setSucursalSeleccionadaId(matchUserBranch._id);
          } else {
            const principal = activas.find((s) => s.esAlmacenPrincipal) || activas[0];
            setSucursalSeleccionadaId(principal._id);
          }
        }
      })
      .catch((err) => {
        console.error("Error al cargar sucursales:", err);
        toast.error("No se pudieron cargar las sucursales de venta. Intente recargar la página.");
      })
      .finally(() => {
        setLoadingSucursales(false);
      });
  }, [user]);

  const {
    register,
    control,
    handleSubmit,
    watch,
    setValue,
    reset,
    formState: { isSubmitting },
  } = useForm<VentaFormValues, unknown, VentaFormSubmitValues>({
    resolver: zodResolver(createPosSaleSchema),
    defaultValues: {
      items: [],
      metodoPago: "EFECTIVO",
      canal: "TIENDA",
      descuento: 0,
      clienteNombre: "",
      clienteTelefono: "",
      notas: "",
    },
    mode: "onChange",
  });

  const { fields, append, remove } = useFieldArray({ control, name: "items" });
  const [search, setSearch] = useState("");
  const [categoriaActiva, setCategoriaActiva] = useState("TODO");
  const [productoActivo, setProductoActivo] = useState<Producto | null>(null);
  const [listaCompleta, setListaCompleta] = useState(false);
  const [tipoDescuento, setTipoDescuento] = useState<"BS" | "PORCENTAJE">("BS");
  const [valorDescuento, setValorDescuento] = useState<number>(0);

  const watchedCanal = watch("canal");
  const canalActivo: VentaMode =
    watchedCanal === "FACEBOOK" || watchedCanal === "TIKTOK" ? watchedCanal : "TIENDA";
  const isSocialMode = canalActivo === "FACEBOOK" || canalActivo === "TIKTOK";
  const metodoPagoActivo = watch("metodoPago") ?? "EFECTIVO";
  const activeModeMeta = POS_MODES.find((m) => m.value === canalActivo) || POS_MODES[0];

  const handleModeChange = (nextMode: VentaMode) => {
    setValue("canal", nextMode, { shouldValidate: true });
    setValue("metodoPago", nextMode === "TIENDA" ? "EFECTIVO" : "QR", {
      shouldValidate: true,
    });
  };

  // Cerrar modal de selección de variantes con tecla Escape
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && productoActivo) {
        setProductoActivo(null);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [productoActivo]);

  const watchedItems = watch("items") ?? [];
  const categorias = useMemo(() => {
    const values = productos.map((producto) => producto.categoria?.trim()).filter(Boolean) as string[];
    return ["TODO", ...Array.from(new Set(values))];
  }, [productos]);

  const productosFiltrados = useMemo(() => {
    const text = search.trim().toLowerCase();

    return productos.filter((producto) => {
      const matchesCategoria = categoriaActiva === "TODO" || producto.categoria === categoriaActiva;
      const matchesSearch = !text || [producto.nombre, producto.modelo, producto.sku]
        .filter(Boolean)
        .some((value) => value.toLowerCase().includes(text));

      return matchesCategoria && matchesSearch;
    });
  }, [categoriaActiva, productos, search]);

  const subtotal = watchedItems.reduce((sum, item) => {
    const producto = productos.find((p) => p._id === item.productoId);
    if (!producto) return sum;
    const variant = producto.variantes.find((v) => matchesVariant(v, item));
    const pricing = getVariantPricing(producto, variant);
    return sum + pricing.precioVenta * (item.cantidad || 0);
  }, 0);

  const montoDescuento =
    tipoDescuento === "PORCENTAJE"
      ? Math.min((valorDescuento / 100) * subtotal, subtotal)
      : Math.min(valorDescuento, subtotal);

  const total = Math.max(subtotal - montoDescuento, 0);

  const handleDescuentoChange = (value: number) => {
    const cleaned = Math.max(0, value);
    setValorDescuento(tipoDescuento === "PORCENTAJE" ? Math.min(cleaned, 100) : Math.min(cleaned, subtotal));
  };

  const addVariant = (producto: Producto, variant: VentaVariant) => {
    const stockDisponible = getStockEnSucursal(variant, sucursalSeleccionadaId);
    if (stockDisponible <= 0) {
      const otras = getOtrasSucursalesConStock(variant, sucursalSeleccionadaId);
      if (otras.length > 0) {
        const detalle = otras.map((o) => `${o.nombre}: ${o.stockDisponible} u.`).join(", ");
        toast.error(`Sin existencias en esta sucursal. Hay disponible en: ${detalle}`);
      } else {
        toast.error("Esta variante no tiene stock disponible");
      }
      return;
    }

    const existingIndex = watchedItems.findIndex(
      (item) => item.productoId === producto._id && getItemKey(item) === getVariantKey(variant)
    );

    if (existingIndex >= 0) {
      const nextQuantity = (watchedItems[existingIndex].cantidad || 0) + 1;
      if (nextQuantity > stockDisponible) {
        toast.error(`No hay más stock disponible en esta sucursal (Máx: ${stockDisponible})`);
        return;
      }

      setValue(`items.${existingIndex}.cantidad`, nextQuantity, { shouldValidate: true });
      toast.success("Variante adicionada correctamente");
      return;
    }

    append({
      productoId: producto._id,
      varianteId: variant.varianteId,
      color: variant.color,
      colorSecundario: variant.colorSecundario || "",
      talla: variant.talla,
      cantidad: 1,
    });
    toast.success("Variante adicionada correctamente");
  };

  const updateQuantity = (index: number, quantity: number) => {
    const item = watchedItems[index];
    const producto = productos.find((p) => p._id === item?.productoId);
    const variant = producto?.variantes.find((v) => matchesVariant(v, item));
    const stockDisponible = variant ? getStockEnSucursal(variant, sucursalSeleccionadaId) : 0;
    const nextQuantity = Math.max(1, Math.min(quantity, stockDisponible || 1));

    setValue(`items.${index}.cantidad`, nextQuantity, { shouldValidate: true });
  };

  const onSubmit = async (data: VentaFormSubmitValues) => {
    try {
      if (data.items.length === 0) {
        toast.error("Agrega al menos un producto");
        return;
      }

      if (!sucursalSeleccionadaId) {
        toast.error("Por favor seleccione una sucursal para registrar la venta");
        return;
      }

      const selectedChannel: VentaMode =
        data.canal === "FACEBOOK" || data.canal === "TIKTOK" ? data.canal : "TIENDA";
      const socialOrder = selectedChannel === "FACEBOOK" || selectedChannel === "TIKTOK";

      await createVenta({
        items: data.items.map(({ productoId, varianteId, color, colorSecundario, talla, cantidad }) => ({
          productoId,
          varianteId,
          color,
          colorSecundario,
          talla,
          cantidad,
        })),
        metodoPago: data.metodoPago,
        canal: selectedChannel,
        descuento: montoDescuento,
        sucursalId: sucursalSeleccionadaId,
        ...(socialOrder
          ? {
              clienteNombre: data.clienteNombre?.trim() || undefined,
              clienteTelefono: data.clienteTelefono?.trim() || undefined,
              notas: data.notas?.trim() || undefined,
            }
          : {}),
      });

      reset({
        items: [],
        metodoPago: socialOrder ? "QR" : "EFECTIVO",
        canal: selectedChannel,
        descuento: 0,
        clienteNombre: "",
        clienteTelefono: "",
        notas: "",
      });
      setValorDescuento(0);
      setProductoActivo(null);
      setListaCompleta(false);
      toast.success(
        socialOrder
          ? "Pedido reservado como pendiente de pago"
          : "Venta registrada correctamente"
      );
      onSuccess();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Error al registrar venta");
    }
  };

  return (
    <>
      <div className="surface-card-strong flex h-[100dvh] min-h-0 flex-col overflow-hidden rounded-none md:h-[calc(100dvh-3rem)] md:rounded-2xl">
        {/* ÚNICO CONTENEDOR CON SCROLL INTERNO (Sin backdrop-filter para no atrapar elementos fixed) */}
        <div className="min-h-0 flex-1 overflow-y-auto">
          {/* BLOQUE DESPLAZABLE: SELECTOR DE SUCURSAL Y ESTADO DE CAJA */}
          <div className="space-y-3 p-3.5 sm:p-5 pb-2">
            <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-slate-900/60 p-3">
              <div className="flex items-center gap-3 shrink-0">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-100 dark:bg-blue-500/20 text-blue-600 dark:text-blue-400 text-lg border border-blue-200 dark:border-blue-500/30">
                  🏢
                </span>
                <div className="min-w-0 flex-1">
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-gray-400">
                    Sucursal de Venta POS:
                  </label>
                  <div className="flex items-center gap-2 mt-0.5">
                    <select
                      value={sucursalSeleccionadaId}
                      onChange={(e) => setSucursalSeleccionadaId(e.target.value)}
                      disabled={loadingSucursales || sucursales.length === 0}
                      className="w-full sm:w-auto rounded-lg border border-blue-300 dark:border-blue-500/30 bg-white dark:bg-slate-950 px-2.5 py-1 text-xs font-bold text-slate-800 dark:text-white outline-none focus:border-blue-500 cursor-pointer shadow-sm disabled:opacity-60"
                    >
                      {loadingSucursales ? (
                        <option value="">Cargando sucursales...</option>
                      ) : sucursales.length === 0 ? (
                        <option value="">No hay sucursales disponibles</option>
                      ) : (
                        sucursales.map((s) => (
                          <option key={s._id} value={s._id} className="bg-white dark:bg-slate-900 text-slate-800 dark:text-white">
                            📍 {s.nombre} ({s.codigo}) {s.esAlmacenPrincipal ? "★ Almacén Principal" : ""}
                          </option>
                        ))
                      )}
                    </select>
                  </div>
                </div>
              </div>

              <div className="min-w-0 flex-1">
                {isSocialMode ? (
                  <div className="flex items-center gap-2.5 rounded-xl border border-indigo-200 dark:border-indigo-500/30 bg-indigo-50/80 dark:bg-indigo-950/30 px-3 py-2 text-xs text-indigo-800 dark:text-indigo-200">
                    <span className="text-base">{activeModeMeta.icon}</span>
                    <div className="min-w-0">
                      <p className="font-bold">
                        Modo {activeModeMeta.label} · Sin apertura de caja
                      </p>
                      <p className="text-[11px] text-indigo-700/80 dark:text-indigo-300/80">
                        Se registrará como pendiente de pago y reservará el stock automáticamente.
                      </p>
                    </div>
                  </div>
                ) : (
                  <CajaPosWidget sucursalId={sucursalSeleccionadaId} />
                )}
              </div>
            </div>

            {/* SELECTOR DE MODO DE VENTA */}
            <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-slate-900/40 p-2.5">
              <span className="px-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-gray-400">
                Modo de venta:
              </span>
              <div className="flex flex-wrap gap-2">
                {POS_MODES.map((mode) => {
                  const active = canalActivo === mode.value;
                  return (
                    <button
                      key={mode.value}
                      type="button"
                      onClick={() => handleModeChange(mode.value)}
                      className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold transition cursor-pointer ${
                        active
                          ? mode.activeClass
                          : "border-slate-200 dark:border-white/10 bg-slate-100 dark:bg-white/5 text-slate-700 dark:text-gray-300 hover:bg-slate-200 dark:hover:bg-white/10"
                      }`}
                    >
                      <span>{mode.icon}</span>
                      <span>{mode.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* BARRA STICKY COMPACTA: BUSCADOR Y CATEGORÍAS */}
          <div className="sticky top-0 z-20 space-y-2.5 border-b border-slate-200 dark:border-white/10 bg-white/95 dark:bg-slate-950/95 px-3.5 py-2.5 sm:px-5">
            <div className="flex items-center justify-between gap-2 text-xs sm:text-sm text-slate-700 dark:text-slate-300">
              <span className="font-medium">Seleccione los productos:</span>
              <div className="w-fit rounded-full bg-cyan-100 dark:bg-cyan-500/10 px-3 py-0.5 text-xs font-semibold text-cyan-800 dark:text-cyan-300 border border-cyan-200 dark:border-cyan-500/20">
                {fields.length} {fields.length === 1 ? "item" : "items"}
              </div>
            </div>

            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Buscar por nombre, modelo o SKU..."
              className="input py-2.5 text-sm"
            />

            <div className="flex gap-2 overflow-x-auto pb-1">
              {categorias.map((categoria) => (
                <button
                  key={categoria}
                  type="button"
                  onClick={() => setCategoriaActiva(categoria)}
                  className={`shrink-0 rounded-xl border px-3.5 py-1.5 text-xs font-bold transition sm:text-sm ${categoriaActiva === categoria
                      ? "border-blue-500 bg-blue-600 text-white shadow-sm"
                      : "border-slate-200 dark:border-white/10 bg-slate-100 dark:bg-white/5 text-slate-700 dark:text-gray-300 hover:bg-slate-200 dark:hover:bg-white/10"
                    }`}
                >
                  {categoria}
                </button>
              ))}
            </div>
          </div>

          {/* GRILLA DE PRODUCTOS */}
          <div className="p-3.5 sm:p-5 pb-24">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5">
              {productosFiltrados.map((producto) => {
                const image = getProductoImage(producto);
                const stockDisponible = producto.variantes.reduce(
                  (sum, variant) => sum + getStockEnSucursal(variant, sucursalSeleccionadaId),
                  0
                );
                const otrasSucursalesTotal = producto.variantes.reduce((sum, variant) => {
                  const otras = getOtrasSucursalesConStock(variant, sucursalSeleccionadaId);
                  return sum + otras.reduce((s2, o) => s2 + o.stockDisponible, 0);
                }, 0);
                const disabled = stockDisponible <= 0 && otrasSucursalesTotal <= 0;

                return (
                  <button
                    key={producto._id}
                    type="button"
                    onClick={() => setProductoActivo(producto)}
                    className={`group relative aspect-[4/5] overflow-hidden rounded-xl border text-left shadow-lg transition hover:-translate-y-0.5 ${disabled
                        ? "border-white/5 opacity-55"
                        : stockDisponible <= 0
                          ? "border-amber-500/30 hover:border-amber-400/70"
                          : "border-white/10 hover:border-blue-400/70"
                      }`}
                  >
                    {image ? (
                      <CloudinaryImage
                        src={image}
                        alt={producto.nombre}
                        width={320}
                        height={400}
                        sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 20vw"
                        className="absolute inset-0 h-full w-full object-cover transition duration-300 group-hover:scale-105"
                      />
                    ) : (
                      <div className="absolute inset-0 bg-slate-800" />
                    )}
                    <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/25 to-transparent" />
                    <span className="absolute right-3 top-3 flex h-9 w-9 items-center justify-center rounded-full bg-blue-600 text-2xl font-light text-white shadow-lg">
                      +
                    </span>
                    <div className="absolute inset-x-0 bottom-0 space-y-1 p-3">
                      <p className="line-clamp-1 text-sm font-bold !text-white drop-shadow sm:text-base">{producto.nombre}</p>
                      <p className="line-clamp-1 text-[11px] !text-white/80 sm:text-xs">{producto.modelo}</p>
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-base font-bold !text-white drop-shadow sm:text-lg">{formatProductPriceDisplay(producto)}</p>
                        {stockDisponible > 0 ? (
                          <p className="rounded-full bg-emerald-500/30 border border-emerald-400/40 px-2 py-0.5 text-[10px] font-semibold !text-white">
                            Stock {stockDisponible}
                          </p>
                        ) : otrasSucursalesTotal > 0 ? (
                          <p className="rounded-full bg-amber-500/30 border border-amber-400/40 px-2 py-0.5 text-[9px] font-semibold !text-amber-200">
                            0 ({otrasSucursalesTotal} en otra suc.)
                          </p>
                        ) : (
                          <p className="rounded-full bg-rose-500/30 border border-rose-400/40 px-2 py-0.5 text-[10px] font-semibold !text-rose-200">
                            Agotado
                          </p>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            {productosFiltrados.length === 0 && (
              <div className="rounded-2xl border border-dashed border-white/10 bg-white/5 p-10 text-center text-gray-400">
                No hay productos que coincidan con la busqueda.
              </div>
            )}
          </div>
        </div>
      </div>

      {/* BOTÓN FLOTANTE Y MODALES FUERA DE SURFACE-CARD-STRONG PARA POSICIONAMIENTO FIXED REAL AL VIEWPORT */}
      <button
        type="button"
        onClick={() => setListaCompleta(true)}
        className="fixed bottom-4 left-1/2 z-40 flex -translate-x-1/2 items-center gap-2.5 rounded-full border border-sky-400/40 bg-sky-600 px-5 py-3 text-xs font-bold text-white shadow-2xl shadow-sky-900/50 transition hover:bg-sky-500 active:scale-95 sm:text-sm"
      >
        <span className="text-base">🛒</span>
        <span>Ver Carrito ({fields.length})</span>
        <span className="text-xs font-bold">▲</span>
      </button>

      {listaCompleta && (
        <div className="fixed inset-0 z-[70] bg-black/60 backdrop-blur-sm animate-in fade-in duration-150">
          <div className="surface-card-strong absolute inset-x-0 bottom-0 flex h-[92dvh] flex-col rounded-t-3xl p-3.5 shadow-2xl sm:p-5 border-t border-slate-200 dark:border-white/20 animate-in slide-in-from-bottom duration-200">
            <div className="mb-3 flex shrink-0 items-center justify-between gap-3 border-b border-slate-200 dark:border-white/10 pb-3">
              <div>
                <h3 className="text-base font-bold sm:text-lg flex flex-wrap items-center gap-2 text-slate-900 dark:text-white">
                  <span>🛒</span> Carrito de Venta
                  <span className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-xs font-bold ${activeModeMeta.activeClass}`}>
                    <span>{activeModeMeta.icon}</span>
                    <span>{activeModeMeta.shortLabel}</span>
                  </span>
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-gray-400 sm:text-xs">
                  {isSocialMode
                    ? "Reserva el stock como pendiente de pago para confirmar cuando el cliente pague."
                    : "Revisa las prendas y confirma la transacción."}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setListaCompleta(false)}
                aria-label="Ocultar lista de venta"
                className="flex h-9 w-9 items-center justify-center rounded-xl border border-red-500/40 bg-red-600 hover:bg-red-500 text-white text-sm font-bold shadow-md shadow-red-950/30 transition active:scale-95"
                title="Cerrar carrito"
              >
                ✕
              </button>
            </div>

            <div className="hidden">
              {fields.map((field, index) => (
                <div key={field.id}>
                  <input type="hidden" {...register(`items.${index}.productoId`)} />
                  <input type="hidden" {...register(`items.${index}.varianteId`)} />
                  <input type="hidden" {...register(`items.${index}.color`)} />
                  <input type="hidden" {...register(`items.${index}.colorSecundario`)} />
                  <input type="hidden" {...register(`items.${index}.talla`)} />
                  <input type="hidden" {...register(`items.${index}.cantidad`, { valueAsNumber: true })} />
                </div>
              ))}
            </div>

            <div className="grid min-h-0 flex-1 gap-3 overflow-y-auto text-xs sm:gap-4 sm:text-sm lg:grid-cols-[minmax(0,1fr)_minmax(280px,380px)] lg:items-start">
              <div className="surface-subcard max-h-64 overflow-y-auto rounded-xl p-3 sm:max-h-[58vh] sm:p-4">
                <h4 className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-gray-400 sm:text-xs">Variantes agregadas</h4>
                <div className="space-y-2">
                  {fields.length === 0 && (
                    <p className="rounded-lg border border-dashed border-slate-200 dark:border-white/10 p-4 text-center text-slate-500 dark:text-gray-400">
                      Todavia no agregaste variantes.
                    </p>
                  )}
                  {fields.map((field, index) => {
                    const item = watchedItems[index];
                    const producto = productos.find((p) => p._id === item?.productoId);
                    const variant = producto?.variantes.find((candidate) => {
                      if (item?.varianteId && candidate.varianteId) return candidate.varianteId === item.varianteId;

                      return (
                        candidate.color === item?.color &&
                        candidate.talla === item?.talla &&
                        (candidate.colorSecundario || "") === (item?.colorSecundario || "")
                      );
                    });
                    const image = variant ? getVarianteImagenPrincipal(variant) || (producto ? getProductoImage(producto) : undefined) : undefined;
                    const stockDisponible = variant ? getStockEnSucursal(variant, sucursalSeleccionadaId) : 0;
                    const cantidad = item?.cantidad || 1;
                    const pricing = producto ? getVariantPricing(producto, variant) : { precioVenta: 0 };
                    const precio = pricing.precioVenta;

                    return (
                      <div key={field.id} className="rounded-lg border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 p-2">
                        <div className="flex items-start gap-2">
                          {image ? (
                            <CloudinaryImage
                              src={image}
                              alt={producto?.nombre || "Producto"}
                              width={56}
                              height={56}
                              className="h-14 w-14 shrink-0 rounded-lg object-cover"
                            />
                          ) : (
                            <div className="h-14 w-14 shrink-0 rounded-lg bg-slate-200 dark:bg-slate-800" />
                          )}
                          <div className="min-w-0">
                            <p className="line-clamp-1 font-semibold text-slate-900 dark:text-white">{producto?.nombre || "Producto"}</p>
                            <p className="line-clamp-1 text-[11px] text-slate-500 dark:text-gray-400 sm:text-xs">{producto?.modelo || "-"}</p>
                            <p className="mt-1 text-[11px] text-slate-500 dark:text-gray-400 sm:text-xs">
                              {item.color}{item.colorSecundario ? ` / ${item.colorSecundario}` : ""} - Talla {item.talla}
                            </p>
                          </div>
                          <div className="ml-auto shrink-0 text-right">
                            <p className="text-[11px] text-slate-500 dark:text-gray-400 sm:text-xs">Cant. {cantidad}</p>
                            <p className="font-bold text-sky-700 dark:text-cyan-300">{formatMoney(precio * cantidad)}</p>
                          </div>
                        </div>
                        <div className="mt-2 flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => remove(index)}
                            className="rounded-lg px-2 py-1 text-[11px] font-semibold text-rose-600 dark:text-red-300 hover:bg-rose-50 dark:hover:bg-red-500/10 sm:text-xs"
                          >
                            Quitar
                          </button>
                          <div className="flex h-8 items-center overflow-hidden rounded-lg border border-slate-200 dark:border-white/10">
                            <button
                              type="button"
                              onClick={() => updateQuantity(index, cantidad - 1)}
                              disabled={cantidad <= 1}
                              className="h-full px-3 text-sm text-slate-700 dark:text-gray-300 hover:bg-slate-200 dark:hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              -
                            </button>
                            <input
                              type="number"
                              {...register(`items.${index}.cantidad`, { valueAsNumber: true, min: 1 })}
                              min={1}
                              max={stockDisponible}
                              onChange={(event) => updateQuantity(index, Number(event.target.value) || 1)}
                              className="h-full w-10 border-x border-slate-200 dark:border-white/10 bg-transparent text-center text-xs text-slate-900 dark:text-white outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => updateQuantity(index, cantidad + 1)}
                              disabled={cantidad >= stockDisponible}
                              className="h-full px-3 text-sm text-slate-700 dark:text-gray-300 hover:bg-slate-200 dark:hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              +
                            </button>
                          </div>
                          <span className="text-[10px] text-slate-500 sm:text-xs">Stock {stockDisponible}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-3">
                <div className="surface-subcard space-y-2.5 rounded-xl p-3 sm:p-4">
                  <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-gray-400 sm:text-xs">
                    Modo y método de pago
                  </label>
                  <div className="grid grid-cols-3 gap-1.5">
                    {POS_MODES.map((mode) => {
                      const active = canalActivo === mode.value;
                      return (
                        <button
                          key={mode.value}
                          type="button"
                          onClick={() => handleModeChange(mode.value)}
                          className={`flex items-center justify-center gap-1 rounded-xl border px-2 py-1.5 text-[11px] font-bold transition cursor-pointer ${
                            active
                              ? mode.activeClass
                              : "border-slate-200 dark:border-white/10 bg-slate-100 dark:bg-white/5 text-slate-600 dark:text-gray-300"
                          }`}
                        >
                          <span>{mode.icon}</span>
                          <span className="truncate">{mode.shortLabel}</span>
                        </button>
                      );
                    })}
                  </div>
                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setValue("metodoPago", "EFECTIVO", { shouldValidate: true })}
                      className={`flex items-center justify-center gap-1.5 rounded-xl border py-2 text-xs font-bold transition cursor-pointer ${
                        metodoPagoActivo === "EFECTIVO"
                          ? "border-emerald-500 bg-emerald-600 text-white shadow-sm"
                          : "border-slate-200 dark:border-white/10 bg-slate-100 dark:bg-white/5 text-slate-700 dark:text-gray-300"
                      }`}
                    >
                      <span>💵</span>
                      <span>Efectivo</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setValue("metodoPago", "QR", { shouldValidate: true })}
                      className={`flex items-center justify-center gap-1.5 rounded-xl border py-2 text-xs font-bold transition cursor-pointer ${
                        metodoPagoActivo === "QR"
                          ? "border-cyan-500 bg-cyan-600 text-white shadow-sm"
                          : "border-slate-200 dark:border-white/10 bg-slate-100 dark:bg-white/5 text-slate-700 dark:text-gray-300"
                      }`}
                    >
                      <span>📱</span>
                      <span>QR</span>
                    </button>
                  </div>
                </div>

                {isSocialMode && (
                  <div className="surface-subcard space-y-2.5 rounded-xl p-3 sm:p-4">
                    <div className="flex items-center justify-between">
                      <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-gray-400 sm:text-xs">
                        Cliente / envío (opcional)
                      </label>
                      <span className="text-[10px] text-slate-400">Opcional</span>
                    </div>
                    <input
                      type="text"
                      {...register("clienteNombre")}
                      placeholder="Nombre o usuario (ej. @cliente)"
                      className="input w-full px-3 py-2 text-xs sm:text-sm"
                    />
                    <input
                      type="tel"
                      {...register("clienteTelefono")}
                      placeholder="Teléfono / WhatsApp (opcional)"
                      className="input w-full px-3 py-2 text-xs sm:text-sm"
                    />
                    <textarea
                      rows={2}
                      {...register("notas")}
                      placeholder="Nota de envío o entrega (ej. Flota a Cochabamba, recojo 16:00)"
                      className="input w-full px-3 py-2 text-xs sm:text-sm resize-none"
                    />
                  </div>
                )}

                <div className="surface-subcard space-y-3 rounded-xl p-3 sm:p-4">
                  <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-gray-400 sm:text-xs">Descuento</label>
                  <div className="flex gap-2">
                    <div className="flex overflow-hidden rounded-xl border border-slate-200 dark:border-white/10">
                      <button type="button" onClick={() => { setTipoDescuento("BS"); setValorDescuento(0); }} className={`px-3 text-xs font-bold sm:text-sm ${tipoDescuento === "BS" ? "bg-amber-500/20 text-amber-700 dark:text-amber-300" : "bg-slate-100 dark:bg-white/5 text-slate-600 dark:text-gray-400"}`}>Bs</button>
                      <button type="button" onClick={() => { setTipoDescuento("PORCENTAJE"); setValorDescuento(0); }} className={`px-3 text-xs font-bold sm:text-sm ${tipoDescuento === "PORCENTAJE" ? "bg-amber-500/20 text-amber-700 dark:text-amber-300" : "bg-slate-100 dark:bg-white/5 text-slate-600 dark:text-gray-400"}`}>%</button>
                    </div>
                    <input
                      type="number"
                      min={0}
                      max={tipoDescuento === "PORCENTAJE" ? 100 : subtotal}
                      step="0.01"
                      value={valorDescuento || ""}
                      onChange={(event) => handleDescuentoChange(Number(event.target.value) || 0)}
                      placeholder="0.00"
                      className="input min-w-0 flex-1 px-3 py-2 text-sm"
                    />
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {(tipoDescuento === "PORCENTAJE" ? [0, 5, 10, 15, 20] : [0, 10, 20, 30, 50]).map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => handleDescuentoChange(preset)}
                        className={`rounded-lg border px-2.5 py-1 text-[11px] font-bold transition cursor-pointer ${
                          valorDescuento === preset
                            ? "border-amber-500/50 bg-amber-500/20 text-amber-700 dark:text-amber-300"
                            : "border-slate-200 dark:border-white/10 bg-slate-100 dark:bg-white/5 text-slate-600 dark:text-gray-300 hover:bg-slate-200 dark:hover:bg-white/10"
                        }`}
                      >
                        {preset === 0 ? "Sin desc." : tipoDescuento === "PORCENTAJE" ? `${preset}%` : `Bs ${preset}`}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="surface-subcard space-y-3 rounded-xl p-3 sm:p-4">
                  <div className="flex justify-between text-xs text-slate-600 dark:text-gray-400 sm:text-sm">
                    <span>Subtotal</span>
                    <span className="text-slate-900 dark:text-white font-medium">{formatMoney(subtotal)}</span>
                  </div>
                  <div className="flex justify-between text-xs text-amber-700 dark:text-amber-300 sm:text-sm font-medium">
                    <span>Descuento</span>
                    <span>-{formatMoney(montoDescuento)}</span>
                  </div>
                  <div className="flex items-end justify-between border-t border-slate-200 dark:border-white/10 pt-3">
                    <span className="font-semibold text-slate-700 dark:text-gray-300">Total</span>
                    <span className="text-xl font-bold sm:text-2xl text-slate-900 dark:text-white">{formatMoney(total)}</span>
                  </div>
                  <button
                    type="button"
                    className="btn-primary w-full py-3 text-sm sm:text-base"
                    onClick={handleSubmit(onSubmit)}
                    disabled={isSubmitting || fields.length === 0}
                  >
                    {isSubmitting
                      ? "Procesando..."
                      : isSocialMode
                        ? "Registrar pedido pendiente"
                        : "Confirmar venta"}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {productoActivo && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 sm:p-5 backdrop-blur-sm animate-in fade-in duration-150">
          <div className="surface-card-strong max-h-[92dvh] w-full max-w-4xl flex flex-col overflow-hidden rounded-2xl border border-white/15 shadow-2xl animate-in zoom-in-95 duration-150">
            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-white/10 p-4 sm:p-5">
              <div className="min-w-0">
                <h3 className="truncate text-base sm:text-xl font-bold">{productoActivo.nombre}</h3>
                <p className="truncate text-xs sm:text-sm text-gray-400">{productoActivo.modelo || "Sin modelo"}</p>
              </div>
              <button
                type="button"
                onClick={() => setProductoActivo(null)}
                aria-label="Cerrar selección de variante"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-red-500/50 bg-red-600 hover:bg-red-500 text-white font-black text-base shadow-lg shadow-red-950/40 transition-all active:scale-90"
                title="Cerrar selección (Esc)"
              >
                ✕
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-3 sm:p-5">
              <div className="grid gap-2.5 sm:gap-3 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3">
                {productoActivo.variantes.map((variant, index) => {
                  const image = getVarianteImagenPrincipal(variant) || getProductoImage(productoActivo);
                  const stockDisponible = getStockEnSucursal(variant, sucursalSeleccionadaId);
                  const otras = getOtrasSucursalesConStock(variant, sucursalSeleccionadaId);
                  const disabled = stockDisponible <= 0;
                  const variantPricing = getVariantPricing(productoActivo, variant);

                  return (
                    <button
                      key={`${getVariantKey(variant)}-${index}`}
                      type="button"
                      onClick={() => addVariant(productoActivo, variant)}
                      disabled={disabled}
                      className="surface-subcard flex gap-3 rounded-xl p-3 text-left transition hover:border-blue-400/60 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {image ? (
                        <CloudinaryImage
                          src={image}
                          alt={`${productoActivo.nombre} ${variant.color} ${variant.talla}`}
                          width={96}
                          height={96}
                          className="h-20 w-20 shrink-0 rounded-lg object-cover"
                        />
                      ) : (
                        <div className="h-20 w-20 shrink-0 rounded-lg bg-slate-800" />
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="font-semibold">
                          {variant.color}{variant.colorSecundario ? ` / ${variant.colorSecundario}` : ""}
                        </p>
                        <p className="text-sm text-gray-400">Talla {variant.talla}</p>
                        <p className="mt-1 text-xs font-semibold text-white">
                          {formatMoney(variantPricing.precioVenta)}
                          {variantPricing.tienePrecioDiferenciado && (
                            <span className="ml-1 rounded bg-cyan-500/20 px-1 py-0.5 text-[10px] text-cyan-300 font-normal">
                              Diferenciado
                            </span>
                          )}
                        </p>
                        {stockDisponible > 0 ? (
                          <p className="mt-1 text-xs font-semibold text-emerald-400">
                            Stock en esta sucursal: {stockDisponible} u.
                          </p>
                        ) : otras.length > 0 ? (
                          <div className="mt-1 space-y-0.5">
                            <p className="text-[11px] font-semibold text-rose-400">Sin stock aquí</p>
                            <p className="text-[10px] text-amber-300 font-medium leading-tight">
                              Hay {otras.map((o) => `${o.stockDisponible} en ${o.nombre}`).join(", ")}
                            </p>
                          </div>
                        ) : (
                          <p className="mt-1 text-xs font-semibold text-rose-400">Sin existencias (0 u.)</p>
                        )}
                      </div>
                      <span className={`self-center rounded-full px-3 py-1 text-lg leading-none text-white ${stockDisponible > 0 ? "bg-blue-600" : "bg-gray-600"
                        }`}>
                        +
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
