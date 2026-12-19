import { Producto } from "@/types/producto";

async function getApiErrorMessage(response: Response, fallback: string) {
  try {
    const data = await response.json();

    if (Array.isArray(data?.errors) && data.errors.length > 0) {
      return data.errors
        .map((error: { field?: string; message: string }) =>
          error.field ? `${error.field}: ${error.message}` : error.message
        )
        .join(", ");
    }

    return data?.message || fallback;
  } catch {
    return fallback;
  }
}

export async function getProductos(options?: { withStock?: boolean }): Promise<Producto[]> {
  const query = options?.withStock ? "?withStock=true" : "";
  const res = await fetch(`/api/productos${query}`);
  if (!res.ok) throw new Error("Error al obtener productos");
  return res.json();
}

export async function createProducto(data: Partial<Producto>) {
  const res = await fetch("/api/productos", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  if (!res.ok) {
    throw new Error(await getApiErrorMessage(res, "Error al crear producto"));
  }
  return res.json();
}

export async function updateProducto(id: string, data: Partial<Producto>) {
  const res = await fetch(`/api/productos/${id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  if (!res.ok) {
    throw new Error(
      await getApiErrorMessage(res, "Error al actualizar producto")
    );
  }
  return res.json();
}

export async function deleteProducto(id: string) {
  const res = await fetch(`/api/productos/${id}`, {
    method: "DELETE",
  });
  if (!res.ok) throw new Error("Error al eliminar producto");
}

export interface BulkRebajaWebPayload {
  productoIds: string[];
  accion: "ACTIVAR" | "DESACTIVAR";
  tipo?: "PORCENTAJE" | "PRECIO_FIJO";
  valor?: number;
  fechaInicio?: string | null;
  fechaFin?: string | null;
  limpiarOfertasVariante?: boolean;
}

export interface BulkRebajaWebResponse {
  accion: "ACTIVAR" | "DESACTIVAR";
  matchedCount: number;
  updatedCount: number;
  message: string;
}

export async function applyBulkRebajaWebClient(
  payload: BulkRebajaWebPayload
): Promise<BulkRebajaWebResponse> {
  const res = await fetch("/api/admin/productos/rebaja-web-masiva", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new Error(
      await getApiErrorMessage(res, "Error al aplicar rebaja web masiva")
    );
  }
  return res.json();
}
