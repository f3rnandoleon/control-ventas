import type { PromocionAplicadaSnapshot } from "@/types/promocion";

export type CanalPedido =
  | "WEB"
  | "APP_QR"
  | "TIENDA"
  | "WHATSAPP"
  | "FACEBOOK"
  | "TIKTOK";
export type EstadoPedido =
  | "PENDING_PAYMENT"
  | "CONFIRMED"
  | "PREPARING"
  | "READY"
  | "IN_TRANSIT"
  | "DELIVERED"
  | "CANCELLED";
export type EstadoPago = "PENDING" | "PAID" | "FAILED" | "REFUNDED";
export type EstadoEntrega =
  | "PENDING"
  | "READY"
  | "IN_TRANSIT"
  | "DELIVERED"
  | "NOT_APPLICABLE"
  | "CANCELLED";
export type EstadoReservaStock =
  | "NONE"
  | "RESERVED"
  | "CONSUMED"
  | "RELEASED";

export interface PedidoItem {
  productoId: string;
  variante: {
    varianteId?: string;
    color: string;
    colorSecundario?: string;
    talla: string;
    codigoBarra?: string;
    qrCode?: string;
  };
  productoSnapshot: {
    nombre: string;
    modelo?: string;
    sku?: string;
    imagen?: string;
  };
  cantidad: number;
  precioUnitario: number;
  precioUnitarioLista?: number;
  descuentoCatalogo?: number;
  descuentoLinea?: number;
  descuentoProrrateado?: number;
  totalLinea: number;
  totalLineaNeto?: number;
  precioCosto: number;
  ganancia: number;
  asignacionesStock?: Array<{
    sucursalId: string;
    cantidad: number;
  }>;
}

export interface Pedido {
  _id: string;
  numeroPedido: string;
  canal: CanalPedido;
  estadoPedido: EstadoPedido;
  estadoPago: EstadoPago;
  estadoEntrega: EstadoEntrega;
  estadoReservaStock: EstadoReservaStock;
  metodoPago: "EFECTIVO" | "QR";
  subtotal: number;
  costoEnvio?: number;
  descuento: number;
  descuentoEnvio?: number;
  descuentoCatalogo?: number;
  descuentoPromociones?: number;
  cuponCodigo?: string | null;
  promocionesAplicadas?: PromocionAplicadaSnapshot[];
  total: number;
  gananciaTotal: number;
  idempotencyKey?: string | null;
  items: PedidoItem[];
  snapshotEntrega?: {
    metodo: "WHATSAPP" | "PICKUP_POINT" | "SHIPPING_NATIONAL";
    puntoRecojo?: string | null;
    direccion?: string | null;
    telefono?: string | null;
    nombreDestinatario?: string | null;
    programadoPara?: string | null;
    departamento?: string | null;
    ciudad?: string | null;
    empresaEnvio?: string | null;
    sucursal?: string | null;
    nombreRemitente?: string | null;
    ciRemitente?: string | null;
    telefonoRemitente?: string | null;
  } | null;
  snapshotCliente?: {
    usuarioId: string;
    nombreCompleto: string;
    email: string;
    telefono?: string | null;
    tipoDocumento?: "CI" | "NIT" | "PASAPORTE" | "OTRO" | null;
    numeroDocumento?: string | null;
  } | null;
  datosClienteInvitado?: {
    nombreCompleto: string;
    telefono: string;
    email?: string | null;
    ci?: string | null;
    origen?: string;
  } | null;
  cliente?: {
    _id: string;
    nombreCompleto: string;
    email: string;
  };
  vendedor?: {
    _id: string;
    nombreCompleto: string;
    email: string;
  };
  reservadoEn?: string | null;
  reservaExpiraEn?: string | null;
  notas?: string | null;
  motivoCancelacion?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface UpdateEstadoPedidoDTO {
  estadoPedido?: EstadoPedido;
  estadoPago?: EstadoPago;
  estadoEntrega?: EstadoEntrega;
}
