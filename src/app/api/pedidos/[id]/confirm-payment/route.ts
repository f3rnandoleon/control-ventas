import { NextResponse } from "next/server";
import { resolveApiAuth } from "@/libs/resolveApiAuth";
import { handleRouteError } from "@/shared/http/handleRouteError";
import { confirmOrderPaymentByStaff } from "@/modules/payments/application/payments.service";

export const runtime = "nodejs";

type Context = { params: Promise<{ id: string }> };

/**
 * POST /api/pedidos/:id/confirm-payment
 * Solo ADMIN o VENDEDOR. Confirma el pago pendiente (p. ej. QR en Facebook/TikTok/Web),
 * consume el stock reservado, registra ingreso en CuentaDinero y pasa el pedido a CONFIRMED.
 */
export async function POST(request: Request, context: Context) {
  try {
    const userAuth = await resolveApiAuth(request);
    if (!userAuth || !["ADMIN", "VENDEDOR"].includes(userAuth.rol)) {
      return NextResponse.json({ message: "No autorizado" }, { status: 403 });
    }

    const { id: pedidoId } = await context.params;
    const result = await confirmOrderPaymentByStaff(pedidoId, {
      id: userAuth.id,
      rol: userAuth.rol,
    });

    return NextResponse.json({
      message: "Pago confirmado correctamente.",
      pedido: {
        _id: result.pedido._id,
        numeroPedido: result.pedido.numeroPedido,
        estadoPedido: result.pedido.estadoPedido,
        estadoPago: result.pedido.estadoPago,
      },
    });
  } catch (error) {
    return handleRouteError(error, {
      fallbackMessage: "Error al confirmar el pago del pedido",
      logLabel: "POST pedidos/confirm-payment error:",
    });
  }
}
