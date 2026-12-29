import sharp from "sharp";
import { TipoModeloBase } from "@/models/modeloBase";
import { uploadVariantImageToCloudinary } from "@/libs/cloudinary";

export type OpenRouterImageErrorCode =
  | "MISSING_API_KEY"
  | "INSUFFICIENT_CREDITS"
  | "RATE_LIMITED"
  | "SAFETY_BLOCKED"
  | "MODEL_ERROR";

export class OpenRouterImageError extends Error {
  readonly code: OpenRouterImageErrorCode;

  constructor(code: OpenRouterImageErrorCode, message: string) {
    super(message);
    this.name = "OpenRouterImageError";
    this.code = code;
  }
}

export interface OpenRouterGeneratedImageResult {
  url: string;
  modelUsed: string;
}

const OPENROUTER_CHAT_COMPLETIONS_URL =
  "https://openrouter.ai/api/v1/chat/completions";

const DEFAULT_OPENROUTER_IMAGE_MODELS = [
  "google/gemini-3.1-flash-lite-image",
  "google/gemini-3.1-flash-image",
  "google/gemini-2.5-flash-image",
] as const;

const HUMAN_MODEL_POSES = new Set<TipoModeloBase>([
  "VARON",
  "MUJER",
  "MUJER_POLLERA",
  "NINO",
  "VARON_ESPALDA",
  "MUJER_ESPALDA",
]);

export function isHumanModelPose(pose: TipoModeloBase): boolean {
  return HUMAN_MODEL_POSES.has(pose);
}

export function getConfiguredOpenRouterImageModels(): string[] {
  const configured = process.env.OPENROUTER_IMAGE_MODEL?.trim();
  const candidates = configured
    ? [configured, ...DEFAULT_OPENROUTER_IMAGE_MODELS]
    : [...DEFAULT_OPENROUTER_IMAGE_MODELS];

  return [...new Set(candidates.filter(Boolean))];
}

function getOpenRouterHeaders(apiKey: string): Record<string, string> {
  const referer =
    process.env.NEXT_PUBLIC_APP_URL?.trim() ||
    process.env.NEXTAUTH_URL?.trim() ||
    "http://localhost:3000";

  return {
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json",
    "HTTP-Referer": referer,
    "X-Title": "Control Ventas Catalog AI",
  };
}

/**
 * Descarga (o decodifica) una imagen y la normaliza a JPEG <= 1280px
 * devolviendo un Data URI listo para OpenRouter.
 */
export async function fetchImageAsDataUri(imageSource: string): Promise<string> {
  let rawBuffer: Buffer;

  if (imageSource.startsWith("data:")) {
    const commaIdx = imageSource.indexOf(",");
    const base64 = commaIdx !== -1 ? imageSource.slice(commaIdx + 1) : imageSource;
    rawBuffer = Buffer.from(base64, "base64");
  } else {
    const response = await fetch(imageSource, {
      signal: AbortSignal.timeout(15000),
    });

    if (!response.ok) {
      throw new Error(
        `No se pudo descargar la imagen fuente (${response.status} ${response.statusText})`
      );
    }

    rawBuffer = Buffer.from(await response.arrayBuffer());
  }

  const normalizedBuffer = await sharp(rawBuffer)
    .rotate()
    .resize(1280, 1280, { fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 88 })
    .toBuffer();

  return `data:image/jpeg;base64,${normalizedBuffer.toString("base64")}`;
}

function buildPosePrompt(pose: TipoModeloBase, hasBaseModelImage: boolean): string {
  const strictGarmentRules = [
    "CRITICAL GARMENT FIDELITY RULES:",
    "- Reproduce the EXACT garment shown in Image 1: preserve its exact color shade, fabric texture, weave, prints, graphics, logos, embroidery, seams, collar, sleeves, zippers, buttons, and silhouette without altering or inventing details.",
    "- Professional commercial e-commerce fashion studio photography, soft diffused studio lighting, sharp textile focus, clean neutral light-gray or off-white seamless studio backdrop.",
    "- Natural fabric drape, realistic wrinkles and shadows, 3:4 vertical catalog framing.",
    "- Do NOT add any text, watermarks, price tags, borders, or extra logos.",
  ].join("\n");

  const referenceNote = hasBaseModelImage
    ? "Use Image 2 strictly as the reference for the model's appearance, build, and studio framing, dressing them naturally in the exact garment from Image 1."
    : "Generate a realistic commercial catalog fashion model wearing the exact garment from Image 1.";

  switch (pose) {
    case "VARON":
      return `Create a high-end front-facing e-commerce catalog photograph of a male fashion model wearing the exact garment from Image 1.
${referenceNote}
Pose: Standing relaxed facing the camera, upper/three-quarter body catalog framing, paired with neutral minimalist trousers/jeans that do not distract from the garment.
${strictGarmentRules}`;

    case "MUJER":
      return `Create a high-end front-facing e-commerce catalog photograph of a female fashion model wearing the exact garment from Image 1.
${referenceNote}
Pose: Standing naturally facing the camera, upper/three-quarter body catalog framing, paired with clean neutral minimalist bottoms that complement the garment.
${strictGarmentRules}`;

    case "MUJER_POLLERA":
      return `Create a respectful, high-end front-facing Bolivian fashion catalog photograph of a traditional Bolivian woman wearing a pollera (chola boliviana style) styled naturally with the exact upper garment from Image 1.
${referenceNote}
Pose: Standing gracefully facing the camera in a bright modern fashion studio, combining the exact garment from Image 1 seamlessly with traditional pollera attire.
${strictGarmentRules}`;

    case "NINO":
      return `Create a wholesome, cheerful, professional children's clothing e-commerce catalog photograph of a kid model wearing the exact garment from Image 1.
${referenceNote}
Pose: Standing happily facing the camera in a bright, clean studio, dressed fully and modestly with neutral pants/jeans and sneakers.
${strictGarmentRules}`;

    case "VARON_ESPALDA":
      return `Create a high-end back-view e-commerce catalog photograph of a male fashion model seen from behind, wearing the exact garment from Image 1 so the back design, fit, collar, and fabric are clearly displayed.
${referenceNote}
Pose: Standing straight turned away from the camera (back view), neutral studio backdrop, natural lighting.
${strictGarmentRules}`;

    case "MUJER_ESPALDA":
      return `Create a high-end back-view e-commerce catalog photograph of a female fashion model seen from behind, wearing the exact garment from Image 1 so the back design, fit, and fabric are clearly displayed (hair neatly styled/pinned so it does not cover the back of the garment).
${referenceNote}
Pose: Standing straight turned away from the camera (back view), neutral studio backdrop, natural lighting.
${strictGarmentRules}`;

    case "COLGADOR":
      return `Create a clean minimalist e-commerce studio product photograph of the exact garment from Image 1 hanging naturally on a sleek matte natural-wood clothes hanger.
Composition: Centered straight-on shot against a smooth, soft light-gray/off-white studio wall with gentle realistic drop shadow behind the garment, no human model, no distracting props.
${strictGarmentRules}`;

    case "MANIQUI_INVISIBLE":
      return `Create a professional 3D ghost-mannequin (invisible mannequin) e-commerce product photograph of the exact garment from Image 1.
Composition: The garment appears cleanly shaped with natural 3D body volume, visible inner collar lining where appropriate, centered on a pure white/soft off-white seamless studio background with subtle grounded studio lighting and zero visible mannequin or person.
${strictGarmentRules}`;

    case "PRODUCTO_ESPALDA":
      return `Create a clean e-commerce studio product photograph showing the BACK view of the exact garment from Image 1 laid flat or on an invisible mannequin.
Composition: Centered straight-on rear view of the garment on a smooth neutral off-white studio background, maintaining exact fabric texture, stitching, and color consistency with Image 1.
${strictGarmentRules}`;

    case "CLOSE_UP":
    default:
      return `Create a high-definition macro studio close-up photograph focused on the fabric texture, weave, stitching, and surface detail of the exact garment from Image 1.
${strictGarmentRules}`;
  }
}

interface OpenRouterImageItem {
  type?: string;
  url?: string;
  image_url?: { url?: string };
}

interface OpenRouterContentPart {
  type?: string;
  text?: string;
  image_url?: { url?: string };
  url?: string;
}

interface OpenRouterChatResponse {
  error?: {
    code?: number | string;
    message?: string;
  };
  choices?: Array<{
    finish_reason?: string;
    message?: {
      content?: string | OpenRouterContentPart[] | null;
      images?: Array<OpenRouterImageItem | string>;
    };
  }>;
}

function extractImageSourceFromMessage(
  message?: NonNullable<OpenRouterChatResponse["choices"]>[number]["message"]
): string | null {
  if (!message) return null;

  if (Array.isArray(message.images)) {
    for (const item of message.images) {
      if (typeof item === "string" && item.trim()) {
        return item.trim();
      }
      if (item && typeof item === "object") {
        const candidateUrl = item.image_url?.url || item.url;
        if (candidateUrl && candidateUrl.trim()) {
          return candidateUrl.trim();
        }
      }
    }
  }

  if (Array.isArray(message.content)) {
    for (const part of message.content) {
      const candidateUrl = part.image_url?.url || part.url;
      if (candidateUrl && candidateUrl.trim()) {
        return candidateUrl.trim();
      }
    }
  }

  return null;
}

async function optimizeAndUploadGeneratedImage(
  imageSource: string
): Promise<string> {
  let rawBuffer: Buffer;

  if (imageSource.startsWith("data:")) {
    const commaIdx = imageSource.indexOf(",");
    const base64 = commaIdx !== -1 ? imageSource.slice(commaIdx + 1) : imageSource;
    rawBuffer = Buffer.from(base64, "base64");
  } else {
    const res = await fetch(imageSource, {
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) {
      throw new Error(
        `No se pudo descargar la imagen generada (${res.status} ${res.statusText})`
      );
    }
    rawBuffer = Buffer.from(await res.arrayBuffer());
  }

  const optimizedBuffer = await sharp(rawBuffer)
    .jpeg({ quality: 92 })
    .toBuffer();

  const dataUri = `data:image/jpeg;base64,${optimizedBuffer.toString("base64")}`;
  const uploaded = await uploadVariantImageToCloudinary(dataUri);
  return uploaded.secureUrl;
}

/**
 * Genera una foto comercial de catálogo para una pose usando OpenRouter
 * (modelos de imagen Gemini) y sube el resultado optimizado a Cloudinary.
 */
export async function generateCatalogPhotoWithOpenRouter(params: {
  pose: TipoModeloBase;
  garmentImageDataUri: string;
  baseModelImageDataUri?: string | null;
}): Promise<OpenRouterGeneratedImageResult> {
  const apiKey = process.env.OPENROUTER_API_KEY?.trim();
  if (!apiKey) {
    throw new OpenRouterImageError(
      "MISSING_API_KEY",
      "OPENROUTER_API_KEY no está configurado en las variables de entorno."
    );
  }

  const { pose, garmentImageDataUri, baseModelImageDataUri } = params;
  const includeBaseModel =
    isHumanModelPose(pose) && Boolean(baseModelImageDataUri);
  const prompt = buildPosePrompt(pose, includeBaseModel);

  const userContent: Array<
    | { type: "text"; text: string }
    | { type: "image_url"; image_url: { url: string } }
  > = [
    { type: "text", text: prompt },
    {
      type: "image_url",
      image_url: { url: garmentImageDataUri },
    },
  ];

  if (includeBaseModel && baseModelImageDataUri) {
    userContent.push({
      type: "image_url",
      image_url: { url: baseModelImageDataUri },
    });
  }

  const modelsToTry = getConfiguredOpenRouterImageModels();
  let sawInsufficientCredits = false;
  let sawRateLimit = false;
  let sawSafetyBlock = false;
  let lastErrorMessage = "No se pudo generar la imagen con OpenRouter.";

  for (const model of modelsToTry) {
    try {
      const res = await fetch(OPENROUTER_CHAT_COMPLETIONS_URL, {
        method: "POST",
        headers: getOpenRouterHeaders(apiKey),
        body: JSON.stringify({
          model,
          modalities: ["image", "text"],
          image_config: {
            aspect_ratio: "3:4",
          },
          messages: [
            {
              role: "user",
              content: userContent,
            },
          ],
        }),
        signal: AbortSignal.timeout(40000),
      });

      const data = (await res.json()) as OpenRouterChatResponse;

      if (!res.ok) {
        const message = data?.error?.message || `Error HTTP ${res.status}`;
        lastErrorMessage = `${model}: ${message}`;
        console.warn(`[OpenRouter Image] ${model} falló (${res.status}):`, message);

        if (res.status === 402 || /credits|balance|payment/i.test(message)) {
          sawInsufficientCredits = true;
          break; // Saldo insuficiente aplica a toda la cuenta, no tiene sentido reintentar otros modelos
        }

        if (res.status === 429 || /rate limit|quota/i.test(message)) {
          sawRateLimit = true;
        }

        if (/safety|policy|moderation|prohibited/i.test(message)) {
          sawSafetyBlock = true;
        }

        continue;
      }

      const choice = data?.choices?.[0];
      if (
        choice?.finish_reason &&
        /content_filter|safety|prohibited/i.test(choice.finish_reason)
      ) {
        sawSafetyBlock = true;
        lastErrorMessage = `${model}: respuesta bloqueada (${choice.finish_reason})`;
        console.warn(`[OpenRouter Image] ${lastErrorMessage}`);
        continue;
      }

      const generatedSource = extractImageSourceFromMessage(choice?.message);
      if (!generatedSource) {
        const textHint =
          typeof choice?.message?.content === "string"
            ? choice.message.content.slice(0, 160)
            : "";
        lastErrorMessage = `${model}: OpenRouter no devolvió datos de imagen${
          textHint ? ` (${textHint})` : ""
        }`;
        console.warn(`[OpenRouter Image] ${lastErrorMessage}`);
        continue;
      }

      const uploadedUrl = await optimizeAndUploadGeneratedImage(generatedSource);

      return {
        url: uploadedUrl,
        modelUsed: model,
      };
    } catch (err) {
      lastErrorMessage =
        err instanceof Error ? `${model}: ${err.message}` : String(err);
      console.warn(`[OpenRouter Image] Excepción en ${model}:`, lastErrorMessage);
    }
  }

  if (sawInsufficientCredits) {
    throw new OpenRouterImageError(
      "INSUFFICIENT_CREDITS",
      "OpenRouter requiere al menos $1.00 USD de saldo en tu cuenta para generar imágenes (HTTP 402). Agrega créditos en https://openrouter.ai/settings/credits."
    );
  }

  if (sawRateLimit) {
    throw new OpenRouterImageError(
      "RATE_LIMITED",
      "OpenRouter devolvió límite de tasa temporal (HTTP 429). Intenta nuevamente en unos segundos."
    );
  }

  if (sawSafetyBlock) {
    throw new OpenRouterImageError(
      "SAFETY_BLOCKED",
      `El modelo bloqueó esta pose por políticas de seguridad (${lastErrorMessage}).`
    );
  }

  throw new OpenRouterImageError("MODEL_ERROR", lastErrorMessage);
}
