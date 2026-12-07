import React, { useRef } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Camera,
  FilePlus2,
  Layers,
  LayoutPanelTop,
  Trash2,
  Wand2,
  X
} from 'lucide-react';
import { DocumentPage } from '../types';

interface PdfPagesModalProps {
  open: boolean;
  pages: DocumentPage[];
  activePageIndex: number;
  busy?: boolean;
  onClose: () => void;
  onSelectPage: (index: number) => void;
  onMovePage: (fromIndex: number, toIndex: number) => void;
  onDeletePage: (index: number) => void;
  onAppendFiles: (files: FileList) => void;
  onAppendFromCamera: () => void;
  onCombineToA4: () => void;
  onAutoFixAllPages: () => void;
}

export const PdfPagesModal: React.FC<PdfPagesModalProps> = ({
  open,
  pages,
  activePageIndex,
  busy,
  onClose,
  onSelectPage,
  onMovePage,
  onDeletePage,
  onAppendFiles,
  onAppendFromCamera,
  onCombineToA4,
  onAutoFixAllPages
}) => {
  const appendInputRef = useRef<HTMLInputElement | null>(null);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Sayfaları Yönet"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4"
    >
      <div className="w-full sm:max-w-lg bg-[var(--surface-panel)] border border-[var(--border-strong)] rounded-t-2xl sm:rounded-2xl max-h-[88vh] flex flex-col shadow-[var(--shadow-popover)] animate-sheet-in">
        <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--border-subtle)]">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-[var(--ink-secondary)]" />
            <h3 className="text-base font-semibold text-[var(--ink-primary)]">
              Sayfaları Yönet ({pages.length} Sayfa)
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

        <input
          ref={appendInputRef}
          type="file"
          multiple
          accept="image/*,application/pdf"
          className="hidden"
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) {
              onAppendFiles(e.target.files);
            }
            e.target.value = '';
          }}
        />

        <div className="p-4 border-b border-[var(--border-subtle)] space-y-2">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => appendInputRef.current?.click()}
              className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] text-xs font-semibold transition disabled:opacity-45"
            >
              <FilePlus2 className="w-3.5 h-3.5" />
              Fotoğraf / PDF Sayfası Ekle
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                onClose();
                onAppendFromCamera();
              }}
              className="inline-flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl bg-[var(--surface-hover)] hover:bg-[var(--surface-hover-strong)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--ink-primary)] transition disabled:opacity-45"
            >
              <Camera className="w-3.5 h-3.5" />
              Kamerayla Ekle
            </button>
          </div>

          {pages.length >= 2 && (
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={onCombineToA4}
                className="inline-flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-xl bg-[var(--surface-input)] hover:bg-[var(--surface-hover)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--ink-primary)] transition disabled:opacity-45"
                title="İlk 2 sayfayı (örn. ön-arka kimlik/ruhsat) tek A4 sayfada alt alta birleştirir"
              >
                <LayoutPanelTop className="w-3.5 h-3.5" />
                Ön-Arka A4 Birleştir
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={onAutoFixAllPages}
                className="inline-flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-xl bg-[var(--surface-input)] hover:bg-[var(--surface-hover)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--ink-primary)] transition disabled:opacity-45"
                title="Bu PDF'teki tüm sayfalara seçili Otomatik Düzelt modunu uygular"
              >
                <Wand2 className="w-3.5 h-3.5" />
                Tüm Sayfaları Düzelt
              </button>
            </div>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-2.5 safe-pb">
          {pages.map((p, idx) => {
            const isCurrent = idx === activePageIndex;
            return (
              <div
                key={`page-${idx}-${p.width}x${p.height}`}
                className={`flex items-center justify-between gap-3 p-2.5 rounded-xl border transition ${
                  isCurrent
                    ? 'bg-blue-500/10 border-blue-500/50'
                    : 'bg-[var(--surface-elevated)] border-[var(--border-subtle)]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    onSelectPage(idx);
                    onClose();
                  }}
                  className="flex items-center gap-3 flex-1 min-w-0 text-left"
                >
                  <img
                    src={p.currentDataUrl}
                    alt={`Sayfa ${idx + 1}`}
                    className="w-12 h-16 rounded-md object-cover bg-white border border-[var(--border-subtle)] shrink-0"
                  />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[var(--ink-primary)]">
                      Sayfa {idx + 1} {isCurrent && '· (Açık)'}
                    </p>
                    <p className="text-[11px] text-[var(--ink-muted)]">
                      {p.width}×{p.height}px ·{' '}
                      {p.regions.filter((r) => !r.deleted).length} metin
                    </p>
                  </div>
                </button>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={() => onMovePage(idx, idx - 1)}
                    className="p-1.5 rounded-lg text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-30"
                    title="Yukarı Taşı"
                  >
                    <ArrowUp className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === pages.length - 1}
                    onClick={() => onMovePage(idx, idx + 1)}
                    className="p-1.5 rounded-lg text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-30"
                    title="Aşağı Taşı"
                  >
                    <ArrowDown className="w-3.5 h-3.5" />
                  </button>
                  {pages.length > 1 && (
                    <button
                      type="button"
                      onClick={() => onDeletePage(idx)}
                      className="p-1.5 rounded-lg text-[var(--ink-muted)] hover:text-red-500 hover:bg-red-500/10"
                      title="Sayfayı Sil"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
