import React from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Droplets,
  Eye,
  EyeOff,
  Highlighter,
  Image as ImageIcon,
  Layers,
  Trash2,
  Type,
  X
} from 'lucide-react';
import { CanvasLayer, UiLanguage } from '../types';

interface LayersPanelProps {
  layers: CanvasLayer[];
  selectedLayerId: string | null;
  uiLanguage: UiLanguage;
  busy?: boolean;
  onSelectLayer: (id: string | null) => void;
  onUpdateLayer: (id: string, patch: Partial<CanvasLayer>) => void;
  onMoveLayer: (id: string, direction: 'up' | 'down') => void;
  onDeleteLayer: (id: string) => void;
  onFlattenAll: () => void;
  onClose: () => void;
}

export const LayersPanel: React.FC<LayersPanelProps> = ({
  layers,
  selectedLayerId,
  uiLanguage,
  busy,
  onSelectLayer,
  onUpdateLayer,
  onMoveLayer,
  onDeleteLayer,
  onFlattenAll,
  onClose
}) => {
  const isEn = uiLanguage === 'en';
  const selected = layers.find((l) => l.id === selectedLayerId) ?? null;

  const iconFor = (kind: CanvasLayer['kind']) => {
    if (kind === 'watermark') return <Droplets className="w-3.5 h-3.5 text-blue-500" />;
    if (kind === 'annotation') return <Highlighter className="w-3.5 h-3.5 text-amber-500" />;
    if (kind === 'text') return <Type className="w-3.5 h-3.5 text-emerald-500" />;
    return <ImageIcon className="w-3.5 h-3.5 text-purple-500" />;
  };

  return (
    <aside className="bg-[var(--surface-chrome)] border-t lg:border-t-0 lg:border-l border-[var(--border-subtle)] p-4 space-y-4 w-full lg:w-[320px] max-h-[54vh] lg:max-h-full overflow-y-auto safe-pb animate-sheet-in">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Layers className="w-4 h-4 text-blue-500" />
          <h3 className="font-semibold text-sm text-[var(--ink-primary)]">
            {isEn ? `Editable Layers (${layers.length})` : `Nesne Katmanları (${layers.length})`}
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

      <p className="text-[11px] text-[var(--ink-muted)] leading-relaxed">
        {isEn
          ? 'Stamps, watermarks, annotations, QR codes, and form text stay editable until exported or flattened.'
          : 'İmza, kaşe, filigran, işaretleme, QR ve form yazıları dışa aktarılana kadar taşınabilir, gizlenebilir veya silinebilir.'}
      </p>

      {layers.length === 0 ? (
        <div className="rounded-xl bg-[var(--surface-input)] border border-[var(--border-subtle)] p-5 text-center text-xs text-[var(--ink-muted)]">
          {isEn
            ? 'No editable layers on this page yet.'
            : 'Bu sayfada henüz düzenlenebilir katman yok.'}
        </div>
      ) : (
        <div className="space-y-2">
          {[...layers].reverse().map((layer, revIdx) => {
            const origIdx = layers.length - 1 - revIdx;
            const isSel = layer.id === selectedLayerId;
            return (
              <div
                key={layer.id}
                onClick={() => onSelectLayer(layer.id)}
                className={`p-2.5 rounded-xl border cursor-pointer transition ${
                  isSel
                    ? 'bg-blue-500/10 border-blue-500/50'
                    : 'bg-[var(--surface-elevated)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    {iconFor(layer.kind)}
                    <span className="text-xs font-medium text-[var(--ink-primary)] truncate">
                      {layer.label}
                    </span>
                  </div>
                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onUpdateLayer(layer.id, { visible: !layer.visible });
                      }}
                      className="p-1 rounded-md text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)]"
                      title={layer.visible ? (isEn ? 'Hide' : 'Gizle') : isEn ? 'Show' : 'Göster'}
                    >
                      {layer.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5 opacity-50" />}
                    </button>
                    <button
                      type="button"
                      disabled={origIdx === layers.length - 1}
                      onClick={(e) => {
                        e.stopPropagation();
                        onMoveLayer(layer.id, 'up');
                      }}
                      className="p-1 rounded-md text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] disabled:opacity-30"
                      title={isEn ? 'Bring Forward' : 'Öne Al'}
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={origIdx === 0}
                      onClick={(e) => {
                        e.stopPropagation();
                        onMoveLayer(layer.id, 'down');
                      }}
                      className="p-1 rounded-md text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] disabled:opacity-30"
                      title={isEn ? 'Send Backward' : 'Arkaya Al'}
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteLayer(layer.id);
                      }}
                      className="p-1 rounded-md text-[var(--ink-muted)] hover:text-rose-500 hover:bg-rose-500/10"
                      title={isEn ? 'Delete Layer' : 'Katmanı Sil'}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {selected && (
        <div className="p-3 rounded-xl bg-[var(--surface-input)] border border-[var(--border-subtle)] space-y-2.5">
          <p className="text-[11px] font-semibold text-[var(--ink-primary)] truncate">
            {isEn ? 'Selected:' : 'Seçili:'} {selected.label}
          </p>

          <label className="block space-y-1">
            <div className="flex justify-between text-[11px] text-[var(--ink-secondary)]">
              <span>{isEn ? 'Opacity' : 'Şeffaflık'}</span>
              <span className="tabular-nums">%{Math.round(selected.opacity * 100)}</span>
            </div>
            <input
              type="range"
              min={0.1}
              max={1}
              step={0.05}
              value={selected.opacity}
              onChange={(e) =>
                onUpdateLayer(selected.id, { opacity: Number(e.target.value) })
              }
              className="w-full"
            />
          </label>

          {selected.kind !== 'watermark' && selected.kind !== 'annotation' && (
            <label className="block space-y-1">
              <div className="flex justify-between text-[11px] text-[var(--ink-secondary)]">
                <span>{isEn ? 'Rotation' : 'Döndürme'}</span>
                <span className="tabular-nums">{selected.rotation}°</span>
              </div>
              <input
                type="range"
                min={-45}
                max={45}
                step={1}
                value={selected.rotation}
                onChange={(e) =>
                  onUpdateLayer(selected.id, { rotation: Number(e.target.value) })
                }
                className="w-full"
              />
            </label>
          )}

          {selected.kind === 'text' && (
            <input
              type="text"
              value={selected.text ?? ''}
              onChange={(e) =>
                onUpdateLayer(selected.id, {
                  text: e.target.value,
                  label: e.target.value.slice(0, 24) || 'Metin'
                })
              }
              className="w-full rounded-lg bg-[var(--surface-panel)] border border-[var(--border-subtle)] px-2.5 py-1.5 text-xs text-[var(--ink-primary)]"
            />
          )}
        </div>
      )}

      {layers.length > 0 && (
        <button
          type="button"
          disabled={busy}
          onClick={onFlattenAll}
          className="w-full flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] text-xs font-semibold hover:bg-[var(--btn-primary-hover)] transition disabled:opacity-45"
        >
          <Check className="w-4 h-4" />
          {isEn ? 'Flatten Layers onto Page' : 'Katmanları Belgeye Sabitle'}
        </button>
      )}
    </aside>
  );
};
