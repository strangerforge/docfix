import React, { useRef, useState } from 'react';
import { Check, Download, FolderOpen, Layers, Trash2, Upload, Wand2, X } from 'lucide-react';
import { AutoScanMode, DocumentPage, UiLanguage, WatermarkConfig } from '../types';
import { autoEnhanceDocumentDataUrl } from '../engine/autoScan';
import { applyWatermarkToDataUrl, DEFAULT_WATERMARK } from '../engine/watermark';
import { exportPagesToPdfBlob } from '../engine/pdfHandler';
import { loadImage } from '../engine/filters';
import { triggerBrowserDownload } from '../storage/archiveDb';

interface BatchModalProps {
  open: boolean;
  uiLanguage: UiLanguage;
  onClose: () => void;
  onOpenProcessedInEditor: (pages: DocumentPage[], name: string) => void;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      typeof reader.result === 'string'
        ? resolve(reader.result)
        : reject(new Error('Dosya okunamadı.'));
    reader.onerror = () => reject(new Error('Dosya okunamadı.'));
    reader.readAsDataURL(file);
  });
}

export const BatchModal: React.FC<BatchModalProps> = ({
  open,
  uiLanguage,
  onClose,
  onOpenProcessedInEditor
}) => {
  const isEn = uiLanguage === 'en';
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [scanMode, setScanMode] = useState<'none' | AutoScanMode>('adaptive');
  const [addWatermark, setAddWatermark] = useState(false);
  const [wmText, setWmText] = useState(DEFAULT_WATERMARK.text);
  const [maxPdfBytes, setMaxPdfBytes] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [progressText, setProgressText] = useState('');
  const [progressPct, setProgressPct] = useState(0);

  if (!open) return null;

  const addFileList = (list: FileList | null) => {
    if (!list) return;
    const imgs = Array.from(list).filter((f) => f.type.startsWith('image/'));
    if (imgs.length > 0) {
      setFiles((prev) => [...prev, ...imgs].slice(0, 30));
    }
  };

  const runBatch = async (destination: 'pdf' | 'editor') => {
    if (files.length === 0) return;
    setBusy(true);
    setProgressPct(5);
    try {
      const processedPages: DocumentPage[] = [];
      const wmCfg: WatermarkConfig = {
        ...DEFAULT_WATERMARK,
        text: wmText.trim() || DEFAULT_WATERMARK.text
      };

      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        setProgressText(
          isEn
            ? `Processing ${i + 1} / ${files.length}: ${f.name}`
            : `İşleniyor ${i + 1} / ${files.length}: ${f.name}`
        );
        setProgressPct(Math.round(((i + 0.3) / files.length) * 90));

        const rawUrl = await readFileAsDataUrl(f);
        let curUrl = rawUrl;
        let width = 0;
        let height = 0;

        if (scanMode !== 'none') {
          const res = await autoEnhanceDocumentDataUrl(curUrl, { mode: scanMode });
          curUrl = res.dataUrl;
          width = res.width;
          height = res.height;
        } else {
          const img = await loadImage(curUrl);
          width = img.naturalWidth;
          height = img.naturalHeight;
        }

        if (addWatermark) {
          curUrl = await applyWatermarkToDataUrl(curUrl, wmCfg);
        }

        processedPages.push({
          index: i,
          originalDataUrl: rawUrl,
          currentDataUrl: curUrl,
          width,
          height,
          regions: [],
          layers: []
        });
      }

      const stamp = new Date().toISOString().slice(0, 10);
      const outName = `DocFix-Toplu-${stamp}.pdf`;

      if (destination === 'pdf') {
        setProgressText(isEn ? 'Building PDF...' : 'PDF oluşturuluyor...');
        setProgressPct(95);
        const blob = await exportPagesToPdfBlob(processedPages, {
          quality: 'compact',
          maxBytes: maxPdfBytes,
          footerPageNumbers: processedPages.length > 1
        });
        triggerBrowserDownload(blob, outName);
        setProgressPct(100);
        setFiles([]);
        onClose();
      } else {
        onOpenProcessedInEditor(processedPages, outName);
        setFiles([]);
        onClose();
      }
    } finally {
      setBusy(false);
      setProgressText('');
      setProgressPct(0);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isEn ? 'Batch Document Processing' : 'Toplu Belge İşleme'}
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4"
    >
      <div className="w-full sm:max-w-lg bg-[var(--surface-panel)] border border-[var(--border-strong)] rounded-t-2xl sm:rounded-2xl max-h-[90vh] flex flex-col shadow-[var(--shadow-popover)] animate-sheet-in">
        <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--border-subtle)]">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-blue-500" />
            <h3 className="text-base font-semibold text-[var(--ink-primary)]">
              {isEn ? 'Batch Mode (Multi-Photo → PDF)' : 'Toplu İşlem (Çoklu Fotoğraf → PDF)'}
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

        <input
          ref={inputRef}
          type="file"
          multiple
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            addFileList(e.target.files);
            e.target.value = '';
          }}
        />

        <div className="flex-1 overflow-y-auto p-5 space-y-4 safe-pb">
          {/* Drop zone */}
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              addFileList(e.dataTransfer.files);
            }}
            className="rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--surface-input)] p-4 text-center space-y-2"
          >
            <Upload className="w-5 h-5 text-[var(--ink-secondary)] mx-auto" />
            <p className="text-xs text-[var(--ink-secondary)]">
              {isEn
                ? 'Drag up to 30 document photos here or pick from device'
                : '30 adede kadar belge fotoğrafını sürükleyin veya cihazdan seçin'}
            </p>
            <button
              type="button"
              disabled={busy}
              onClick={() => inputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] text-xs font-semibold transition"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              {isEn ? 'Select Photos' : 'Fotoğrafları Seç'} ({files.length}/30)
            </button>
          </div>

          {files.length > 0 && (
            <div className="max-h-32 overflow-y-auto space-y-1">
              {files.map((f, idx) => (
                <div
                  key={`${f.name}-${idx}`}
                  className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[var(--surface-elevated)] border border-[var(--border-subtle)] text-xs"
                >
                  <span className="truncate text-[var(--ink-primary)]">
                    {idx + 1}. {f.name}
                  </span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setFiles((prev) => prev.filter((_, i) => i !== idx))}
                    className="p-1 text-[var(--ink-muted)] hover:text-rose-500"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Scan mode */}
          <div className="space-y-1.5">
            <span className="text-xs text-[var(--ink-secondary)] inline-flex items-center gap-1">
              <Wand2 className="w-3.5 h-3.5" />
              {isEn ? 'Auto-Scan Filter for All Photos' : 'Tüm Fotoğraflara Tarama Filtresi'}
            </span>
            <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5">
              {(
                [
                  { id: 'adaptive', tr: 'Adaptif', en: 'Adaptive' },
                  { id: 'color', tr: 'Renkli', en: 'Color' },
                  { id: 'bw', tr: 'Siyah-Beyaz', en: 'B&W' },
                  { id: 'soft', tr: 'Gölge Sil', en: 'Soft' },
                  { id: 'none', tr: 'Orijinal', en: 'None' }
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  disabled={busy}
                  onClick={() => setScanMode(m.id)}
                  className={`py-1.5 px-2 rounded-lg border text-[11px] font-medium transition ${
                    scanMode === m.id
                      ? 'bg-[var(--btn-primary-bg)] border-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                      : 'bg-[var(--surface-input)] border-[var(--border-subtle)] text-[var(--ink-secondary)]'
                  }`}
                >
                  {isEn ? m.en : m.tr}
                </button>
              ))}
            </div>
          </div>

          {/* Optional Watermark */}
          <div className="space-y-2 p-3 rounded-xl bg-[var(--surface-input)] border border-[var(--border-subtle)]">
            <label className="flex items-center justify-between text-xs text-[var(--ink-primary)] cursor-pointer">
              <span>{isEn ? 'Apply watermark to all pages' : 'Tüm sayfalara filigran ekle'}</span>
              <input
                type="checkbox"
                checked={addWatermark}
                onChange={(e) => setAddWatermark(e.target.checked)}
                className="w-4 h-4 accent-blue-500 rounded"
              />
            </label>
            {addWatermark && (
              <input
                type="text"
                value={wmText}
                onChange={(e) => setWmText(e.target.value)}
                className="w-full rounded-lg bg-[var(--surface-panel)] border border-[var(--border-subtle)] px-2.5 py-1.5 text-xs text-[var(--ink-primary)]"
              />
            )}
          </div>

          {/* Target PDF limit */}
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="text-[var(--ink-secondary)]">
              {isEn ? 'PDF Size Limit' : 'PDF Boyut Limiti'}
            </span>
            <div className="flex gap-1.5">
              {(
                [
                  { label: isEn ? 'Auto' : 'Normal', val: null },
                  { label: '< 2 MB', val: 2 * 1024 * 1024 },
                  { label: '< 5 MB', val: 5 * 1024 * 1024 }
                ] as const
              ).map((lim) => (
                <button
                  key={lim.label}
                  type="button"
                  onClick={() => setMaxPdfBytes(lim.val)}
                  className={`px-2.5 py-1 rounded-lg border text-xs font-medium ${
                    maxPdfBytes === lim.val
                      ? 'bg-[var(--btn-primary-bg)] border-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                      : 'border-[var(--border-subtle)] text-[var(--ink-secondary)]'
                  }`}
                >
                  {lim.label}
                </button>
              ))}
            </div>
          </div>

          {busy && (
            <div className="space-y-1.5">
              <p className="text-xs text-[var(--ink-secondary)] truncate">{progressText}</p>
              <div className="h-1.5 rounded-full bg-[var(--surface-hover)] overflow-hidden">
                <div
                  className="h-full bg-blue-500 transition-all duration-150"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
            <button
              type="button"
              disabled={busy || files.length === 0}
              onClick={() => runBatch('pdf')}
              className="flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] font-semibold text-xs hover:bg-[var(--btn-primary-hover)] transition disabled:opacity-40"
            >
              <Download className="w-4 h-4" />
              {isEn ? 'Process & Download PDF' : 'İşle ve Tek PDF İndir'}
            </button>
            <button
              type="button"
              disabled={busy || files.length === 0}
              onClick={() => runBatch('editor')}
              className="flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-[var(--surface-hover)] hover:bg-[var(--surface-hover-strong)] border border-[var(--border-subtle)] text-[var(--ink-primary)] font-medium text-xs transition disabled:opacity-40"
            >
              <Check className="w-4 h-4" />
              {isEn ? 'Open in Editor' : 'Editörde Aç'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
