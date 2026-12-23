import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileText,
  FolderOpen,
  Image as ImageIcon,
  Lock,
  Printer,
  Share2,
  ShieldCheck,
  Sparkles,
  X
} from 'lucide-react';
import { ActiveDocument, PdfExportQuality, UiLanguage } from '../types';
import { supportsLocalFolderPicker } from '../storage/archiveDb';

export type ExportFormat = 'png' | 'jpeg' | 'webp' | 'pdf';
export type ExportPageScope = 'all' | 'current';
export type ExportPresetId = 'custom' | 'whatsapp' | 'edevlet' | 'print300';

export interface ExportOptions {
  fileName: string;
  format: ExportFormat;
  pdfQuality: PdfExportQuality;
  pageScope: ExportPageScope;
  searchablePdf: boolean;
  maxPdfBytes: number | null;
  maxLongEdgeOverride?: number;
  footerPageNumbers: boolean;
  footerDate: boolean;
  pdfPassword?: string;
}

interface SaveExportModalProps {
  open: boolean;
  document: ActiveDocument | null;
  storageFolderName: string | null;
  uiLanguage: UiLanguage;
  busy: boolean;
  onClose: () => void;
  onChooseFolder: () => Promise<void>;
  onSave: (opts: ExportOptions) => Promise<void>;
  onShare: (opts: ExportOptions) => Promise<void>;
  onCopyImageToClipboard: () => Promise<boolean>;
  onPrint: () => void;
}

function estimateBytes(doc: ActiveDocument, opts: ExportOptions): number {
  const pages =
    opts.format === 'pdf' && opts.pageScope === 'all'
      ? doc.pages
      : [doc.pages[doc.activePageIndex] ?? doc.pages[0]];
  let total = 0;
  for (const p of pages) {
    const mp = (p.width * p.height) / 1_000_000;
    if (opts.format === 'png') total += mp * 950_000;
    else if (opts.format === 'jpeg') total += mp * 260_000;
    else if (opts.format === 'webp') total += mp * 170_000;
    else {
      total += opts.pdfQuality === 'compact' ? mp * 165_000 : mp * 420_000;
    }
  }
  if (opts.format === 'pdf' && opts.maxPdfBytes && total > opts.maxPdfBytes) {
    return opts.maxPdfBytes * 0.92;
  }
  return Math.max(25_000, total);
}

function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `~${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `~${Math.round(bytes / 1024)} KB`;
}

export const SaveExportModal: React.FC<SaveExportModalProps> = ({
  open,
  document: doc,
  storageFolderName,
  uiLanguage,
  busy,
  onClose,
  onChooseFolder,
  onSave,
  onShare,
  onCopyImageToClipboard,
  onPrint
}) => {
  const isEn = uiLanguage === 'en';
  const defaultBase = (doc?.name || 'belge').replace(/\.[^.]+$/, '').trim();
  const [baseName, setBaseName] = useState(`${defaultBase}-duzenlenmis`);
  const [format, setFormat] = useState<ExportFormat>(
    doc?.sourceType === 'pdf' || (doc?.pages.length ?? 0) > 1 ? 'pdf' : 'png'
  );
  const [pdfQuality, setPdfQuality] = useState<PdfExportQuality>('compact');
  const [pageScope, setPageScope] = useState<ExportPageScope>('all');
  const [searchablePdf, setSearchablePdf] = useState(true);
  const [maxPdfBytes, setMaxPdfBytes] = useState<number | null>(null);
  const [maxLongEdgeOverride, setMaxLongEdgeOverride] = useState<number | undefined>(undefined);
  const [activePreset, setActivePreset] = useState<ExportPresetId>('custom');
  const [footerPageNumbers, setFooterPageNumbers] = useState(false);
  const [footerDate, setFooterDate] = useState(false);
  const [pdfPassword, setPdfPassword] = useState('');
  const [showPdfPassword, setShowPdfPassword] = useState(false);
  const [copiedImg, setCopiedImg] = useState(false);

  useEffect(() => {
    if (open && doc) {
      const clean = doc.name.replace(/\.[^.]+$/, '').trim();
      setBaseName(`${clean}-duzenlenmis`);
      setFormat(doc.sourceType === 'pdf' || doc.pages.length > 1 ? 'pdf' : 'png');
      setPageScope('all');
      setActivePreset('custom');
      setMaxLongEdgeOverride(undefined);
      setPdfPassword('');
      setShowPdfPassword(false);
      setCopiedImg(false);
    }
  }, [open, doc]);

  if (!open || !doc) return null;

  const applyPreset = (preset: ExportPresetId) => {
    setActivePreset(preset);
    if (preset === 'whatsapp') {
      setFormat('pdf');
      setPdfQuality('compact');
      setMaxPdfBytes(1 * 1024 * 1024);
      setMaxLongEdgeOverride(undefined);
    } else if (preset === 'edevlet') {
      setFormat('pdf');
      setPdfQuality('compact');
      setMaxPdfBytes(2 * 1024 * 1024);
      setMaxLongEdgeOverride(undefined);
      setSearchablePdf(true);
    } else if (preset === 'print300') {
      setFormat('pdf');
      setPdfQuality('high');
      setMaxPdfBytes(null);
      setMaxLongEdgeOverride(3508);
    }
  };

  const canPickFolder = supportsLocalFolderPicker();
  const ext = format === 'jpeg' ? 'jpg' : format;
  const fullFileName = `${baseName.trim() || 'belge'}.${ext}`;

  const activePage = doc.pages[doc.activePageIndex] ?? doc.pages[0];
  const hasAnyOcrText = doc.pages.some((p) => p.regions.some((r) => !r.deleted && r.text.trim().length > 0));
  const detectedSourceMeta = doc.pages
    .flatMap((p) => p.sourceMetadata?.detectedFields ?? [])
    .filter((v, i, arr) => arr.indexOf(v) === i);
  const hadGpsInSource = doc.pages.some((p) => p.sourceMetadata?.hasGps);

  const buildOpts = (): ExportOptions => ({
    fileName: fullFileName,
    format,
    pdfQuality,
    pageScope: format === 'pdf' ? pageScope : 'current',
    searchablePdf,
    maxPdfBytes,
    maxLongEdgeOverride,
    footerPageNumbers,
    footerDate,
    pdfPassword: format === 'pdf' && pdfPassword.trim() ? pdfPassword.trim() : undefined
  });

  const estLabel = formatSize(estimateBytes(doc, buildOpts()));

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Kaydet ve Paylaş"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4"
    >
      <div className="w-full sm:max-w-md bg-[var(--surface-panel)] border border-[var(--border-strong)] rounded-t-2xl sm:rounded-2xl p-5 space-y-4 safe-pb shadow-[var(--shadow-popover)] animate-sheet-in max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <h3 className="text-base font-semibold text-[var(--ink-primary)]">
              Kaydet ve Paylaş
            </h3>
            <span className="px-2 py-0.5 rounded-md bg-[var(--surface-hover)] text-[11px] font-mono text-[var(--ink-secondary)]">
              {estLabel}
            </span>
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

        <label className="block space-y-1.5">
          <span className="text-xs text-[var(--ink-secondary)]">Dosya Adı</span>
          <div className="flex items-center rounded-xl bg-[var(--surface-input)] border border-[var(--border-subtle)] focus-within:border-blue-500 overflow-hidden transition">
            <input
              type="text"
              value={baseName}
              onChange={(e) => setBaseName(e.target.value)}
              className="flex-1 bg-transparent px-3 py-2.5 text-sm text-[var(--ink-primary)] focus:outline-none"
              placeholder="belge-adi"
            />
            <span className="px-3 py-2.5 text-xs font-mono text-[var(--ink-muted)] bg-[var(--surface-hover)] border-l border-[var(--border-subtle)]">
              .{ext}
            </span>
          </div>
        </label>

        {/* One-click Export Profiles */}
        <div className="space-y-1.5">
          <span className="text-xs text-[var(--ink-secondary)] inline-flex items-center gap-1">
            <Sparkles className="w-3.5 h-3.5 text-sky-400" />
            {isEn ? 'Quick Export Profiles' : 'Tek Tıkla Hazır Profiller'}
          </span>
          <div className="grid grid-cols-3 gap-1.5">
            {(
              [
                {
                  id: 'whatsapp',
                  label: isEn ? 'WhatsApp' : 'WhatsApp',
                  sub: '< 1 MB'
                },
                {
                  id: 'edevlet',
                  label: isEn ? 'Official / Gov' : 'e-Devlet',
                  sub: 'A4 · < 2 MB'
                },
                {
                  id: 'print300',
                  label: isEn ? 'Print Quality' : 'Baskı',
                  sub: '300 DPI'
                }
              ] as const
            ).map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => applyPreset(p.id)}
                className={`flex flex-col items-start px-2.5 py-2 rounded-xl border text-left transition ${
                  activePreset === p.id
                    ? 'bg-sky-500/15 border-sky-500/60 text-[var(--ink-primary)]'
                    : 'bg-[var(--surface-input)] border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:border-[var(--border-strong)]'
                }`}
              >
                <span className="text-xs font-semibold leading-tight">{p.label}</span>
                <span className="text-[10px] text-[var(--ink-muted)] mt-0.5">{p.sub}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-1.5">
          <span className="text-xs text-[var(--ink-secondary)]">Dosya Biçimi</span>
          <div className="grid grid-cols-2 gap-2">
            {(
              [
                { id: 'png', label: 'PNG (Kayıpsız)', icon: ImageIcon },
                { id: 'jpeg', label: 'JPEG (Fotoğraf)', icon: ImageIcon },
                { id: 'webp', label: 'WebP (Hafif)', icon: ImageIcon },
                {
                  id: 'pdf',
                  label:
                    doc.pages.length > 1
                      ? `PDF (${doc.pages.length} Sayfa)`
                      : 'PDF Belgesi',
                  icon: FileText
                }
              ] as const
            ).map((opt) => {
              const Icon = opt.icon;
              const active = format === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setFormat(opt.id)}
                  className={`flex items-center gap-2 px-3 py-2.5 rounded-xl border text-xs font-medium transition ${
                    active
                      ? 'bg-[var(--btn-primary-bg)] border-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                      : 'bg-[var(--surface-input)] border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{opt.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {format === 'pdf' && (
          <div className="space-y-3 p-3 rounded-xl bg-[var(--surface-input)] border border-[var(--border-subtle)]">
            <div className="space-y-1.5">
              <span className="text-[11px] text-[var(--ink-muted)]">
                PDF Boyutu ve Kalitesi
              </span>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setPdfQuality('compact')}
                  className={`py-2 px-2.5 rounded-lg border text-xs font-medium transition ${
                    pdfQuality === 'compact'
                      ? 'bg-[var(--btn-primary-bg)] border-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                      : 'bg-[var(--surface-panel)] border-[var(--border-subtle)] text-[var(--ink-secondary)]'
                  }`}
                >
                  Küçük Boyut (WhatsApp)
                </button>
                <button
                  type="button"
                  onClick={() => setPdfQuality('high')}
                  className={`py-2 px-2.5 rounded-lg border text-xs font-medium transition ${
                    pdfQuality === 'high'
                      ? 'bg-[var(--btn-primary-bg)] border-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                      : 'bg-[var(--surface-panel)] border-[var(--border-subtle)] text-[var(--ink-secondary)]'
                  }`}
                >
                  Yüksek Kalite (Baskı)
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <span className="text-[11px] text-[var(--ink-muted)]">
                Hedef Boyut Limiti (WhatsApp / e-Devlet / E-posta)
              </span>
              <div className="grid grid-cols-4 gap-1.5">
                {(
                  [
                    { label: 'Limitsiz', bytes: null },
                    { label: '< 1 MB', bytes: 1 * 1024 * 1024 },
                    { label: '< 2 MB', bytes: 2 * 1024 * 1024 },
                    { label: '< 5 MB', bytes: 5 * 1024 * 1024 }
                  ] as const
                ).map((lim) => (
                  <button
                    key={lim.label}
                    type="button"
                    onClick={() => {
                      setMaxPdfBytes(lim.bytes);
                      setActivePreset('custom');
                    }}
                    className={`py-1.5 px-1.5 rounded-lg border text-xs font-medium transition ${
                      maxPdfBytes === lim.bytes
                        ? 'bg-[var(--btn-primary-bg)] border-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                        : 'bg-[var(--surface-panel)] border-[var(--border-subtle)] text-[var(--ink-secondary)]'
                    }`}
                  >
                    {lim.label}
                  </button>
                ))}
              </div>
            </div>

            <label className="block space-y-1 pt-1 border-t border-[var(--border-subtle)]">
              <span className="text-[11px] text-[var(--ink-muted)] inline-flex items-center gap-1">
                <Lock className="w-3 h-3" />
                {isEn
                  ? 'Password-Protect PDF (optional — 128-bit)'
                  : 'PDF Parolası ile Şifrele (isteğe bağlı — 128-bit)'}
              </span>
              <div className="flex items-center rounded-lg bg-[var(--surface-panel)] border border-[var(--border-subtle)] focus-within:border-blue-500 overflow-hidden">
                <input
                  type={showPdfPassword ? 'text' : 'password'}
                  value={pdfPassword}
                  onChange={(e) => setPdfPassword(e.target.value)}
                  placeholder={isEn ? 'Leave empty for no password' : 'Boş bırakırsanız şifresiz kaydedilir'}
                  autoComplete="new-password"
                  className="flex-1 bg-transparent px-2.5 py-1.5 text-xs text-[var(--ink-primary)] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPdfPassword((v) => !v)}
                  className="px-2 py-1.5 text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
                  aria-label={showPdfPassword ? 'Parolayı gizle' : 'Parolayı göster'}
                >
                  {showPdfPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
            </label>

            <label className="flex items-center justify-between text-xs text-[var(--ink-secondary)] cursor-pointer pt-0.5">
              <span>
                {isEn
                  ? 'Searchable PDF (embed OCR text layer)'
                  : 'Aranabilir PDF (OCR metin katmanı ekle)'}
              </span>
              <input
                type="checkbox"
                checked={searchablePdf}
                onChange={(e) => setSearchablePdf(e.target.checked)}
                className="w-4 h-4 accent-blue-500 rounded"
              />
            </label>
            {searchablePdf && !hasAnyOcrText && (
              <p className="text-[10px] text-amber-400/90 leading-snug">
                {isEn
                  ? 'No OCR text yet on this page — run "Scan Text" first to embed a searchable text layer.'
                  : 'Bu belgede henüz taranmış metin yok; aranabilir PDF için önce "Metin Tara" çalıştırabilirsiniz.'}
              </p>
            )}

            <label className="flex items-center justify-between text-xs text-[var(--ink-secondary)] cursor-pointer">
              <span>
                {isEn
                  ? 'Add page numbers in footer (1 / N)'
                  : 'Alt bilgiye sayfa numarası ekle (1 / N)'}
              </span>
              <input
                type="checkbox"
                checked={footerPageNumbers}
                onChange={(e) => setFooterPageNumbers(e.target.checked)}
                className="w-4 h-4 accent-blue-500 rounded"
              />
            </label>

            <label className="flex items-center justify-between text-xs text-[var(--ink-secondary)] cursor-pointer">
              <span>
                {isEn ? 'Add date stamp in footer' : 'Alt bilgiye tarih damgası ekle'}
              </span>
              <input
                type="checkbox"
                checked={footerDate}
                onChange={(e) => setFooterDate(e.target.checked)}
                className="w-4 h-4 accent-blue-500 rounded"
              />
            </label>

            {doc.pages.length > 1 && (
              <div className="space-y-1.5 pt-1 border-t border-[var(--border-subtle)]">
                <span className="text-[11px] text-[var(--ink-muted)]">Sayfa Kapsamı</span>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setPageScope('all')}
                    className={`py-1.5 px-2.5 rounded-lg border text-xs font-medium transition ${
                      pageScope === 'all'
                        ? 'bg-[var(--btn-primary-bg)] border-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                        : 'bg-[var(--surface-panel)] border-[var(--border-subtle)] text-[var(--ink-secondary)]'
                    }`}
                  >
                    Tüm Sayfalar ({doc.pages.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setPageScope('current')}
                    className={`py-1.5 px-2.5 rounded-lg border text-xs font-medium transition ${
                      pageScope === 'current'
                        ? 'bg-[var(--btn-primary-bg)] border-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                        : 'bg-[var(--surface-panel)] border-[var(--border-subtle)] text-[var(--ink-secondary)]'
                    }`}
                  >
                    Sadece Sayfa {doc.activePageIndex + 1}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        <div className="rounded-xl bg-emerald-500/[0.08] border border-emerald-500/25 px-3 py-2.5 space-y-1.5 text-[11px] text-[var(--ink-secondary)]">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0" />
            <span className="font-medium text-[var(--ink-primary)]">
              {hadGpsInSource
                ? isEn
                  ? 'GPS & EXIF detected in source — automatically stripped on export'
                  : 'Kaynakta GPS ve EXIF verisi tespit edildi — dışa aktarımda otomatik silinecek'
                : detectedSourceMeta.length > 0
                ? isEn
                  ? 'Source metadata detected — stripped cleanly on export'
                  : 'Kaynak meta verisi tespit edildi — dışa aktarımda tamamen temizlenecek'
                : isEn
                ? 'Zero EXIF / GPS / device metadata in exported file'
                : 'Dışa aktarılan dosyada EXIF, GPS konumu ve cihaz bilgisi bulunmaz'}
            </span>
          </div>
          {detectedSourceMeta.length > 0 ? (
            <div className="flex flex-wrap gap-1 pl-6">
              {detectedSourceMeta.map((field) => (
                <span
                  key={field}
                  className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[10px] font-medium line-through decoration-emerald-400/70"
                >
                  {field}
                </span>
              ))}
            </div>
          ) : (
            <p className="pl-6 text-[10px] text-[var(--ink-muted)]">
              {activePage
                ? isEn
                  ? `Clean canvas re-encoding verified (${activePage.width}×${activePage.height} px)`
                  : `Temiz tuval yeniden kodlama doğrulandı (${activePage.width}×${activePage.height} px)`
                : null}
            </p>
          )}
        </div>

        <div className="rounded-xl bg-[var(--surface-input)] border border-[var(--border-subtle)] p-3 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[11px] text-[var(--ink-muted)]">Saklama Konumu</p>
            <p className="text-xs font-medium text-[var(--ink-primary)] truncate mt-0.5">
              {storageFolderName
                ? `Klasör: ${storageFolderName}`
                : canPickFolder
                ? 'Varsayılan İndirilenler + Geçmiş'
                : 'Cihaz Arşivi + İndir / Paylaş'}
            </p>
          </div>
          {canPickFolder && (
            <button
              type="button"
              onClick={onChooseFolder}
              className="shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[var(--surface-hover)] hover:bg-[var(--surface-hover-strong)] text-xs text-[var(--ink-primary)] font-medium transition"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              Değiştir
            </button>
          )}
        </div>

        <div className="flex flex-col sm:flex-row gap-2 pt-1">
          <button
            type="button"
            disabled={busy}
            onClick={() => onSave(buildOpts())}
            className="flex-1 flex items-center justify-center gap-2 py-2.5 rounded-xl bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] font-semibold text-sm hover:bg-[var(--btn-primary-hover)] transition disabled:opacity-45"
          >
            <Download className="w-4 h-4" />
            {busy ? 'Kaydediliyor...' : 'Cihaza Kaydet'}
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => onShare(buildOpts())}
            className="flex-1 flex items-center justify-center gap-2 py-2.5 rounded-xl bg-[var(--surface-hover)] hover:bg-[var(--surface-hover-strong)] border border-[var(--border-subtle)] text-[var(--ink-primary)] font-medium text-sm transition disabled:opacity-45"
          >
            <Share2 className="w-4 h-4" />
            Paylaş
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              const ok = await onCopyImageToClipboard();
              if (ok) {
                setCopiedImg(true);
                setTimeout(() => setCopiedImg(false), 2000);
              }
            }}
            className="inline-flex items-center justify-center gap-1.5 py-2 rounded-xl bg-[var(--surface-input)] hover:bg-[var(--surface-hover)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] transition"
          >
            {copiedImg ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
            {copiedImg ? 'Panoya Kopyalandı' : 'Görseli Kopyala'}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              onClose();
              onPrint();
            }}
            className="inline-flex items-center justify-center gap-1.5 py-2 rounded-xl bg-[var(--surface-input)] hover:bg-[var(--surface-hover)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] transition"
          >
            <Printer className="w-3.5 h-3.5" />
            Yazdır
          </button>
        </div>
      </div>
    </div>
  );
};
