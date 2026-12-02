export const ORDER_STATUS_LABELS: Record<string, string> = {
  PENDING_PAYMENT: "Pendiente de Pago",
  CONFIRMED: "Confirmado",
  PREPARING: "En Preparación",
  READY: "Listo para Entrega",
  IN_TRANSIT: "En Camino",
  DELIVERED: "Entregado",
  CANCELLED: "Cancelado",
};

export const PAYMENT_STATUS_LABELS: Record<string, string> = {
  PENDING: "Pendiente",
  PAID: "Pagado",
  FAILED: "Fallido",
  REFUNDED: "Reembolsado",
};

export const FULFILLMENT_STATUS_LABELS: Record<string, string> = {
  PENDING: "Pendiente",
  READY: "Listo",
  IN_TRANSIT: "Enviado",
  DELIVERED: "Entregado",
  NOT_APPLICABLE: "No Aplica",
  CANCELLED: "Cancelado",
};

export const DELIVERY_METHOD_LABELS: Record<string, string> = {
  WHATSAPP: "📱 WhatsApp",
  PICKUP_POINT: "🏠 Punto de Encuentro",
  SHIPPING_NATIONAL: "📦 Envío Nacional",
};

export interface OrderChannelMeta {
  label: string;
  icon: string;
  className: string;
}

export const ORDER_CHANNEL_META: Record<string, OrderChannelMeta> = {
  TIENDA: {
    label: "Mostrador",
    icon: "🏬",
    className:
      "bg-blue-100 text-blue-800 border-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-500/30",
  },
  FACEBOOK: {
    label: "Facebook",
    icon: "📘",
    className:
      "bg-indigo-100 text-indigo-800 border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-500/30",
  },
  TIKTOK: {
    label: "TikTok",
    icon: "🎵",
    className:
      "bg-fuchsia-100 text-fuchsia-800 border-fuchsia-200 dark:bg-fuchsia-950/60 dark:text-fuchsia-300 dark:border-fuchsia-500/30",
  },
  WEB: {
    label: "Web",
    icon: "🌐",
    className:
      "bg-purple-100 text-purple-800 border-purple-200 dark:bg-purple-950/60 dark:text-purple-300 dark:border-purple-500/30",
  },
  WHATSAPP: {
    label: "WhatsApp",
    icon: "💬",
    className:
      "bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-500/30",
  },
  APP_QR: {
    label: "App QR",
    icon: "📱",
    className:
      "bg-cyan-100 text-cyan-800 border-cyan-200 dark:bg-cyan-950/60 dark:text-cyan-300 dark:border-cyan-500/30",
  },
};

export function getOrderChannelMeta(canal?: string | null): OrderChannelMeta {
  if (canal && ORDER_CHANNEL_META[canal]) {
    return ORDER_CHANNEL_META[canal];
  }
  return {
    label: canal || "Venta",
    icon: "🛒",
    className:
      "bg-slate-100 text-slate-700 border-slate-200 dark:bg-white/10 dark:text-gray-300 dark:border-white/10",
  };
}
