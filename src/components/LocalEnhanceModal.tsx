import React, { useMemo, useRef, useState } from 'react';
import { Cpu, Sparkles, Trash2, Upload, Wand2, X } from 'lucide-react';
import { UiLanguage } from '../types';
import {
  clearSavedLocalOnnxMeta,
  detectLocalEngineCapabilities,
  getSavedLocalOnnxMeta,
  LocalOnnxModelMeta,
  validateAndRegisterLocalOnnx
} from '../engine/localEnhance';

interface LocalEnhanceModalProps {
  open: boolean;
  uiLanguage: UiLanguage;
  busy?: boolean;
  onClose: () => void;
  onRunSuperResolve: (strength: number) => Promise<void>;
  onRunDenoise: () => Promise<void>;
  onRunAdaptiveShadow: () => Promise<void>;
}

export const LocalEnhanceModal: React.FC<LocalEnhanceModalProps> = ({
  open,
  uiLanguage,
  busy,
  onClose,
  onRunSuperResolve,
  onRunDenoise,
  onRunAdaptiveShadow
}) => {
  const isEn = uiLanguage === 'en';
  const caps = useMemo(() => detectLocalEngineCapabilities(), []);
  const [strength, setStrength] = useState(0.75);
  const [onnxMeta, setOnnxMeta] = useState<LocalOnnxModelMeta | null>(() =>
    getSavedLocalOnnxMeta()
  );
  const [onnxErr, setOnnxErr] = useState<string | null>(null);
  const onnxInputRef = useRef<HTMLInputElement | null>(null);

  if (!open) return null;

  const handleOnnxPick = async (file: File | undefined) => {
    if (!file) return;
    setOnnxErr(null);
    try {
      const meta = await validateAndRegisterLocalOnnx(file);
      setOnnxMeta(meta);
    } catch (err) {
      setOnnxErr(err instanceof Error ? err.message : 'ONNX doğrulanamadı.');
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isEn ? 'On-Device Enhancement Engine' : 'Cihaz İçi Gelişmiş Netleştirme Motoru'}
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4"
    >
      <div className="w-full sm:max-w-lg bg-[var(--surface-panel)] border border-[var(--border-strong)] rounded-t-2xl sm:rounded-2xl max-h-[88vh] flex flex-col shadow-[var(--shadow-popover)] animate-sheet-in">
        <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--border-subtle)]">
          <div className="flex items-center gap-2">
            <Cpu className="w-4 h-4 text-emerald-500" />
            <h3 className="text-base font-semibold text-[var(--ink-primary)]">
              {isEn ? 'On-Device Enhance Engine' : 'Cihaz İçi Netleştirme Motoru'}
            </h3>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="p-1.5 rounded-lg text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] transition"
            aria-label={isEn ? 'Close' : 'Kapat'}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4 safe-pb">
          {/* Hardware Capabilities Strip */}
          <div className="flex flex-wrap gap-1.5 text-[11px]">
            <span
              className={`px-2 py-0.5 rounded-md border font-mono ${
                caps.webgpu
                  ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-500'
                  : 'bg-[var(--surface-input)] border-[var(--border-subtle)] text-[var(--ink-muted)]'
              }`}
            >
              WebGPU: {caps.webgpu ? 'ON' : 'Fallback'}
            </span>
            <span
              className={`px-2 py-0.5 rounded-md border font-mono ${
                caps.webgl2
                  ? 'bg-blue-500/15 border-blue-500/30 text-blue-500'
                  : 'bg-[var(--surface-input)] border-[var(--border-subtle)] text-[var(--ink-muted)]'
              }`}
            >
              WebGL2: {caps.webgl2 ? 'ON' : 'OFF'}
            </span>
            <span
              className={`px-2 py-0.5 rounded-md border font-mono ${
                caps.wasmSimd
                  ? 'bg-indigo-500/15 border-indigo-500/30 text-indigo-500'
                  : 'bg-[var(--surface-input)] border-[var(--border-subtle)] text-[var(--ink-muted)]'
              }`}
            >
              WASM SIMD: {caps.wasmSimd ? 'ON' : 'OFF'}
            </span>
            <span className="px-2 py-0.5 rounded-md border bg-[var(--surface-input)] border-[var(--border-subtle)] text-[var(--ink-secondary)] font-mono">
              {caps.hardwareConcurrency} Threads
            </span>
          </div>

          {/* 2x Super Resolution */}
          <div className="p-3.5 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-subtle)] space-y-3">
            <div>
              <p className="text-xs font-semibold text-[var(--ink-primary)]">
                {isEn
                  ? '2× Super-Resolution & Text Crispness'
                  : '2× Süper-Çözünürlük ve Bulanık Yazı Netleştirme'}
              </p>
              <p className="text-[11px] text-[var(--ink-muted)] mt-0.5">
                {isEn
                  ? 'Upscales low-res document photos and sharpens letter edges locally without amplifying paper noise.'
                  : 'Düşük çözünürlüklü bulanık belge fotoğraflarını yerel olarak büyütüp harf kenarlarını keskinleştirir.'}
              </p>
            </div>
            <label className="block space-y-1">
              <div className="flex justify-between text-[11px] text-[var(--ink-secondary)]">
                <span>{isEn ? 'Sharpness Strength' : 'Netlik Gücü'}</span>
                <span className="tabular-nums">%{Math.round(strength * 100)}</span>
              </div>
              <input
                type="range"
                min={0.3}
                max={1.2}
                step={0.05}
                value={strength}
                onChange={(e) => setStrength(Number(e.target.value))}
                className="w-full"
              />
            </label>
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                await onRunSuperResolve(strength);
                onClose();
              }}
              className="w-full flex items-center justify-center gap-1.5 py-2 rounded-xl bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] text-xs font-semibold hover:bg-[var(--btn-primary-hover)] transition disabled:opacity-45"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {busy
                ? isEn
                  ? 'Processing...'
                  : 'İşleniyor...'
                : isEn
                ? 'Apply 2× Text Super-Resolution'
                : '2× Metin Netleştirme Uygula'}
            </button>
          </div>

          {/* Quick Local Filters */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                await onRunAdaptiveShadow();
                onClose();
              }}
              className="p-3 rounded-xl bg-[var(--surface-elevated)] hover:bg-[var(--surface-hover)] border border-[var(--border-subtle)] text-left space-y-1 transition disabled:opacity-45"
            >
              <p className="text-xs font-semibold text-[var(--ink-primary)] inline-flex items-center gap-1.5">
                <Wand2 className="w-3.5 h-3.5 text-blue-500" />
                {isEn ? 'Adaptive Shadow Clean' : 'Adaptif Gölge Temizle'}
              </p>
              <p className="text-[11px] text-[var(--ink-muted)]">
                {isEn
                  ? 'Removes yellow light & phone shadows.'
                  : 'Sarı ışığı ve telefon gölgesini temizler.'}
              </p>
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                await onRunDenoise();
                onClose();
              }}
              className="p-3 rounded-xl bg-[var(--surface-elevated)] hover:bg-[var(--surface-hover)] border border-[var(--border-subtle)] text-left space-y-1 transition disabled:opacity-45"
            >
              <p className="text-xs font-semibold text-[var(--ink-primary)] inline-flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-emerald-500" />
                {isEn ? 'Bilateral Denoise' : 'Gürültü / Kumlanma Temizle'}
              </p>
              <p className="text-[11px] text-[var(--ink-muted)]">
                {isEn
                  ? 'Smooths JPEG grain while keeping letters crisp.'
                  : 'Yazıları bozmadan JPEG kumlanmasını giderir.'}
              </p>
            </button>
          </div>

          {/* Optional Local ONNX Model Slot (100% offline, user-supplied file) */}
          <div className="p-3.5 rounded-xl bg-[var(--surface-input)] border border-[var(--border-subtle)] space-y-2">
            <p className="text-xs font-semibold text-[var(--ink-primary)]">
              {isEn ? 'Optional Local ONNX Model File (Offline)' : 'Opsiyonel Yerel ONNX Model Dosyası (Çevrimdışı)'}
            </p>
            <p className="text-[11px] text-[var(--ink-muted)] leading-relaxed">
              {isEn
                ? 'DocFix makes zero external downloads. You may optionally attach a local .onnx model file from your device.'
                : 'DocFix internetten model indirmez. İsterseniz cihazınızdaki bir .onnx model dosyasını tamamen yerel olarak bağlayabilirsiniz.'}
            </p>
            <input
              ref={onnxInputRef}
              type="file"
              accept=".onnx"
              className="hidden"
              onChange={(e) => {
                handleOnnxPick(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
            {onnxMeta ? (
              <div className="flex items-center justify-between gap-2 p-2 rounded-lg bg-[var(--surface-panel)] border border-[var(--border-subtle)] text-xs">
                <div className="min-w-0">
                  <p className="font-mono font-medium text-[var(--ink-primary)] truncate">
                    {onnxMeta.name}
                  </p>
                  <p className="text-[10px] text-[var(--ink-muted)]">
                    {(onnxMeta.sizeBytes / (1024 * 1024)).toFixed(2)} MB ·{' '}
                    {isEn ? 'Verified local ONNX' : 'Doğrulanmış yerel ONNX'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    clearSavedLocalOnnxMeta();
                    setOnnxMeta(null);
                  }}
                  className="p-1.5 rounded-lg text-[var(--ink-muted)] hover:text-rose-500"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => onnxInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--surface-hover)] hover:bg-[var(--surface-hover-strong)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--ink-primary)] transition"
              >
                <Upload className="w-3.5 h-3.5" />
                {isEn ? 'Attach Local .onnx File' : 'Yerel .onnx Dosyası Bağla'}
              </button>
            )}
            {onnxErr && <p className="text-[11px] text-rose-500">{onnxErr}</p>}
          </div>
        </div>
      </div>
    </div>
  );
};
