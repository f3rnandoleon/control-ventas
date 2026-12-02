import { NextResponse } from "next/server";
import { resolveApiAuth } from "@/libs/resolveApiAuth";
import {
  validateRequest,
  validationErrorResponse,
} from "@/middleware/validate.middleware";
import { createPosSaleSchema } from "@/schemas/pos.schema";
import { createPosSale } from "@/modules/pos/application/pos.service";
import { isSocialPosChannel } from "@/modules/pos/domain/pos-sale.shared";
import { handleRouteError } from "@/shared/http/handleRouteError";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const userAuth = await resolveApiAuth(request);

    if (!userAuth) {
      return NextResponse.json({ message: "No autenticado" }, { status: 401 });
    }

    const validation = await validateRequest(createPosSaleSchema, request);

    if (!validation.success) {
      return validationErrorResponse(validation.errors);
    }

    const pedido = await createPosSale(userAuth, validation.data);
    const isSocialReservation = isSocialPosChannel(pedido.canal);

    return NextResponse.json(
      {
        message: isSocialReservation
          ? "Pedido reservado pendiente de pago"
          : "Venta POS registrada correctamente",
        pedido,
      },
      { status: 201 }
    );
  } catch (error) {
    return handleRouteError(error, {
      fallbackMessage: "Error al registrar venta POS",
      logLabel: "POST pos/sales error:",
    });
  }
}
