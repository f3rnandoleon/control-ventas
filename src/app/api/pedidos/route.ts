import { NextResponse } from "next/server";
import { resolveApiAuth } from "@/libs/resolveApiAuth";
import {
  listPedidosForActor,
  listPedidosPageForActor,
  listRecognizedSalesForActor,
  listRecognizedSalesPageForActor,
} from "@/modules/orders/application/pedidos.service";
import { handleRouteError } from "@/shared/http/handleRouteError";
import { salesQuerySchema } from "@/schemas/sales-query.schema";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const userAuth = await resolveApiAuth(request);

    if (!userAuth) {
      return NextResponse.json({ message: "No autenticado" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const scope = searchParams.get("scope");
    const paginatedSales = scope === "sales" && searchParams.has("page");
    const paginatedOrders =
      scope !== "sales" &&
      (searchParams.has("page") ||
        searchParams.has("status") ||
        searchParams.has("search") ||
        searchParams.has("canal"));

    let orders;
    if (paginatedSales) {
      const parsed = salesQuerySchema.safeParse(Object.fromEntries(searchParams));
      if (!parsed.success) return NextResponse.json({ message: "Filtros de ventas inválidos", errors: parsed.error.issues }, { status: 400 });
      orders = await listRecognizedSalesPageForActor(userAuth.rol, userAuth.id, parsed.data);
    } else if (paginatedOrders) {
      orders = await listPedidosPageForActor(userAuth.rol, {
        page: Number(searchParams.get("page") || 1),
        limit: Number(searchParams.get("limit") || 15),
        status: searchParams.get("status") || undefined,
        search: searchParams.get("search") || undefined,
        canal: searchParams.get("canal") || undefined,
      });
    } else {
      orders = scope === "sales"
        ? await listRecognizedSalesForActor(userAuth.rol, userAuth.id)
        : await listPedidosForActor(userAuth.rol, userAuth.id);
    }

    return NextResponse.json(orders);
  } catch (error) {
    return handleRouteError(error, {
      fallbackMessage: "Error al obtener pedidos",
      logLabel: "GET orders error:",
    });
  }
}
