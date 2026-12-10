import React, { useEffect, useRef, useState } from 'react';
import { Camera, Check, ImagePlus, Layers, RefreshCw, Trash2, Wand2, X } from 'lucide-react';
import { autoEnhanceDocumentDataUrl, computeSafePhotoSettings } from '../engine/autoScan';

interface CameraModalProps {
  open: boolean;
  onClose: () => void;
  onCapture: (
    dataUrl: string,
    fileName: string,
    rawOriginalDataUrl?: string,
    autoCropped?: boolean
  ) => void;
  onCaptureMultiPage: (dataUrls: string[], fileName: string) => void;
  onFallbackFilePick: () => void;
}

export const CameraModal: React.FC<CameraModalProps> = ({
  open,
  onClose,
  onCapture,
  onCaptureMultiPage,
  onFallbackFilePick
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [multiPageMode, setMultiPageMode] = useState(false);
  const [autoCleanOnSnap, setAutoCleanOnSnap] = useState(true);
  const [processingSnap, setProcessingSnap] = useState(false);
  const [capturedPages, setCapturedPages] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [focusRing, setFocusRing] = useState<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (!open) {
      setCapturedPages([]);
      return;
    }

    let cancelled = false;
    setError(null);
    setReady(false);

    async function startCamera() {
      if (!navigator.mediaDevices?.getUserMedia) {
        setError(
          'Bu tarayıcıda canlı kamera açılamıyor. Telefonun kendi kamera uygulamasını kullanabilirsiniz.'
        );
        return;
      }
      try {
        // Request full 4:3 high-res photo sensor framing instead of cropped 16:9 video preview
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: facingMode },
            width: { ideal: 4032 },
            height: { ideal: 3024 },
            aspectRatio: { ideal: 4 / 3 }
          },
          audio: false
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        // Enable continuous autofocus where supported (Android Chrome / modern mobile browsers)
        const track = stream.getVideoTracks()[0];
        if (track?.applyConstraints) {
          try {
            await track.applyConstraints({
              advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet]
            });
          } catch {
            // Browser/camera does not expose focusMode constraint; continue normally
          }
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
          setReady(true);
        }
      } catch {
        setError(
          'Kamera izni verilmedi veya cihazda kamera bulunamadı. Dilerseniz telefonun kamera seçicisinden fotoğraf çekebilirsiniz.'
        );
      }
    }

    startCamera();

    return () => {
      cancelled = true;
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };
  }, [open, facingMode]);

  if (!open) return null;

  const handleTapFocus = async (e: React.MouseEvent<HTMLVideoElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    setFocusRing({ x: nx * 100, y: ny * 100 });
    window.setTimeout(() => setFocusRing(null), 900);
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track?.applyConstraints) return;
    try {
      await track.applyConstraints({
        advanced: [
          {
            focusMode: 'single-shot',
            pointsOfInterest: [{ x: nx, y: ny }]
          } as unknown as MediaTrackConstraintSet
        ]
      });
    } catch {
      try {
        await track.applyConstraints({
          advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet]
        });
      } catch {
        // Ignore on cameras without programmatic focus control
      }
    }
  };

  const handleSnap = async () => {
    const video = videoRef.current;
    if (!video || !ready || processingSnap) return;
    setProcessingSnap(true);
    try {
      let dataUrl: string | null = null;

      // Prefer true still-photo hardware capture (ImageCapture.takePhoto) on mobile Chrome/Android
      // using aspect-ratio-safe, step-aligned sensor bounds, with a bare takePhoto() fallback so
      // strict Camera2 HAL devices never drop straight down to a blurry video frame.
      const videoTrack = streamRef.current?.getVideoTracks()[0];
      const ImageCaptureCtor = (
        window as unknown as {
          ImageCapture?: new (track: MediaStreamTrack) => {
            getPhotoCapabilities?: () => Promise<{
              imageWidth?: { min?: number; max?: number; step?: number };
              imageHeight?: { min?: number; max?: number; step?: number };
            }>;
            takePhoto: (settings?: Record<string, unknown>) => Promise<Blob>;
          };
        }
      ).ImageCapture;

      if (videoTrack && ImageCaptureCtor) {
        try {
          const capturer = new ImageCaptureCtor(videoTrack);
          let photoSettings: Record<string, unknown> | undefined;
          if (capturer.getPhotoCapabilities) {
            try {
              const caps = await capturer.getPhotoCapabilities();
              photoSettings = computeSafePhotoSettings(caps, 4096);
            } catch {
              // Use default still-photo settings if capabilities query is unsupported
            }
          }
          let photoBlob: Blob | null = null;
          if (photoSettings) {
            try {
              photoBlob = await capturer.takePhoto(photoSettings);
            } catch {
              // Retry without explicit constraints if device rejects negotiated width/height
              photoBlob = await capturer.takePhoto();
            }
          } else {
            photoBlob = await capturer.takePhoto();
          }
          if (photoBlob && photoBlob.size > 0) {
            dataUrl = await new Promise<string>((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(String(reader.result));
              reader.onerror = () => reject(new Error('Photo read failed'));
              reader.readAsDataURL(photoBlob);
            });
          }
        } catch {
          // Fall back cleanly to lossless PNG video frame capture
        }
      }

      if (!dataUrl) {
        const canvas = document.createElement('canvas');
        canvas.width = video.videoWidth || 1920;
        canvas.height = video.videoHeight || 1080;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        dataUrl = canvas.toDataURL('image/png');
      }

      const rawDataUrl = dataUrl;
      let autoCropped = false;
      let cleanedApplied = false;
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');

      if (autoCleanOnSnap) {
        try {
          const cleaned = await autoEnhanceDocumentDataUrl(rawDataUrl, { mode: 'color' });
          dataUrl = cleaned.dataUrl;
          autoCropped = cleaned.cropped;
          cleanedApplied = true;
        } catch {
          // fallback to raw frame
        }
      }

      if (multiPageMode) {
        setCapturedPages((prev) => [...prev, dataUrl]);
      } else {
        onCapture(
          dataUrl,
          `Kamera-${stamp}.png`,
          cleanedApplied ? rawDataUrl : undefined,
          autoCropped
        );
      }
    } finally {
      setProcessingSnap(false);
    }
  };

  const handleFinishMultiPage = () => {
    if (capturedPages.length === 0) return;
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    if (capturedPages.length === 1) {
      onCapture(capturedPages[0], `Kamera-${stamp}.jpg`);
    } else {
      onCaptureMultiPage(capturedPages, `Tarama-${stamp}.pdf`);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-[#0b0b0e] text-zinc-100">
      <div className="safe-pt flex items-center justify-between px-4 py-3 border-b border-white/[0.08] bg-[#121216]">
        <div className="flex items-center gap-3">
          <span className="font-semibold text-sm">Kamerayla Belge Çek</span>
          <button
            type="button"
            onClick={() => setMultiPageMode((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium border transition ${
              multiPageMode
                ? 'bg-blue-600 border-blue-500 text-white'
                : 'bg-white/[0.06] border-white/10 text-zinc-300 hover:text-white'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>{multiPageMode ? 'Çoklu Sayfa (PDF)' : 'Tek Sayfa'}</span>
          </button>
          <button
            type="button"
            onClick={() => setAutoCleanOnSnap((v) => !v)}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium border transition ${
              autoCleanOnSnap
                ? 'bg-emerald-600 border-emerald-500 text-white'
                : 'bg-white/[0.06] border-white/10 text-zinc-300 hover:text-white'
            }`}
            title="Çekim sonrası otomatik köşe kırpma ve gölge temizleme"
          >
            <Wand2 className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Oto Tarama</span>
          </button>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="p-2 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] transition"
          aria-label="Kapat"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="relative flex-1 flex items-center justify-center overflow-hidden bg-black">
        {error ? (
          <div className="max-w-sm text-center px-6 space-y-4">
            <p className="text-zinc-400 text-sm leading-relaxed">{error}</p>
            <button
              type="button"
              onClick={() => {
                onClose();
                onFallbackFilePick();
              }}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-zinc-100 text-zinc-950 text-sm font-semibold hover:bg-white transition"
            >
              <ImagePlus className="w-4 h-4" />
              Cihaz Kamerası / Galeriden Seç
            </button>
          </div>
        ) : (
          <>
            <video
              ref={videoRef}
              playsInline
              muted
              onClick={handleTapFocus}
              className="w-full h-full object-contain cursor-crosshair"
            />
            {focusRing && (
              <div
                className="pointer-events-none absolute w-14 h-14 -translate-x-1/2 -translate-y-1/2 rounded-lg border-2 border-emerald-400 shadow-[0_0_0_1px_rgba(0,0,0,0.6)]"
                style={{ left: `${focusRing.x}%`, top: `${focusRing.y}%` }}
              />
            )}
            <div className="pointer-events-none absolute inset-6 sm:inset-12 border border-dashed border-white/40 rounded-xl">
              <span className="absolute -top-7 left-1/2 -translate-x-1/2 text-xs bg-black/75 px-3 py-1 rounded-md text-zinc-200 whitespace-nowrap">
                {multiPageMode
                  ? `Sayfa ${capturedPages.length + 1} çekiliyor — art arda çekip tek PDF yapın`
                  : 'Belgeyi çerçeve içine düz yerleştirin'}
              </span>
            </div>
          </>
        )}
      </div>

      {/* Multi-page thumbnail tray */}
      {multiPageMode && capturedPages.length > 0 && (
        <div className="bg-[#16161c] border-t border-white/[0.08] px-4 py-2.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 overflow-x-auto">
            {capturedPages.map((url, idx) => (
              <div key={idx} className="relative shrink-0">
                <img
                  src={url}
                  alt={`Sayfa ${idx + 1}`}
                  className="w-11 h-14 object-cover rounded border border-white/20"
                />
                <span className="absolute bottom-0.5 left-0.5 px-1 rounded bg-black/80 text-[9px] font-semibold">
                  {idx + 1}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setCapturedPages((prev) => prev.filter((_, i) => i !== idx))
                  }
                  className="absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-red-600 text-white flex items-center justify-center"
                  aria-label="Sayfayı sil"
                >
                  <Trash2 className="w-2.5 h-2.5" />
                </button>
              </div>
            ))}
          </div>

          <button
            type="button"
            onClick={handleFinishMultiPage}
            className="shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-500 hover:bg-blue-400 text-white text-xs font-semibold transition"
          >
            <Check className="w-4 h-4" />
            Tamamla ({capturedPages.length} Syf)
          </button>
        </div>
      )}

      {!error && (
        <div className="safe-pb flex items-center justify-around px-6 py-4 bg-[#121216] border-t border-white/[0.08]">
          <button
            type="button"
            onClick={() =>
              setFacingMode((m) => (m === 'environment' ? 'user' : 'environment'))
            }
            className="flex flex-col items-center gap-1.5 text-xs text-zinc-400 hover:text-zinc-100 transition"
          >
            <span className="p-3 rounded-full bg-white/[0.07]">
              <RefreshCw className="w-4 h-4" />
            </span>
            Çevir
          </button>

          <button
            type="button"
            disabled={!ready || processingSnap}
            onClick={handleSnap}
            className="w-16 h-16 rounded-full bg-zinc-100 border-4 border-zinc-400 flex items-center justify-center active:scale-95 transition disabled:opacity-35 shadow-[0_6px_20px_rgba(0,0,0,0.6)]"
            aria-label="Fotoğraf Çek"
          >
            <Camera className="w-6 h-6 text-zinc-950" />
          </button>

          <button
            type="button"
            onClick={() => {
              onClose();
              onFallbackFilePick();
            }}
            className="flex flex-col items-center gap-1.5 text-xs text-zinc-400 hover:text-zinc-100 transition"
          >
            <span className="p-3 rounded-full bg-white/[0.07]">
              <ImagePlus className="w-4 h-4" />
            </span>
            Sistem Kamerası
          </button>
        </div>
      )}
    </div>
  );
};
