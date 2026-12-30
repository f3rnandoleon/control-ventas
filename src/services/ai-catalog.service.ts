export interface DetectColorsResponse {
  colorPrincipal: string;
  colorSecundario?: string;
  descripcion?: string;
  confianza?: string;
}

export async function detectVariantColors(
  imageInput: string | File
): Promise<DetectColorsResponse> {
  let response: Response;

  if (imageInput instanceof File) {
    const formData = new FormData();
    formData.append("file", imageInput);
    response = await fetch("/api/ai/detect-variant-colors", {
      method: "POST",
      body: formData,
    });
  } else {
    response = await fetch("/api/ai/detect-variant-colors", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ imageUrl: imageInput }),
    });
  }

  const data = await response.json();
  if (!response.ok) {
    throw new Error(data?.message || "Error al analizar la prenda con IA");
  }

  return data as DetectColorsResponse;
}
