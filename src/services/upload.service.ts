async function getApiErrorMessage(response: Response, fallback: string) {
  try {
    const data = await response.json();

    if (Array.isArray(data?.errors) && data.errors.length > 0) {
      return data.errors.map((error: { message: string }) => error.message).join(", ");
    }

    return data?.message || fallback;
  } catch {
    return fallback;
  }
}

export async function uploadVarianteImage(file: File) {
  const formData = new FormData();
  formData.append("file", file);

  const response = await fetch("/api/uploads/variantes", {
    method: "POST",
    body: formData,
  });

  if (!response.ok) {
    throw new Error(
      await getApiErrorMessage(response, "Error al subir la imagen")
    );
  }

  const data = (await response.json()) as { url: string };
  return data.url;
}

export async function uploadVarianteImages(files: File[]) {
  return Promise.all(files.map((file) => uploadVarianteImage(file)));
}

export interface Split2x2Response {
  urls: string[];
  originalWidth: number;
  originalHeight: number;
  quadrantWidth: number;
  quadrantHeight: number;
  trimPercent: number;
}

export async function uploadAndSplitVariante2x2(
  file: File,
  options?: { trimPercent?: number; order?: number[] }
): Promise<Split2x2Response> {
  const formData = new FormData();
  formData.append("file", file);
  if (typeof options?.trimPercent === "number") {
    formData.append("trimPercent", String(options.trimPercent));
  }
  if (Array.isArray(options?.order) && options.order.length > 0) {
    formData.append("order", JSON.stringify(options.order));
  }

  const response = await fetch("/api/uploads/variantes/split-2x2", {
    method: "POST",
    body: formData,
  });

  if (!response.ok) {
    throw new Error(
      await getApiErrorMessage(response, "Error al dividir y subir el collage 2×2")
    );
  }

  return (await response.json()) as Split2x2Response;
}
