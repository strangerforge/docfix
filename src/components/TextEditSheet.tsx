import React, { useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  Check,
  ChevronDown,
  ChevronUp,
  Italic,
  Minus,
  Move,
  Pipette,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  X
} from 'lucide-react';
import { FontFamilyOption, TextRegion, TextStyle } from '../types';
import { InpaintStrength } from '../engine/inpaint';

interface TextEditSheetProps {
  region: TextRegion;
  text: string;
  style: TextStyle;
  strength: InpaintStrength;
  isAiMode: boolean;
  isPickingStyle: boolean;
  busy: boolean;
  onTextChange: (next: string) => void;
  onStyleChange: (next: TextStyle) => void;
  onStrengthChange: (next: InpaintStrength) => void;
  onTogglePickStyle: () => void;
  onTogglePreserveBackground: (preserve: boolean) => void;
  onApply: () => void;
  onDelete: () => void;
  onClose: () => void;
}

const FONT_OPTIONS: Array<{ label: string; value: FontFamilyOption }> = [
  { label: 'Arial (Standart Belge)', value: 'Arial, Helvetica, sans-serif' },
  {
    label: 'Modern Sans (Segoe / Roboto)',
    value: '"Segoe UI", Roboto, "Helvetica Neue", sans-serif'
  },
  {
    label: 'Resmi / Daktilo (Courier)',
    value: '"Courier New", "Liberation Mono", monospace'
  },
  { label: 'Tırnaklı (Times / Georgia)', value: '"Times New Roman", Georgia, serif' },
  { label: 'Geniş Sans (Verdana)', value: 'Verdana, Geneva, sans-serif' },
  { label: 'Sade Belge (Tahoma)', value: 'Tahoma, Geneva, sans-serif' }
];

export const TextEditSheet: React.FC<TextEditSheetProps> = ({
  region,
  text,
  style,
  strength,
  isAiMode,
  isPickingStyle,
  busy,
  onTextChange,
  onStyleChange,
  onStrengthChange,
  onTogglePickStyle,
  onTogglePreserveBackground,
  onApply,
  onDelete,
  onClose
}) => {
  const [showAdvanced, setShowAdvanced] = useState(false);
  const isAddedMode = region.source === 'added' && !region.edited;

  return (
    <aside className="bg-[var(--surface-chrome)] border-t lg:border-t-0 lg:border-l border-[var(--border-subtle)] p-4 space-y-3.5 w-full lg:w-[360px] max-h-[58vh] lg:max-h-full overflow-y-auto safe-pb animate-sheet-in">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="font-semibold text-sm text-[var(--ink-primary)]">
            {isAddedMode ? 'Yeni Metin Ekle' : 'Metni Düzenle'}
          </h3>
          <p className="text-[11px] text-[var(--ink-muted)] mt-0.5 flex items-center gap-1">
            <Move className="w-3 h-3 shrink-0" />
            <span>Canlı önizleme açık · Belge üzerinde sürükleyerek taşıyın</span>
          </p>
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

      {/* Text input */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-xs text-[var(--ink-secondary)]">
          <span>{isAddedMode ? 'Eklenecek Metin' : 'Yeni Metin'}</span>
          {region.text && !isAddedMode && (
            <span className="truncate max-w-[180px] text-[var(--ink-muted)]">
              Eski: “{region.text}”
            </span>
          )}
        </div>
        <textarea
          rows={2}
          value={text}
          onChange={(e) => onTextChange(e.target.value)}
          placeholder="Metni yazın..."
          className="w-full rounded-xl bg-[var(--surface-input)] border border-[var(--border-subtle)] focus:border-blue-500 focus:outline-none px-3 py-2 text-sm text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] resize-none transition"
        />
      </div>

      {/* Eyedropper Style Picker button */}
      <button
        type="button"
        onClick={onTogglePickStyle}
        className={`w-full flex items-center justify-center gap-2 py-2 px-3 rounded-xl border text-xs font-medium transition ${
          isPickingStyle
            ? 'bg-blue-600 border-blue-500 text-white'
            : 'bg-[var(--surface-elevated)] border-[var(--border-subtle)] text-[var(--ink-primary)] hover:border-[var(--border-strong)]'
        }`}
      >
        <Pipette className="w-3.5 h-3.5" />
        <span>
          {isPickingStyle
            ? 'Belgedeki bir yazıya dokunun (İptal için tıkla)'
            : 'Belgedeki Başka Yazıdan Stil ve Renk Kopyala'}
        </span>
      </button>

      {/* Quick size & color strip */}
      <div className="flex items-center gap-2">
        <div className="flex items-center gap-1 bg-[var(--surface-elevated)] border border-[var(--border-subtle)] rounded-xl px-2.5 py-1.5 flex-1">
          <span className="text-[11px] text-[var(--ink-muted)] mr-auto">Punto</span>
          <button
            type="button"
            onClick={() =>
              onStyleChange({
                ...style,
                fontSize: Math.max(8, Number((style.fontSize - 0.5).toFixed(1)))
              })
            }
            className="p-1.5 rounded-lg hover:bg-[var(--surface-hover)] text-[var(--ink-primary)] transition"
            aria-label="Punto küçült"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <span className="w-11 text-center text-xs font-semibold tabular-nums text-[var(--ink-primary)]">
            {style.fontSize}
          </span>
          <button
            type="button"
            onClick={() =>
              onStyleChange({
                ...style,
                fontSize: Math.min(220, Number((style.fontSize + 0.5).toFixed(1)))
              })
            }
            className="p-1.5 rounded-lg hover:bg-[var(--surface-hover)] text-[var(--ink-primary)] transition"
            aria-label="Punto büyüt"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>

        <label className="flex items-center gap-2 bg-[var(--surface-elevated)] border border-[var(--border-subtle)] rounded-xl px-3 py-1.5 cursor-pointer hover:border-[var(--border-strong)] transition">
          <span className="text-[11px] text-[var(--ink-muted)]">Renk</span>
          <input
            type="color"
            value={style.color}
            onChange={(e) => onStyleChange({ ...style, color: e.target.value })}
            className="w-5 h-5 rounded border-0 bg-transparent cursor-pointer"
          />
        </label>
      </div>

      {/* Expandable optional style controls */}
      <button
        type="button"
        onClick={() => setShowAdvanced((v) => !v)}
        className="w-full flex items-center justify-between px-3 py-2 rounded-xl bg-[var(--surface-hover)] hover:bg-[var(--surface-hover-strong)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--ink-primary)] transition"
      >
        <span>Yazı Tipi, Stil ve Konum Ayarları</span>
        {showAdvanced ? (
          <ChevronUp className="w-4 h-4 text-[var(--ink-secondary)]" />
        ) : (
          <ChevronDown className="w-4 h-4 text-[var(--ink-secondary)]" />
        )}
      </button>

      {showAdvanced && (
        <div className="space-y-3.5 p-3.5 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-subtle)]">
          {/* Font family */}
          <label className="block space-y-1.5">
            <span className="text-[11px] text-[var(--ink-muted)]">
              Yazı Karakteri (Font)
            </span>
            <select
              value={style.fontFamily}
              onChange={(e) =>
                onStyleChange({
                  ...style,
                  fontFamily: e.target.value as FontFamilyOption
                })
              }
              className="w-full rounded-lg bg-[var(--surface-input)] border border-[var(--border-subtle)] px-2.5 py-2 text-xs text-[var(--ink-primary)] focus:border-blue-500 focus:outline-none"
            >
              {FONT_OPTIONS.map((f) => (
                <option key={f.value} value={f.value}>
                  {f.label}
                </option>
              ))}
            </select>
          </label>

          {/* Weight / Italic / Align */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() =>
                  onStyleChange({
                    ...style,
                    fontWeight: style.fontWeight === '700' ? '400' : '700'
                  })
                }
                className={`p-2 rounded-lg border text-xs transition ${
                  style.fontWeight === '700'
                    ? 'bg-[var(--btn-primary-bg)] border-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                    : 'bg-[var(--surface-input)] border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                }`}
                title="Kalın"
              >
                <Bold className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() =>
                  onStyleChange({
                    ...style,
                    fontStyle: style.fontStyle === 'italic' ? 'normal' : 'italic'
                  })
                }
                className={`p-2 rounded-lg border text-xs transition ${
                  style.fontStyle === 'italic'
                    ? 'bg-[var(--btn-primary-bg)] border-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                    : 'bg-[var(--surface-input)] border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                }`}
                title="Eğik"
              >
                <Italic className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="flex items-center gap-1">
              {(['left', 'center', 'right'] as const).map((al) => {
                const Icon =
                  al === 'left'
                    ? AlignLeft
                    : al === 'center'
                    ? AlignCenter
                    : AlignRight;
                return (
                  <button
                    key={al}
                    type="button"
                    onClick={() =>
                      onStyleChange({
                        ...style,
                        align: al,
                        offsetX: al !== 'left' ? 0 : style.offsetX
                      })
                    }
                    className={`p-2 rounded-lg border transition ${
                      style.align === al
                        ? 'bg-[var(--btn-primary-bg)] border-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                        : 'bg-[var(--surface-input)] border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                  </button>
                );
              })}
            </div>
          </div>

          {/* Letter spacing & horizontal width scale */}
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <div className="flex justify-between text-[11px] text-[var(--ink-muted)] mb-1.5">
                <span>Harf Aralığı</span>
                <span className="tabular-nums text-[var(--ink-primary)]">
                  {style.letterSpacing}px
                </span>
              </div>
              <input
                type="range"
                min={-3}
                max={18}
                step={0.5}
                value={style.letterSpacing}
                onChange={(e) =>
                  onStyleChange({
                    ...style,
                    letterSpacing: Number(e.target.value)
                  })
                }
                className="w-full"
              />
            </label>

            <label className="block">
              <div className="flex justify-between text-[11px] text-[var(--ink-muted)] mb-1.5">
                <span>Harf Genişliği</span>
                <span className="tabular-nums text-[var(--ink-primary)]">
                  {Math.round((style.scaleX ?? 1) * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0.65}
                max={1.35}
                step={0.02}
                value={style.scaleX ?? 1}
                onChange={(e) =>
                  onStyleChange({ ...style, scaleX: Number(e.target.value) })
                }
                className="w-full"
              />
            </label>
          </div>

          {/* Rotation */}
          <label className="block">
            <div className="flex justify-between text-[11px] text-[var(--ink-muted)] mb-1.5">
              <span>Eğim Açısı</span>
              <span className="tabular-nums text-[var(--ink-primary)]">
                {style.rotation}°
              </span>
            </div>
            <input
              type="range"
              min={-15}
              max={15}
              step={0.5}
              value={style.rotation}
              onChange={(e) =>
                onStyleChange({ ...style, rotation: Number(e.target.value) })
              }
              className="w-full"
            />
          </label>

          {/* Fine X/Y offset */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-[11px] text-[var(--ink-muted)]">
              <span>Konum ({style.offsetX}px, {style.offsetY}px)</span>
              {(style.offsetX !== 0 || style.offsetY !== 0) && (
                <button
                  type="button"
                  onClick={() => onStyleChange({ ...style, offsetX: 0, offsetY: 0 })}
                  className="inline-flex items-center gap-1 text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                >
                  <RotateCcw className="w-3 h-3" />
                  Sıfırla
                </button>
              )}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <input
                type="range"
                min={-160}
                max={160}
                value={Math.max(-160, Math.min(160, style.offsetX))}
                onChange={(e) =>
                  onStyleChange({ ...style, offsetX: Number(e.target.value) })
                }
                className="w-full"
                aria-label="Yatay kaydır"
              />
              <input
                type="range"
                min={-160}
                max={160}
                value={Math.max(-160, Math.min(160, style.offsetY))}
                onChange={(e) =>
                  onStyleChange({ ...style, offsetY: Number(e.target.value) })
                }
                className="w-full"
                aria-label="Dikey kaydır"
              />
            </div>
          </div>

          {/* Inpaint strength & natural blend */}
          <div className="space-y-2.5 pt-2.5 border-t border-[var(--border-subtle)]">
            <label className="flex items-center justify-between text-xs text-[var(--ink-secondary)] cursor-pointer">
              <span>Arka planı silmeden üzerine yaz</span>
              <input
                type="checkbox"
                checked={Boolean(region.preserveBackground)}
                onChange={(e) => onTogglePreserveBackground(e.target.checked)}
                className="w-4 h-4 accent-blue-500 rounded"
              />
            </label>

            {!region.preserveBackground && (
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[var(--ink-muted)]">Desen Temizleme</span>
                <div className="flex rounded-lg overflow-hidden border border-[var(--border-subtle)] bg-[var(--surface-input)]">
                  <button
                    type="button"
                    onClick={() => onStrengthChange('natural')}
                    className={`px-2.5 py-1 transition ${
                      strength === 'natural'
                        ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] font-semibold'
                        : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                    }`}
                  >
                    Doğal Desen
                  </button>
                  <button
                    type="button"
                    onClick={() => onStrengthChange('strong')}
                    className={`px-2.5 py-1 transition ${
                      strength === 'strong'
                        ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] font-semibold'
                        : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                    }`}
                  >
                    Tam Temizle
                  </button>
                </div>
              </div>
            )}

            <label className="flex items-center justify-between text-xs text-[var(--ink-secondary)] cursor-pointer">
              <span>Kağıt dokusuyla doğal harmanla</span>
              <input
                type="checkbox"
                checked={style.naturalBlend}
                onChange={(e) =>
                  onStyleChange({ ...style, naturalBlend: e.target.checked })
                }
                className="w-4 h-4 accent-blue-500 rounded"
              />
            </label>
          </div>
        </div>
      )}

      {isAiMode && !region.preserveBackground && (
        <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-600 dark:text-amber-200">
          <Sparkles className="w-3.5 h-3.5 shrink-0 text-amber-500" />
          <span>Yapay Zeka modu açık: Desen tamamlama internet üzerinden uygulanır.</span>
        </div>
      )}

      {/* Primary actions */}
      <div className="flex items-center gap-2 pt-1">
        {!isAddedMode && (
          <button
            type="button"
            disabled={busy}
            onClick={onDelete}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-red-500/10 border border-red-500/25 text-red-500 text-xs font-medium hover:bg-red-500/20 transition disabled:opacity-45"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Sil
          </button>
        )}

        <button
          type="button"
          disabled={busy || !text.trim()}
          onClick={onApply}
          className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] text-sm font-semibold hover:bg-[var(--btn-primary-hover)] active:scale-[0.99] transition disabled:opacity-45"
        >
          <Check className="w-4 h-4" />
          {busy ? 'İşleniyor...' : 'Uygula'}
        </button>
      </div>
    </aside>
  );
};
