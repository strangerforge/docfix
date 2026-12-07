import React from 'react';
import {
  Check,
  FlipHorizontal2,
  FlipVertical2,
  RotateCcw,
  X
} from 'lucide-react';
import { DEFAULT_ADJUSTMENTS, ImageAdjustments } from '../types';
import { FILTER_PRESETS } from '../engine/filters';

interface AdjustmentsPanelProps {
  adjustments: ImageAdjustments;
  angleDeg: number;
  onChange: (next: ImageAdjustments) => void;
  onChangeAngle: (deg: number) => void;
  onFlip: (axis: 'h' | 'v') => void;
  onApply: () => void;
  onCancel: () => void;
  busy?: boolean;
}

export const AdjustmentsPanel: React.FC<AdjustmentsPanelProps> = ({
  adjustments,
  angleDeg,
  onChange,
  onChangeAngle,
  onFlip,
  onApply,
  onCancel,
  busy
}) => {
  return (
    <aside className="bg-[var(--surface-chrome)] border-t lg:border-t-0 lg:border-l border-[var(--border-subtle)] p-4 space-y-4 w-full lg:w-[320px] max-h-[54vh] lg:max-h-full overflow-y-auto safe-pb animate-sheet-in">
      <div className="flex items-center justify-between">
        <h3 className="font-semibold text-sm text-[var(--ink-primary)]">
          Filtre, Açı ve Yön
        </h3>
        <button
          type="button"
          onClick={onCancel}
          className="p-1.5 rounded-lg text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] transition"
          aria-label="Kapat"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Presets */}
      <div className="space-y-2">
        <p className="text-[11px] text-[var(--ink-muted)]">Hazır Filtreler</p>
        <div className="flex flex-wrap gap-1.5">
          {FILTER_PRESETS.map((p) => {
            const active = adjustments.preset === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => onChange({ ...adjustments, preset: p.id })}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition ${
                  active
                    ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                    : 'bg-[var(--surface-elevated)] border border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:border-[var(--border-strong)]'
                }`}
              >
                {p.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Fine Angle & Flip controls */}
      <div className="space-y-2.5 p-3 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-subtle)]">
        <label className="block">
          <div className="flex justify-between text-xs text-[var(--ink-secondary)] mb-1.5">
            <span>İnce Açı Düzeltme</span>
            <span className="tabular-nums text-[var(--ink-primary)]">
              {angleDeg > 0 ? `+${angleDeg}°` : `${angleDeg}°`}
            </span>
          </div>
          <input
            type="range"
            min={-15}
            max={15}
            step={0.5}
            value={angleDeg}
            onChange={(e) => onChangeAngle(Number(e.target.value))}
            className="w-full"
          />
        </label>

        <div className="grid grid-cols-2 gap-2 pt-1">
          <button
            type="button"
            disabled={busy}
            onClick={() => onFlip('h')}
            className="inline-flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-lg bg-[var(--surface-input)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-xs text-[var(--ink-primary)] transition disabled:opacity-45"
          >
            <FlipHorizontal2 className="w-3.5 h-3.5" />
            Yatay Çevir
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => onFlip('v')}
            className="inline-flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-lg bg-[var(--surface-input)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-xs text-[var(--ink-primary)] transition disabled:opacity-45"
          >
            <FlipVertical2 className="w-3.5 h-3.5" />
            Dikey Çevir
          </button>
        </div>
      </div>

      {/* Sliders */}
      <div className="space-y-3.5 pt-1">
        {(
          [
            { key: 'brightness', label: 'Parlaklık', min: -50, max: 50 },
            { key: 'contrast', label: 'Kontrast', min: -50, max: 50 },
            { key: 'saturation', label: 'Renk Canlılığı', min: -100, max: 100 },
            { key: 'sharpness', label: 'Keskinlik (Uygula sonrası)', min: 0, max: 100 }
          ] as const
        ).map((item) => (
          <label key={item.key} className="block">
            <div className="flex justify-between text-xs text-[var(--ink-secondary)] mb-1.5">
              <span>{item.label}</span>
              <span className="tabular-nums text-[var(--ink-primary)]">
                {adjustments[item.key]}
              </span>
            </div>
            <input
              type="range"
              min={item.min}
              max={item.max}
              value={adjustments[item.key]}
              onChange={(e) =>
                onChange({ ...adjustments, [item.key]: Number(e.target.value) })
              }
              className="w-full"
            />
          </label>
        ))}
      </div>

      <div className="flex items-center gap-2 pt-2">
        <button
          type="button"
          onClick={() => {
            onChange(DEFAULT_ADJUSTMENTS);
            onChangeAngle(0);
          }}
          className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-[var(--surface-hover)] hover:bg-[var(--surface-hover-strong)] text-[var(--ink-primary)] text-xs font-medium transition"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          Sıfırla
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={onApply}
          className="flex-[1.5] flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] text-xs font-semibold hover:bg-[var(--btn-primary-hover)] transition disabled:opacity-45"
        >
          <Check className="w-4 h-4" />
          {busy ? 'Uygulanıyor...' : 'Uygula'}
        </button>
      </div>
    </aside>
  );
};
