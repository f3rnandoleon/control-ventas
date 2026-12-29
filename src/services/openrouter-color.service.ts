import { COLOR_OPTIONS } from "@/constants/variant-options";

export interface DetectedColors {
  colorPrincipal: string;
  colorSecundario?: string;
  confianza?: string;
}

const OPENROUTER_CHAT_COMPLETIONS_URL =
  "https://openrouter.ai/api/v1/chat/completions";

const DEFAULT_OPENROUTER_CHAT_MODELS = [
  "google/gemini-3.5-flash-lite",
  "google/gemini-3.1-flash-lite",
  "google/gemini-2.5-flash-lite",
] as const;

const AVAILABLE_COLOR_NAMES = COLOR_OPTIONS.map((c) => c.value);

/**
 * Normaliza y empareja el color detectado por la IA con una de las 91 opciones oficiales
 */
export function matchAllowedColor(
  rawColorName?: string | null
): string | undefined {
  if (!rawColorName) return undefined;
  const target = rawColorName.trim().toLowerCase();

  // 1. Coincidencia exacta
  const exact = AVAILABLE_COLOR_NAMES.find(
    (name) => name.toLowerCase() === target
  );
  if (exact) return exact;

  // 2. Coincidencia por partes compuestas separadas por '/' (ej. "Jeans" en "Denim / Jeans")
  const slashMatch = AVAILABLE_COLOR_NAMES.find((name) => {
    if (name.includes("/")) {
      const parts = name.split("/").map((p) => p.trim().toLowerCase());
      return parts.includes(target);
    }
    return false;
  });
  if (slashMatch) return slashMatch;

  // 3. Coincidencia de inclusión (substring)
  const includesMatch = AVAILABLE_COLOR_NAMES.find((name) => {
    const lower = name.toLowerCase();
    return lower.includes(target) || target.includes(lower);
  });
  if (includesMatch) return includesMatch;

  // 4. Si no hubo coincidencia, devolver el valor original formateado
  return rawColorName.trim();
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
    "X-Title": "Control Ventas Color AI",
  };
}

function parseJsonFromModelText(rawText: string): {
  colorPrincipal?: string | null;
  colorSecundario?: string | null;
} {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  return JSON.parse(cleaned) as {
    colorPrincipal?: string | null;
    colorSecundario?: string | null;
  };
}

/**
 * Llama a OpenRouter (modelos Gemini Flash Vision) para identificar colores de la prenda
 */
export async function detectColorsWithOpenRouter(
  imageSource: string | Buffer,
  mimeType: string = "image/jpeg"
): Promise<DetectedColors> {
  const apiKey = process.env.OPENROUTER_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      "OPENROUTER_API_KEY no está configurado en variables de entorno"
    );
  }

  const configuredModel = process.env.OPENROUTER_CHAT_MODEL?.trim();
  const modelsToTry = [
    ...new Set(
      configuredModel
        ? [configuredModel, ...DEFAULT_OPENROUTER_CHAT_MODELS]
        : [...DEFAULT_OPENROUTER_CHAT_MODELS]
    ),
  ];

  let imageDataUri: string;

  if (typeof imageSource === "string") {
    if (imageSource.startsWith("data:")) {
      imageDataUri = imageSource;
    } else if (
      imageSource.startsWith("http://") ||
      imageSource.startsWith("https://")
    ) {
      const response = await fetch(imageSource, {
        signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) {
        throw new Error(
          `No se pudo descargar la imagen para análisis: ${response.statusText}`
        );
      }
      const detectedMime =
        response.headers.get("content-type")?.split(";")[0]?.trim() || mimeType;
      const arrayBuffer = await response.arrayBuffer();
      const base64Data = Buffer.from(arrayBuffer).toString("base64");
      imageDataUri = `data:${detectedMime};base64,${base64Data}`;
    } else {
      imageDataUri = `data:${mimeType};base64,${imageSource}`;
    }
  } else {
    imageDataUri = `data:${mimeType};base64,${imageSource.toString("base64")}`;
  }

  const prompt = `Eres un experto clasificador de colores para una tienda de ropa y textiles de moda.
Analiza la prenda principal en la fotografía proporcionada y selecciona:
1. "colorPrincipal": El color dominante de la prenda, escogiendo OBLIGATORIAMENTE la opción más exacta de esta lista oficial de colores:
[${AVAILABLE_COLOR_NAMES.join(", ")}]

2. "colorSecundario": Si la prenda tiene un segundo color relevante (estampados, rayas, cuello, mangas de otro color, bordados, detalles), indícalo escogiendo de la misma lista oficial. Si la prenda es monocromática o de un solo color sólido, coloca null.

Responde ÚNICAMENTE un objeto JSON estricto con esta estructura:
{
  "colorPrincipal": "Nombre exacto de la lista",
  "colorSecundario": "Nombre exacto de la lista o null"
}`;

  let lastError: Error | null = null;

  for (const model of modelsToTry) {
    try {
      const res = await fetch(OPENROUTER_CHAT_COMPLETIONS_URL, {
        method: "POST",
        headers: getOpenRouterHeaders(apiKey),
        body: JSON.stringify({
          model,
          temperature: 0.2,
          response_format: { type: "json_object" },
          messages: [
            {
              role: "user",
              content: [
                { type: "text", text: prompt },
                { type: "image_url", image_url: { url: imageDataUri } },
              ],
            },
          ],
        }),
        signal: AbortSignal.timeout(20000),
      });

      const data = (await res.json()) as {
        error?: { message?: string };
        choices?: Array<{
          message?: {
            content?: string | Array<{ type?: string; text?: string }>;
          };
        }>;
      };

      if (!res.ok) {
        const message = data?.error?.message || `Error HTTP ${res.status}`;
        if (res.status === 402 || /credits|balance/i.test(message)) {
          throw new Error(
            "Saldo insuficiente en OpenRouter para detectar colores. Agrega créditos en https://openrouter.ai/settings/credits."
          );
        }
        throw new Error(message);
      }

      const rawContent = data?.choices?.[0]?.message?.content;
      const rawText =
        typeof rawContent === "string"
          ? rawContent
          : Array.isArray(rawContent)
            ? rawContent.map((part) => part.text || "").join("")
            : "";

      if (!rawText) {
        throw new Error("OpenRouter no devolvió contenido de texto");
      }

      const parsed = parseJsonFromModelText(rawText);

      const colorPrincipal = matchAllowedColor(parsed.colorPrincipal) || "Negro";
      const colorSecundario = matchAllowedColor(parsed.colorSecundario);

      return {
        colorPrincipal,
        colorSecundario: colorSecundario || undefined,
        confianza: "ALTA",
      };
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      console.warn(`[OpenRouter Color] Intento con modelo ${model} falló:`, lastError.message);
      if (/Saldo insuficiente en OpenRouter/i.test(lastError.message)) {
        throw lastError;
      }
    }
  }

  throw (
    lastError ||
    new Error("No se pudo detectar el color de la prenda con OpenRouter")
  );
}
