import React, { useEffect, useRef, useState } from 'react';
import { Check, Droplets, Layers, X } from 'lucide-react';
import { UiLanguage, WatermarkConfig } from '../types';
import { DEFAULT_WATERMARK, drawWatermarkOnCanvas } from '../engine/watermark';

interface WatermarkModalProps {
  open: boolean;
  pageCount: number;
  uiLanguage: UiLanguage;
  busy?: boolean;
  onClose: () => void;
  onApply: (config: WatermarkConfig, applyAllPages: boolean, asLayer: boolean) => void;
}

const PRESETS_TR = [
  'SADECE KİRA SÖZLEŞMESİ İÇİNDİR',
  'SADECE BİLGİ AMAÇLIDIR',
  'TASLAK',
  'GİZLİ',
  'KOPYA / SURET'
];

const PRESETS_EN = [
  'FOR VERIFICATION ONLY',
  'CONFIDENTIAL',
  'DRAFT',
  'DO NOT COPY',
  'SAMPLE COPY'
];

const COLORS = [
  { hex: '#b91c1c', labelTr: 'Kırmızı', labelEn: 'Red' },
  { hex: '#1d4ed8', labelTr: 'Mavi', labelEn: 'Blue' },
  { hex: '#111827', labelTr: 'Siyah', labelEn: 'Black' },
  { hex: '#475569', labelTr: 'Gri', labelEn: 'Gray' }
];

export const WatermarkModal: React.FC<WatermarkModalProps> = ({
  open,
  pageCount,
  uiLanguage,
  busy,
  onClose,
  onApply
}) => {
  const isEn = uiLanguage === 'en';
  const [config, setConfig] = useState<WatermarkConfig>(DEFAULT_WATERMARK);
  const [applyAllPages, setApplyAllPages] = useState(pageCount > 1);
  const [asLayer, setAsLayer] = useState(true);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (open) {
      setApplyAllPages(pageCount > 1);
    }
  }, [open, pageCount]);

  useEffect(() => {
    if (!open) return;
    const canvas = previewCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Subtle fake document lines so user sees watermark readability clearly
    ctx.fillStyle = '#e5e7eb';
    for (let i = 0; i < 6; i++) {
      ctx.fillRect(28, 28 + i * 24, canvas.width - 56 - (i % 2) * 60, 8);
    }

    drawWatermarkOnCanvas(ctx, canvas.width, canvas.height, config);
  }, [open, config]);

  if (!open) return null;

  const presets = isEn ? PRESETS_EN : PRESETS_TR;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isEn ? 'Security Watermark' : 'Filigran Ekle'}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4"
    >
      <div className="w-full sm:max-w-lg bg-[var(--surface-panel)] border border-[var(--border-strong)] rounded-t-2xl sm:rounded-2xl max-h-[90vh] flex flex-col shadow-[var(--shadow-popover)] animate-sheet-in">
        <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--border-subtle)]">
          <div className="flex items-center gap-2">
            <Droplets className="w-4 h-4 text-blue-500" />
            <h3 className="text-base font-semibold text-[var(--ink-primary)]">
              {isEn ? 'Security Watermark' : 'Filigran (Watermark)'}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] transition"
            aria-label={isEn ? 'Close' : 'Kapat'}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4 safe-pb">
          {/* Live Preview */}
          <div className="rounded-xl overflow-hidden border border-[var(--border-strong)] bg-white">
            <canvas
              ref={previewCanvasRef}
              width={480}
              height={180}
              className="w-full h-36 object-cover block"
            />
          </div>

          {/* Preset chips */}
          <div className="flex flex-wrap gap-1.5">
            {presets.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setConfig((c) => ({ ...c, text: p }))}
                className={`px-2.5 py-1 rounded-lg border text-[11px] font-medium transition ${
                  config.text === p
                    ? 'bg-[var(--btn-primary-bg)] border-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                    : 'bg-[var(--surface-input)] border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                }`}
              >
                {p}
              </button>
            ))}
          </div>

          {/* Custom text */}
          <label className="block space-y-1">
            <span className="text-xs text-[var(--ink-secondary)]">
              {isEn ? 'Watermark Text' : 'Filigran Metni'}
            </span>
            <input
              type="text"
              value={config.text}
              onChange={(e) => setConfig((c) => ({ ...c, text: e.target.value }))}
              placeholder={isEn ? 'e.g. FOR RENTAL CONTRACT ONLY' : 'ör. SADECE KİRA SÖZLEŞMESİ İÇİNDİR'}
              className="w-full rounded-xl bg-[var(--surface-input)] border border-[var(--border-subtle)] focus:border-blue-500 focus:outline-none px-3 py-2 text-sm text-[var(--ink-primary)]"
            />
          </label>

          {/* Layout & Color */}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <span className="text-xs text-[var(--ink-secondary)]">
                {isEn ? 'Layout' : 'Yerleşim'}
              </span>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setConfig((c) => ({ ...c, layout: 'tiled' }))}
                  className={`py-1.5 rounded-lg border text-xs font-medium transition ${
                    config.layout === 'tiled'
                      ? 'bg-[var(--btn-primary-bg)] border-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                      : 'bg-[var(--surface-input)] border-[var(--border-subtle)] text-[var(--ink-secondary)]'
                  }`}
                >
                  {isEn ? 'Tiled' : 'Tekrarlı'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfig((c) => ({ ...c, layout: 'single' }))}
                  className={`py-1.5 rounded-lg border text-xs font-medium transition ${
                    config.layout === 'single'
                      ? 'bg-[var(--btn-primary-bg)] border-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                      : 'bg-[var(--surface-input)] border-[var(--border-subtle)] text-[var(--ink-secondary)]'
                  }`}
                >
                  {isEn ? 'Center' : 'Merkez'}
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <span className="text-xs text-[var(--ink-secondary)]">
                {isEn ? 'Color' : 'Renk'}
              </span>
              <div className="flex items-center gap-1.5">
                {COLORS.map((c) => (
                  <button
                    key={c.hex}
                    type="button"
                    onClick={() => setConfig((prev) => ({ ...prev, color: c.hex }))}
                    title={isEn ? c.labelEn : c.labelTr}
                    className={`w-7 h-7 rounded-full border-2 transition ${
                      config.color === c.hex
                        ? 'border-blue-500 scale-110'
                        : 'border-[var(--border-strong)]'
                    }`}
                    style={{ backgroundColor: c.hex }}
                  />
                ))}
              </div>
            </div>
          </div>

          {/* Sliders */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="block space-y-1">
              <div className="flex justify-between text-[11px] text-[var(--ink-secondary)]">
                <span>{isEn ? 'Opacity' : 'Şeffaflık'}</span>
                <span className="tabular-nums text-[var(--ink-primary)]">
                  %{Math.round(config.opacity * 100)}
                </span>
              </div>
              <input
                type="range"
                min={0.08}
                max={0.55}
                step={0.02}
                value={config.opacity}
                onChange={(e) =>
                  setConfig((c) => ({ ...c, opacity: Number(e.target.value) }))
                }
                className="w-full"
              />
            </label>

            <label className="block space-y-1">
              <div className="flex justify-between text-[11px] text-[var(--ink-secondary)]">
                <span>{isEn ? 'Angle' : 'Açı'}</span>
                <span className="tabular-nums text-[var(--ink-primary)]">
                  {config.angle}°
                </span>
              </div>
              <input
                type="range"
                min={-60}
                max={60}
                step={2}
                value={config.angle}
                onChange={(e) =>
                  setConfig((c) => ({ ...c, angle: Number(e.target.value) }))
                }
                className="w-full"
              />
            </label>

            <label className="block space-y-1">
              <div className="flex justify-between text-[11px] text-[var(--ink-secondary)]">
                <span>{isEn ? 'Size' : 'Boyut'}</span>
                <span className="tabular-nums text-[var(--ink-primary)]">
                  {config.fontSize.toFixed(1)}
                </span>
              </div>
              <input
                type="range"
                min={2.2}
                max={9.5}
                step={0.3}
                value={config.fontSize}
                onChange={(e) =>
                  setConfig((c) => ({ ...c, fontSize: Number(e.target.value) }))
                }
                className="w-full"
              />
            </label>
          </div>

          {/* Toggles */}
          <div className="space-y-2 pt-1 border-t border-[var(--border-subtle)]">
            <label className="flex items-center justify-between text-xs text-[var(--ink-secondary)] cursor-pointer">
              <span>{isEn ? 'Append today’s date automatically' : 'Bugünün tarihini otomatik ekle'}</span>
              <input
                type="checkbox"
                checked={config.includeDate}
                onChange={(e) =>
                  setConfig((c) => ({ ...c, includeDate: e.target.checked }))
                }
                className="w-4 h-4 accent-blue-500 rounded"
              />
            </label>

            <label className="flex items-center justify-between text-xs text-[var(--ink-secondary)] cursor-pointer">
              <span className="inline-flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5" />
                {isEn
                  ? 'Add as editable layer (can hide/remove later)'
                  : 'Düzenlenebilir katman olarak ekle (sonra gizlenebilir/silinebilir)'}
              </span>
              <input
                type="checkbox"
                checked={asLayer}
                onChange={(e) => setAsLayer(e.target.checked)}
                className="w-4 h-4 accent-blue-500 rounded"
              />
            </label>

            {pageCount > 1 && (
              <label className="flex items-center justify-between text-xs text-[var(--ink-secondary)] cursor-pointer">
                <span>
                  {isEn
                    ? `Apply to all ${pageCount} pages`
                    : `Tüm sayfalara uygula (${pageCount} sayfa)`}
                </span>
                <input
                  type="checkbox"
                  checked={applyAllPages}
                  onChange={(e) => setApplyAllPages(e.target.checked)}
                  className="w-4 h-4 accent-blue-500 rounded"
                />
              </label>
            )}
          </div>
        </div>

        <div className="shrink-0 px-5 py-3.5 border-t border-[var(--border-subtle)] bg-[var(--surface-panel)] rounded-b-2xl safe-pb">
          <button
            type="button"
            disabled={busy || !config.text.trim()}
            onClick={() => onApply(config, applyAllPages, asLayer)}
            className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] font-semibold text-sm hover:bg-[var(--btn-primary-hover)] transition disabled:opacity-45"
          >
            <Check className="w-4 h-4" />
            {busy
              ? isEn
                ? 'Applying...'
                : 'Uygulanıyor...'
              : isEn
              ? 'Apply Watermark'
              : 'Filigranı Uygula'}
          </button>
        </div>
      </div>
    </div>
  );
};
