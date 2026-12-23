import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  ImagePlus,
  Layers,
  RefreshCw,
  ScanLine,
  Trash2,
  Wand2,
  X,
  Zap,
  ZapOff
} from 'lucide-react';
import { AutoScanMode, QuadCorners } from '../types';
import {
  autoEnhanceDocumentDataUrl,
  buildTakePhotoOptions,
  CameraFlashMode,
  computeSafePhotoSettings,
  detectDocumentQuadOnCanvas,
  FillLightMode,
  pickMaxStreamResolution
} from '../engine/autoScan';

const FLASH_MODE_STORAGE_KEY = 'docfix-camera-flash-mode-v1';

const FLASH_OPTIONS: ReadonlyArray<{ id: CameraFlashMode; label: string }> = [
  { id: 'on', label: 'Açık' },
  { id: 'off', label: 'Kapalı' },
  { id: 'auto', label: 'Otomatik' },
  { id: 'torch', label: 'Açık Kal' }
];

function loadSavedFlashMode(): CameraFlashMode {
  try {
    const raw = localStorage.getItem(FLASH_MODE_STORAGE_KEY);
    if (raw === 'on' || raw === 'off' || raw === 'auto' || raw === 'torch') {
      return raw;
    }
  } catch {
    // Ignore storage access errors in private/restricted browsers
  }
  return 'off';
}

function saveFlashMode(mode: CameraFlashMode): void {
  try {
    localStorage.setItem(FLASH_MODE_STORAGE_KEY, mode);
  } catch {
    // Ignore storage access errors in private/restricted browsers
  }
}

interface CameraModalProps {
  open: boolean;
  scanMode?: AutoScanMode;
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
  scanMode = 'color',
  onClose,
  onCapture,
  onCaptureMultiPage,
  onFallbackFilePick
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const torchActiveRef = useRef(false);
  // Resolution constraints re-sent with every applyConstraints call (torch/focus): browsers replace
  // the whole constraint set, so omitting them lets the stream fall back to a low default size.
  const resConstraintsRef = useRef<MediaTrackConstraints>({
    width: { ideal: 4032 },
    height: { ideal: 3024 }
  });
  const supportedFillLightsRef = useRef<FillLightMode[] | null>(null);
  const flashNoticeTimerRef = useRef<number | null>(null);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [multiPageMode, setMultiPageMode] = useState(false);
  const [autoCleanOnSnap, setAutoCleanOnSnap] = useState(true);
  const [autoShutter, setAutoShutter] = useState(false);
  const [liveQuad, setLiveQuad] = useState<{
    quad: QuadCorners;
    width: number;
    height: number;
    stableCount: number;
  } | null>(null);
  const lastQuadRef = useRef<QuadCorners | null>(null);
  const stableFramesRef = useRef(0);
  const lastAutoSnapAtRef = useRef(0);
  const handleSnapRef = useRef<() => Promise<void>>(async () => {});
  const [flashMode, setFlashMode] = useState<CameraFlashMode>('off');
  const [flashMenuOpen, setFlashMenuOpen] = useState(false);
  const [flashNotice, setFlashNotice] = useState<string | null>(null);
  const [processingSnap, setProcessingSnap] = useState(false);
  const [capturedPages, setCapturedPages] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [focusRing, setFocusRing] = useState<{ x: number; y: number } | null>(null);

  const showFlashNotice = useCallback((message: string) => {
    setFlashNotice(message);
    if (flashNoticeTimerRef.current !== null) {
      window.clearTimeout(flashNoticeTimerRef.current);
    }
    flashNoticeTimerRef.current = window.setTimeout(() => {
      setFlashNotice(null);
      flashNoticeTimerRef.current = null;
    }, 3000);
  }, []);

  const setTorchState = useCallback(async (enabled: boolean): Promise<boolean> => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!enabled) {
      const wasActive = torchActiveRef.current;
      torchActiveRef.current = false;
      if (wasActive && track?.applyConstraints) {
        try {
          await track.applyConstraints({
            ...resConstraintsRef.current,
            advanced: [{ torch: false } as MediaTrackConstraintSet]
          });
        } catch {
          // Hardware torch will also release when the track stops
        }
      }
      return true;
    }
    if (!track?.applyConstraints) return false;
    try {
      await track.applyConstraints({
        ...resConstraintsRef.current,
        advanced: [{ torch: true } as MediaTrackConstraintSet]
      });
      torchActiveRef.current = true;
      return true;
    } catch {
      torchActiveRef.current = false;
      return false;
    }
  }, []);

  const stopStreamSafely = useCallback((stream: MediaStream | null) => {
    if (!stream) return;
    const shouldReleaseTorch = torchActiveRef.current;
    torchActiveRef.current = false;
    stream.getTracks().forEach((track) => {
      if (shouldReleaseTorch && track.kind === 'video' && track.applyConstraints) {
        track
          .applyConstraints({
            advanced: [{ torch: false } as MediaTrackConstraintSet]
          })
          .catch(() => {})
          .finally(() => track.stop());
      } else {
        track.stop();
      }
    });
  }, []);

  useEffect(() => {
    return () => {
      if (flashNoticeTimerRef.current !== null) {
        window.clearTimeout(flashNoticeTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!open) {
      setCapturedPages([]);
      setFlashMode('off');
      setFlashMenuOpen(false);
      setFlashNotice(null);
      supportedFillLightsRef.current = null;
      return;
    }

    let cancelled = false;
    setError(null);
    setReady(false);
    setFlashMode('off');
    setFlashMenuOpen(false);
    setFlashNotice(null);
    supportedFillLightsRef.current = null;

    async function startCamera() {
      if (!navigator.mediaDevices?.getUserMedia) {
        setError(
          'Bu tarayıcıda canlı kamera açılamıyor. Telefonun kendi kamera uygulamasını kullanabilirsiniz.'
        );
        return;
      }
      resConstraintsRef.current = { width: { ideal: 4032 }, height: { ideal: 3024 } };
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
          stopStreamSafely(stream);
          return;
        }
        // Enable continuous autofocus where supported (Android Chrome / modern mobile browsers)
        const track = stream.getVideoTracks()[0];
        // Mobile Chrome often opens the stream far below the sensor maximum (e.g. 1920x1080) even
        // with ideal 4032x3024. "Açık Kal" (steady torch) captures come straight from this stream,
        // so lift it to the highest resolution the camera exposes.
        const maxRes = pickMaxStreamResolution(track?.getCapabilities?.(), track?.getSettings?.());
        if (maxRes) {
          resConstraintsRef.current = {
            width: { ideal: maxRes.width },
            height: { ideal: maxRes.height }
          };
        }
        if (track?.applyConstraints) {
          try {
            await track.applyConstraints({
              ...resConstraintsRef.current,
              advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet]
            });
          } catch {
            // Browser/camera does not expose focusMode constraint; still apply the resolution lift
            try {
              await track.applyConstraints(resConstraintsRef.current);
            } catch {
              // Keep the stream as opened
            }
          }
        }
        // Query supported still-photo fillLightMode options asynchronously when available
        const ImageCaptureCtor = (
          window as unknown as {
            ImageCapture?: new (t: MediaStreamTrack) => {
              getPhotoCapabilities?: () => Promise<{ fillLightMode?: FillLightMode[] }>;
            };
          }
        ).ImageCapture;
        if (track && ImageCaptureCtor) {
          try {
            const caps = await new ImageCaptureCtor(track).getPhotoCapabilities?.();
            if (!cancelled && Array.isArray(caps?.fillLightMode)) {
              supportedFillLightsRef.current = caps.fillLightMode;
            }
          } catch {
            // Ignore when photo capabilities cannot be queried
          }
        }
        if (cancelled) {
          stopStreamSafely(stream);
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
          if (cancelled) {
            stopStreamSafely(stream);
            return;
          }
          // Restore user's last selected flash mode when reopening the rear camera
          const saved = loadSavedFlashMode();
          if (facingMode === 'environment' && saved !== 'off') {
            if (saved === 'torch') {
              let ok = await setTorchState(true);
              if (!ok && !cancelled) {
                await new Promise((r) => window.setTimeout(r, 180));
                if (!cancelled) ok = await setTorchState(true);
              }
              if (!cancelled) setFlashMode(ok ? 'torch' : 'off');
            } else {
              const supported = supportedFillLightsRef.current;
              const needed: FillLightMode = saved === 'on' ? 'flash' : 'auto';
              setFlashMode(!supported || supported.includes(needed) ? saved : 'off');
            }
          }
          if (!cancelled) setReady(true);
        }
      } catch {
        setError(
          'Kamera izni verilmedi veya cihazda kamera bulunamadı. Dilerseniz telefonun kamera seçicisinden fotoğraf çekebilirsiniz.'
        );
      }
    }

    startCamera();

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden' && torchActiveRef.current) {
        void setTorchState(false);
        setFlashMode('off');
      } else if (
        document.visibilityState === 'visible' &&
        facingMode === 'environment' &&
        loadSavedFlashMode() === 'torch' &&
        streamRef.current &&
        !torchActiveRef.current
      ) {
        void setTorchState(true).then((ok) => {
          if (!cancelled && ok) setFlashMode('torch');
        });
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      stopStreamSafely(streamRef.current);
      streamRef.current = null;
    };
  }, [open, facingMode, setTorchState, stopStreamSafely]);

  useEffect(() => {
    if (!open || !ready || error || processingSnap || flashMenuOpen) {
      if (!open) {
        setLiveQuad(null);
        lastQuadRef.current = null;
        stableFramesRef.current = 0;
      }
      return;
    }

    let cancelled = false;
    let timerId: number | null = null;
    const probeCanvas = document.createElement('canvas');

    const scheduleNext = () => {
      if (cancelled) return;
      timerId = window.setTimeout(runProbe, 250);
    };

    const runProbe = () => {
      if (cancelled) return;
      if (document.visibilityState === 'hidden') {
        scheduleNext();
        return;
      }
      const video = videoRef.current;
      if (!video || video.videoWidth < 60 || video.videoHeight < 60) {
        scheduleNext();
        return;
      }
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      const scale = Math.min(1, 320 / Math.max(vw, vh));
      const pw = Math.max(60, Math.round(vw * scale));
      const ph = Math.max(60, Math.round(vh * scale));
      probeCanvas.width = pw;
      probeCanvas.height = ph;
      const pctx = probeCanvas.getContext('2d', { willReadFrequently: true });
      if (!pctx) {
        scheduleNext();
        return;
      }
      try {
        pctx.drawImage(video, 0, 0, pw, ph);
        const detected = detectDocumentQuadOnCanvas(probeCanvas, 320, 0.22);
        if (detected) {
          const scaledQuad: QuadCorners = [
            { x: detected[0].x / scale, y: detected[0].y / scale },
            { x: detected[1].x / scale, y: detected[1].y / scale },
            { x: detected[2].x / scale, y: detected[2].y / scale },
            { x: detected[3].x / scale, y: detected[3].y / scale }
          ];
          const prev = lastQuadRef.current;
          const diag = Math.hypot(vw, vh);
          let isStable = false;
          if (prev) {
            const maxMove = Math.max(
              ...scaledQuad.map((pt, i) => Math.hypot(pt.x - prev[i].x, pt.y - prev[i].y))
            );
            isStable = maxMove <= diag * 0.025;
          }
          lastQuadRef.current = scaledQuad;
          stableFramesRef.current = isStable ? stableFramesRef.current + 1 : 1;
          setLiveQuad({
            quad: scaledQuad,
            width: vw,
            height: vh,
            stableCount: stableFramesRef.current
          });

          const now = Date.now();
          if (
            autoShutter &&
            stableFramesRef.current >= 4 &&
            now - lastAutoSnapAtRef.current >= 2500
          ) {
            lastAutoSnapAtRef.current = now;
            stableFramesRef.current = 0;
            lastQuadRef.current = null;
            void handleSnapRef.current();
            return;
          }
        } else {
          lastQuadRef.current = null;
          stableFramesRef.current = 0;
          setLiveQuad(null);
        }
      } catch {
        // Ignore transient probe errors when stream is switching
      }
      scheduleNext();
    };

    scheduleNext();
    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [open, ready, error, processingSnap, flashMenuOpen, autoShutter]);

  if (!open) return null;

  const handleSelectFlashMode = async (next: CameraFlashMode) => {
    setFlashMenuOpen(false);
    if (next === 'torch') {
      if (facingMode === 'user') {
        showFlashNotice('Sürekli flaş yalnızca arka kamerada kullanılabilir.');
        return;
      }
      const ok = await setTorchState(true);
      if (!ok) {
        setFlashMode('off');
        saveFlashMode('off');
        showFlashNotice('Bu cihaz veya tarayıcı sürekli flaş modunu desteklemiyor.');
        return;
      }
      saveFlashMode('torch');
      setFlashMode('torch');
      return;
    }

    if (torchActiveRef.current) {
      await setTorchState(false);
    }
    if (next === 'on' || next === 'auto') {
      if (facingMode === 'user') {
        setFlashMode('off');
        showFlashNotice('Flaş yalnızca arka kamerada kullanılabilir.');
        return;
      }
      const supported = supportedFillLightsRef.current;
      const needed: FillLightMode = next === 'on' ? 'flash' : 'auto';
      if (supported && !supported.includes(needed)) {
        setFlashMode('off');
        saveFlashMode('off');
        showFlashNotice('Bu cihaz seçilen flaş modunu tarayıcıdan desteklemiyor.');
        return;
      }
    }
    saveFlashMode(next);
    setFlashMode(next);
  };

  const handleCloseModal = async () => {
    await setTorchState(false);
    setFlashMode('off');
    setFlashMenuOpen(false);
    onClose();
  };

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
        ...resConstraintsRef.current,
        advanced: [
          {
            focusMode: 'single-shot',
            pointsOfInterest: [{ x: nx, y: ny }],
            ...(torchActiveRef.current ? { torch: true } : {})
          } as unknown as MediaTrackConstraintSet
        ]
      });
    } catch {
      try {
        await track.applyConstraints({
          ...resConstraintsRef.current,
          advanced: [
            {
              focusMode: 'continuous',
              ...(torchActiveRef.current ? { torch: true } : {})
            } as MediaTrackConstraintSet
          ]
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
      const isSteadyTorch = flashMode === 'torch' || torchActiveRef.current;
      const ImageCaptureCtor = (
        window as unknown as {
          ImageCapture?: new (track: MediaStreamTrack) => {
            getPhotoCapabilities?: () => Promise<{
              imageWidth?: { min?: number; max?: number; step?: number };
              imageHeight?: { min?: number; max?: number; step?: number };
              fillLightMode?: FillLightMode[];
            }>;
            grabFrame?: () => Promise<ImageBitmap>;
            takePhoto: (settings?: Record<string, unknown>) => Promise<Blob>;
          };
        }
      ).ImageCapture;

      if (isSteadyTorch) {
        // Never invoke ImageCapture.takePhoto() while continuous torch ("Açık Kal") is active:
        // mobile Camera2 HAL triggers AE precapture / strobe flash on TEMPLATE_STILL_CAPTURE.
        // Capture directly from the steady torch-lit live stream via grabFrame() (or <video> PNG).
        if (videoTrack && ImageCaptureCtor) {
          try {
            const capturer = new ImageCaptureCtor(videoTrack);
            if (capturer.grabFrame) {
              const frame = await capturer.grabFrame();
              try {
                const videoArea = (video.videoWidth || 0) * (video.videoHeight || 0);
                if (frame.width > 0 && frame.height > 0 && frame.width * frame.height >= videoArea) {
                  const canvas = document.createElement('canvas');
                  canvas.width = frame.width;
                  canvas.height = frame.height;
                  const ctx = canvas.getContext('2d');
                  if (ctx) {
                    ctx.drawImage(frame, 0, 0, frame.width, frame.height);
                    dataUrl = canvas.toDataURL('image/png');
                  }
                }
              } finally {
                frame.close?.();
              }
            }
          } catch {
            // Fall back cleanly to the live <video> frame below without triggering strobe
          }
        }
      } else if (videoTrack && ImageCaptureCtor) {
        try {
          const capturer = new ImageCaptureCtor(videoTrack);
          let photoSettings: Record<string, unknown> | undefined;
          let flashOnlySettings: Record<string, unknown> | undefined;
          if (capturer.getPhotoCapabilities) {
            try {
              const caps = await capturer.getPhotoCapabilities();
              if (Array.isArray(caps?.fillLightMode)) {
                supportedFillLightsRef.current = caps.fillLightMode;
              }
              photoSettings = buildTakePhotoOptions(
                computeSafePhotoSettings(caps, 4096),
                flashMode,
                caps?.fillLightMode
              );
              flashOnlySettings = buildTakePhotoOptions(undefined, flashMode, caps?.fillLightMode);
            } catch {
              // Use default still-photo settings if capabilities query is unsupported
            }
          }
          if (!flashOnlySettings) {
            flashOnlySettings = buildTakePhotoOptions(
              undefined,
              flashMode,
              supportedFillLightsRef.current ?? undefined
            );
          }
          if (!photoSettings) {
            photoSettings = flashOnlySettings;
          }
          let photoBlob: Blob | null = null;
          if (photoSettings) {
            try {
              photoBlob = await capturer.takePhoto(photoSettings);
            } catch {
              // Retry without width/height while keeping fillLightMode so "Kapalı" cannot auto-flash
              try {
                photoBlob = flashOnlySettings
                  ? await capturer.takePhoto(flashOnlySettings)
                  : await capturer.takePhoto();
              } catch {
                photoBlob = await capturer.takePhoto();
              }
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

      // Turn off continuous torch immediately once the single-page frame has been captured
      if (!multiPageMode && torchActiveRef.current) {
        await setTorchState(false);
        setFlashMode('off');
      }

      let autoCropped = false;
      let cleanedApplied = false;
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');

      if (autoCleanOnSnap) {
        try {
          const cleaned = await autoEnhanceDocumentDataUrl(rawDataUrl, { mode: scanMode });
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
  handleSnapRef.current = handleSnap;

  const handleFinishMultiPage = async () => {
    if (capturedPages.length === 0) return;
    if (torchActiveRef.current) {
      await setTorchState(false);
      setFlashMode('off');
    }
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    if (capturedPages.length === 1) {
      onCapture(capturedPages[0], `Kamera-${stamp}.png`);
    } else {
      onCaptureMultiPage(capturedPages, `Tarama-${stamp}.pdf`);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-[#0b0b0e] text-zinc-100">
      <div className="safe-pt flex items-center justify-between gap-2 px-3 sm:px-4 py-3 border-b border-white/[0.08] bg-[#121216]">
        <div className="flex items-center gap-1.5 sm:gap-3 min-w-0">
          <span className="font-semibold text-sm truncate">
            <span className="sm:hidden">Kamera</span>
            <span className="hidden sm:inline">Kamerayla Belge Çek</span>
          </span>
          <button
            type="button"
            onClick={() => setMultiPageMode((v) => !v)}
            className={`shrink-0 inline-flex items-center gap-1.5 px-2 sm:px-2.5 py-1 rounded-lg text-xs font-medium border transition ${
              multiPageMode
                ? 'bg-blue-600 border-blue-500 text-white'
                : 'bg-white/[0.06] border-white/10 text-zinc-300 hover:text-white'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>{multiPageMode ? 'Çoklu (PDF)' : 'Tek Sayfa'}</span>
          </button>
          <button
            type="button"
            onClick={() => setAutoCleanOnSnap((v) => !v)}
            className={`shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium border transition ${
              autoCleanOnSnap
                ? 'bg-emerald-600 border-emerald-500 text-white'
                : 'bg-white/[0.06] border-white/10 text-zinc-300 hover:text-white'
            }`}
            title="Çekim sonrası otomatik köşe kırpma ve gölge temizleme"
          >
            <Wand2 className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Oto Tarama</span>
          </button>
          <button
            type="button"
            onClick={() => {
              stableFramesRef.current = 0;
              setAutoShutter((v) => !v);
            }}
            className={`shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium border transition ${
              autoShutter
                ? 'bg-sky-600 border-sky-400 text-white'
                : 'bg-white/[0.06] border-white/10 text-zinc-300 hover:text-white'
            }`}
            aria-pressed={autoShutter}
            title="Belge 1 sn sabit durunca deklanşöre basmadan otomatik çek"
          >
            <ScanLine className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{autoShutter ? 'Oto Çekim: Açık' : 'Oto Çekim'}</span>
          </button>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {!error && (
            <button
              type="button"
              disabled={!ready}
              onClick={() => setFlashMenuOpen((v) => !v)}
              className={`relative inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-medium border transition disabled:opacity-40 ${
                flashMode === 'torch'
                  ? 'bg-teal-500/20 border-teal-400/60 text-teal-300'
                  : flashMode === 'on'
                  ? 'bg-amber-500/20 border-amber-400/50 text-amber-300'
                  : flashMode === 'auto'
                  ? 'bg-white/10 border-white/20 text-zinc-100'
                  : 'bg-white/[0.06] border-white/10 text-zinc-300 hover:text-white'
              }`}
              aria-label="Flaş modu"
              aria-expanded={flashMenuOpen}
              aria-haspopup="menu"
              title="Flaş ayarları (Açık / Kapalı / Otomatik / Açık Kal)"
            >
              {flashMode === 'off' ? (
                <ZapOff className="w-4 h-4" />
              ) : (
                <Zap className="w-4 h-4" />
              )}
              {flashMode === 'auto' && (
                <span className="text-[10px] font-bold leading-none">A</span>
              )}
              {flashMode === 'torch' && (
                <span className="hidden sm:inline">Açık Kal</span>
              )}
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              void handleCloseModal();
            }}
            className="p-2 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] transition"
            aria-label="Kapat"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {!error && flashMenuOpen && (
        <div
          role="menu"
          aria-label="Flaş seçenekleri"
          className="grid grid-cols-4 gap-1.5 px-3 py-2 bg-[#0d0d11]/95 border-b border-white/[0.08]"
        >
          {FLASH_OPTIONS.map((opt) => {
            const active = flashMode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                onClick={() => {
                  void handleSelectFlashMode(opt.id);
                }}
                className={`py-2 px-2 rounded-lg text-xs text-center transition ${
                  active
                    ? 'bg-white/[0.14] text-teal-300 font-semibold'
                    : 'text-zinc-300 hover:bg-white/[0.07] hover:text-white font-medium'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      )}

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
              onClick={(e) => {
                if (flashMenuOpen) setFlashMenuOpen(false);
                void handleTapFocus(e);
              }}
              className="w-full h-full object-contain cursor-crosshair"
            />
            {liveQuad && (
              <svg
                className="pointer-events-none absolute inset-0 w-full h-full"
                viewBox={`0 0 ${liveQuad.width} ${liveQuad.height}`}
                preserveAspectRatio="xMidYMid meet"
                aria-hidden="true"
              >
                <polygon
                  points={liveQuad.quad.map((pt) => `${pt.x},${pt.y}`).join(' ')}
                  fill={liveQuad.stableCount >= 3 ? 'rgba(16, 185, 129, 0.14)' : 'rgba(56, 189, 248, 0.10)'}
                  stroke={liveQuad.stableCount >= 3 ? '#10b981' : '#38bdf8'}
                  strokeWidth={Math.max(4, liveQuad.width * 0.0045)}
                  strokeLinejoin="round"
                />
                {liveQuad.quad.map((pt, idx) => (
                  <circle
                    key={idx}
                    cx={pt.x}
                    cy={pt.y}
                    r={Math.max(7, liveQuad.width * 0.008)}
                    fill={liveQuad.stableCount >= 3 ? '#10b981' : '#38bdf8'}
                  />
                ))}
              </svg>
            )}
            {liveQuad && autoShutter && (
              <div className="pointer-events-none absolute bottom-4 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full bg-emerald-950/85 border border-emerald-400/50 text-[11px] font-medium text-emerald-200 whitespace-nowrap">
                {liveQuad.stableCount >= 3
                  ? 'Sabitlendi — otomatik çekiliyor...'
                  : 'Belge algılandı — sabit tutun...'}
              </div>
            )}
            {flashMode === 'torch' && !flashNotice && (
              <div className="pointer-events-none absolute top-2.5 left-1/2 -translate-x-1/2 inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-black/75 border border-teal-400/40 text-[11px] font-medium text-teal-300 whitespace-nowrap">
                <Zap className="w-3 h-3" />
                <span>
                  {multiPageMode
                    ? 'Flaş sürekli açık — tamamlayınca kapanır'
                    : 'Flaş sürekli açık — çekim sonrası kapanır'}
                </span>
              </div>
            )}
            {flashNotice && (
              <div
                role="status"
                className="pointer-events-none absolute top-2.5 left-1/2 -translate-x-1/2 max-w-[90%] text-center px-3 py-1.5 rounded-lg bg-black/85 border border-white/15 text-xs text-amber-200"
              >
                {flashNotice}
              </div>
            )}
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
              void handleCloseModal().then(() => onFallbackFilePick());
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
