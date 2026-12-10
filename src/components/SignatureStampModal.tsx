import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Check,
  ImagePlus,
  PenTool,
  RotateCcw,
  Trash2,
  X
} from 'lucide-react';
import { SavedSignature } from '../types';
import {
  extractTransparentSignatureFromImage,
  generateTextStampDataUrl
} from '../engine/filters';

interface SignatureStampModalProps {
  open: boolean;
  savedSignatures: SavedSignature[];
  onClose: () => void;
  onPlaceStamp: (
    item: { dataUrl: string; width: number; height: number },
    saveForLater: boolean,
    label: string
  ) => void;
  onDeleteSaved: (id: string) => void;
}

type InkChoice = 'blue' | 'black' | 'red';

const INK_MAP: Record<InkChoice, { hex: string; label: string }> = {
  blue: { hex: '#143ea8', label: 'Islak Mavi' },
  black: { hex: '#12141a', label: 'Siyah' },
  red: { hex: '#b91c1c', label: 'Kırmızı Kaşe' }
};

const PRESET_STAMPS = ['ONAYLANDI', 'ÖDENDİ', 'ASLI GİBİDİR', 'İPTAL', 'GİZLİ'];

export const SignatureStampModal: React.FC<SignatureStampModalProps> = ({
  open,
  savedSignatures,
  onClose,
  onPlaceStamp,
  onDeleteSaved
}) => {
  const [tab, setTab] = useState<'draw' | 'preset' | 'upload' | 'saved'>('draw');
  const [ink, setInk] = useState<InkChoice>('blue');
  const [strokeWidth, setStrokeWidth] = useState(3.5);
  const [saveToLibrary, setSaveToLibrary] = useState(true);
  const [hasDrawn, setHasDrawn] = useState(false);

  // Ready-made rubber stamp state
  const [stampText, setStampText] = useState('ONAYLANDI');
  const [includeDate, setIncludeDate] = useState(true);
  const [stampColor, setStampColor] = useState<InkChoice>('red');
  const [stampBorder, setStampBorder] = useState(true);

  const [rawUploadUrl, setRawUploadUrl] = useState<string | null>(null);
  const [uploadTint, setUploadTint] = useState<'original' | InkChoice>('blue');
  const [extractSensitivity, setExtractSensitivity] = useState(0.5);
  const [extractedStamp, setExtractedStamp] = useState<{
    dataUrl: string;
    width: number;
    height: number;
  } | null>(null);

  const padCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const lastPtRef = useRef<{ x: number; y: number } | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const cameraSignInputRef = useRef<HTMLInputElement | null>(null);

  const todayStr = useMemo(
    () =>
      new Intl.DateTimeFormat('tr-TR', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric'
      }).format(new Date()),
    []
  );

  const presetPreview = useMemo(() => {
    if (!open || tab !== 'preset') return null;
    return generateTextStampDataUrl(
      stampText,
      includeDate ? todayStr : '',
      INK_MAP[stampColor].hex,
      stampBorder
    );
  }, [open, tab, stampText, includeDate, todayStr, stampColor, stampBorder]);

  useEffect(() => {
    if (!open) return;
    setHasDrawn(false);
    const c = padCanvasRef.current;
    if (c) {
      c.width = 680;
      c.height = 280;
      c.getContext('2d')?.clearRect(0, 0, c.width, c.height);
    }
  }, [open, tab === 'draw']);

  useEffect(() => {
    if (!rawUploadUrl) {
      setExtractedStamp(null);
      return;
    }
    let cancelled = false;
    extractTransparentSignatureFromImage(rawUploadUrl, uploadTint, extractSensitivity)
      .then((res) => {
        if (!cancelled) setExtractedStamp(res);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [rawUploadUrl, uploadTint, extractSensitivity]);

  if (!open) return null;

  const getPadCoords = (clientX: number, clientY: number) => {
    const c = padCanvasRef.current;
    if (!c) return { x: 0, y: 0 };
    const r = c.getBoundingClientRect();
    return {
      x: ((clientX - r.left) / Math.max(1, r.width)) * c.width,
      y: ((clientY - r.top) / Math.max(1, r.height)) * c.height
    };
  };

  const handlePadDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = getPadCoords(e.clientX, e.clientY);
    lastPtRef.current = pt;
    const ctx = padCanvasRef.current?.getContext('2d');
    if (ctx) {
      ctx.fillStyle = INK_MAP[ink].hex;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, strokeWidth * 0.5, 0, Math.PI * 2);
      ctx.fill();
      setHasDrawn(true);
    }
  };

  const handlePadMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!lastPtRef.current || !padCanvasRef.current) return;
    const pt = getPadCoords(e.clientX, e.clientY);
    const ctx = padCanvasRef.current.getContext('2d');
    if (!ctx) return;

    ctx.strokeStyle = INK_MAP[ink].hex;
    ctx.lineWidth = strokeWidth;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(lastPtRef.current.x, lastPtRef.current.y);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();

    lastPtRef.current = pt;
    setHasDrawn(true);
  };

  const handlePadUp = () => {
    lastPtRef.current = null;
  };

  const clearPad = () => {
    const c = padCanvasRef.current;
    if (!c) return;
    c.getContext('2d')?.clearRect(0, 0, c.width, c.height);
    setHasDrawn(false);
  };

  const handleUseDrawnSignature = () => {
    const c = padCanvasRef.current;
    if (!c || !hasDrawn) return;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;

    const w = c.width;
    const h = c.height;
    const d = ctx.getImageData(0, 0, w, h).data;
    let minX = w;
    let minY = h;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (d[(y * w + x) * 4 + 3] > 12) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < minX || maxY < minY) return;

    const pad = 10;
    const cx = Math.max(0, minX - pad);
    const cy = Math.max(0, minY - pad);
    const cw = Math.min(w - cx, maxX - minX + 1 + pad * 2);
    const ch = Math.min(h - cy, maxY - minY + 1 + pad * 2);

    const out = document.createElement('canvas');
    out.width = cw;
    out.height = ch;
    out.getContext('2d')?.drawImage(c, cx, cy, cw, ch, 0, 0, cw, ch);

    onPlaceStamp(
      { dataUrl: out.toDataURL('image/png'), width: cw, height: ch },
      saveToLibrary,
      `İmza (${INK_MAP[ink].label})`
    );
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Şeffaf İmza ve Kaşe Ekle"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4"
    >
      <div className="w-full sm:max-w-lg bg-[var(--surface-panel)] border border-[var(--border-strong)] rounded-t-2xl sm:rounded-2xl max-h-[90vh] flex flex-col shadow-[var(--shadow-popover)] animate-sheet-in">
        <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--border-subtle)]">
          <div className="flex items-center gap-2">
            <PenTool className="w-4 h-4 text-[var(--ink-secondary)]" />
            <h3 className="text-base font-semibold text-[var(--ink-primary)]">
              Şeffaf İmza ve Kaşe Ekle
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] transition"
            aria-label="Kapat"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 4 Tabs */}
        <div className="grid grid-cols-4 gap-1 p-1.5 mx-4 mt-3 rounded-xl bg-[var(--surface-input)] border border-[var(--border-subtle)] text-[11px] sm:text-xs">
          {(
            [
              { id: 'draw', label: 'Çiz' },
              { id: 'preset', label: 'Hazır Kaşe' },
              { id: 'upload', label: 'Kağıttan Al' },
              { id: 'saved', label: `Kayıtlı (${savedSignatures.length})` }
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`py-2 px-1 rounded-lg font-medium transition truncate ${
                tab === t.id
                  ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                  : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4 safe-pb">
          {tab === 'draw' && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  {(['blue', 'black', 'red'] as InkChoice[]).map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setInk(c)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition ${
                        ink === c
                          ? 'border-blue-500 bg-blue-500/10 text-[var(--ink-primary)]'
                          : 'border-[var(--border-subtle)] text-[var(--ink-secondary)]'
                      }`}
                    >
                      <span
                        className="w-3 h-3 rounded-full"
                        style={{ backgroundColor: INK_MAP[c].hex }}
                      />
                      {INK_MAP[c].label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-2 text-xs text-[var(--ink-secondary)]">
                  <span>Kalınlık</span>
                  <input
                    type="range"
                    min={2}
                    max={7}
                    step={0.5}
                    value={strokeWidth}
                    onChange={(e) => setStrokeWidth(Number(e.target.value))}
                    className="w-20"
                  />
                </div>
              </div>

              <div className="relative rounded-xl border border-[var(--border-strong)] bg-white overflow-hidden">
                <canvas
                  ref={padCanvasRef}
                  width={680}
                  height={280}
                  onPointerDown={handlePadDown}
                  onPointerMove={handlePadMove}
                  onPointerUp={handlePadUp}
                  onPointerCancel={handlePadUp}
                  style={{ touchAction: 'none' }}
                  className="w-full h-44 block cursor-crosshair"
                />
                <button
                  type="button"
                  onClick={clearPad}
                  className="absolute top-2.5 right-2.5 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-900/80 text-white text-xs hover:bg-zinc-900 transition"
                >
                  <RotateCcw className="w-3 h-3" />
                  Temizle
                </button>
                {!hasDrawn && (
                  <p className="pointer-events-none absolute inset-0 flex items-center justify-center text-xs text-zinc-400">
                    Parmağınızla veya farenizle imzanızı buraya atın
                  </p>
                )}
              </div>

              <label className="flex items-center justify-between text-xs text-[var(--ink-secondary)] cursor-pointer">
                <span>Sonraki belgeler için cihazımda sakla</span>
                <input
                  type="checkbox"
                  checked={saveToLibrary}
                  onChange={(e) => setSaveToLibrary(e.target.checked)}
                  className="w-4 h-4 accent-blue-500 rounded"
                />
              </label>

              <button
                type="button"
                disabled={!hasDrawn}
                onClick={handleUseDrawnSignature}
                className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] font-semibold text-sm disabled:opacity-40 transition"
              >
                <Check className="w-4 h-4" />
                Belgeye Yerleştir
              </button>
            </>
          )}

          {tab === 'preset' && (
            <div className="space-y-3.5">
              <div className="flex flex-wrap gap-1.5">
                {PRESET_STAMPS.map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setStampText(p)}
                    className={`px-2.5 py-1 rounded-lg border text-xs font-medium transition ${
                      stampText === p
                        ? 'bg-[var(--btn-primary-bg)] border-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                        : 'border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                    }`}
                  >
                    {p}
                  </button>
                ))}
              </div>

              <input
                type="text"
                value={stampText}
                onChange={(e) => setStampText(e.target.value)}
                placeholder="Özel kaşe yazısı..."
                className="w-full rounded-xl bg-[var(--surface-input)] border border-[var(--border-subtle)] focus:border-blue-500 focus:outline-none px-3 py-2 text-sm text-[var(--ink-primary)]"
              />

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  {(['red', 'blue', 'black'] as InkChoice[]).map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setStampColor(c)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-medium transition ${
                        stampColor === c
                          ? 'border-blue-500 bg-blue-500/10 text-[var(--ink-primary)]'
                          : 'border-[var(--border-subtle)] text-[var(--ink-secondary)]'
                      }`}
                    >
                      <span
                        className="w-3 h-3 rounded-full"
                        style={{ backgroundColor: INK_MAP[c].hex }}
                      />
                      {INK_MAP[c].label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-3 text-xs text-[var(--ink-secondary)]">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeDate}
                      onChange={(e) => setIncludeDate(e.target.checked)}
                      className="accent-blue-500"
                    />
                    Tarih ({todayStr})
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={stampBorder}
                      onChange={(e) => setStampBorder(e.target.checked)}
                      className="accent-blue-500"
                    />
                    Çerçeve
                  </label>
                </div>
              </div>

              {presetPreview && (
                <div className="p-4 rounded-xl bg-white border border-[var(--border-subtle)] flex items-center justify-center min-h-[110px]">
                  <img
                    src={presetPreview.dataUrl}
                    alt="Kaşe önizleme"
                    className="max-h-24 object-contain"
                  />
                </div>
              )}

              <button
                type="button"
                disabled={!presetPreview}
                onClick={() => {
                  if (presetPreview) {
                    onPlaceStamp(presetPreview, false, `Kaşe: ${stampText}`);
                  }
                }}
                className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] font-semibold text-sm disabled:opacity-40 transition"
              >
                <Check className="w-4 h-4" />
                Belgeye Yerleştir
              </button>
            </div>
          )}

          {tab === 'upload' && (
            <>
              <input
                ref={uploadInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  const r = new FileReader();
                  r.onload = () => {
                    if (typeof r.result === 'string') setRawUploadUrl(r.result);
                  };
                  r.readAsDataURL(f);
                  e.target.value = '';
                }}
              />

              <input
                ref={cameraSignInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  const r = new FileReader();
                  r.onload = () => {
                    if (typeof r.result === 'string') setRawUploadUrl(r.result);
                  };
                  r.readAsDataURL(f);
                  e.target.value = '';
                }}
              />

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => uploadInputRef.current?.click()}
                  className="py-4 px-3 rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--surface-input)] hover:bg-[var(--surface-hover)] flex flex-col items-center gap-1.5 text-xs text-[var(--ink-secondary)] transition"
                >
                  <ImagePlus className="w-5 h-5 text-[var(--ink-primary)]" />
                  <span className="font-medium text-[var(--ink-primary)]">
                    Fotoğraftan Seç
                  </span>
                  <span className="text-[10px]">Kağıttaki imza / kaşe</span>
                </button>
                <button
                  type="button"
                  onClick={() => cameraSignInputRef.current?.click()}
                  className="py-4 px-3 rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--surface-input)] hover:bg-[var(--surface-hover)] flex flex-col items-center gap-1.5 text-xs text-[var(--ink-secondary)] transition"
                >
                  <Camera className="w-5 h-5 text-blue-500" />
                  <span className="font-medium text-[var(--ink-primary)]">
                    Kamerayla Çek
                  </span>
                  <span className="text-[10px]">Islak imzayı şeffaf çıkar</span>
                </button>
              </div>

              {extractedStamp && (
                <div className="space-y-3">
                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        { id: 'original', label: 'Orijinal Renk' },
                        { id: 'blue', label: 'Islak Mavi' },
                        { id: 'black', label: 'Siyah' },
                        { id: 'red', label: 'Kırmızı Kaşe' }
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setUploadTint(opt.id)}
                        className={`px-2.5 py-1 rounded-lg border text-xs font-medium transition ${
                          uploadTint === opt.id
                            ? 'bg-[var(--btn-primary-bg)] border-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                            : 'border-[var(--border-subtle)] text-[var(--ink-secondary)]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  <label className="block space-y-1">
                    <div className="flex justify-between text-[11px] text-[var(--ink-secondary)]">
                      <span>Kağıt Temizleme Hassasiyeti</span>
                      <span className="tabular-nums text-[var(--ink-primary)]">
                        %{Math.round(extractSensitivity * 100)}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.15}
                      max={0.85}
                      step={0.05}
                      value={extractSensitivity}
                      onChange={(e) => setExtractSensitivity(Number(e.target.value))}
                      className="w-full"
                    />
                  </label>

                  <div
                    className="p-4 rounded-xl border border-[var(--border-subtle)] flex items-center justify-center min-h-[120px]"
                    style={{
                      backgroundImage:
                        'linear-gradient(45deg, #e5e7eb 25%, transparent 25%), linear-gradient(-45deg, #e5e7eb 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #e5e7eb 75%), linear-gradient(-45deg, transparent 75%, #e5e7eb 75%)',
                      backgroundSize: '16px 16px',
                      backgroundPosition: '0 0, 0 8px, 8px -8px, -8px 0px',
                      backgroundColor: '#ffffff'
                    }}
                  >
                    <img
                      src={extractedStamp.dataUrl}
                      alt="Şeffaf İmza Önizleme"
                      className="max-h-28 object-contain"
                    />
                  </div>

                  <label className="flex items-center justify-between text-xs text-[var(--ink-secondary)] cursor-pointer">
                    <span>Kayıtlı imzalarıma ekle</span>
                    <input
                      type="checkbox"
                      checked={saveToLibrary}
                      onChange={(e) => setSaveToLibrary(e.target.checked)}
                      className="w-4 h-4 accent-blue-500 rounded"
                    />
                  </label>

                  <button
                    type="button"
                    onClick={() =>
                      onPlaceStamp(extractedStamp, saveToLibrary, 'Kaşe / İmza')
                    }
                    className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] font-semibold text-sm transition"
                  >
                    <Check className="w-4 h-4" />
                    Belgeye Yerleştir
                  </button>
                </div>
              )}
            </>
          )}

          {tab === 'saved' && (
            <div className="space-y-2.5">
              {savedSignatures.length === 0 ? (
                <p className="text-center py-10 text-xs text-[var(--ink-muted)]">
                  Henüz kayıtlı imza veya kaşeniz yok. “Çiz” veya “Ayıkla” sekmesinden ekleyebilirsiniz.
                </p>
              ) : (
                savedSignatures.map((sig) => (
                  <div
                    key={sig.id}
                    className="flex items-center justify-between gap-3 p-2.5 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-subtle)]"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        onPlaceStamp(
                          {
                            dataUrl: sig.dataUrl,
                            width: sig.width,
                            height: sig.height
                          },
                          false,
                          sig.name
                        )
                      }
                      className="flex items-center gap-3 flex-1 min-w-0 text-left"
                    >
                      <div className="w-20 h-12 rounded-lg bg-white p-1.5 flex items-center justify-center shrink-0">
                        <img
                          src={sig.dataUrl}
                          alt={sig.name}
                          className="max-h-full max-w-full object-contain"
                        />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-[var(--ink-primary)] truncate">
                          {sig.name}
                        </p>
                        <p className="text-[11px] text-[var(--ink-muted)]">
                          Belgeye yerleştirmek için dokunun
                        </p>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => onDeleteSaved(sig.id)}
                      className="p-2 rounded-lg text-[var(--ink-muted)] hover:text-red-500 hover:bg-red-500/10 transition"
                      aria-label="Sil"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
