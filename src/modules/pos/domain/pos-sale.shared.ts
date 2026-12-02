import { z } from "zod";
import { metodoPagoSchema } from "../../../schemas/common.schema";
import {
  createPedidoItemSchema,
  updatePedidoEntregaSchema,
} from "../../../schemas/pedido.schema";

export const DIRECT_POS_CHANNELS = ["APP_QR", "TIENDA"] as const;
export const SOCIAL_POS_CHANNELS = ["FACEBOOK", "TIKTOK"] as const;
export const POS_SALE_CHANNELS = [
  ...DIRECT_POS_CHANNELS,
  ...SOCIAL_POS_CHANNELS,
] as const;

export type PosSaleChannel = (typeof POS_SALE_CHANNELS)[number];

export function isSocialPosChannel(channel: string): boolean {
  return (SOCIAL_POS_CHANNELS as readonly string[]).includes(channel);
}

export const posSaleDeliverySchema = updatePedidoEntregaSchema.superRefine(
  (delivery, ctx) => {
    const metodo = delivery.metodo;

    if (!metodo) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "El metodo de entrega es obligatorio",
        path: ["metodo"],
      });
      return;
    }

    if (metodo === "PICKUP_POINT") {
      if (!delivery.puntoRecojo) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "El punto de recojo es obligatorio",
          path: ["puntoRecojo"],
        });
      }

      if (!delivery.telefono) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "El telefono es obligatorio para el punto de recojo",
          path: ["telefono"],
        });
      }

      if (!delivery.nombreDestinatario) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "El nombre del destinatario es obligatorio",
          path: ["nombreDestinatario"],
        });
      }
    }

    if (metodo === "SHIPPING_NATIONAL") {
      if (!delivery.departamento) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "El departamento destino es obligatorio",
          path: ["departamento"],
        });
      }

      if (!delivery.empresaEnvio) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "La empresa de envio es obligatoria",
          path: ["empresaEnvio"],
        });
      }

      if (!delivery.nombreRemitente) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "El nombre del remitente es obligatorio",
          path: ["nombreRemitente"],
        });
      }

      if (!delivery.ciRemitente) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "El carnet del remitente es obligatorio",
          path: ["ciRemitente"],
        });
      }

      if (!delivery.telefonoRemitente) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "El telefono del remitente es obligatorio",
          path: ["telefonoRemitente"],
        });
      }

      if (!delivery.nombreDestinatario) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "El nombre del destinatario es obligatorio",
          path: ["nombreDestinatario"],
        });
      }
    }
  }
);

const optionalTrimmedText = (max: number) =>
  z.preprocess(
    (val) => {
      if (typeof val !== "string") return val;
      const trimmed = val.trim();
      return trimmed === "" ? undefined : trimmed;
    },
    z.string().max(max).optional()
  );

export const createPosSaleSchemaShared = z.object({
  items: z
    .array(createPedidoItemSchema)
    .min(1, "Debe agregar al menos un producto a la venta"),
  metodoPago: metodoPagoSchema,
  canal: z.enum(POS_SALE_CHANNELS).optional(),
  descuento: z
    .number()
    .nonnegative("El descuento no puede ser negativo")
    .default(0)
    .optional(),
  delivery: posSaleDeliverySchema.optional(),
  sucursalId: z.string().trim().optional(),
  clienteNombre: optionalTrimmedText(120),
  clienteTelefono: optionalTrimmedText(30),
  notas: optionalTrimmedText(500),
});

export type CreatePosSaleInputShared = z.infer<typeof createPosSaleSchemaShared>;

export function resolvePosSaleChannel(
  delivery: CreatePosSaleInputShared["delivery"],
  requestedChannel?: PosSaleChannel
): PosSaleChannel {
  if (requestedChannel && POS_SALE_CHANNELS.includes(requestedChannel)) {
    return requestedChannel;
  }
  return delivery ? "APP_QR" : "TIENDA";
}

export function buildPosSalesFilter(vendedorId: string) {
  return {
    vendedor: vendedorId,
    canal: { $in: [...POS_SALE_CHANNELS] },
    estadoPago: "PAID",
    estadoReservaStock: "CONSUMED",
    estadoPedido: { $ne: "CANCELLED" },
  };
}
