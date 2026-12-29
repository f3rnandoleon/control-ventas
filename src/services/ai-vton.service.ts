import sharp from "sharp";
import { TipoModeloBase } from "@/models/modeloBase";
import {
  INFO_TIPOS_MODELO,
  PlantillaGeneracionId,
  resolvePosesForTemplate,
} from "@/constants/modelos-base";
import { uploadVariantImageToCloudinary } from "@/libs/cloudinary";
import {
  fetchImageAsDataUri,
  generateCatalogPhotoWithOpenRouter,
  isHumanModelPose,
  OpenRouterImageError,
} from "@/services/openrouter-image.service";

export type CatalogPhotoGeneratorEngine =
  | "OPENROUTER_AI"
  | "STUDIO_SMART"
  | "MACRO_ZOOM";

export interface GeneratedCatalogPhoto {
  pose: TipoModeloBase;
  nombrePose: string;
  url: string;
  icono: string;
  generadoPor: CatalogPhotoGeneratorEngine;
  modeloUsado?: string;
}

export interface GenerateCatalogRequest {
  garmentImageUrl: string;
  templateId: PlantillaGeneracionId;
  variantIndex?: number;
  customPoses?: TipoModeloBase[];
  modelOverrides?: Partial<Record<TipoModeloBase, string>>;
}

export interface GenerateCatalogPipelineResult {
  photos: GeneratedCatalogPhoto[];
  warnings: string[];
}

/**
 * Genera una foto Macro / Close-up en alta definición enfocada en el detalle
 * textil, costura y textura de la prenda, y la sube a Cloudinary.
 */
export async function generateMacroCloseUp(garmentImageUrl: string): Promise<string> {
  const response = await fetch(garmentImageUrl);
  if (!response.ok) {
    throw new Error(`Error al descargar imagen para macro: ${response.statusText}`);
  }

  const inputBuffer = Buffer.from(await response.arrayBuffer());
  const meta = await sharp(inputBuffer).metadata();

  const width = meta.width || 800;
  const height = meta.height || 1000;

  // Enfoque en la zona del pecho / tejido central (~52% del ancho y alto)
  const cropW = Math.round(width * 0.52);
  const cropH = Math.round(height * 0.52);
  const left = Math.round((width - cropW) / 2);
  const top = Math.round(height * 0.22);

  const croppedBuffer = await sharp(inputBuffer)
    .extract({
      left: Math.max(0, left),
      top: Math.max(0, top),
      width: Math.min(width - left, cropW),
      height: Math.min(height - top, cropH),
    })
    .resize(1000, 1000, { fit: "cover" })
    .sharpen({ sigma: 1.2, m1: 1.5, m2: 0.7 })
    .jpeg({ quality: 92 })
    .toBuffer();

  const base64DataUri = `data:image/jpeg;base64,${croppedBuffer.toString("base64")}`;
  const uploadResult = await uploadVariantImageToCloudinary(base64DataUri);

  return uploadResult.secureUrl;
}

/**
 * Composición inteligente de estudio (Smart Studio Composite)
 * Fallback de último recurso para garantizar que la solicitud no falle con 500.
 */
export async function generateSmartStudioComposite(
  baseModelUrl: string,
  garmentImageUrl: string
): Promise<string> {
  try {
    const [baseRes, garmentRes] = await Promise.all([
      fetch(baseModelUrl),
      fetch(garmentImageUrl),
    ]);

    if (!baseRes.ok || !garmentRes.ok) {
      const uploaded = await uploadVariantImageToCloudinary(garmentImageUrl);
      return uploaded.secureUrl;
    }

    const baseBuffer = Buffer.from(await baseRes.arrayBuffer());
    const garmentBuffer = Buffer.from(await garmentRes.arrayBuffer());

    const baseResized = await sharp(baseBuffer)
      .resize(800, 1066, { fit: "cover" })
      .toBuffer();

    const garmentResized = await sharp(garmentBuffer)
      .resize(520, 520, { fit: "inside" })
      .png()
      .toBuffer();

    const composed = await sharp(baseResized)
      .composite([
        {
          input: garmentResized,
          top: 360,
          left: 140,
          blend: "over",
        },
      ])
      .jpeg({ quality: 90 })
      .toBuffer();

    const dataUri = `data:image/jpeg;base64,${composed.toString("base64")}`;
    const uploaded = await uploadVariantImageToCloudinary(dataUri);
    return uploaded.secureUrl;
  } catch (error) {
    console.error("Error en composición Smart Studio:", error);
    const uploaded = await uploadVariantImageToCloudinary(garmentImageUrl);
    return uploaded.secureUrl;
  }
}

/**
 * Ejecuta tareas con concurrencia limitada preservando el orden original.
 */
async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  const runners = Array.from(
    { length: Math.min(concurrency, items.length) },
    async () => {
      while (nextIndex < items.length) {
        const currentIndex = nextIndex++;
        results[currentIndex] = await worker(items[currentIndex], currentIndex);
      }
    }
  );

  await Promise.all(runners);
  return results;
}

/**
 * Pipeline principal de generación de fotos de variantes (100% OpenRouter + Macro HD local)
 */
export async function generateVariantCatalogPipeline(
  params: GenerateCatalogRequest,
  activeModelsMap: Record<TipoModeloBase, string>
): Promise<GenerateCatalogPipelineResult> {
  const {
    garmentImageUrl,
    templateId,
    variantIndex = 0,
    customPoses,
    modelOverrides = {},
  } = params;

  const targetPoses = resolvePosesForTemplate(
    templateId,
    variantIndex,
    customPoses
  );

  const warningsSet = new Set<string>();
  let openRouterUnavailableReason: string | null = null;

  // Pre-cargar y normalizar la imagen de la prenda una sola vez para todas las poses
  let garmentDataUri: string | null = null;
  const needsOpenRouter = targetPoses.some((pose) => pose !== "CLOSE_UP");

  if (needsOpenRouter) {
    if (!process.env.OPENROUTER_API_KEY?.trim()) {
      openRouterUnavailableReason =
        "OPENROUTER_API_KEY no está configurado; se usó el respaldo de estudio.";
      warningsSet.add(openRouterUnavailableReason);
    } else {
      try {
        garmentDataUri = await fetchImageAsDataUri(garmentImageUrl);
      } catch (err) {
        console.warn("No se pudo preparar la imagen de prenda para OpenRouter:", err);
      }
    }
  }

  // Concurrencia de 2 para respetar maxDuration=60s sin saturar rate limits
  const photos = await mapWithConcurrency(targetPoses, 2, async (pose) => {
    const info = INFO_TIPOS_MODELO[pose];
    const poseName = info?.nombre || pose;
    const icono = info?.icono || "📸";

    // 1. Caso Close-up: recorte macro real sobre la tela original (máxima fidelidad y costo $0)
    if (pose === "CLOSE_UP") {
      try {
        const macroUrl = await generateMacroCloseUp(garmentImageUrl);
        return {
          pose,
          nombrePose: poseName,
          url: macroUrl,
          icono,
          generadoPor: "MACRO_ZOOM" as const,
        };
      } catch (err) {
        console.warn("Fallo macro close-up, continuando con OpenRouter/fallback:", err);
      }
    }

    // 2. Modelo base para esta pose
    const baseModelUrl =
      modelOverrides[pose] ||
      activeModelsMap[pose] ||
      info?.defaultImageUrl ||
      garmentImageUrl;

    // 3. Motor principal: OpenRouter (Gemini Image)
    if (garmentDataUri && !openRouterUnavailableReason) {
      try {
        let baseModelDataUri: string | null = null;
        if (isHumanModelPose(pose) && baseModelUrl && baseModelUrl !== garmentImageUrl) {
          try {
            baseModelDataUri = await fetchImageAsDataUri(baseModelUrl);
          } catch (err) {
            console.warn(
              `No se pudo descargar modelo base para ${pose}, OpenRouter generará sin referencia:`,
              err
            );
          }
        }

        const aiResult = await generateCatalogPhotoWithOpenRouter({
          pose,
          garmentImageDataUri: garmentDataUri,
          baseModelImageDataUri: baseModelDataUri,
        });

        return {
          pose,
          nombrePose: poseName,
          url: aiResult.url,
          icono,
          generadoPor: "OPENROUTER_AI" as const,
          modeloUsado: aiResult.modelUsed,
        };
      } catch (err) {
        if (err instanceof OpenRouterImageError) {
          if (
            err.code === "INSUFFICIENT_CREDITS" ||
            err.code === "MISSING_API_KEY"
          ) {
            openRouterUnavailableReason = err.message;
            warningsSet.add(err.message);
          } else if (err.code === "RATE_LIMITED") {
            warningsSet.add(err.message);
          } else if (err.code === "SAFETY_BLOCKED") {
            warningsSet.add(
              `OpenRouter bloqueó la pose "${poseName}" por políticas de seguridad; se aplicó respaldo.`
            );
          } else {
            warningsSet.add(
              `OpenRouter no pudo generar "${poseName}"; se aplicó respaldo automático.`
            );
          }
        } else {
          warningsSet.add(
            `Error temporal en OpenRouter para "${poseName}"; se aplicó respaldo automático.`
          );
        }
      }
    }

    // 4. Respaldo final garantizado: Smart Studio Composite
    const studioUrl = await generateSmartStudioComposite(
      baseModelUrl,
      garmentImageUrl
    );

    return {
      pose,
      nombrePose: poseName,
      url: studioUrl,
      icono,
      generadoPor: "STUDIO_SMART" as const,
    };
  });

  return {
    photos,
    warnings: Array.from(warningsSet),
  };
}
