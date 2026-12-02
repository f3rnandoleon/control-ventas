import mongoose from "mongoose";
import { connectDB } from "@/libs/mongodb";
import Pedido from "@/models/pedido";
import { findCatalogProductByCode } from "@/modules/catalog/application/catalog.service";
import {
  crearPedidoReservaSocial,
  crearVentaDirecta,
} from "@/modules/orders/application/pedidos.service";
import { buildRecognizedSalesMatch } from "@/modules/orders/domain/recognized-sales";
import {
  buildPosSalesFilter,
  isSocialPosChannel,
  POS_SALE_CHANNELS,
  resolvePosSaleChannel,
} from "@/modules/pos/domain/pos-sale.shared";
import type { CreatePosSaleInput } from "@/schemas/pos.schema";
import { AppError } from "@/shared/errors/AppError";

type SalesActor = {
  id: string;
  rol: "ADMIN" | "VENDEDOR" | "CLIENTE";
};

type StaffActor = {
  id: string;
  rol: "ADMIN" | "VENDEDOR";
};

function assertStaff(actor: SalesActor): asserts actor is StaffActor {
  if (!["ADMIN", "VENDEDOR"].includes(actor.rol)) {
    throw new AppError("No autorizado", 403);
  }
}

import { getAvailableStockInBranch } from "@/modules/inventory/application/branch-stock.service";

export async function scanVariantForPos(code: string, sucursalId?: string) {
  const producto = await findCatalogProductByCode(code, false);

  let stockSucursal = producto.variante.stockDisponible;
  if (sucursalId && mongoose.Types.ObjectId.isValid(sucursalId)) {
    stockSucursal = await getAvailableStockInBranch(sucursalId, producto.variante.varianteId);
  }

  return {
    ...producto,
    stockSucursal,
    scanSource:
      producto.variante.codigoBarra === code
        ? "BARCODE"
        : producto.variante.qrCode === code
          ? "QR"
          : "UNKNOWN",
  };
}

export async function createPosSale(
  actor: SalesActor,
  input: CreatePosSaleInput
) {
  assertStaff(actor);
  const { delivery, sucursalId, canal: requestedChannel, ...saleData } = input;
  const canal = resolvePosSaleChannel(delivery, requestedChannel);

  if (isSocialPosChannel(canal)) {
    return crearPedidoReservaSocial(actor, {
      ...saleData,
      canal,
      sucursalId,
    });
  }

  return crearVentaDirecta(actor, {
    ...saleData,
    canal,
    sucursalId,
  });
}

export async function listMyPosSales(actor: SalesActor) {
  assertStaff(actor);
  await connectDB();

  return Pedido.find(buildPosSalesFilter(actor.id))
    .populate("vendedor", "nombreCompleto email")
    .sort({ createdAt: -1 });
}

export async function getMyPosSummary(actor: SalesActor) {
  assertStaff(actor);
  await connectDB();

  const sellerId = new mongoose.Types.ObjectId(actor.id);
  const [summary] = await Pedido.aggregate([
    {
      $match: buildRecognizedSalesMatch({
        vendedor: sellerId,
        canal: { $in: [...POS_SALE_CHANNELS] },
      }),
    },
    {
      $group: {
        _id: null,
        totalVentas: { $sum: 1 },
        totalIngresos: { $sum: "$total" },
        totalGanancia: { $sum: "$gananciaTotal" },
        totalDescuentos: { $sum: "$descuento" },
        efectivoVentas: {
          $sum: {
            $cond: [{ $eq: ["$metodoPago", "EFECTIVO"] }, 1, 0],
          },
        },
        qrVentas: {
          $sum: {
            $cond: [{ $eq: ["$metodoPago", "QR"] }, 1, 0],
          },
        },
      },
    },
  ]);

  return (
    summary || {
      totalVentas: 0,
      totalIngresos: 0,
      totalGanancia: 0,
      totalDescuentos: 0,
      efectivoVentas: 0,
      qrVentas: 0,
    }
  );
}
