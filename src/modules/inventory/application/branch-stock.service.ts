import mongoose, { type ClientSession } from "mongoose";
import { connectDB } from "@/libs/mongodb";
import NivelStock from "@/models/nivelStock";
import Producto from "@/models/producto";
import Sucursal from "@/models/sucursal";
import { AppError } from "@/shared/errors/AppError";
import type { NivelStockConDetalles } from "@/types/nivelStock";

/**
 * Obtiene el almacén principal por defecto (o el primero activo si no hay principal marcado)
 */
export async function getDefaultWarehouseId(session?: ClientSession): Promise<mongoose.Types.ObjectId> {
  await connectDB();
  const sucursal = await Sucursal.findOne(
    { $or: [{ esAlmacenPrincipal: true }, { tipo: "ALMACEN_CENTRAL" }], activa: true },
    null,
    session ? { session } : undefined
  );

  if (sucursal) {
    return sucursal._id as mongoose.Types.ObjectId;
  }

  const anyActive = await Sucursal.findOne({ activa: true }, null, session ? { session } : undefined);
  if (!anyActive) {
    throw new AppError("No hay ninguna sucursal activa configurada en el sistema", 500);
  }

  return anyActive._id as mongoose.Types.ObjectId;
}

/**
 * Obtiene los IDs de las sucursales activas autorizadas para despacho web (permiteDespachoWeb = true).
 * Si ninguna sucursal tiene la marca activada, recurre al almacén principal como salvaguarda.
 */
export async function getWebEligibleBranchIds(
  session?: ClientSession
): Promise<mongoose.Types.ObjectId[]> {
  await connectDB();
  const branches = await Sucursal.find(
    { activa: true, permiteDespachoWeb: true },
    { _id: 1 },
    session ? { session } : undefined
  ).lean();

  if (branches.length > 0) {
    return branches.map((b) => b._id as mongoose.Types.ObjectId);
  }

  const defaultWarehouseId = await getDefaultWarehouseId(session);
  return [defaultWarehouseId];
}

/**
 * Obtiene la sucursal de despacho web por defecto para reservas y salidas de órdenes web/WhatsApp.
 * Prioriza: 1) Activa + permiteDespachoWeb + esAlmacenPrincipal, 2) Cualquier Activa + permiteDespachoWeb, 3) getDefaultWarehouseId
 */
export async function getWebDispatchBranchId(
  session?: ClientSession
): Promise<mongoose.Types.ObjectId> {
  await connectDB();
  const primaryWebBranch = await Sucursal.findOne(
    { activa: true, permiteDespachoWeb: true, esAlmacenPrincipal: true },
    { _id: 1 },
    session ? { session } : undefined
  );

  if (primaryWebBranch) {
    return primaryWebBranch._id as mongoose.Types.ObjectId;
  }

  const anyWebBranch = await Sucursal.findOne(
    { activa: true, permiteDespachoWeb: true },
    { _id: 1 },
    session ? { session } : undefined
  );

  if (anyWebBranch) {
    return anyWebBranch._id as mongoose.Types.ObjectId;
  }

  return getDefaultWarehouseId(session);
}

export interface WebVariantStock {
  stockFisico: number;
  stockReservado: number;
  stockDisponible: number;
}

export interface BranchStockAllocation {
  sucursalId: mongoose.Types.ObjectId;
  cantidad: number;
}

/**
 * Selecciona la(s) sucursal(es) elegibles para despacho web que realmente poseen stock disponible
 * para cubrir la cantidad solicitada, evitando asignar reservas o salidas a una sucursal sin existencias.
 * Prioriza preferredBranchId (por defecto Almacén Principal elegible) si cubre el pedido, luego una
 * sucursal única que pueda cubrir todo sin dividir, y finalmente combina sucursales elegibles con stock.
 */
export async function allocateWebStockForVariant({
  productoId,
  varianteId,
  cantidad,
  preferredBranchId,
  session,
}: {
  productoId: string | mongoose.Types.ObjectId;
  varianteId: string;
  cantidad: number;
  preferredBranchId?: mongoose.Types.ObjectId | string;
  session?: ClientSession;
}): Promise<BranchStockAllocation[]> {
  await connectDB();

  const qty = Math.floor(Number(cantidad || 0));
  if (!Number.isFinite(qty) || qty <= 0) {
    throw new AppError("Cantidad inválida para asignación de stock", 400);
  }

  const fallbackBranchId = preferredBranchId
    ? new mongoose.Types.ObjectId(preferredBranchId.toString())
    : await getWebDispatchBranchId(session);

  // Si el producto no tiene control por NivelStock (legacy), asignar a la sucursal de despacho web por defecto
  const hasTrackedLevels = await NivelStock.exists({ productoId }).session(
    session ?? null
  );
  if (!hasTrackedLevels) {
    return [{ sucursalId: fallbackBranchId, cantidad: qty }];
  }

  const eligibleBranchIds = await getWebEligibleBranchIds(session);
  const niveles = await NivelStock.find(
    {
      productoId,
      varianteId,
      sucursalId: { $in: eligibleBranchIds },
    },
    null,
    session ? { session } : undefined
  ).lean();

  const preferredIdStr = fallbackBranchId.toString();
  const candidates = niveles
    .map((n) => ({
      sucursalId: new mongoose.Types.ObjectId(n.sucursalId.toString()),
      disponible: Math.max(
        0,
        Number(n.stockFisico || 0) - Number(n.stockReservado || 0)
      ),
    }))
    .filter((c) => c.disponible > 0);

  // 1. Si la sucursal preferida cubre la totalidad, usarla directamente
  const preferredCandidate = candidates.find(
    (c) => c.sucursalId.toString() === preferredIdStr && c.disponible >= qty
  );
  if (preferredCandidate) {
    return [{ sucursalId: preferredCandidate.sucursalId, cantidad: qty }];
  }

  // 2. Si otra única sucursal elegible cubre la totalidad, evitar dividir el ítem
  const singleBranchCandidate = candidates
    .filter((c) => c.disponible >= qty)
    .sort((a, b) => b.disponible - a.disponible)[0];
  if (singleBranchCandidate) {
    return [{ sucursalId: singleBranchCandidate.sucursalId, cantidad: qty }];
  }

  // 3. Combinar sucursales elegibles priorizando la preferida y luego mayor disponibilidad
  const ordered = [...candidates].sort((a, b) => {
    const aPref = a.sucursalId.toString() === preferredIdStr ? 1 : 0;
    const bPref = b.sucursalId.toString() === preferredIdStr ? 1 : 0;
    if (aPref !== bPref) return bPref - aPref;
    return b.disponible - a.disponible;
  });

  const allocations: BranchStockAllocation[] = [];
  let remaining = qty;
  for (const candidate of ordered) {
    if (remaining <= 0) break;
    const take = Math.min(remaining, candidate.disponible);
    if (take > 0) {
      allocations.push({ sucursalId: candidate.sucursalId, cantidad: take });
      remaining -= take;
    }
  }

  if (remaining > 0) {
    throw new AppError(
      "Stock insuficiente en sucursales de despacho web para la cantidad solicitada",
      400
    );
  }

  return allocations;
}

/**
 * Obtiene el mapa de existencias consolidadas únicamente entre sucursales autorizadas para despacho web.
 * Devuelve un Map con estructura: Map<productoId, Map<varianteId, WebVariantStock>>
 */
export async function getWebStockMapForProducts(
  productoIds: (string | mongoose.Types.ObjectId)[],
  session?: ClientSession
): Promise<Map<string, Map<string, WebVariantStock>>> {
  await connectDB();
  const branchIds = await getWebEligibleBranchIds(session);

  const niveles = await NivelStock.find(
    {
      productoId: { $in: productoIds },
      sucursalId: { $in: branchIds },
    },
    null,
    session ? { session } : undefined
  ).lean();

  const productMap = new Map<string, Map<string, WebVariantStock>>();

  // Identificar qué productos tienen control de NivelStock en la base de datos
  const trackedProductIds = await NivelStock.find(
    { productoId: { $in: productoIds } },
    { productoId: 1 },
    session ? { session } : undefined
  ).distinct("productoId");

  for (const trackedId of trackedProductIds) {
    productMap.set(trackedId.toString(), new Map<string, WebVariantStock>());
  }

  for (const nivel of niveles) {
    const prodKey = nivel.productoId.toString();
    const varKey = nivel.varianteId.toString();

    if (!productMap.has(prodKey)) {
      productMap.set(prodKey, new Map<string, WebVariantStock>());
    }

    const varMap = productMap.get(prodKey)!;
    const current = varMap.get(varKey) || { stockFisico: 0, stockReservado: 0, stockDisponible: 0 };

    const fisico = Number(nivel.stockFisico || 0);
    const reservado = Number(nivel.stockReservado || 0);
    const disponible = Math.max(0, fisico - reservado);

    varMap.set(varKey, {
      stockFisico: current.stockFisico + fisico,
      stockReservado: current.stockReservado + reservado,
      stockDisponible: current.stockDisponible + disponible,
    });
  }

  return productMap;
}


/**
 * Obtiene el stock disponible para tienda web (stockFisico - stockReservado) de una variante
 * sumando las existencias de todas las sucursales autorizadas para despacho web.
 * Si el producto no tiene control en NivelStock (legacy), aplica el mismo fallback del catálogo público.
 */
export async function getAvailableWebStockForVariant(
  productoId: string | mongoose.Types.ObjectId,
  varianteId: string,
  session?: ClientSession,
  fallbackAvailable?: number
): Promise<number> {
  const stockMap = await getWebStockMapForProducts([productoId], session);
  const prodMap = stockMap.get(productoId.toString());
  if (!prodMap) {
    if (typeof fallbackAvailable === "number") {
      return Math.max(0, fallbackAvailable);
    }
    const producto = await Producto.findById(productoId)
      .select("variantes")
      .session(session ?? null)
      .lean<{
        variantes?: Array<{
          _id?: unknown;
          varianteId?: string;
          stock?: number;
          stockReservado?: number;
        }>;
      } | null>();
    const variante = producto?.variantes?.find(
      (v) =>
        v.varianteId === varianteId ||
        (v._id !== undefined && String(v._id) === varianteId)
    );
    if (!variante) return 0;
    return Math.max(0, Number(variante.stock || 0) - Number(variante.stockReservado || 0));
  }
  const varStock = prodMap.get(varianteId);
  return varStock ? varStock.stockDisponible : 0;
}

/**
 * Obtiene el stock disponible (stockFisico - stockReservado) de una variante en una sucursal específica.
 */


export async function getAvailableStockInBranch(
  sucursalId: string | mongoose.Types.ObjectId,
  varianteId: string,
  session?: ClientSession
): Promise<number> {
  await connectDB();
  const nivel = await NivelStock.findOne(
    { sucursalId, varianteId },
    null,
    session ? { session } : undefined
  );

  if (!nivel) return 0;
  return Math.max(0, Number(nivel.stockFisico || 0) - Number(nivel.stockReservado || 0));
}

/**
 * Obtiene los niveles de stock desglosados por sucursal para un producto completo.
 */
export async function getStockLevelsByProduct(
  productoId: string
): Promise<NivelStockConDetalles[]> {
  await connectDB();
  return (await NivelStock.find({ productoId })
    .populate("sucursalId", "nombre codigo tipo permiteVentaPOS activa")
    .lean()) as unknown as NivelStockConDetalles[];
}

/**
 * Reserva stock de forma atómica en una sucursal específica para pedidos en checkout/confirmación.
 */
export async function reserveStockInBranch({
  sucursalId,
  productoId,
  varianteId,
  cantidad,
}: {
  sucursalId: string | mongoose.Types.ObjectId;
  productoId: string | mongoose.Types.ObjectId;
  varianteId: string;
  cantidad: number;
}, session?: ClientSession) {
  if (cantidad <= 0) return;
  await connectDB();

  // Actualización atómica con condición: stockFisico - stockReservado >= cantidad
  const updated = await NivelStock.findOneAndUpdate(
    {
      sucursalId,
      varianteId,
      $expr: {
        $gte: [{ $subtract: ["$stockFisico", "$stockReservado"] }, cantidad],
      },
    },
    {
      $inc: { stockReservado: cantidad },
    },
    {
      new: true,
      session: session ?? undefined,
    }
  );

  if (!updated) {
    throw new AppError("Stock insuficiente en la sucursal seleccionada", 400);
  }

  // Sincronizar stockReservado en el documento padre Producto
  await Producto.updateOne(
    { _id: productoId, "variantes.varianteId": varianteId },
    { $inc: { "variantes.$.stockReservado": cantidad } },
    session ? { session } : undefined
  );

  return updated;
}

/**
 * Libera stock reservado en una sucursal (ej. cancelación de pedido o expiración de cron).
 */
export async function releaseReservedStockInBranch({
  sucursalId,
  productoId,
  varianteId,
  cantidad,
}: {
  sucursalId: string | mongoose.Types.ObjectId;
  productoId: string | mongoose.Types.ObjectId;
  varianteId: string;
  cantidad: number;
}, session?: ClientSession) {
  if (cantidad <= 0) return;
  await connectDB();

  const updated = await NivelStock.findOneAndUpdate(
    { sucursalId, varianteId },
    {
      $inc: { stockReservado: -cantidad },
    },
    {
      new: true,
      session: session ?? undefined,
    }
  );

  if (updated && updated.stockReservado < 0) {
    updated.stockReservado = 0;
    await updated.save(session ? { session } : undefined);
  }

  // Sincronizar en Producto
  await Producto.updateOne(
    { _id: productoId, "variantes.varianteId": varianteId },
    { $inc: { "variantes.$.stockReservado": -cantidad } },
    session ? { session } : undefined
  );

  return updated;
}

/**
 * Consume stock reservado al concretar venta o pago confirmado.
 */
export async function consumeStockInBranch({
  sucursalId,
  productoId,
  varianteId,
  cantidad,
}: {
  sucursalId: string | mongoose.Types.ObjectId;
  productoId: string | mongoose.Types.ObjectId;
  varianteId: string;
  cantidad: number;
}, session?: ClientSession) {
  if (cantidad <= 0) return;
  await connectDB();

  const updated = await NivelStock.findOneAndUpdate(
    {
      sucursalId,
      varianteId,
      stockFisico: { $gte: cantidad },
    },
    {
      $inc: {
        stockFisico: -cantidad,
        stockReservado: -cantidad,
      },
    },
    {
      new: true,
      session: session ?? undefined,
    }
  );

  if (!updated) {
    throw new AppError("No se pudo consumir el stock: existencias insuficientes en la sucursal", 400);
  }

  if (updated.stockReservado < 0) {
    updated.stockReservado = 0;
    await updated.save(session ? { session } : undefined);
  }

  // Sincronizar stock total en Producto
  await Producto.updateOne(
    { _id: productoId, "variantes.varianteId": varianteId },
    {
      $inc: {
        "variantes.$.stock": -cantidad,
        "variantes.$.stockReservado": -cantidad,
        totalVendidos: cantidad,
      },
    },
    session ? { session } : undefined
  );

  return updated;
}

/**
 * Incrementa stock en una sucursal (ej: reabastecimiento, traspaso entrante, compra).
 */
export async function increaseStockInBranch({
  sucursalId,
  productoId,
  varianteId,
  cantidad,
}: {
  sucursalId: string | mongoose.Types.ObjectId;
  productoId: string | mongoose.Types.ObjectId;
  varianteId: string;
  cantidad: number;
}, session?: ClientSession) {
  if (cantidad <= 0) return;
  await connectDB();

  const updated = await NivelStock.findOneAndUpdate(
    { sucursalId, varianteId },
    {
      $inc: { stockFisico: cantidad },
      $setOnInsert: { productoId, stockReservado: 0, stockMinimo: 2 },
    },
    {
      new: true,
      upsert: true,
      session: session ?? undefined,
    }
  );

  // Sincronizar stock global en Producto
  await Producto.updateOne(
    { _id: productoId, "variantes.varianteId": varianteId },
    { $inc: { "variantes.$.stock": cantidad } },
    session ? { session } : undefined
  );

  return updated;
}

/**
 * Decrementa stock físico en una sucursal (ej: anulación de compra o merma).
 */
export async function decreaseStockInBranch({
  sucursalId,
  productoId,
  varianteId,
  cantidad,
}: {
  sucursalId: string | mongoose.Types.ObjectId;
  productoId: string | mongoose.Types.ObjectId;
  varianteId: string;
  cantidad: number;
}, session?: ClientSession) {
  if (cantidad <= 0) return;
  await connectDB();

  const updated = await NivelStock.findOneAndUpdate(
    { sucursalId, varianteId, stockFisico: { $gte: cantidad } },
    {
      $inc: { stockFisico: -cantidad },
    },
    {
      new: true,
      session: session ?? undefined,
    }
  );

  if (!updated) {
    throw new AppError("No hay suficiente stock físico en la sucursal para realizar la deducción", 400);
  }

  // Sincronizar stock global en Producto
  await Producto.updateOne(
    { _id: productoId, "variantes.varianteId": varianteId },
    { $inc: { "variantes.$.stock": -cantidad } },
    session ? { session } : undefined
  );

  return updated;
}
