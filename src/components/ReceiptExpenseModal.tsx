import React, { useEffect, useRef, useState } from 'react';
import {
  FileSpreadsheet,
  Loader2,
  Plus,
  Receipt,
  Trash2,
  Upload,
  X
} from 'lucide-react';
import { DocumentPage, OcrLanguage } from '../types';
import { runLocalOcr } from '../engine/ocr';
import {
  buildExpenseXlsxBlob,
  ParsedReceipt,
  parseReceiptText
} from '../engine/receiptParser';
import { triggerBrowserDownload } from '../storage/archiveDb';

interface ReceiptExpenseModalProps {
  open: boolean;
  activePages: DocumentPage[];
  ocrLanguage: OcrLanguage;
  onClose: () => void;
}

const CATEGORIES = [
  'Akaryakıt',
  'Market',
  'Yemek',
  'Eczane / Sağlık',
  'Ulaşım / Oto',
  'Kırtasiye / Ofis',
  'Diğer'
];

function fileToDataUrl(file: File): Promise<string> {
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

export const ReceiptExpenseModal: React.FC<ReceiptExpenseModalProps> = ({
  open,
  activePages,
  ocrLanguage,
  onClose
}) => {
  const [items, setItems] = useState<ParsedReceipt[]>([]);
  const [scanning, setScanning] = useState(false);
  const [progress, setProgress] = useState('');
  const cancelledRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) {
      cancelledRef.current = true;
      return;
    }
    cancelledRef.current = false;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        cancelledRef.current = true;
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const scanSources = async (sources: Array<{ name: string; dataUrl: string; existingText?: string }>) => {
    if (sources.length === 0) return;
    cancelledRef.current = false;
    setScanning(true);
    try {
      for (let i = 0; i < sources.length; i++) {
        if (cancelledRef.current) break;
        const src = sources[i];
        setProgress(`Fiş ${i + 1} / ${sources.length} okunuyor: ${src.name}...`);
        let text = src.existingText?.trim() || '';
        if (!text) {
          const regions = await runLocalOcr(src.dataUrl, ocrLanguage, 'line');
          text = regions.map((r) => r.text).join('\n');
        }
        if (cancelledRef.current) break;
        const parsed = parseReceiptText(text, src.name);
        setItems((prev) => [...prev, parsed]);
      }
    } finally {
      setScanning(false);
      setProgress('');
    }
  };

  const handleUploadReceipts = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const sources: Array<{ name: string; dataUrl: string }> = [];
    for (const file of Array.from(fileList)) {
      if (!file.type.startsWith('image/')) continue;
      const dataUrl = await fileToDataUrl(file);
      sources.push({ name: file.name, dataUrl });
    }
    await scanSources(sources);
  };

  const handleScanActivePages = async () => {
    const sources = activePages.map((p, i) => ({
      name: `Sayfa ${i + 1}`,
      dataUrl: p.currentDataUrl,
      existingText: p.regions
        .filter((r) => !r.deleted)
        .map((r) => r.text)
        .join('\n')
    }));
    await scanSources(sources);
  };

  const updateItem = (id: string, patch: Partial<ParsedReceipt>) => {
    setItems((prev) => prev.map((it) => (it.id === id ? { ...it, ...patch } : it)));
  };

  const addManualRow = () => {
    setItems((prev) => [
      ...prev,
      {
        id: `rcpt-manual-${Date.now()}`,
        sourceName: 'Elle Eklendi',
        date: new Date().toLocaleDateString('tr-TR'),
        merchant: '',
        receiptNo: '',
        category: 'Diğer',
        vatAmount: 0,
        totalAmount: 0,
        rawText: ''
      }
    ]);
  };

  const totalVat = items.reduce((s, it) => s + (Number(it.vatAmount) || 0), 0);
  const grandTotal = items.reduce((s, it) => s + (Number(it.totalAmount) || 0), 0);

  const handleExportXlsx = () => {
    const blob = buildExpenseXlsxBlob(items);
    triggerBrowserDownload(blob, `Masraf-Raporu-${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Toplu Fiş ve Masraf Excel Raporu"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          cancelledRef.current = true;
          onClose();
        }
      }}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/65 p-0 sm:p-4"
    >
      <div className="w-full sm:max-w-4xl bg-[var(--surface-panel)] border border-[var(--border-strong)] rounded-t-2xl sm:rounded-2xl p-5 space-y-4 safe-pb shadow-[var(--shadow-popover)] max-h-[92vh] flex flex-col">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Receipt className="w-4 h-4 text-emerald-400" />
            <h3 className="text-base font-semibold text-[var(--ink-primary)]">
              Toplu Fiş &amp; Fatura → Otomatik Masraf Excel'i
            </h3>
          </div>
          <button
            type="button"
            onClick={() => {
              cancelledRef.current = true;
              onClose();
            }}
            className="p-1.5 rounded-lg text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)]"
            aria-label="Kapat"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(e) => {
              void handleUploadReceipts(e.target.files);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            disabled={scanning}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] text-xs font-semibold disabled:opacity-40"
          >
            <Upload className="w-3.5 h-3.5" /> Fiş Fotoğrafları Ekle (Çoklu)
          </button>

          {activePages.length > 0 && (
            <button
              type="button"
              disabled={scanning}
              onClick={() => void handleScanActivePages()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[var(--surface-input)] border border-[var(--border-strong)] text-xs font-medium text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-40"
            >
              Açık Belgeyi Tara ({activePages.length} Syf)
            </button>
          )}

          <button
            type="button"
            onClick={addManualRow}
            className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-[var(--surface-input)] border border-[var(--border-subtle)] text-xs text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
          >
            <Plus className="w-3.5 h-3.5" /> Satır Ekle
          </button>
        </div>

        {scanning && (
          <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-blue-500/10 border border-blue-500/30 text-xs text-blue-300">
            <span className="inline-flex items-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              {progress}
            </span>
            <button
              type="button"
              onClick={() => {
                cancelledRef.current = true;
              }}
              className="px-2 py-0.5 rounded bg-red-500/20 text-red-300 hover:bg-red-500/30 text-[11px]"
            >
              Durdur
            </button>
          </div>
        )}

        <div className="flex-1 overflow-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-input)]">
          {items.length === 0 ? (
            <div className="py-12 text-center space-y-1.5 px-4">
              <Receipt className="w-8 h-8 text-[var(--ink-muted)] mx-auto" />
              <p className="text-sm font-medium text-[var(--ink-primary)]">Henüz taranmış fiş yok</p>
              <p className="text-xs text-[var(--ink-muted)]">
                Birden fazla fiş fotoğrafı seçin; tarih, işletme adı, KDV ve toplam tutar cihaz içinde
                otomatik ayrıştırılıp <code>=SUM()</code> formüllü Excel dosyasına dönüştürülür.
              </p>
            </div>
          ) : (
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="bg-[var(--surface-hover)] text-[var(--ink-secondary)] border-b border-[var(--border-subtle)]">
                  <th className="p-2 font-medium">Tarih</th>
                  <th className="p-2 font-medium">İşletme / Satıcı</th>
                  <th className="p-2 font-medium">Fiş No</th>
                  <th className="p-2 font-medium">Kategori</th>
                  <th className="p-2 font-medium text-right">KDV (TL)</th>
                  <th className="p-2 font-medium text-right">Toplam (TL)</th>
                  <th className="p-2 w-8" />
                </tr>
              </thead>
              <tbody>
                {items.map((it) => (
                  <tr key={it.id} className="border-b border-[var(--border-subtle)]">
                    <td className="p-1.5">
                      <input
                        type="text"
                        value={it.date}
                        onChange={(e) => updateItem(it.id, { date: e.target.value })}
                        className="w-24 rounded bg-[var(--surface-panel)] border border-[var(--border-subtle)] px-2 py-1 text-[var(--ink-primary)]"
                      />
                    </td>
                    <td className="p-1.5">
                      <input
                        type="text"
                        value={it.merchant}
                        onChange={(e) => updateItem(it.id, { merchant: e.target.value })}
                        className="w-full min-w-[140px] rounded bg-[var(--surface-panel)] border border-[var(--border-subtle)] px-2 py-1 text-[var(--ink-primary)]"
                      />
                    </td>
                    <td className="p-1.5">
                      <input
                        type="text"
                        value={it.receiptNo}
                        onChange={(e) => updateItem(it.id, { receiptNo: e.target.value })}
                        className="w-24 rounded bg-[var(--surface-panel)] border border-[var(--border-subtle)] px-2 py-1 text-[var(--ink-primary)]"
                      />
                    </td>
                    <td className="p-1.5">
                      <select
                        value={it.category}
                        onChange={(e) => updateItem(it.id, { category: e.target.value })}
                        className="rounded bg-[var(--surface-panel)] border border-[var(--border-subtle)] px-2 py-1 text-[var(--ink-primary)]"
                      >
                        {CATEGORIES.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="p-1.5 text-right">
                      <input
                        type="number"
                        step="0.01"
                        value={it.vatAmount}
                        onChange={(e) => updateItem(it.id, { vatAmount: Number(e.target.value) || 0 })}
                        className="w-20 text-right rounded bg-[var(--surface-panel)] border border-[var(--border-subtle)] px-2 py-1 text-[var(--ink-primary)] tabular-nums"
                      />
                    </td>
                    <td className="p-1.5 text-right">
                      <input
                        type="number"
                        step="0.01"
                        value={it.totalAmount}
                        onChange={(e) => updateItem(it.id, { totalAmount: Number(e.target.value) || 0 })}
                        className="w-24 text-right rounded bg-[var(--surface-panel)] border border-[var(--border-subtle)] px-2 py-1 font-semibold text-[var(--ink-primary)] tabular-nums"
                      />
                    </td>
                    <td className="p-1.5 text-center">
                      <button
                        type="button"
                        onClick={() => setItems((prev) => prev.filter((x) => x.id !== it.id))}
                        className="p-1 rounded text-[var(--ink-muted)] hover:text-red-400"
                        aria-label="Satırı sil"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex items-center gap-4 text-xs">
            <span className="text-[var(--ink-secondary)]">
              Fiş: <strong className="text-[var(--ink-primary)]">{items.length}</strong>
            </span>
            <span className="text-[var(--ink-secondary)]">
              Toplam KDV:{' '}
              <strong className="text-[var(--ink-primary)] tabular-nums">
                {totalVat.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} TL
              </strong>
            </span>
            <span className="text-[var(--ink-secondary)]">
              Genel Toplam:{' '}
              <strong className="text-emerald-400 tabular-nums">
                {grandTotal.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} TL
              </strong>
            </span>
          </div>

          <button
            type="button"
            disabled={items.length === 0 || scanning}
            onClick={handleExportXlsx}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold disabled:opacity-40 transition"
          >
            <FileSpreadsheet className="w-4 h-4" />
            Formüllü Excel (.xlsx) İndir
          </button>
        </div>
      </div>
    </div>
  );
};
