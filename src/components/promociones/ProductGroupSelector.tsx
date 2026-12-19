"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { Producto } from "@/types/producto";
import {
  formatMoney,
  getWebVariantPricing,
  isRebajaWebVigente,
} from "@/utils/pricing";

export interface ProductNameGroup {
  key: string;
  nombre: string;
  categorias: string[];
  items: Producto[];
}

export function groupProductsByName(productos: Producto[]): ProductNameGroup[] {
  const map = new Map<string, ProductNameGroup>();

  for (const producto of productos) {
    const nombre = (producto.nombre || "Sin nombre").trim() || "Sin nombre";
    const key = nombre.toLocaleLowerCase("es");
    const existing = map.get(key);
    const cat = producto.categoria?.trim();

    if (existing) {
      existing.items.push(producto);
      if (cat && !existing.categorias.includes(cat)) {
        existing.categorias.push(cat);
      }
    } else {
      map.set(key, {
        key,
        nombre,
        categorias: cat ? [cat] : [],
        items: [producto],
      });
    }
  }

  return Array.from(map.values())
    .map((group) => ({
      ...group,
      items: [...group.items].sort((a, b) =>
        (a.modelo || "").localeCompare(b.modelo || "", "es")
      ),
    }))
    .sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
}

export function summarizeSelectedProducts(
  productos: Producto[],
  selectedIds: string[]
): { labels: string[]; totalSelected: number; groupsMatched: number } {
  const uniqueIds = Array.from(new Set((selectedIds || []).map(String)));
  if (uniqueIds.length === 0) {
    return { labels: [], totalSelected: 0, groupsMatched: 0 };
  }

  const selectedSet = new Set(uniqueIds);
  const groups = groupProductsByName(productos);
  const labels: string[] = [];
  let matchedCount = 0;

  for (const group of groups) {
    const selectedInGroup = group.items.filter((item) => selectedSet.has(item._id));
    if (selectedInGroup.length === 0) continue;
    matchedCount += selectedInGroup.length;

    if (selectedInGroup.length === group.items.length) {
      labels.push(
        group.items.length === 1
          ? `${group.nombre} (${group.items[0].modelo})`
          : `${group.nombre} (todos los ${group.items.length} modelos)`
      );
    } else {
      const modelosPreview = selectedInGroup
        .slice(0, 2)
        .map((m) => m.modelo)
        .join(", ");
      const extra =
        selectedInGroup.length > 2 ? ` +${selectedInGroup.length - 2}` : "";
      labels.push(
        `${group.nombre} (${selectedInGroup.length}/${group.items.length}: ${modelosPreview}${extra})`
      );
    }
  }

  const missingCount = uniqueIds.length - matchedCount;
  if (missingCount > 0) {
    labels.push(
      `${missingCount} ${missingCount === 1 ? "producto adicional" : "productos adicionales"}`
    );
  }

  return {
    labels,
    totalSelected: uniqueIds.length,
    groupsMatched: labels.length,
  };
}

function GroupCheckbox({
  checked,
  indeterminate,
  onChange,
  accentClass,
}: {
  checked: boolean;
  indeterminate: boolean;
  onChange: () => void;
  accentClass: string;
}) {
  const ref = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (ref.current) {
      ref.current.indeterminate = indeterminate;
    }
  }, [indeterminate]);

  return (
    <input
      ref={ref}
      type="checkbox"
      checked={checked}
      onChange={onChange}
      className={`h-4 w-4 rounded border-slate-300 cursor-pointer ${accentClass}`}
    />
  );
}

interface ProductGroupSelectorProps {
  productos: Producto[];
  selectedIds: string[];
  onChange: (ids: string[]) => void;
  title?: string;
  helperText?: string;
  emptyMessage?: string;
  showOnlyWithRebajaFilter?: boolean;
  maxHeightClass?: string;
  accent?: "sky" | "amber" | "rose";
  loading?: boolean;
}

export default function ProductGroupSelector({
  productos,
  selectedIds,
  onChange,
  title,
  helperText,
  emptyMessage = "No se encontraron productos con esos filtros.",
  showOnlyWithRebajaFilter = false,
  maxHeightClass = "max-h-64",
  accent = "sky",
  loading = false,
}: ProductGroupSelectorProps) {
  const [search, setSearch] = useState("");
  const [categoriaFilter, setCategoriaFilter] = useState("");
  const [onlyWithRebaja, setOnlyWithRebaja] = useState(false);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});

  const selectedSet = useMemo(() => new Set(selectedIds.map(String)), [selectedIds]);

  const categorias = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of productos) {
      const cat = p.categoria?.trim();
      if (cat && !map.has(cat.toLocaleLowerCase("es"))) {
        map.set(cat.toLocaleLowerCase("es"), cat);
      }
    }
    return Array.from(map.values()).sort((a, b) => a.localeCompare(b, "es"));
  }, [productos]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLocaleLowerCase("es");
    const catNorm = categoriaFilter.trim().toLocaleLowerCase("es");

    return productos.filter((p) => {
      if (catNorm && (p.categoria || "").trim().toLocaleLowerCase("es") !== catNorm) {
        return false;
      }
      if (onlyWithRebaja && !p.rebajaWeb?.activa) {
        return false;
      }
      if (q) {
        const hay = [p.nombre, p.modelo, p.sku, p.categoria]
          .filter(Boolean)
          .join(" ")
          .toLocaleLowerCase("es");
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [productos, search, categoriaFilter, onlyWithRebaja]);

  const groups = useMemo(
    () => groupProductsByName(filteredProducts),
    [filteredProducts]
  );

  const allGroupsCount = useMemo(() => {
    const selectedGroups = new Set<string>();
    for (const p of productos) {
      if (selectedSet.has(p._id)) {
        selectedGroups.add((p.nombre || "Sin nombre").trim().toLocaleLowerCase("es"));
      }
    }
    return selectedGroups.size;
  }, [productos, selectedSet]);

  const accentStyles =
    accent === "amber"
      ? {
          border: "border-amber-200 dark:border-amber-500/30",
          badge: "bg-amber-500/15 text-amber-800 dark:text-amber-300",
          checkbox: "text-amber-600 focus:ring-amber-500",
          selectedRow: "bg-amber-50/70 dark:bg-amber-950/25",
        }
      : accent === "rose"
        ? {
            border: "border-rose-200 dark:border-rose-500/30",
            badge: "bg-rose-500/15 text-rose-700 dark:text-rose-300",
            checkbox: "text-rose-600 focus:ring-rose-500",
            selectedRow: "bg-rose-50/70 dark:bg-rose-950/25",
          }
        : {
            border: "border-sky-200 dark:border-cyan-500/30",
            badge: "bg-sky-500/15 text-sky-700 dark:text-cyan-300",
            checkbox: "text-sky-600 focus:ring-sky-500",
            selectedRow: "bg-sky-50/70 dark:bg-cyan-950/25",
          };

  const toggleGroup = (group: ProductNameGroup) => {
    const groupIds = group.items.map((item) => item._id);
    const allSelected = groupIds.every((id) => selectedSet.has(id));
    const next = new Set(selectedSet);

    if (allSelected) {
      groupIds.forEach((id) => next.delete(id));
    } else {
      groupIds.forEach((id) => next.add(id));
    }
    onChange(Array.from(next));
  };

  const toggleSingle = (id: string) => {
    const next = new Set(selectedSet);
    if (next.has(id)) {
      next.delete(id);
    } else {
      next.add(id);
    }
    onChange(Array.from(next));
  };

  const selectAllFiltered = () => {
    const next = new Set(selectedSet);
    filteredProducts.forEach((p) => next.add(p._id));
    onChange(Array.from(next));
  };

  const clearSelection = () => {
    onChange([]);
  };

  const toggleExpand = (key: string) => {
    setExpandedGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <div className={`rounded-xl border ${accentStyles.border} p-3 space-y-3 bg-white/60 dark:bg-slate-900/40`}>
      {(title || helperText) && (
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            {title && (
              <p className="text-xs font-bold text-slate-800 dark:text-slate-100">
                {title}
              </p>
            )}
            {helperText && (
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {helperText}
              </p>
            )}
          </div>
          <span
            className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${accentStyles.badge}`}
          >
            {selectedIds.length}{" "}
            {selectedIds.length === 1 ? "modelo" : "modelos"}
            {allGroupsCount > 0 ? ` · ${allGroupsCount} ${allGroupsCount === 1 ? "producto" : "productos"}` : ""}
          </span>
        </div>
      )}

      {/* Barra de búsqueda y filtros */}
      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
        <div className="sm:col-span-6">
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por nombre (ej. Chompas Navideñas), modelo o SKU..."
            className="input w-full text-xs py-1.5"
          />
        </div>
        <div className="sm:col-span-3">
          <select
            value={categoriaFilter}
            onChange={(e) => setCategoriaFilter(e.target.value)}
            className="input w-full text-xs py-1.5"
          >
            <option value="">Todas las categorías</option>
            {categorias.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>
        </div>
        <div className="sm:col-span-3 flex items-center justify-end gap-1.5">
          <button
            type="button"
            onClick={selectAllFiltered}
            disabled={filteredProducts.length === 0}
            className="rounded-lg border border-slate-300 px-2 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-white/10 dark:text-slate-200 dark:hover:bg-white/10"
          >
            Marcar filtrados
          </button>
          {selectedIds.length > 0 && (
            <button
              type="button"
              onClick={clearSelection}
              className="rounded-lg border border-slate-300 px-2 py-1.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-100 dark:border-white/10 dark:text-slate-300 dark:hover:bg-white/10"
            >
              Limpiar
            </button>
          )}
        </div>
      </div>

      {showOnlyWithRebajaFilter && (
        <label className="inline-flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={onlyWithRebaja}
            onChange={(e) => setOnlyWithRebaja(e.target.checked)}
            className="h-3.5 w-3.5 rounded border-slate-300 text-amber-600"
          />
          <span>Mostrar solo productos que ya tienen rebaja web activa</span>
        </label>
      )}

      {/* Lista agrupada por nombre de producto */}
      <div
        className={`${maxHeightClass} overflow-y-auto rounded-lg border border-slate-200 divide-y divide-slate-200 bg-white dark:border-white/10 dark:divide-white/10 dark:bg-slate-950/50`}
      >
        {loading ? (
          <div className="p-4 text-center text-xs text-slate-500">
            Cargando catálogo de productos...
          </div>
        ) : groups.length === 0 ? (
          <div className="p-4 text-center text-xs text-slate-500">
            {emptyMessage}
          </div>
        ) : (
          groups.map((group) => {
            const selectedInGroup = group.items.filter((item) =>
              selectedSet.has(item._id)
            ).length;
            const totalInGroup = group.items.length;
            const allSelected = selectedInGroup === totalInGroup && totalInGroup > 0;
            const someSelected = selectedInGroup > 0 && !allSelected;
            const isExpanded = Boolean(expandedGroups[group.key]);

            const prices = group.items.map((i) => Number(i.precioVenta || 0));
            const minPrice = Math.min(...prices);
            const maxPrice = Math.max(...prices);
            const priceLabel =
              minPrice === maxPrice
                ? formatMoney(minPrice)
                : `${formatMoney(minPrice)} - ${formatMoney(maxPrice)}`;

            const rebajaCount = group.items.filter((i) => i.rebajaWeb?.activa).length;

            return (
              <div key={group.key} className="text-xs">
                {/* Fila del grupo (producto padre por nombre) */}
                <div
                  className={`flex items-center justify-between gap-2 px-3 py-2.5 transition ${
                    allSelected || someSelected ? accentStyles.selectedRow : ""
                  }`}
                >
                  <label className="flex items-center gap-2.5 min-w-0 flex-1 cursor-pointer select-none">
                    <GroupCheckbox
                      checked={allSelected}
                      indeterminate={someSelected}
                      onChange={() => toggleGroup(group)}
                      accentClass={accentStyles.checkbox}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold text-slate-900 dark:text-white truncate">
                          {group.nombre}
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                            allSelected
                              ? accentStyles.badge
                              : someSelected
                                ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                                : "bg-slate-100 text-slate-600 dark:bg-white/10 dark:text-slate-300"
                          }`}
                        >
                          {selectedInGroup > 0
                            ? `${selectedInGroup}/${totalInGroup} ${totalInGroup === 1 ? "modelo" : "modelos"}`
                            : `${totalInGroup} ${totalInGroup === 1 ? "modelo" : "modelos"}`}
                        </span>
                        {group.categorias.map((cat) => (
                          <span
                            key={cat}
                            className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500 dark:bg-white/5 dark:text-slate-400"
                          >
                            {cat}
                          </span>
                        ))}
                        {rebajaCount > 0 && (
                          <span className="rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                            {rebajaCount} con rebaja web
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {priceLabel} · Modelos:{" "}
                        {group.items
                          .slice(0, 4)
                          .map((i) => i.modelo)
                          .join(", ")}
                        {group.items.length > 4
                          ? ` +${group.items.length - 4} más`
                          : ""}
                      </p>
                    </div>
                  </label>

                  <button
                    type="button"
                    onClick={() => toggleExpand(group.key)}
                    className="shrink-0 rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100 dark:border-white/10 dark:text-slate-300 dark:hover:bg-white/10"
                  >
                    {isExpanded ? "Ocultar ▴" : "Modelos ▾"}
                  </button>
                </div>

                {/* Lista expandida de modelos individuales */}
                {isExpanded && (
                  <div className="bg-slate-50/70 dark:bg-slate-900/60 border-t border-slate-100 dark:border-white/5 divide-y divide-slate-100 dark:divide-white/5">
                    {group.items.map((item) => {
                      const isChecked = selectedSet.has(item._id);
                      const rebajaActivaFlag = Boolean(item.rebajaWeb?.activa);
                      const rebajaVigente = isRebajaWebVigente(item.rebajaWeb);
                      const webPricing = getWebVariantPricing(item, null);

                      return (
                        <label
                          key={item._id}
                          className="flex items-center justify-between gap-2 pl-9 pr-3 py-2 cursor-pointer hover:bg-slate-100/70 dark:hover:bg-white/5"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => toggleSingle(item._id)}
                              className={`h-3.5 w-3.5 rounded border-slate-300 cursor-pointer ${accentStyles.checkbox}`}
                            />
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-medium text-slate-800 dark:text-slate-200">
                                  {item.modelo}
                                </span>
                                <span className="font-mono text-[10px] text-slate-400">
                                  {item.sku}
                                </span>
                                {item.estado === "INACTIVO" && (
                                  <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px] text-slate-600 dark:bg-white/10 dark:text-slate-400">
                                    Inactivo
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0 text-[11px]">
                            {rebajaVigente && webPricing.tieneRebaja ? (
                              <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 font-semibold text-emerald-700 dark:text-emerald-300">
                                <span className="line-through opacity-60 mr-1">
                                  {formatMoney(webPricing.precioLista)}
                                </span>
                                {formatMoney(webPricing.precioVenta)} (-
                                {webPricing.porcentajeDescuento}%)
                              </span>
                            ) : rebajaActivaFlag ? (
                              <span className="rounded-full bg-amber-500/15 px-2 py-0.5 font-semibold text-amber-700 dark:text-amber-300">
                                Rebaja programada/fuera de fecha · {formatMoney(item.precioVenta)}
                              </span>
                            ) : (
                              <span className="font-medium text-slate-600 dark:text-slate-300">
                                {formatMoney(item.precioVenta)}
                              </span>
                            )}
                          </div>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
