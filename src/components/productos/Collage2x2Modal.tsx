/* eslint-disable @next/next/no-img-element */
"use client";

import { ChangeEvent, useEffect, useState } from "react";
import { toast } from "sonner";
import { uploadAndSplitVariante2x2 } from "@/services/upload.service";

interface Collage2x2ModalProps {
  isOpen: boolean;
  onClose: () => void;
  onUploaded: (urls: string[], analyzeWithAI: boolean) => void;
}

const QUADRANT_LABELS = [
  "Arriba Izq.",
  "Arriba Der.",
  "Abajo Izq.",
  "Abajo Der.",
] as const;

const MAX_COLLAGE_SIZE_BYTES = 15 * 1024 * 1024;

interface LoadedImageInfo {
  element: HTMLImageElement;
  naturalWidth: number;
  naturalHeight: number;
}

interface PreviewCut {
  index: number;
  dataUrl: string;
}

function formatRatio(width: number, height: number): string {
  if (!width || !height) return "-";
  const ratio = width / height;
  if (Math.abs(ratio - 0.75) < 0.04) return "3:4";
  if (Math.abs(ratio - 1) < 0.04) return "1:1";
  if (Math.abs(ratio - 0.8) < 0.04) return "4:5";
  if (Math.abs(ratio - 0.5625) < 0.04) return "9:16";
  if (Math.abs(ratio - 1.3333) < 0.04) return "4:3";
  return `${ratio.toFixed(2)}:1`;
}

export default function Collage2x2Modal({
  isOpen,
  onClose,
  onUploaded,
}: Collage2x2ModalProps) {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [loadedImage, setLoadedImage] = useState<LoadedImageInfo | null>(null);
  const [trimPercent, setTrimPercent] = useState<number>(0);
  const [order, setOrder] = useState<number[]>([0, 1, 2, 3]);
  const [enabledSet, setEnabledSet] = useState<Set<number>>(
    new Set([0, 1, 2, 3])
  );
  const [previewCuts, setPreviewCuts] = useState<PreviewCut[]>([]);
  const [analyzeWithAI, setAnalyzeWithAI] = useState<boolean>(true);
  const [uploading, setUploading] = useState<boolean>(false);

  useEffect(() => {
    if (!loadedImage) {
      setPreviewCuts([]);
      return;
    }

    const { element, naturalWidth, naturalHeight } = loadedImage;
    const halfW = Math.floor(naturalWidth / 2);
    const halfH = Math.floor(naturalHeight / 2);
    const trimX = Math.floor(halfW * (trimPercent / 100));
    const trimY = Math.floor(halfH * (trimPercent / 100));
    const srcW = Math.max(1, halfW - trimX * 2);
    const srcH = Math.max(1, halfH - trimY * 2);

    const sources = [
      { x: 0, y: 0 },
      { x: naturalWidth - halfW, y: 0 },
      { x: 0, y: naturalHeight - halfH },
      { x: naturalWidth - halfW, y: naturalHeight - halfH },
    ];

    // Vista previa liviana en canvas para respuesta instantánea al mover el slider
    const maxPreviewW = 420;
    const scale = Math.min(1, maxPreviewW / srcW);
    const outW = Math.max(1, Math.round(srcW * scale));
    const outH = Math.max(1, Math.round(srcH * scale));

    const canvas = document.createElement("canvas");
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext("2d");

    if (!ctx) {
      setPreviewCuts([]);
      return;
    }

    const cuts: PreviewCut[] = sources.map((src, idx) => {
      ctx.clearRect(0, 0, outW, outH);
      ctx.drawImage(
        element,
        src.x + trimX,
        src.y + trimY,
        srcW,
        srcH,
        0,
        0,
        outW,
        outH
      );
      return {
        index: idx,
        dataUrl: canvas.toDataURL("image/jpeg", 0.85),
      };
    });

    setPreviewCuts(cuts);
  }, [loadedImage, trimPercent]);

  if (!isOpen) return null;

  const resetState = () => {
    setSelectedFile(null);
    setLoadedImage(null);
    setTrimPercent(0);
    setOrder([0, 1, 2, 3]);
    setEnabledSet(new Set([0, 1, 2, 3]));
    setPreviewCuts([]);
  };

  const handleClose = () => {
    if (uploading) return;
    resetState();
    onClose();
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    if (!file.type.startsWith("image/")) {
      toast.error("Selecciona un archivo de imagen válido");
      return;
    }

    if (file.size > MAX_COLLAGE_SIZE_BYTES) {
      toast.error("El collage no puede superar los 15 MB");
      return;
    }

    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      if (img.naturalWidth < 200 || img.naturalHeight < 200) {
        URL.revokeObjectURL(objectUrl);
        toast.error(
          "La imagen es muy pequeña para dividirse en 4 (mínimo 200×200 px)."
        );
        return;
      }

      setSelectedFile(file);
      setLoadedImage({
        element: img,
        naturalWidth: img.naturalWidth,
        naturalHeight: img.naturalHeight,
      });
      setOrder([0, 1, 2, 3]);
      setEnabledSet(new Set([0, 1, 2, 3]));
      URL.revokeObjectURL(objectUrl);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      toast.error("No se pudo leer la imagen seleccionada");
    };
    img.src = objectUrl;
  };

  const toggleQuadrant = (qIndex: number) => {
    setEnabledSet((prev) => {
      const next = new Set(prev);
      if (next.has(qIndex)) {
        if (next.size <= 1) {
          toast.error("Debes mantener al menos 1 recorte seleccionado");
          return prev;
        }
        next.delete(qIndex);
      } else {
        next.add(qIndex);
      }
      return next;
    });
  };

  const setAsCover = (qIndex: number) => {
    setEnabledSet((prev) => {
      const next = new Set(prev);
      next.add(qIndex);
      return next;
    });
    setOrder((prev) => [qIndex, ...prev.filter((item) => item !== qIndex)]);
  };

  const moveQuadrant = (qIndex: number, direction: -1 | 1) => {
    setOrder((prev) => {
      const pos = prev.indexOf(qIndex);
      const nextPos = pos + direction;
      if (pos === -1 || nextPos < 0 || nextPos >= prev.length) return prev;
      const copy = [...prev];
      [copy[pos], copy[nextPos]] = [copy[nextPos], copy[pos]];
      return copy;
    });
  };

  const selectedOrder = order.filter((idx) => enabledSet.has(idx));

  const outputHalfW = loadedImage
    ? Math.floor(loadedImage.naturalWidth / 2)
    : 0;
  const outputHalfH = loadedImage
    ? Math.floor(loadedImage.naturalHeight / 2)
    : 0;
  const outputQuadW = loadedImage
    ? Math.max(1, outputHalfW - Math.floor(outputHalfW * (trimPercent / 100)) * 2)
    : 0;
  const outputQuadH = loadedImage
    ? Math.max(1, outputHalfH - Math.floor(outputHalfH * (trimPercent / 100)) * 2)
    : 0;
  const outputRatio = formatRatio(outputQuadW, outputQuadH);
  const isLowRes = loadedImage !== null && outputQuadW < 600;
  const isNot34 = loadedImage !== null && outputRatio !== "3:4";

  const handleConfirmUpload = async () => {
    if (!selectedFile || selectedOrder.length === 0) return;

    try {
      setUploading(true);
      toast.loading(
        `Dividiendo y subiendo ${selectedOrder.length} imágenes a Cloudinary...`,
        { id: "split-2x2" }
      );

      const res = await uploadAndSplitVariante2x2(selectedFile, {
        trimPercent,
        order: selectedOrder,
      });

      toast.success(
        `${res.urls.length} imágenes (${res.quadrantWidth}×${res.quadrantHeight} px) subidas correctamente`,
        { id: "split-2x2" }
      );

      const shouldAnalyze = analyzeWithAI;
      resetState();
      onUploaded(res.urls, shouldAnalyze);
      onClose();
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "No se pudo dividir el collage 2×2",
        { id: "split-2x2" }
      );
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-black/85 backdrop-blur-md animate-in fade-in duration-150">
      <div className="relative w-full max-w-4xl max-h-[92vh] flex flex-col rounded-3xl border border-white/10 bg-slate-900 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/10 px-6 py-4 bg-white/[0.02]">
          <div className="flex items-center gap-3">
            <span className="text-2xl">✂️</span>
            <div>
              <h2 className="text-lg font-bold text-white flex items-center gap-2">
                <span>Dividir Collage 2×2 en 4 Fotos</span>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500 text-black">
                  $0 tokens
                </span>
              </h2>
              <p className="text-xs text-gray-400">
                Sube una imagen 2×2 (idealmente 3:4 y ≥ 1600×2133 px). El sistema la corta en 4 fotos nítidas y las sube a Cloudinary.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            disabled={uploading}
            className="rounded-xl p-2 text-gray-400 hover:bg-white/10 hover:text-white transition-colors disabled:opacity-40"
          >
            ✕
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {/* Selector de archivo */}
          <div className="rounded-2xl border border-dashed border-cyan-500/40 bg-cyan-950/15 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <p className="text-sm font-semibold text-white">
                {selectedFile ? selectedFile.name : "Selecciona tu collage 2×2"}
              </p>
              {loadedImage ? (
                <p className="text-xs text-gray-300">
                  Original: <span className="font-mono text-white">{loadedImage.naturalWidth}×{loadedImage.naturalHeight} px</span>
                  {" · "}
                  Cada recorte: <span className="font-mono text-cyan-300 font-semibold">{outputQuadW}×{outputQuadH} px</span>
                  {" · "}
                  Proporción: <span className="font-semibold text-white">{outputRatio}</span>
                </p>
              ) : (
                <p className="text-xs text-gray-400">
                  PNG, JPG o WEBP hasta 15 MB. No gasta saldo de OpenRouter.
                </p>
              )}
            </div>

            <label className="btn-secondary text-xs px-4 py-2.5 cursor-pointer shrink-0 text-center">
              <span>{selectedFile ? "Cambiar imagen" : "📂 Elegir collage 2×2"}</span>
              <input
                type="file"
                accept="image/*"
                className="hidden"
                onChange={handleFileChange}
                disabled={uploading}
              />
            </label>
          </div>

          {/* Avisos opcionales de calidad / proporción */}
          {(isLowRes || isNot34) && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-950/25 px-4 py-2.5 text-xs text-amber-200 space-y-1">
              {isLowRes && (
                <p>
                  ⚠️ Cada foto quedará de <strong>{outputQuadW}×{outputQuadH} px</strong>. Para mayor nitidez al hacer zoom en la web, se recomienda un collage de al menos 1600×2133 px.
                </p>
              )}
              {isNot34 && (
                <p>
                  ℹ️ La proporción resultante es <strong>{outputRatio}</strong> (distinta de 3:4). Igual puedes subirlas sin problema.
                </p>
              )}
            </div>
          )}

          {/* Control de recorte de bordes / líneas divisorias */}
          {loadedImage && (
            <div className="rounded-2xl border border-white/10 bg-black/30 p-4 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <label
                    htmlFor="trim-percent-range"
                    className="text-xs font-semibold text-white"
                  >
                    Recorte de bordes internos (quitar líneas blancas/negras):{" "}
                    <span className="text-cyan-300 font-mono">{trimPercent.toFixed(1)}%</span>
                  </label>
                  <p className="text-[11px] text-gray-400">
                    Si el collage tiene líneas divisorias entre las 4 fotos, sube este valor entre 1% y 3% hasta que desaparezcan en la vista previa.
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {[0, 1, 2, 3].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setTrimPercent(preset)}
                      className={`px-2 py-1 rounded-lg text-[11px] font-semibold border transition ${
                        trimPercent === preset
                          ? "border-cyan-400 bg-cyan-500/20 text-cyan-200"
                          : "border-white/10 bg-white/5 text-gray-300 hover:bg-white/10"
                      }`}
                    >
                      {preset}%
                    </button>
                  ))}
                </div>
              </div>

              <input
                id="trim-percent-range"
                type="range"
                min={0}
                max={6}
                step={0.5}
                value={trimPercent}
                onChange={(e) => setTrimPercent(Number(e.target.value))}
                className="w-full accent-cyan-400"
                disabled={uploading}
              />
            </div>
          )}

          {/* Vista previa de los 4 recortes */}
          {previewCuts.length > 0 && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-white">
                  Vista previa y orden de subida ({selectedOrder.length} seleccionadas)
                </span>
                <span className="text-[11px] text-gray-400">
                  La foto #1 será la portada de la variante
                </span>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                {order.map((qIndex, posIdx) => {
                  const cut = previewCuts.find((c) => c.index === qIndex);
                  if (!cut) return null;
                  const isEnabled = enabledSet.has(qIndex);
                  const selectedRank = selectedOrder.indexOf(qIndex);
                  const isCover = isEnabled && selectedRank === 0;

                  return (
                    <div
                      key={qIndex}
                      className={`rounded-2xl border overflow-hidden transition-all ${
                        isCover
                          ? "border-cyan-400 ring-2 ring-cyan-500/40 bg-cyan-950/20"
                          : isEnabled
                            ? "border-white/15 bg-black/30"
                            : "border-white/5 bg-black/20 opacity-45"
                      }`}
                    >
                      <div className="relative aspect-[3/4] w-full bg-black/50">
                        <img
                          src={cut.dataUrl}
                          alt={`Recorte ${QUADRANT_LABELS[qIndex]}`}
                          className="h-full w-full object-cover"
                        />

                        {/* Badge orden */}
                        <span
                          className={`absolute top-2 left-2 px-2 py-0.5 rounded-full text-[10px] font-bold shadow ${
                            isCover
                              ? "bg-cyan-400 text-black"
                              : "bg-black/75 text-white border border-white/15"
                          }`}
                        >
                          {isCover
                            ? "★ Portada (#1)"
                            : isEnabled
                              ? `#${selectedRank + 1}`
                              : "Excluida"}
                        </span>

                        {/* Botón incluir / excluir */}
                        <button
                          type="button"
                          onClick={() => toggleQuadrant(qIndex)}
                          disabled={uploading}
                          title={isEnabled ? "Excluir este recorte" : "Incluir este recorte"}
                          className={`absolute top-2 right-2 w-6 h-6 rounded-full text-xs font-bold flex items-center justify-center shadow ${
                            isEnabled
                              ? "bg-emerald-500 text-black"
                              : "bg-black/70 text-gray-300 border border-white/30"
                          }`}
                        >
                          {isEnabled ? "✓" : "+"}
                        </button>
                      </div>

                      <div className="p-2 space-y-1.5">
                        <p className="text-[11px] font-medium text-gray-300 text-center">
                          {QUADRANT_LABELS[qIndex]}
                        </p>
                        <div className="flex items-center justify-between gap-1">
                          <button
                            type="button"
                            onClick={() => moveQuadrant(qIndex, -1)}
                            disabled={uploading || posIdx === 0}
                            className="px-2 py-1 rounded-lg bg-white/5 hover:bg-white/10 text-[11px] text-gray-200 disabled:opacity-30"
                            title="Mover antes"
                          >
                            ←
                          </button>
                          <button
                            type="button"
                            onClick={() => setAsCover(qIndex)}
                            disabled={uploading || isCover}
                            className="flex-1 py-1 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 text-[10px] font-semibold text-cyan-300 disabled:opacity-30"
                          >
                            ★ Portada
                          </button>
                          <button
                            type="button"
                            onClick={() => moveQuadrant(qIndex, 1)}
                            disabled={uploading || posIdx === order.length - 1}
                            className="px-2 py-1 rounded-lg bg-white/5 hover:bg-white/10 text-[11px] text-gray-200 disabled:opacity-30"
                            title="Mover después"
                          >
                            →
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Opción de autocompletar colores y descripción SEO */}
              <label className="flex items-start gap-3 rounded-2xl border border-cyan-500/25 bg-cyan-950/20 p-3.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={analyzeWithAI}
                  onChange={(e) => setAnalyzeWithAI(e.target.checked)}
                  disabled={uploading}
                  className="mt-0.5 rounded border-white/30 text-cyan-500 focus:ring-0"
                />
                <div className="space-y-0.5">
                  <p className="text-xs font-semibold text-white">
                    ✨ Autocompletar color primario, secundario y descripción SEO con OpenRouter al subir
                  </p>
                  <p className="text-[11px] text-gray-400">
                    Realiza 1 sola llamada de análisis económico (~&lt;$0.001 USD) sobre la portada para completar la ficha automáticamente.
                  </p>
                </div>
              </label>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 border-t border-white/10 px-6 py-4 bg-white/[0.02]">
          <button
            type="button"
            onClick={handleClose}
            disabled={uploading}
            className="btn-secondary text-xs px-5 py-2.5"
          >
            Cancelar
          </button>

          <button
            type="button"
            onClick={handleConfirmUpload}
            disabled={uploading || !selectedFile || selectedOrder.length === 0}
            className="btn-primary text-xs px-6 py-2.5 font-bold flex items-center gap-2 disabled:opacity-40"
          >
            <span>
              {uploading
                ? "Dividiendo y subiendo..."
                : `✂️ Dividir y subir (${selectedOrder.length}) fotos`}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
