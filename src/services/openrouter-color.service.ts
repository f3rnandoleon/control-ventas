import { COLOR_OPTIONS } from "@/constants/variant-options";

export interface DetectedColors {
  colorPrincipal: string;
  colorSecundario?: string;
  descripcion?: string;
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
    "X-Title": "Control Ventas Variant AI",
  };
}

function parseJsonFromModelText(rawText: string): {
  colorPrincipal?: string | null;
  colorSecundario?: string | null;
  descripcion?: string | null;
} {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  return JSON.parse(cleaned) as {
    colorPrincipal?: string | null;
    colorSecundario?: string | null;
    descripcion?: string | null;
  };
}

/**
 * Llama a OpenRouter (modelos Gemini Flash Vision) en una sola llamada económica
 * para detectar colores oficiales y redactar una descripción web/SEO de la variante.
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

  const prompt = `Eres un experto clasificador textil y redactor SEO de e-commerce para una tienda de ropa.
Analiza la prenda principal en la fotografía proporcionada (si es un collage 2x2 de la misma prenda, evalúala en conjunto) y completa estos 3 campos:

1. "colorPrincipal": El color dominante de la prenda, escogiendo OBLIGATORIAMENTE la opción más exacta de esta lista oficial de colores:
[${AVAILABLE_COLOR_NAMES.join(", ")}]

2. "colorSecundario": Si la prenda tiene un segundo color relevante (estampados, rayas, cuello, mangas de otro color, bordados, franjas, detalles), indícalo escogiendo de la misma lista oficial. Si la prenda es monocromática o de un solo color sólido, coloca null.

3. "descripcion": Redacta una descripción comercial detallada y natural en español, optimizada para web y SEO (entre 3 y 4 líneas en total + viñetas cortas), lista para pegar en la ficha del producto:
- Inicia con 1 párrafo breve (2 oraciones) que nombre el tipo de prenda visible, su tono/combinación de colores, estilo/corte aparente y ocasión de uso.
- Luego incluye 3 o 4 viñetas breves usando el símbolo "•" al inicio de cada línea (por ejemplo: "• Diseño: ...", "• Corte y ajuste: ...", "• Detalles visibles: ...", "• Estilo versátil: ...").
- REGLA ESTRICTA: Describe ÚNICAMENTE lo que se observa en la imagen. NO inventes porcentajes de fibra ni materiales no confirmables (ej. no digas "100% algodón"), NO inventes marca, país de origen, precio ni instrucciones de lavado.
- Usa saltos de línea "\\n" dentro del string JSON.

Responde ÚNICAMENTE un objeto JSON estricto con esta estructura:
{
  "colorPrincipal": "Nombre exacto de la lista",
  "colorSecundario": "Nombre exacto de la lista o null",
  "descripcion": "Texto SEO con viñetas"
}`;

  let lastError: Error | null = null;

  for (const model of modelsToTry) {
    try {
      const res = await fetch(OPENROUTER_CHAT_COMPLETIONS_URL, {
        method: "POST",
        headers: getOpenRouterHeaders(apiKey),
        body: JSON.stringify({
          model,
          temperature: 0.3,
          max_tokens: 600,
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
        signal: AbortSignal.timeout(25000),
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
            "Saldo insuficiente en OpenRouter para analizar la prenda. Agrega créditos en https://openrouter.ai/settings/credits."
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
      const descripcion =
        typeof parsed.descripcion === "string" && parsed.descripcion.trim()
          ? parsed.descripcion.trim()
          : undefined;

      return {
        colorPrincipal,
        colorSecundario: colorSecundario || undefined,
        descripcion,
        confianza: "ALTA",
      };
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      console.warn(
        `[OpenRouter Analysis] Intento con modelo ${model} falló:`,
        lastError.message
      );
      if (/Saldo insuficiente en OpenRouter/i.test(lastError.message)) {
        throw lastError;
      }
    }
  }

  throw (
    lastError ||
    new Error("No se pudo analizar la prenda con OpenRouter")
  );
}
