import mongoose from "mongoose";
import { createHash, randomUUID } from "crypto";
import { connectDB } from "@/libs/mongodb";
import Pedido from "@/models/pedido";
import Producto from "@/models/producto";
import {
  consumeReservedStockForOrder,
  releaseReservedStockForOrder,
  restoreConsumedStockForOrder,
} from "@/modules/inventory/application/inventory.service";
import { getWebDispatchBranchId } from "@/modules/inventory/application/branch-stock.service";
import {
  registrarMovimientoEnCuenta,
  resolveDefaultAccountForPayment,
  revertirIngresoDePedidoEnCuenta,
} from "@/modules/finance/application/cash-account.service";
import { syncFulfillmentForOrder } from "@/modules/fulfillment/application/fulfillment.service";
import { paymentsRepository } from "@/modules/payments/infrastructure/payments.repository";
import { recordAuditEventSafe } from "@/modules/audit/application/audit.service";
import {
  markPromotionsAppliedForOrder,
  revertPromotionsForOrder,
} from "@/modules/promotions/application/promotions.service";
import { findVariantByIdentity } from "@/utils/varianteIdentity";
import type {
  ConfirmPaymentInput,
  CreatePaymentTransactionInput,
  FailPaymentInput,
  RefundPaymentInput,
} from "@/schemas/payment.schema";
import type { Variante } from "@/types/producto";
import { AppError } from "@/shared/errors/AppError";
import { runInTransaction } from "@/shared/db/runTransaction";
import { getWebReservationGraceSeconds } from "@/shared/config/checkout-promo.config";
import {
  expireOrderReservationIfNeeded,
  verifyReservationToken,
} from "@/modules/orders/application/pedidos.service";

type AuthActor = {
  id: string;
  rol: "ADMIN" | "VENDEDOR" | "CLIENTE";
};

const REVIEW_TOKEN_PURPOSE = "PAYMENT_PROOF_REVIEW";
const REVIEW_TOKEN_EXPIRATION_HOURS = 48;

type PaymentReviewPedido = {
  _id: mongoose.Types.ObjectId;
  numeroPedido: string;
  canal: string;
  metodoPago: string;
  subtotal: number;
  costoEnvio?: number;
  descuento: number;
  descuentoEnvio?: number;
  total: number;
  estadoPedido: string;
  estadoPago: string;
  estadoEntrega: string;
  createdAt: Date;
  notas?: string | null;
  snapshotCliente?: {
    nombreCompleto?: string | null;
    email?: string | null;
    telefono?: string | null;
    tipoDocumento?: string | null;
    numeroDocumento?: string | null;
  } | null;
  snapshotEntrega?: {
    metodo?: string | null;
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
  items: Array<{
    productoSnapshot: {
      nombre: string;
      modelo?: string;
      sku?: string;
      imagen?: string;
    };
    variante: {
      varianteId?: string;
      color: string;
      talla: string;
      colorSecundario?: string;
    };
    cantidad: number;
    precioUnitario: number;
    totalLinea: number;
  }>;
};

function hashReviewToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

function createReviewTokenExpirationDate() {
  const expiresAt = new Date();
  expiresAt.setHours(expiresAt.getHours() + REVIEW_TOKEN_EXPIRATION_HOURS);
  return expiresAt;
}

function assertObjectId(value: string, message: string) {
  if (!mongoose.Types.ObjectId.isValid(value)) {
    throw new AppError(message, 400);
  }
}

function createPaymentNumber() {
  return `P-${Date.now()}`;
}

function createDirectSalePaymentIdempotencyKey(pedidoId: string) {
  return `direct-sale-payment-${pedidoId}`;
}

export async function createImmediatePaidPaymentForOrder(
  input: {
    pedidoId: string;
    clienteId?: string | null;
    metodoPago: "EFECTIVO" | "QR";
    monto: number;
    referenciaExterna?: string | null;
  },
  session?: mongoose.ClientSession
) {
  const existingPayment = await paymentsRepository.findLatestPaidByOrder(
    input.pedidoId,
    session
  );

  if (existingPayment) {
    return existingPayment;
  }

  return paymentsRepository.create(
    {
      numeroPago: createPaymentNumber(),
      pedidoId: input.pedidoId,
      cliente: input.clienteId || null,
      metodoPago: input.metodoPago,
      monto: input.monto,
      estado: "PAID",
      idempotencyKey: createDirectSalePaymentIdempotencyKey(input.pedidoId),
      referenciaExterna: input.referenciaExterna || null,
      confirmadoEn: new Date(),
      falladoEn: null,
      reembolsadoEn: null,
      motivoFallo: null,
    },
    session
  );
}

async function getPedidoForPayment(
  pedidoId: string,
  session?: mongoose.ClientSession
) {
  const pedido = await Pedido.findById(pedidoId).session(session ?? null);

  if (!pedido) {
    throw new AppError("Pedido no encontrado", 404);
  }

  return pedido;
}

function assertPedidoAccess(actor: AuthActor, pedido: { cliente?: mongoose.Types.ObjectId | null }) {
  if (
    actor.rol === "CLIENTE" &&
    pedido.cliente?.toString() !== actor.id
  ) {
    throw new AppError("No autorizado", 403);
  }
}

function assertStaffActor(actor: AuthActor) {
  if (!["ADMIN", "VENDEDOR"].includes(actor.rol)) {
    throw new AppError("No autorizado", 403);
  }
}

async function rejectNonStaffPaymentAttempt(
  actor: AuthActor,
  paymentId: string,
  action: string,
  session?: mongoose.ClientSession
) {
  if (["ADMIN", "VENDEDOR"].includes(actor.rol)) {
    return;
  }

  await recordAuditEventSafe(
    {
      accion: action,
      tipoEntidad: "PAYMENT",
      idEntidad: paymentId,
      idActor: mongoose.Types.ObjectId.isValid(actor.id) ? actor.id : null,
      rolActor: actor.rol,
      estado: "FAILED",
      metadata: {
        reason: "ROLE_NOT_ALLOWED",
      },
    },
    session
  );

  throw new AppError("No autorizado", 403);
}

async function consumeStockForPedido(
  pedido: InstanceType<typeof Pedido>,
  actor: AuthActor,
  session?: mongoose.ClientSession
) {
  if (pedido.estadoReservaStock === "CONSUMED") {
    return;
  }

  for (const item of pedido.items) {
    const producto = await Producto.findById(item.productoId).session(
      session ?? null
    );

    if (!producto) {
      throw new AppError("Producto no encontrado durante confirmacion de pago", 404);
    }

    const variante = findVariantByIdentity(producto.variantes as Variante[], {
      varianteId: item.variante.varianteId,
      color: item.variante.color,
      colorSecundario: item.variante.colorSecundario,
      talla: item.variante.talla,
    });

    if (!variante) {
      throw new AppError("Variante no encontrada durante confirmacion de pago", 404);
    }

    await consumeReservedStockForOrder(
      {
        producto,
        variante,
        cantidad: item.cantidad,
        userId: actor.id,
        motivo: "Pedido web confirmado",
        referencia: "ORDER_PAYMENT_CONFIRM",
        sucursalId: (pedido as unknown as { sucursalId?: mongoose.Types.ObjectId }).sucursalId,
        allocations: (item as unknown as { asignacionesStock?: Array<{ sucursalId: mongoose.Types.ObjectId | string; cantidad: number }> }).asignacionesStock,
      },
      session
    );

  }

  pedido.estadoReservaStock = "CONSUMED";
  pedido.reservadoEn = null;
  pedido.reservaExpiraEn = null;
}

async function recordOrderPaymentIncome(
  pedido: InstanceType<typeof Pedido>,
  actorId: string,
  session?: mongoose.ClientSession
) {
  if (Number(pedido.total || 0) <= 0) {
    return;
  }

  const sucursalId =
    (pedido as unknown as { sucursalId?: mongoose.Types.ObjectId }).sucursalId ||
    (await getWebDispatchBranchId(session));

  const cuentaDestino = await resolveDefaultAccountForPayment(
    pedido.metodoPago as "EFECTIVO" | "QR" | "TRANSFERENCIA" | "TARJETA",
    sucursalId,
    session
  );

  if (cuentaDestino) {
    await registrarMovimientoEnCuenta(
      {
        cuentaId: cuentaDestino._id,
        tipo: "INGRESO",
        monto: pedido.total,
        concepto: `Cobro Pedido ${pedido.numeroPedido} (${pedido.canal} - ${pedido.metodoPago})`,
        origenTipo: "VENTA_PEDIDO",
        origenId: pedido._id.toString(),
        sucursalId,
        usuarioId: actorId,
      },
      session
    );
  }
}

async function applyPaidOrderConfirmation(
  params: {
    pedido: InstanceType<typeof Pedido>;
    payment: NonNullable<Awaited<ReturnType<typeof paymentsRepository.findById>>>;
    actor: AuthActor;
    referenciaExterna?: string;
    via?: string;
  },
  session: mongoose.ClientSession
) {
  const { pedido, payment, actor, referenciaExterna, via } = params;
  const wasPaid = payment.estado === "PAID";

  await consumeStockForPedido(pedido, actor, session);

  if (!wasPaid) {
    payment.estado = "PAID";
    payment.confirmadoEn = new Date();
    payment.falladoEn = null;
    payment.motivoFallo = null;
    if (referenciaExterna) {
      payment.referenciaExterna = referenciaExterna;
    }
    await payment.save({ session });
  }

  pedido.estadoPago = "PAID";
  if (pedido.estadoPedido !== "DELIVERED") {
    pedido.estadoPedido = "CONFIRMED";
  }
  if (pedido.estadoEntrega === "CANCELLED") {
    pedido.estadoEntrega = pedido.snapshotEntrega?.metodo
      ? "PENDING"
      : "NOT_APPLICABLE";
  }
  await pedido.save({ session });

  if (!wasPaid) {
    await recordOrderPaymentIncome(pedido, actor.id, session);
  }

  await markPromotionsAppliedForOrder(pedido._id, session);
  await syncFulfillmentForOrder(pedido, session);

  await recordAuditEventSafe(
    {
      accion: "PAYMENT_CONFIRMED",
      tipoEntidad: "PAYMENT",
      idEntidad: payment._id.toString(),
      idActor: actor.id,
      rolActor: actor.rol,
      estado: "SUCCESS",
      metadata: {
        pedidoId: pedido._id.toString(),
        ...(via ? { via } : {}),
      },
    },
    session
  );
}

export async function createPaymentTransaction(
  actor: AuthActor,
  input: CreatePaymentTransactionInput
) {
  assertObjectId(input.pedidoId, "ID de pedido invalido");
  await connectDB();

  return runInTransaction(async (session) => {
    if (input.idempotencyKey) {
      const existingPayment = await paymentsRepository.findByIdempotencyKey(
        input.idempotencyKey,
        session
      );

      if (existingPayment) {
        return existingPayment;
      }
    }

    const pedido = await getPedidoForPayment(input.pedidoId, session);
    assertPedidoAccess(actor, pedido);

    if (
      pedido.estadoReservaStock === "RELEASED" &&
      pedido.estadoPago !== "PAID"
    ) {
      throw new AppError(
        "La reserva de stock de este pedido ya no esta activa",
        409
      );
    }

    const paidPayment = await paymentsRepository.findLatestPaidByOrder(
      input.pedidoId,
      session
    );

    if (paidPayment) {
      throw new AppError("Este pedido ya tiene un pago confirmado", 409);
    }

    const paymentPayload: Record<string, unknown> = {
      numeroPago: createPaymentNumber(),
      pedidoId: pedido._id,
      cliente: pedido.cliente || null,
      metodoPago: input.metodoPago,
      monto: pedido.total,
      estado: "PENDING",
      referenciaExterna: input.referenciaExterna || null,
    };

    if (input.idempotencyKey) {
      paymentPayload.idempotencyKey = input.idempotencyKey;
    }

    const payment = await paymentsRepository.create(paymentPayload, session);

    await recordAuditEventSafe(
      {
        accion: "PAYMENT_CREATED",
        tipoEntidad: "PAYMENT",
        idEntidad: payment._id.toString(),
        idActor: actor.id,
        rolActor: actor.rol,
        estado: "SUCCESS",
        metadata: {
          pedidoId: pedido._id.toString(),
          monto: payment.monto,
          metodoPago: payment.metodoPago,
        },
      },
      session
    );

    return payment;
  });
}

export async function confirmPaymentTransaction(
  actor: AuthActor,
  paymentId: string,
  input: ConfirmPaymentInput
) {
  assertObjectId(paymentId, "Pago invalido");
  await connectDB();
  await rejectNonStaffPaymentAttempt(actor, paymentId, "PAYMENT_CONFIRM_REJECTED");
  assertStaffActor(actor);

  return runInTransaction(async (session) => {
    const payment = await paymentsRepository.findById(paymentId, session);

    if (!payment) {
      throw new AppError("Pago no encontrado", 404);
    }

    const pedido = await getPedidoForPayment(payment.pedidoId.toString(), session);

    if (payment.metodoPago !== pedido.metodoPago) {
      throw new AppError("El metodo de pago no coincide con el pedido", 409);
    }

    if (
      pedido.estadoPedido === "CANCELLED" &&
      pedido.estadoReservaStock === "RELEASED"
    ) {
      throw new AppError("La reserva de stock de este pedido ya expiro", 409);
    }

    if (payment.estado === "REFUNDED") {
      throw new AppError("El pago ya fue reembolsado", 400);
    }

    await applyPaidOrderConfirmation(
      {
        pedido,
        payment,
        actor,
        referenciaExterna: input.referenciaExterna,
      },
      session
    );

    return { payment, pedido };
  });
}

export async function confirmOrderPaymentByStaff(
  pedidoId: string,
  actor: AuthActor,
  input: ConfirmPaymentInput = {}
) {
  assertStaffActor(actor);
  assertObjectId(pedidoId, "Pedido invalido");
  await connectDB();

  return runInTransaction(async (session) => {
    const pedido = await getPedidoForPayment(pedidoId, session);

    if (
      pedido.estadoPedido === "CANCELLED" &&
      pedido.estadoReservaStock === "RELEASED"
    ) {
      throw new AppError("La reserva de stock de este pedido ya expiró", 409);
    }

    if (pedido.estadoPedido === "CANCELLED") {
      throw new AppError("El pedido ya fue cancelado", 409);
    }

    if (pedido.estadoPago === "PAID") {
      throw new AppError("El pedido ya está pagado", 400);
    }

    let payment = await paymentsRepository.findLatestByOrder(pedidoId, session);
    if (!payment) {
      payment = await paymentsRepository.create(
        {
          numeroPago: createPaymentNumber(),
          pedidoId: pedido._id,
          cliente: pedido.cliente || null,
          metodoPago: pedido.metodoPago,
          monto: pedido.total,
          estado: "PENDING",
          referenciaExterna: input.referenciaExterna || null,
        },
        session
      );
    }

    if (payment.estado === "REFUNDED") {
      throw new AppError("El pago ya fue reembolsado", 400);
    }

    await applyPaidOrderConfirmation(
      {
        pedido,
        payment,
        actor,
        referenciaExterna: input.referenciaExterna,
        via: "staff_panel",
      },
      session
    );

    return { payment, pedido };
  });
}

export async function failPaymentTransaction(
  actor: AuthActor,
  paymentId: string,
  input: FailPaymentInput
) {
  assertObjectId(paymentId, "Pago invalido");
  await connectDB();
  await rejectNonStaffPaymentAttempt(actor, paymentId, "PAYMENT_FAIL_REJECTED");
  assertStaffActor(actor);

  return runInTransaction(async (session) => {
    const payment = await paymentsRepository.findById(paymentId, session);

    if (!payment) {
      throw new AppError("Pago no encontrado", 404);
    }

    const pedido = await getPedidoForPayment(payment.pedidoId.toString(), session);

    if (payment.metodoPago !== pedido.metodoPago) {
      throw new AppError("El metodo de pago no coincide con el pedido", 409);
    }

    if (pedido.estadoReservaStock === "RESERVED") {
      for (const item of pedido.items) {
        const producto = await Producto.findById(item.productoId).session(
          session
        );

        if (!producto) {
          continue;
        }

        const variante = findVariantByIdentity(producto.variantes as Variante[], {
          varianteId: item.variante.varianteId,
          color: item.variante.color,
          colorSecundario: item.variante.colorSecundario,
          talla: item.variante.talla,
        });

        if (!variante) {
          continue;
        }

        await releaseReservedStockForOrder(
          {
            producto,
            variante,
            cantidad: item.cantidad,
            sucursalId: (pedido as unknown as { sucursalId?: mongoose.Types.ObjectId }).sucursalId,
            allocations: (item as unknown as { asignacionesStock?: Array<{ sucursalId: mongoose.Types.ObjectId | string; cantidad: number }> }).asignacionesStock,
          },
          session
        );
      }
    }

    payment.estado = "FAILED";
    payment.falladoEn = new Date();
    payment.motivoFallo = input.motivo || "Pago fallido";
    await payment.save({ session });

    pedido.estadoPago = "FAILED";
    pedido.estadoPedido = "CANCELLED";
    pedido.estadoEntrega = "CANCELLED";
    pedido.estadoReservaStock = "RELEASED";
    pedido.reservadoEn = null;
    pedido.reservaExpiraEn = null;
    pedido.motivoCancelacion = input.motivo || "Pago fallido";
    await pedido.save({ session });
    await revertPromotionsForOrder(pedido._id, session);
    await syncFulfillmentForOrder(pedido, session);

    await recordAuditEventSafe(
      {
        accion: "PAYMENT_FAILED",
        tipoEntidad: "PAYMENT",
        idEntidad: payment._id.toString(),
        idActor: actor.id,
        rolActor: actor.rol,
        estado: "SUCCESS",
        metadata: {
          pedidoId: pedido._id.toString(),
          reason: input.motivo || null,
        },
      },
      session
    );

    return { payment, pedido };
  });
}

export async function refundPaymentTransaction(
  actor: AuthActor,
  paymentId: string,
  input: RefundPaymentInput
) {
  assertStaffActor(actor);
  assertObjectId(paymentId, "Pago invalido");
  await connectDB();

  return runInTransaction(async (session) => {
    const payment = await paymentsRepository.findById(paymentId, session);

    if (!payment) {
      throw new AppError("Pago no encontrado", 404);
    }

    if (payment.estado !== "PAID") {
      throw new AppError("Solo se pueden reembolsar pagos completados", 400);
    }

    const pedido = await getPedidoForPayment(payment.pedidoId.toString(), session);
    assertPedidoAccess(actor, pedido);

    // 1. Restaurar stock (si estaba consumido, reingresar stock físico + NivelStock + Kárdex; si seguía reservado, liberar reserva)
    if (pedido.estadoReservaStock === "CONSUMED") {
      for (const item of pedido.items) {
        const producto = await Producto.findById(item.productoId).session(session);
        if (!producto) continue;

        const variante = findVariantByIdentity(producto.variantes as Variante[], {
          varianteId: item.variante.varianteId,
          color: item.variante.color,
          colorSecundario: item.variante.colorSecundario,
          talla: item.variante.talla,
        });

        if (variante) {
          await restoreConsumedStockForOrder(
            {
              producto,
              variante,
              cantidad: item.cantidad,
              userId: actor.id,
              motivo: input.motivo || "Reembolso de pedido",
              referencia: "ORDER_PAYMENT_REFUND",
              sucursalId: (pedido as unknown as { sucursalId?: mongoose.Types.ObjectId }).sucursalId,
              allocations: (item as unknown as { asignacionesStock?: Array<{ sucursalId: mongoose.Types.ObjectId | string; cantidad: number }> }).asignacionesStock,
            },
            session
          );
        }
      }
    } else if (pedido.estadoReservaStock === "RESERVED") {
      for (const item of pedido.items) {
        const producto = await Producto.findById(item.productoId).session(session);
        if (!producto) continue;

        const variante = findVariantByIdentity(producto.variantes as Variante[], {
          varianteId: item.variante.varianteId,
          color: item.variante.color,
          colorSecundario: item.variante.colorSecundario,
          talla: item.variante.talla,
        });

        if (variante) {
          await releaseReservedStockForOrder(
            {
              producto,
              variante,
              cantidad: item.cantidad,
              sucursalId: (pedido as unknown as { sucursalId?: mongoose.Types.ObjectId }).sucursalId,
              allocations: (item as unknown as { asignacionesStock?: Array<{ sucursalId: mongoose.Types.ObjectId | string; cantidad: number }> }).asignacionesStock,
            },
            session
          );
        }
      }
    }

    // 2. Revertir ingreso en la cuenta de dinero si existía
    await revertirIngresoDePedidoEnCuenta(
      {
        pedidoId: pedido._id,
        numeroPedido: pedido.numeroPedido,
        actorId: actor.id,
        motivo: input.motivo || "Reembolso de pedido",
      },
      session
    );

    payment.estado = "REFUNDED";
    payment.reembolsadoEn = new Date();
    if (input.motivo) {
      payment.motivoFallo = `Reembolso: ${input.motivo}`;
    }
    await payment.save({ session });

    pedido.estadoPago = "REFUNDED";
    pedido.estadoPedido = "CANCELLED";
    pedido.estadoEntrega = "CANCELLED";
    pedido.estadoReservaStock = "RELEASED";
    pedido.reservadoEn = null;
    pedido.reservaExpiraEn = null;
    pedido.motivoCancelacion = input.motivo || "Reembolsado";
    await pedido.save({ session });
    await revertPromotionsForOrder(pedido._id, session);
    await syncFulfillmentForOrder(pedido, session);

    await recordAuditEventSafe(
      {
        accion: "PAYMENT_REFUNDED",
        tipoEntidad: "PAYMENT",
        idEntidad: payment._id.toString(),
        idActor: actor.id,
        rolActor: actor.rol,
        estado: "SUCCESS",
        metadata: {
          pedidoId: pedido._id.toString(),
          motivo: input.motivo || null,
        },
      },
      session
    );

    return { payment, pedido };
  });
}

// ============================================================
// FLUJO QR: COMPROBANTE + VERIFICACION POR LINK/TOKEN
// ============================================================

function assertProofUploadActorAccess(
  payment: { cliente?: mongoose.Types.ObjectId | null },
  pedido: { reservationTokenHash?: string | null },
  idActor: string,
  reservationToken?: string | null
) {
  const hasValidToken = verifyReservationToken(
    reservationToken,
    pedido.reservationTokenHash
  );

  if (reservationToken && !hasValidToken) {
    throw new AppError("Token de reserva inválido", 403, "INVALID_RESERVATION_TOKEN");
  }

  if (payment.cliente) {
    if (idActor !== "INVITADO" && payment.cliente.toString() === idActor) {
      return;
    }
    if (hasValidToken) {
      return;
    }
    if (idActor === "INVITADO") {
      throw new AppError("No autenticado", 401);
    }
    throw new AppError("No autorizado", 403);
  }
}

export async function validatePaymentBeforeProofUpload(
  paymentId: string,
  idActor: string,
  reservationToken?: string | null
) {
  assertObjectId(paymentId, "Pago invalido");
  await connectDB();

  const payment = await paymentsRepository.findById(paymentId);
  if (!payment) throw new AppError("Pago no encontrado", 404);

  const pedido = await Pedido.findById(payment.pedidoId);
  if (!pedido) throw new AppError("Pedido no encontrado", 404);

  assertProofUploadActorAccess(payment, pedido, idActor, reservationToken);

  if (payment.estado === "PAID") {
    throw new AppError("El pago ya fue confirmado", 409, "PAYMENT_ALREADY_PROCESSED");
  }

  const graceSeconds = getWebReservationGraceSeconds();
  const isExpiredByState =
    pedido.estadoPedido === "CANCELLED" ||
    pedido.estadoReservaStock === "RELEASED" ||
    payment.estado === "FAILED";
  const isExpiredByTime =
    pedido.estadoReservaStock === "RESERVED" &&
    !payment.urlComprobante &&
    Boolean(pedido.reservaExpiraEn) &&
    new Date(pedido.reservaExpiraEn).getTime() + graceSeconds * 1000 <= Date.now();

  if (isExpiredByState || isExpiredByTime) {
    if (pedido.estadoReservaStock === "RESERVED" && !payment.urlComprobante) {
      await expireOrderReservationIfNeeded(pedido._id.toString(), {
        force: true,
        reason: "Reserva expirada al intentar subir comprobante",
        actorId: idActor,
        actorRole: idActor === "INVITADO" ? null : "CLIENTE",
      });
    }
    throw new AppError(
      "El tiempo límite de reserva ha finalizado.",
      410,
      "RESERVATION_EXPIRED"
    );
  }

  if (pedido.estadoReservaStock !== "RESERVED") {
    throw new AppError(
      "El tiempo límite de reserva ha finalizado.",
      410,
      "RESERVATION_EXPIRED"
    );
  }

  if (payment.estado !== "PENDING") {
    throw new AppError("El pago ya fue procesado", 409);
  }

  return { payment, pedido };
}

export async function uploadComprobanteAndGenerateToken(
  paymentId: string,
  comprobanteUrl: string,
  idActor: string,
  reservationToken?: string | null
) {
  assertObjectId(paymentId, "Pago invalido");
  await connectDB();

  const graceSeconds = getWebReservationGraceSeconds();

  try {
    return await runInTransaction(async (session) => {
      const payment = await paymentsRepository.findById(paymentId, session);
      if (!payment) throw new AppError("Pago no encontrado", 404);

      const pedido = await Pedido.findById(payment.pedidoId).session(session);
      if (!pedido) throw new AppError("Pedido no encontrado", 404);

      assertProofUploadActorAccess(payment, pedido, idActor, reservationToken);

      if (payment.estado === "PAID") {
        throw new AppError("El pago ya fue confirmado", 409, "PAYMENT_ALREADY_PROCESSED");
      }

      const isExpiredByState =
        pedido.estadoPedido === "CANCELLED" ||
        pedido.estadoReservaStock !== "RESERVED" ||
        payment.estado === "FAILED";
      const isExpiredByTime =
        !payment.urlComprobante &&
        Boolean(pedido.reservaExpiraEn) &&
        new Date(pedido.reservaExpiraEn).getTime() + graceSeconds * 1000 <= Date.now();

      if (isExpiredByState || isExpiredByTime) {
        throw new AppError(
          "El tiempo límite de reserva ha finalizado.",
          410,
          "RESERVATION_EXPIRED"
        );
      }

      if (payment.estado !== "PENDING") {
        throw new AppError("El pago ya fue procesado", 409);
      }

      const tokenRevision = randomUUID();
      payment.urlComprobante = comprobanteUrl;
      payment.tokenRevision = undefined;
      payment.tokenRevisionHash = hashReviewToken(tokenRevision);
      payment.tokenRevisionPurpose = REVIEW_TOKEN_PURPOSE;
      payment.tokenRevisionExpiresAt = createReviewTokenExpirationDate();
      payment.tokenRevisionUsedAt = null;
      payment.tokenRevisionUsedBy = null;
      payment.tokenRevisionUsado = false;
      await payment.save({ session });

      const extendedDate = new Date();
      extendedDate.setHours(extendedDate.getHours() + 48);
      pedido.reservaExpiraEn = extendedDate;
      await pedido.save({ session });

      return { payment, pedido, tokenRevision };
    });
  } catch (error) {
    if (error instanceof AppError && error.code === "RESERVATION_EXPIRED") {
      const payment = await paymentsRepository.findById(paymentId);
      if (payment) {
        await expireOrderReservationIfNeeded(payment.pedidoId.toString(), {
          force: false,
          graceSeconds,
          reason: "Reserva expirada al intentar subir comprobante",
          actorId: idActor,
          actorRole: idActor === "INVITADO" ? null : "CLIENTE",
        });
      }
    }
    throw error;
  }
}

export async function getPaymentByReviewToken(
  token: string,
  options: { includeStaffDetails?: boolean } = {}
) {
  await connectDB();
  const payment = await paymentsRepository.findByReviewTokenHash(hashReviewToken(token));
  if (!payment) throw new AppError("Link de verificacion invalido", 404);
  const pedido = await Pedido.findById(payment.pedidoId)
    .lean<PaymentReviewPedido | null>();
  if (!pedido) throw new AppError("Pedido no encontrado", 404);

  const includeStaffDetails = options.includeStaffDetails === true;
  const publicSnapshotEntrega = pedido.snapshotEntrega
    ? {
      metodo: pedido.snapshotEntrega.metodo,
      departamento: pedido.snapshotEntrega.departamento,
      ciudad: pedido.snapshotEntrega.ciudad,
      empresaEnvio: pedido.snapshotEntrega.empresaEnvio,
      sucursal: pedido.snapshotEntrega.sucursal,
    }
    : null;
  const staffSnapshotEntrega = pedido.snapshotEntrega
    ? {
      metodo: pedido.snapshotEntrega.metodo,
      puntoRecojo: pedido.snapshotEntrega.puntoRecojo,
      direccion: pedido.snapshotEntrega.direccion,
      telefono: pedido.snapshotEntrega.telefono,
      nombreDestinatario: pedido.snapshotEntrega.nombreDestinatario,
      programadoPara: pedido.snapshotEntrega.programadoPara,
      departamento: pedido.snapshotEntrega.departamento,
      ciudad: pedido.snapshotEntrega.ciudad,
      empresaEnvio: pedido.snapshotEntrega.empresaEnvio,
      sucursal: pedido.snapshotEntrega.sucursal,
      nombreRemitente: pedido.snapshotEntrega.nombreRemitente,
      ciRemitente: pedido.snapshotEntrega.ciRemitente,
      telefonoRemitente: pedido.snapshotEntrega.telefonoRemitente,
    }
    : null;

  return {
    payment: {
      ...(includeStaffDetails ? { _id: payment._id.toString() } : {}),
      numeroPago: payment.numeroPago,
      metodoPago: payment.metodoPago,
      monto: payment.monto,
      estado: payment.estado,
      urlComprobante: payment.urlComprobante,
      createdAt: payment.createdAt,
    },
    pedido: {
      ...(includeStaffDetails ? { _id: pedido._id.toString() } : {}),
      numeroPedido: pedido.numeroPedido,
      canal: pedido.canal,
      metodoPago: pedido.metodoPago,
      subtotal: pedido.subtotal,
      costoEnvio: pedido.costoEnvio || 0,
      descuento: pedido.descuento,
      descuentoEnvio: pedido.descuentoEnvio || 0,
      total: pedido.total,
      estadoPedido: pedido.estadoPedido,
      estadoPago: pedido.estadoPago,
      estadoEntrega: pedido.estadoEntrega,
      createdAt: pedido.createdAt,
      ...(includeStaffDetails
        ? {
          notas: pedido.notas,
          snapshotCliente: pedido.snapshotCliente
            ? {
              nombreCompleto: pedido.snapshotCliente.nombreCompleto,
              email: pedido.snapshotCliente.email,
              telefono: pedido.snapshotCliente.telefono,
              tipoDocumento: pedido.snapshotCliente.tipoDocumento,
              numeroDocumento: pedido.snapshotCliente.numeroDocumento,
            }
            : null,
        }
        : {}),
      snapshotEntrega: includeStaffDetails
        ? staffSnapshotEntrega
        : publicSnapshotEntrega,
      items: pedido.items.map((item) => ({
        productoSnapshot: {
          nombre: item.productoSnapshot.nombre,
          modelo: item.productoSnapshot.modelo,
          ...(includeStaffDetails ? { sku: item.productoSnapshot.sku } : {}),
          imagen: item.productoSnapshot.imagen,
        },
        variante: {
          ...(includeStaffDetails ? { varianteId: item.variante.varianteId } : {}),
          color: item.variante.color,
          talla: item.variante.talla,
          colorSecundario: item.variante.colorSecundario,
        },
        cantidad: item.cantidad,
        precioUnitario: item.precioUnitario,
        totalLinea: item.totalLinea,
      })),
    },
  };
}

export async function confirmPaymentByToken(
  actor: AuthActor,
  token: string,
  input: ConfirmPaymentInput = {}
) {
  assertStaffActor(actor);
  await connectDB();
  return runInTransaction(async (session) => {
    const payment = await paymentsRepository.consumeReviewTokenHash(
      hashReviewToken(token),
      actor.id,
      session
    );
    if (!payment) throw new AppError("Link invalido", 404);
    if (payment.estado !== "PENDING") throw new AppError("El pago ya fue procesado", 409);
    const pedido = await getPedidoForPayment(payment.pedidoId.toString(), session);
    if (pedido.estadoPedido === "CANCELLED") throw new AppError("El pedido ya fue cancelado", 409);
    if (payment.metodoPago !== pedido.metodoPago) {
      throw new AppError("El metodo de pago no coincide con el pedido", 409);
    }

    await applyPaidOrderConfirmation(
      {
        pedido,
        payment,
        actor,
        referenciaExterna: input.referenciaExterna,
        via: "token_revision",
      },
      session
    );
    return { payment, pedido };
  });
}

export async function rejectPaymentByToken(
  actor: AuthActor,
  token: string,
  reason?: string
) {
  assertStaffActor(actor);
  await connectDB();
  return runInTransaction(async (session) => {
    const payment = await paymentsRepository.consumeReviewTokenHash(
      hashReviewToken(token),
      actor.id,
      session
    );
    if (!payment) throw new AppError("Link invalido", 404);
    if (payment.estado !== "PENDING") throw new AppError("El pago ya fue procesado", 409);
    const pedido = await getPedidoForPayment(payment.pedidoId.toString(), session);
    if (payment.metodoPago !== pedido.metodoPago) {
      throw new AppError("El metodo de pago no coincide con el pedido", 409);
    }
    if (pedido.estadoReservaStock === "RESERVED") {
      for (const item of pedido.items) {
        const producto = await Producto.findById(item.productoId).session(session);
        if (!producto) continue;
        const variante = findVariantByIdentity(producto.variantes as Variante[], { varianteId: item.variante.varianteId, color: item.variante.color, colorSecundario: item.variante.colorSecundario, talla: item.variante.talla });
        if (!variante) continue;
        await releaseReservedStockForOrder(
          {
            producto,
            variante,
            cantidad: item.cantidad,
            sucursalId: (pedido as unknown as { sucursalId?: mongoose.Types.ObjectId }).sucursalId,
            allocations: (item as unknown as { asignacionesStock?: Array<{ sucursalId: mongoose.Types.ObjectId | string; cantidad: number }> }).asignacionesStock,
          },
          session
        );
      }
    }
    payment.estado = "FAILED"; payment.falladoEn = new Date();
    payment.motivoFallo = reason || "Comprobante rechazado";
    await payment.save({ session });
    pedido.estadoPago = "FAILED"; pedido.estadoPedido = "CANCELLED";
    pedido.estadoEntrega = "CANCELLED"; pedido.estadoReservaStock = "RELEASED";
    pedido.reservadoEn = null; pedido.reservaExpiraEn = null;
    pedido.motivoCancelacion = reason || "Comprobante rechazado";
    await pedido.save({ session });
    await revertPromotionsForOrder(pedido._id, session);
    await syncFulfillmentForOrder(pedido, session);
    await recordAuditEventSafe({ accion: "PAYMENT_FAILED", tipoEntidad: "PAYMENT", idEntidad: payment._id.toString(), idActor: actor.id, rolActor: actor.rol, estado: "SUCCESS", metadata: { pedidoId: pedido._id.toString(), via: "token_revision", reason } }, session);
    return { payment, pedido };
  });
}

export async function confirmCashOrder(pedidoId: string, actor: AuthActor) {
  assertObjectId(pedidoId, "Pedido invalido");
  await connectDB();

  return runInTransaction(async (session) => {
    const pedido = await getPedidoForPayment(pedidoId, session);

    if (pedido.metodoPago !== "EFECTIVO") {
      throw new AppError("El pedido no es en efectivo", 400);
    }

    if (pedido.estadoPago === "PAID") {
      throw new AppError("El pedido ya está pagado", 400);
    }

    if (
      pedido.estadoReservaStock === "RELEASED" &&
      pedido.estadoPago !== "PAID"
    ) {
      throw new AppError(
        "La reserva de stock de este pedido ya no esta activa",
        409
      );
    }

    const payment = await createImmediatePaidPaymentForOrder(
      {
        pedidoId,
        clienteId: pedido.cliente?.toString(),
        metodoPago: "EFECTIVO",
        monto: pedido.total,
        referenciaExterna: "CASH_PANEL_CONFIRM_BY_ADMIN",
      },
      session
    );

    await consumeStockForPedido(pedido, actor, session);

    pedido.estadoPago = "PAID";
    pedido.estadoPedido = "DELIVERED";
    pedido.estadoEntrega = "DELIVERED";
    await pedido.save({ session });
    await recordOrderPaymentIncome(pedido, actor.id, session);
    await markPromotionsAppliedForOrder(pedido._id, session);
    await syncFulfillmentForOrder(pedido, session);

    await recordAuditEventSafe(
      {
        accion: "ORDER_PAYMENT_CONFIRMED_CASH",
        tipoEntidad: "ORDER",
        idEntidad: pedido._id.toString(),
        idActor: actor.id,
        rolActor: actor.rol,
        estado: "SUCCESS",
        metadata: {
          paymentId: payment._id.toString(),
        },
      },
      session
    );

    return { pedido, payment };
  });
}
