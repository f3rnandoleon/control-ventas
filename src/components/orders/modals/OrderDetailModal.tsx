"use client";

import { useState } from "react";
import Image from "next/image";
import type { Pedido, PedidoItem } from "@/types/pedido";
import DevolucionCambioModal from "@/components/ventas/DevolucionCambioModal";
import { 
  ORDER_STATUS_LABELS, 
  PAYMENT_STATUS_LABELS, 
  FULFILLMENT_STATUS_LABELS,
  DELIVERY_METHOD_LABELS,
  getOrderChannelMeta,
} from "@/constants/statusLabels";

interface OrderDetailModalProps {
  Pedido: Pedido;
  onClose: () => void;
}

export default function OrderDetailModal({ Pedido, onClose }: OrderDetailModalProps) {
  const [modalDevolucionOpen, setModalDevolucionOpen] = useState(false);

  if (!Pedido) return null;

  const canalMeta = getOrderChannelMeta(Pedido.canal);

  const rawPhone = Pedido.snapshotCliente?.telefono?.replace(/[^0-9]/g, "") || "";
  const cleanPhone = rawPhone.length === 8 ? `591${rawPhone}` : rawPhone;
  const whatsappUrl = cleanPhone
    ? `https://wa.me/${cleanPhone}?text=${encodeURIComponent(
        `Hola ${Pedido.snapshotCliente?.nombreCompleto || "estimado(a)"}, te escribimos de la tienda respecto a tu pedido #${Pedido.numeroPedido}.`
      )}`
    : null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="bg-white dark:bg-slate-900 w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800">
        <div className="sticky top-0 bg-white dark:bg-slate-900 px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex justify-between items-center z-10">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-xl font-bold text-slate-800 dark:text-white">
              Detalles del Pedido: <span className="text-indigo-600 dark:text-indigo-400">{Pedido.numeroPedido}</span>
            </h2>
            <span
              className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-bold ${canalMeta.className}`}
            >
              <span>{canalMeta.icon}</span>
              <span>{canalMeta.label}</span>
            </span>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <svg className="w-6 h-6 text-slate-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="p-6 space-y-8">
          {/* Grid de Información General */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <section className="space-y-4">
              <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-400">Información del Cliente</h3>
              <div className="bg-slate-50 dark:bg-slate-800/50 p-4 rounded-xl space-y-2">
                <p className="text-sm font-medium text-slate-900 dark:text-white">
                  {Pedido.snapshotCliente?.nombreCompleto || "Anónimo"}
                </p>
                <div className="flex items-center justify-between">
                  <p className="text-xs text-slate-500">
                    📞 {Pedido.snapshotCliente?.telefono || "Sin teléfono"}
                  </p>
                  {whatsappUrl && (
                    <a
                      href={whatsappUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-850 rounded hover:bg-emerald-100 dark:hover:bg-emerald-900/60 transition-colors"
                      title="Enviar WhatsApp al cliente"
                    >
                      <span>💬 WhatsApp</span>
                    </a>
                  )}
                </div>
                <p className="text-xs text-slate-500">
                  📧 {Pedido.snapshotCliente?.email || "Sin email registrado"}
                </p>
              </div>
            </section>

            <section className="space-y-4">
              <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-400">Datos de Entrega</h3>
              <div className="bg-slate-50 dark:bg-slate-800/50 p-4 rounded-xl space-y-3">
                <div>
                  <p className="text-[10px] text-slate-500 uppercase font-bold mb-0.5">Método</p>
                  <p className="text-sm font-medium text-slate-900 dark:text-white">
                    {DELIVERY_METHOD_LABELS[Pedido.snapshotEntrega?.metodo ?? ""] || Pedido.snapshotEntrega?.metodo || "—"}
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-4 pt-1">
                  <div>
                    <p className="text-[10px] text-slate-500 uppercase font-bold mb-0.5">Ubicación / Dirección</p>
                    <p className="text-xs text-slate-600 dark:text-slate-300">
                      {Pedido.snapshotEntrega?.direccion || Pedido.snapshotEntrega?.puntoRecojo || "No especificado"}
                    </p>
                    {Pedido.snapshotEntrega?.departamento && (
                      <p className="text-[10px] text-slate-500 mt-0.5">{Pedido.snapshotEntrega.departamento} {Pedido.snapshotEntrega.ciudad ? `• ${Pedido.snapshotEntrega.ciudad}` : ""}</p>
                    )}
                  </div>
                  <div>
                    <p className="text-[10px] text-slate-500 uppercase font-bold mb-0.5">Programación</p>
                    <p className="text-xs text-slate-600 dark:text-slate-300">
                      {Pedido.snapshotEntrega?.programadoPara || "No agendado"}
                    </p>
                  </div>
                </div>

                {(Pedido.snapshotEntrega?.nombreDestinatario || Pedido.snapshotEntrega?.telefonoRemitente || Pedido.snapshotEntrega?.ciRemitente) && (
                  <div className="pt-2 border-t border-slate-200 dark:border-slate-700 mt-1">
                    <p className="text-[10px] text-indigo-600 dark:text-indigo-400 uppercase font-bold mb-1">Datos de Recepción / Envío</p>
                    <div className="space-y-1">
                      {Pedido.snapshotEntrega?.nombreDestinatario && (
                        <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                          👤 {Pedido.snapshotEntrega.nombreDestinatario}
                        </p>
                      )}
                      <div className="flex gap-4">
                        {Pedido.snapshotEntrega?.ciRemitente && (
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            🪪 CI: <span className="text-slate-700 dark:text-slate-200 font-medium">{Pedido.snapshotEntrega.ciRemitente}</span>
                          </p>
                        )}
                        {Pedido.snapshotEntrega?.telefonoRemitente && (
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            📞 Tel: <span className="text-slate-700 dark:text-slate-200 font-medium">{Pedido.snapshotEntrega.telefonoRemitente}</span>
                          </p>
                        )}
                      </div>
                    </div>
                  </div>
                )}
                
                {Pedido.snapshotEntrega?.empresaEnvio && (
                  <div className="pt-1">
                    <p className="text-[10px] text-slate-500 uppercase font-bold">Transportadora</p>
                    <p className="text-xs text-slate-700 dark:text-slate-300 font-medium">{Pedido.snapshotEntrega.empresaEnvio} {Pedido.snapshotEntrega.sucursal ? `(${Pedido.snapshotEntrega.sucursal})` : ""}</p>
                  </div>
                )}
              </div>
            </section>
          </div>

          {/* Listado de Productos */}
          <section className="space-y-4">
            <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-400">Items del Pedido</h3>
            <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 dark:bg-slate-800/50 text-slate-500">
                  <tr>
                    <th className="px-4 py-3 text-left">Producto</th>
                    <th className="px-4 py-3 text-center">Variante</th>
                    <th className="px-4 py-3 text-center">Cant.</th>
                    <th className="px-4 py-3 text-right">Precio</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {Pedido.items?.map((item: PedidoItem, idx: number) => (
                    <tr key={idx} className="text-slate-700 dark:text-slate-300">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          {item.productoSnapshot?.imagen && (
                            <div className="relative w-10 h-10 overflow-hidden rounded-lg">
                              <Image 
                                src={item.productoSnapshot.imagen} 
                                alt={item.productoSnapshot.nombre} 
                                fill
                                className="object-cover"
                              />
                            </div>
                          )}
                          <div>
                            <p className="font-medium">{item.productoSnapshot?.nombre}</p>
                            <p className="text-[10px] text-slate-500">{item.productoSnapshot?.modelo}</p>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-center">
                        <div className="inline-flex flex-col items-center">
                          <span className="text-xs">{item.variante?.color || "N/A"}</span>
                          <span className="text-[10px] bg-slate-200 dark:bg-slate-700 px-1.5 rounded mt-0.5">{item.variante?.talla || "N/A"}</span>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-center font-medium">x{item.cantidad}</td>
                      <td className="px-4 py-3 text-right">
                        <span className="text-xs text-slate-400 block tabular-nums">Bs {item.precioUnitario?.toFixed(2)}</span>
                        <span className="font-semibold block tabular-nums text-slate-900 dark:text-white">Bs {item.totalLinea?.toFixed(2)}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="bg-slate-50 dark:bg-slate-800/80">
                  {Pedido.descuento > 0 && (
                    <tr className="border-b border-slate-200 dark:border-slate-700">
                      <td colSpan={3} className="px-4 py-2 text-right text-xs font-semibold text-amber-600 dark:text-amber-400 uppercase tracking-tight">
                        Descuento aplicado
                      </td>
                      <td className="px-4 py-2 text-right text-sm font-bold text-amber-600 dark:text-amber-400 tabular-nums">
                        - Bs {Number(Pedido.descuento).toFixed(2)}
                      </td>
                    </tr>
                  )}
                  <tr>
                    <td colSpan={3} className="px-4 py-3 text-right font-semibold text-slate-500 uppercase tracking-tight">Total Pedido</td>
                    <td className="px-4 py-3 text-right font-bold text-lg text-indigo-600 dark:text-indigo-400 tabular-nums">
                      Bs {Pedido.total?.toFixed(2)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </section>

          {/* Timeline / Notas (Opcional) */}
          <section className="bg-amber-50 dark:bg-indigo-900/10 border border-amber-200 dark:border-indigo-500/20 p-4 rounded-xl">
            <h4 className="text-xs font-bold text-amber-800 dark:text-indigo-300 uppercase mb-2">Resumen Operativo</h4>
            <div className="grid grid-cols-2 gap-4 text-xs text-amber-700 dark:text-indigo-200">
              <p>📌 Estado: <span className="font-bold">{ORDER_STATUS_LABELS[Pedido.estadoPedido] || Pedido.estadoPedido}</span></p>
              <p>💰 Pago: <span className="font-bold">{PAYMENT_STATUS_LABELS[Pedido.estadoPago] || Pedido.estadoPago}</span></p>
              <p>📦 Fulfillment: <span className="font-bold">{FULFILLMENT_STATUS_LABELS[Pedido.estadoEntrega] || Pedido.estadoEntrega}</span></p>
              <p>🗓️ Creado: <span>{new Intl.DateTimeFormat('es-BO', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(Pedido.createdAt))}</span></p>
            </div>
          </section>

          {(Pedido.notas || Pedido.motivoCancelacion) && (
            <section className="space-y-4">
              <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-400">Observaciones y Notas</h3>
              <div className="grid grid-cols-1 gap-4">
                {Pedido.notas && (
                  <div className="bg-blue-50 dark:bg-blue-900/10 border border-blue-200 dark:border-blue-500/20 p-4 rounded-xl">
                    <p className="text-[10px] font-bold text-blue-800 dark:text-blue-300 uppercase mb-1">Notas del Cliente</p>
                    <p className="text-sm text-blue-700 dark:text-blue-200 italic">&quot;{Pedido.notas}&quot;</p>
                  </div>
                )}
                {Pedido.motivoCancelacion && (
                  <div className="bg-red-50 dark:bg-red-900/10 border border-red-200 dark:border-red-500/20 p-4 rounded-xl">
                    <p className="text-[10px] font-bold text-red-800 dark:text-red-300 uppercase mb-1">Motivo de Cancelación / Rechazo</p>
                    <p className="text-sm text-red-700 dark:text-red-200">{Pedido.motivoCancelacion}</p>
                  </div>
                )}
              </div>
            </section>
          )}
        </div>

        <div className="p-6 bg-slate-50 dark:bg-slate-800/30 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div>
            {(Pedido.estadoPago === "PAID" || Pedido.estadoEntrega === "DELIVERED" || Pedido.estadoPedido === "DELIVERED") && (
              <button
                type="button"
                onClick={() => setModalDevolucionOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-300 dark:border-amber-700 hover:bg-amber-500/20 transition-all shadow-sm"
              >
                🔄 Devolución / Cambio
              </button>
            )}
          </div>
          <button
            onClick={onClose}
            className="px-6 py-2 bg-slate-200 hover:bg-slate-300 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-800 dark:text-white font-semibold rounded-xl transition-all"
          >
            Cerrar
          </button>
        </div>

        {modalDevolucionOpen && (
          <DevolucionCambioModal
            pedido={Pedido}
            onClose={() => setModalDevolucionOpen(false)}
            onSuccess={() => {
              setModalDevolucionOpen(false);
              onClose();
            }}
          />
        )}
      </div>
    </div>
  );
}
