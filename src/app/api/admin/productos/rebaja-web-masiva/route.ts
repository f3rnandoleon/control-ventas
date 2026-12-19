import { NextResponse } from "next/server";
import { requireAdminApiAuth } from "@/libs/requireApiAuth";
import {
  validateRequest,
  validationErrorResponse,
} from "@/middleware/validate.middleware";
import { bulkRebajaWebSchema } from "@/schemas/producto.schema";
import { applyBulkWebDiscount } from "@/modules/catalog/application/catalog.service";
import { handleRouteError } from "@/shared/http/handleRouteError";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const auth = await requireAdminApiAuth(request);
    if (auth.response) return auth.response;

    const validation = await validateRequest(bulkRebajaWebSchema, request);
    if (!validation.success) {
      return validationErrorResponse(validation.errors);
    }

    const result = await applyBulkWebDiscount(validation.data);
    return NextResponse.json(result);
  } catch (error) {
    return handleRouteError(error, {
      fallbackMessage: "Error al aplicar rebaja web masiva",
      logLabel: "POST admin/productos/rebaja-web-masiva error:",
    });
  }
}
