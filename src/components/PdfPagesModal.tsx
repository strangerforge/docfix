import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Camera,
  FilePlus2,
  Layers,
  LayoutPanelTop,
  Scissors,
  Trash2,
  Wand2,
  X
} from 'lucide-react';
import { DocumentPage, UiLanguage } from '../types';
import { parsePageRange } from '../engine/pdfHandler';

interface PdfPagesModalProps {
  open: boolean;
  pages: DocumentPage[];
  activePageIndex: number;
  uiLanguage: UiLanguage;
  busy?: boolean;
  onClose: () => void;
  onSelectPage: (index: number) => void;
  onMovePage: (fromIndex: number, toIndex: number) => void;
  onDeletePage: (index: number) => void;
  onAppendFiles: (files: FileList) => void;
  onAppendFromCamera: () => void;
  onCombineToA4: () => void;
  onAutoFixAllPages: () => void;
  onExportSplitPdf: (indices: number[]) => Promise<void>;
}

export const PdfPagesModal: React.FC<PdfPagesModalProps> = ({
  open,
  pages,
  activePageIndex,
  uiLanguage,
  busy,
  onClose,
  onSelectPage,
  onMovePage,
  onDeletePage,
  onAppendFiles,
  onAppendFromCamera,
  onCombineToA4,
  onAutoFixAllPages,
  onExportSplitPdf
}) => {
  const isEn = uiLanguage === 'en';
  const appendInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedIndices, setSelectedIndices] = useState<Set<number>>(new Set());
  const [rangeText, setRangeText] = useState('');

  useEffect(() => {
    if (open) {
      setSelectedIndices(new Set());
      setRangeText('');
    }
  }, [open, pages.length]);

  if (!open) return null;

  const toggleSelect = (idx: number) => {
    setSelectedIndices((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  };

  const resolvedSplitIndices = rangeText.trim()
    ? parsePageRange(rangeText, pages.length)
    : Array.from(selectedIndices).sort((a, b) => a - b);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isEn ? 'Manage Pages' : 'Sayfaları Yönet'}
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
              {isEn
                ? `Manage Pages (${pages.length})`
                : `Sayfaları Yönet (${pages.length} Sayfa)`}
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

        <div className="p-4 border-b border-[var(--border-subtle)] space-y-2.5">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => appendInputRef.current?.click()}
              className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] text-xs font-semibold transition disabled:opacity-45"
            >
              <FilePlus2 className="w-3.5 h-3.5" />
              {isEn ? 'Merge PDF / Photos' : 'PDF / Fotoğraf Birleştir'}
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
              {isEn ? 'Add via Camera' : 'Kamerayla Ekle'}
            </button>
          </div>

          {pages.length >= 2 && (
            <>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={onCombineToA4}
                  className="inline-flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-xl bg-[var(--surface-input)] hover:bg-[var(--surface-hover)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--ink-primary)] transition disabled:opacity-45"
                >
                  <LayoutPanelTop className="w-3.5 h-3.5" />
                  {isEn ? 'Front-Back A4 Combine' : 'Ön-Arka A4 Birleştir'}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={onAutoFixAllPages}
                  className="inline-flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-xl bg-[var(--surface-input)] hover:bg-[var(--surface-hover)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--ink-primary)] transition disabled:opacity-45"
                >
                  <Wand2 className="w-3.5 h-3.5" />
                  {isEn ? 'Auto-Fix All Pages' : 'Tüm Sayfaları Düzelt'}
                </button>
              </div>

              {/* PDF Split / Extract Range */}
              <div className="flex items-center gap-2 pt-1">
                <input
                  type="text"
                  value={rangeText}
                  onChange={(e) => setRangeText(e.target.value)}
                  placeholder={
                    isEn
                      ? `Split range (e.g. 1-2, ${pages.length}) or tick below`
                      : `Sayfa aralığı (ör. 1-2, ${pages.length}) veya seç`
                  }
                  className="flex-1 rounded-lg bg-[var(--surface-input)] border border-[var(--border-subtle)] focus:border-blue-500 focus:outline-none px-2.5 py-1.5 text-xs text-[var(--ink-primary)]"
                />
                <button
                  type="button"
                  disabled={busy || resolvedSplitIndices.length === 0}
                  onClick={() => onExportSplitPdf(resolvedSplitIndices)}
                  className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold transition disabled:opacity-40"
                >
                  <Scissors className="w-3.5 h-3.5" />
                  {isEn
                    ? `Split PDF (${resolvedSplitIndices.length})`
                    : `Ayır & İndir (${resolvedSplitIndices.length})`}
                </button>
              </div>
            </>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-2.5 safe-pb">
          {pages.map((p, idx) => {
            const isCurrent = idx === activePageIndex;
            const isChecked = selectedIndices.has(idx);
            return (
              <div
                key={`page-${idx}-${p.width}x${p.height}`}
                className={`flex items-center justify-between gap-2.5 p-2.5 rounded-xl border transition ${
                  isCurrent
                    ? 'bg-blue-500/10 border-blue-500/50'
                    : 'bg-[var(--surface-elevated)] border-[var(--border-subtle)]'
                }`}
              >
                {pages.length > 1 && (
                  <input
                    type="checkbox"
                    checked={isChecked}
                    onChange={() => toggleSelect(idx)}
                    aria-label={isEn ? `Select page ${idx + 1}` : `Sayfa ${idx + 1} seç`}
                    className="w-4 h-4 accent-blue-500 rounded shrink-0"
                  />
                )}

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
                    alt={`${isEn ? 'Page' : 'Sayfa'} ${idx + 1}`}
                    className="w-12 h-16 rounded-md object-cover bg-white border border-[var(--border-subtle)] shrink-0"
                  />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[var(--ink-primary)]">
                      {isEn ? `Page ${idx + 1}` : `Sayfa ${idx + 1}`}{' '}
                      {isCurrent && (isEn ? '· (Active)' : '· (Açık)')}
                    </p>
                    <p className="text-[11px] text-[var(--ink-muted)]">
                      {p.width}×{p.height}px ·{' '}
                      {p.regions.filter((r) => !r.deleted).length}{' '}
                      {isEn ? 'texts' : 'metin'}
                    </p>
                  </div>
                </button>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={() => onMovePage(idx, idx - 1)}
                    className="p-1.5 rounded-lg text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-30"
                    title={isEn ? 'Move Up' : 'Yukarı Taşı'}
                  >
                    <ArrowUp className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === pages.length - 1}
                    onClick={() => onMovePage(idx, idx + 1)}
                    className="p-1.5 rounded-lg text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-30"
                    title={isEn ? 'Move Down' : 'Aşağı Taşı'}
                  >
                    <ArrowDown className="w-3.5 h-3.5" />
                  </button>
                  {pages.length > 1 && (
                    <button
                      type="button"
                      onClick={() => onDeletePage(idx)}
                      className="p-1.5 rounded-lg text-[var(--ink-muted)] hover:text-red-500 hover:bg-red-500/10"
                      title={isEn ? 'Delete Page' : 'Sayfayı Sil'}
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
