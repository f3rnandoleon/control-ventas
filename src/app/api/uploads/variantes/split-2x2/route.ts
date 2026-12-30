import { NextResponse } from "next/server";
import sharp from "sharp";
import { uploadVariantImageToCloudinary } from "@/libs/cloudinary";
import { requireAdminApiAuth } from "@/libs/requireApiAuth";

export const runtime = "nodejs";
export const maxDuration = 30;

const MAX_COLLAGE_SIZE_BYTES = 15 * 1024 * 1024;
const VALID_QUADRANTS = new Set([0, 1, 2, 3]);

function parseTrimPercent(raw: FormDataEntryValue | null): number {
  if (typeof raw !== "string" || !raw.trim()) return 0;
  const value = Number(raw);
  if (!Number.isFinite(value)) return 0;
  return Math.min(8, Math.max(0, value));
}

function parseQuadrantOrder(raw: FormDataEntryValue | null): number[] {
  if (typeof raw !== "string" || !raw.trim()) return [0, 1, 2, 3];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      const cleaned = parsed
        .map((n) => Number(n))
        .filter((n) => Number.isInteger(n) && VALID_QUADRANTS.has(n));
      const unique = [...new Set(cleaned)];
      if (unique.length > 0) return unique;
    }
  } catch {
    // Fallback al orden por defecto 0,1,2,3
  }
  return [0, 1, 2, 3];
}

export async function POST(request: Request) {
  try {
    const auth = await requireAdminApiAuth(request);
    if (auth.response) return auth.response;

    const formData = await request.formData();
    const file = formData.get("file");

    if (!(file instanceof File)) {
      return NextResponse.json(
        { message: "No se envió ninguna imagen de collage" },
        { status: 400 }
      );
    }

    if (!file.type.startsWith("image/")) {
      return NextResponse.json(
        { message: "El archivo debe ser una imagen válida" },
        { status: 400 }
      );
    }

    if (file.size > MAX_COLLAGE_SIZE_BYTES) {
      return NextResponse.json(
        { message: "El collage no puede superar los 15 MB" },
        { status: 400 }
      );
    }

    const trimPercent = parseTrimPercent(formData.get("trimPercent"));
    const order = parseQuadrantOrder(formData.get("order"));

    const inputBuffer = Buffer.from(await file.arrayBuffer());
    const rotatedBuffer = await sharp(inputBuffer).rotate().toBuffer();
    const meta = await sharp(rotatedBuffer).metadata();

    const fullWidth = meta.width || 0;
    const fullHeight = meta.height || 0;

    if (fullWidth < 200 || fullHeight < 200) {
      return NextResponse.json(
        {
          message:
            "La imagen es demasiado pequeña para dividirse en 4 cuadrantes (mínimo 200×200 px).",
        },
        { status: 400 }
      );
    }

    const halfWidth = Math.floor(fullWidth / 2);
    const halfHeight = Math.floor(fullHeight / 2);
    const trimX = Math.floor(halfWidth * (trimPercent / 100));
    const trimY = Math.floor(halfHeight * (trimPercent / 100));

    const extractWidth = Math.max(1, halfWidth - trimX * 2);
    const extractHeight = Math.max(1, halfHeight - trimY * 2);

    const quadrants = [
      { left: 0, top: 0 }, // 0: Arriba izquierda
      { left: fullWidth - halfWidth, top: 0 }, // 1: Arriba derecha
      { left: 0, top: fullHeight - halfHeight }, // 2: Abajo izquierda
      { left: fullWidth - halfWidth, top: fullHeight - halfHeight }, // 3: Abajo derecha
    ];

    const uploadedResults = await Promise.all(
      order.map(async (qIndex) => {
        const q = quadrants[qIndex];
        const croppedBuffer = await sharp(rotatedBuffer)
          .extract({
            left: q.left + trimX,
            top: q.top + trimY,
            width: extractWidth,
            height: extractHeight,
          })
          .jpeg({ quality: 92 })
          .toBuffer();

        const dataUri = `data:image/jpeg;base64,${croppedBuffer.toString("base64")}`;
        const uploaded = await uploadVariantImageToCloudinary(dataUri);
        return uploaded.secureUrl;
      })
    );

    return NextResponse.json(
      {
        urls: uploadedResults,
        originalWidth: fullWidth,
        originalHeight: fullHeight,
        quadrantWidth: extractWidth,
        quadrantHeight: extractHeight,
        trimPercent,
      },
      { status: 201 }
    );
  } catch (error) {
    console.error("POST /api/uploads/variantes/split-2x2 error:", error);

    return NextResponse.json(
      { message: "No se pudo dividir y subir el collage 2×2 a Cloudinary" },
      { status: 500 }
    );
  }
}
