import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Columns3,
  Copy,
  Download,
  FilePlus2,
  FileSpreadsheet,
  Plus,
  Redo2,
  RotateCcw,
  Rows3,
  ScanText,
  Share2,
  Trash2,
  Undo2,
  X
} from 'lucide-react';
import { DocumentPage, UiLanguage } from '../types';
import { triggerBrowserDownload } from '../storage/archiveDb';
import {
  extractTableFromPage,
  extractTableFromPageAsync,
  TableExtractMode,
  tableToCsv,
  tableToTsv
} from '../engine/tableExtractor';
import { buildXlsxBlob, colIndexToLetter, XLSX_MIME } from '../engine/xlsxExport';

interface ExcelConvertModalProps {
  open: boolean;
  pages: DocumentPage[];
  activePageIndex: number;
  docName: string;
  uiLanguage: UiLanguage;
  busy: boolean;
  onClose: () => void;
  onScanAllPagesOcr: () => Promise<void>;
  onAppendFiles: (files: FileList) => void;
  onNotify?: (message: string) => void;
}

function cloneSheets(sheets: string[][][]): string[][][] {
  return sheets.map((rows) => rows.map((row) => [...row]));
}

function normalizeGrid(rows: string[][]): string[][] {
  if (rows.length === 0) return [['']];
  const maxCols = Math.max(1, ...rows.map((r) => r.length));
  return rows.map((r) => {
    const padded = r.slice();
    while (padded.length < maxCols) padded.push('');
    return padded;
  });
}

async function copyTextReliable(val: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(val);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = val;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    ta.style.pointerEvents = 'none';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    try {
      return document.execCommand('copy');
    } catch {
      return false;
    } finally {
      document.body.removeChild(ta);
    }
  }
}

export const ExcelConvertModal: React.FC<ExcelConvertModalProps> = ({
  open,
  pages,
  activePageIndex,
  docName,
  uiLanguage,
  busy,
  onClose,
  onScanAllPagesOcr,
  onAppendFiles,
  onNotify
}) => {
  const isEn = uiLanguage === 'en';
  const [mode, setMode] = useState<TableExtractMode>('tables-only');
  const [selectedPageIdx, setSelectedPageIdx] = useState(activePageIndex);
  const [exportScope, setExportScope] = useState<'active' | 'all'>('all');
  const [fileTitle, setFileTitle] = useState('');
  const [sheets, setSheets] = useState<string[][][]>([]);
  const [past, setPast] = useState<string[][][][]>([]);
  const [future, setFuture] = useState<string[][][][]>([]);
  const [extracting, setExtracting] = useState(false);
  const [copiedTsv, setCopiedTsv] = useState(false);
  const [exportedXlsx, setExportedXlsx] = useState(false);
  const appendInputRef = useRef<HTMLInputElement | null>(null);

  const pagesSignature = useMemo(
    () =>
      pages
        .map((p) => `${p.index}:${p.width}x${p.height}:${p.regions.length}:${p.currentDataUrl.slice(-18)}`)
        .join('|'),
    [pages]
  );

  useEffect(() => {
    if (!open) return;
    const base = docName.replace(/\.[^.]+$/, '').trim() || 'belge';
    setFileTitle(base);
    setSelectedPageIdx(Math.min(activePageIndex, Math.max(0, pages.length - 1)));
    setExportScope(pages.length > 1 ? 'all' : 'active');
  }, [open, docName, activePageIndex, pages.length]);

  useEffect(() => {
    if (!open || pages.length === 0) return;

    // Show immediate synchronous extraction first so UI renders with zero delay
    const initial = pages.map((p) =>
      p.regions.length > 0 ? normalizeGrid(extractTableFromPage(p, undefined, mode).rows) : []
    );
    setSheets(initial);
    setPast([]);
    setFuture([]);

    let cancelled = false;
    setExtracting(true);
    Promise.all(
      pages.map(async (p) => {
        if (p.regions.length === 0) return [];
        const res = await extractTableFromPageAsync(p, mode);
        return res.rows.length > 0 ? normalizeGrid(res.rows) : [];
      })
    )
      .then((refined) => {
        if (!cancelled) {
          setSheets(refined);
          setPast([]);
          setFuture([]);
        }
      })
      .finally(() => {
        if (!cancelled) setExtracting(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, mode, pagesSignature, pages]);

  if (!open) return null;

  const safePageIdx = Math.min(selectedPageIdx, Math.max(0, pages.length - 1));
  const currentRows = sheets[safePageIdx] ?? [];
  const colCount = currentRows.length > 0 ? Math.max(1, currentRows[0].length) : 0;
  const unscannedCount = pages.filter((p) => p.regions.length === 0).length;

  const commitSheets = (nextSheets: string[][][]) => {
    setPast((prev) => [...prev.slice(-29), cloneSheets(sheets)]);
    setFuture([]);
    setSheets(nextSheets);
  };

  const handleUndo = () => {
    if (past.length === 0) return;
    const previous = past[past.length - 1];
    setFuture((prev) => [cloneSheets(sheets), ...prev.slice(0, 29)]);
    setPast((prev) => prev.slice(0, -1));
    setSheets(previous);
  };

  const handleRedo = () => {
    if (future.length === 0) return;
    const next = future[0];
    setPast((prev) => [...prev.slice(-29), cloneSheets(sheets)]);
    setFuture((prev) => prev.slice(1));
    setSheets(next);
  };

  const handleCellChange = (rIdx: number, cIdx: number, value: string) => {
    const next = cloneSheets(sheets);
    if (!next[safePageIdx]) next[safePageIdx] = [['']];
    next[safePageIdx][rIdx][cIdx] = value;
    commitSheets(next);
  };

  const handleAddRow = () => {
    const next = cloneSheets(sheets);
    const cols = Math.max(1, currentRows[0]?.length ?? 3);
    const target = next[safePageIdx] ?? [];
    target.push(Array<string>(cols).fill(''));
    next[safePageIdx] = target;
    commitSheets(next);
  };

  const handleAddCol = () => {
    const next = cloneSheets(sheets);
    const target = next[safePageIdx] ?? [['']];
    if (target.length === 0) target.push(['']);
    for (const row of target) row.push('');
    next[safePageIdx] = target;
    commitSheets(next);
  };

  const handleDeleteRow = (rIdx: number) => {
    if (currentRows.length <= 1) return;
    const next = cloneSheets(sheets);
    next[safePageIdx] = next[safePageIdx].filter((_, i) => i !== rIdx);
    commitSheets(next);
  };

  const handleDeleteCol = (cIdx: number) => {
    if (colCount <= 1) return;
    const next = cloneSheets(sheets);
    next[safePageIdx] = next[safePageIdx].map((row) => row.filter((_, i) => i !== cIdx));
    commitSheets(next);
  };

  const handleResetPage = async () => {
    const targetPage = pages[safePageIdx];
    if (!targetPage) return;
    const fresh = await extractTableFromPageAsync(targetPage, mode);
    const next = cloneSheets(sheets);
    next[safePageIdx] = fresh.rows.length > 0 ? normalizeGrid(fresh.rows) : [];
    commitSheets(next);
  };

  const buildTargetSheets = () => {
    if (exportScope === 'all' && pages.length > 1) {
      const list = sheets
        .map((rows, idx) => ({
          name: `${isEn ? 'Page' : 'Sayfa'} ${idx + 1}`,
          rows
        }))
        .filter((s) => s.rows.length > 0);
      return list.length > 0
        ? list
        : [{ name: `${isEn ? 'Page' : 'Sayfa'} 1`, rows: [['']] }];
    }
    return [
      {
        name:
          pages.length > 1
            ? `${isEn ? 'Page' : 'Sayfa'} ${safePageIdx + 1}`
            : isEn
            ? 'Sheet 1'
            : 'Tablo',
        rows: currentRows.length > 0 ? currentRows : [['']]
      }
    ];
  };

  const cleanFileBase = (fileTitle || docName.replace(/\.[^.]+$/, '') || 'tablo')
    .replace(/[\\/:*?"<>|]+/g, '-')
    .trim();

  const handleExportXlsx = () => {
    const blob = buildXlsxBlob(buildTargetSheets());
    triggerBrowserDownload(blob, `${cleanFileBase}.xlsx`);
    setExportedXlsx(true);
    setTimeout(() => setExportedXlsx(false), 2200);
    onNotify?.(
      isEn
        ? `${cleanFileBase}.xlsx downloaded.`
        : `${cleanFileBase}.xlsx olarak indirildi.`
    );
  };

  const handleShareXlsx = async () => {
    const blob = buildXlsxBlob(buildTargetSheets());
    const file = new File([blob], `${cleanFileBase}.xlsx`, { type: XLSX_MIME });
    if (navigator.share && (!navigator.canShare || navigator.canShare({ files: [file] }))) {
      try {
        await navigator.share({ files: [file], title: `${cleanFileBase}.xlsx` });
        return;
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return;
      }
    }
    handleExportXlsx();
  };

  const handleCopyTsv = async () => {
    const targetRows =
      exportScope === 'all' && pages.length > 1
        ? sheets.filter((s) => s.length > 0).flatMap((s, i) => (i > 0 ? [[''], ...s] : s))
        : currentRows;
    const tsv = tableToTsv({
      rows: targetRows,
      columnCount: Math.max(1, ...targetRows.map((r) => r.length))
    });
    if (await copyTextReliable(tsv)) {
      setCopiedTsv(true);
      setTimeout(() => setCopiedTsv(false), 2000);
      onNotify?.(
        isEn
          ? 'Copied for Excel — press Ctrl+V in Excel.'
          : 'Excel için kopyalandı — Excel’de Ctrl+V ile yapıştırabilirsiniz.'
      );
    }
  };

  const handleDownloadCsv = () => {
    const targetRows =
      exportScope === 'all' && pages.length > 1
        ? sheets.filter((s) => s.length > 0).flatMap((s, i) => (i > 0 ? [[''], ...s] : s))
        : currentRows;
    const csv = tableToCsv({
      rows: targetRows,
      columnCount: Math.max(1, ...targetRows.map((r) => r.length))
    });
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    triggerBrowserDownload(blob, `${cleanFileBase}.csv`);
  };

  const canWebShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isEn ? 'Convert to Excel' : "Excel'e Dönüştür"}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/65 p-0 sm:p-4"
    >
      <div className="w-full sm:max-w-4xl bg-[var(--surface-panel)] border border-[var(--border-strong)] rounded-t-2xl sm:rounded-2xl max-h-[92vh] flex flex-col shadow-[var(--shadow-popover)] animate-sheet-in">
        {/* Header */}
        <div className="flex items-center justify-between gap-2 px-4 sm:px-5 py-3.5 border-b border-[var(--border-subtle)]">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <div className="w-8 h-8 rounded-lg bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center shrink-0">
              <FileSpreadsheet className="w-4 h-4 text-emerald-500" />
            </div>
            <div className="min-w-0 flex-1">
              <input
                type="text"
                value={fileTitle}
                onChange={(e) => setFileTitle(e.target.value)}
                aria-label={isEn ? 'Excel file name' : 'Excel dosya adı'}
                className="w-full bg-transparent text-sm sm:text-base font-semibold text-[var(--ink-primary)] border-b border-dashed border-[var(--border-subtle)] focus:border-emerald-500 focus:outline-none pb-0.5 truncate"
              />
              <p className="text-[11px] text-[var(--ink-muted)] mt-0.5">
                {isEn
                  ? 'Tap any cell to edit · Export as real .xlsx or copy for Excel'
                  : 'Düzenlemek için hücreye dokunun · Gerçek .xlsx veya TSV olarak dışa aktarın'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              disabled={past.length === 0}
              onClick={handleUndo}
              title={isEn ? 'Undo' : 'Geri Al'}
              aria-label={isEn ? 'Undo' : 'Geri Al'}
              className="p-2 rounded-lg text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-30 transition"
            >
              <Undo2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={future.length === 0}
              onClick={handleRedo}
              title={isEn ? 'Redo' : 'İleri Al'}
              aria-label={isEn ? 'Redo' : 'İleri Al'}
              className="p-2 rounded-lg text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-30 transition"
            >
              <Redo2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label={isEn ? 'Close' : 'Kapat'}
              className="p-2 rounded-lg text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] transition"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* CamScanner-style Mode Bar + Multi-page PDF controls */}
        <div className="px-4 sm:px-5 py-2.5 border-b border-[var(--border-subtle)] bg-[var(--surface-elevated)] flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex rounded-xl p-1 bg-[var(--surface-input)] border border-[var(--border-subtle)] text-xs">
            <button
              type="button"
              onClick={() => setMode('tables-only')}
              className={`px-3 py-1.5 rounded-lg font-medium transition ${
                mode === 'tables-only'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
              }`}
            >
              {isEn ? 'Tables Only' : 'Yalnızca tablolar'}
            </button>
            <button
              type="button"
              onClick={() => setMode('all')}
              className={`px-3 py-1.5 rounded-lg font-medium transition ${
                mode === 'all'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
              }`}
            >
              {isEn ? 'All Contents' : 'Tüm içerikler'}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            {currentRows.length > 0 && (
              <span className="px-2 py-1 rounded-lg bg-[var(--surface-hover)] border border-[var(--border-subtle)] text-[var(--ink-secondary)] font-medium">
                {currentRows.length} {isEn ? 'rows' : 'satır'} × {colCount}{' '}
                {isEn ? 'cols' : 'sütun'}
              </span>
            )}
            <button
              type="button"
              onClick={handleAddRow}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--surface-hover)] hover:bg-[var(--surface-hover-strong)] border border-[var(--border-subtle)] text-[var(--ink-primary)] font-medium transition"
            >
              <Rows3 className="w-3.5 h-3.5" />
              <Plus className="w-3 h-3 -ml-0.5" />
              {isEn ? 'Row' : 'Satır'}
            </button>
            <button
              type="button"
              onClick={handleAddCol}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--surface-hover)] hover:bg-[var(--surface-hover-strong)] border border-[var(--border-subtle)] text-[var(--ink-primary)] font-medium transition"
            >
              <Columns3 className="w-3.5 h-3.5" />
              <Plus className="w-3 h-3 -ml-0.5" />
              {isEn ? 'Col' : 'Sütun'}
            </button>
            <button
              type="button"
              onClick={handleResetPage}
              title={isEn ? 'Reset edits on this page' : 'Bu sayfadaki değişiklikleri sıfırla'}
              className="p-1.5 rounded-lg text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] border border-[var(--border-subtle)] transition"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Multi-page PDF tabs + Unscanned OCR warning */}
        {(pages.length > 1 || unscannedCount > 0) && (
          <div className="px-4 sm:px-5 py-2 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              {pages.map((p, idx) => (
                <button
                  key={p.index}
                  type="button"
                  onClick={() => setSelectedPageIdx(idx)}
                  className={`shrink-0 px-2.5 py-1 rounded-lg border font-medium transition ${
                    idx === safePageIdx
                      ? 'bg-[var(--btn-primary-bg)] border-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                      : 'border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  {isEn ? `Page ${idx + 1}` : `Sayfa ${idx + 1}`}
                  {p.regions.length === 0 ? ' · OCR?' : ''}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              {pages.length > 1 && (
                <div className="inline-flex rounded-lg border border-[var(--border-subtle)] overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setExportScope('active')}
                    className={`px-2 py-1 font-medium ${
                      exportScope === 'active'
                        ? 'bg-[var(--surface-hover-strong)] text-[var(--ink-primary)]'
                        : 'text-[var(--ink-muted)]'
                    }`}
                  >
                    {isEn ? 'Current' : 'Aktif'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setExportScope('all')}
                    className={`px-2 py-1 font-medium ${
                      exportScope === 'all'
                        ? 'bg-[var(--surface-hover-strong)] text-[var(--ink-primary)]'
                        : 'text-[var(--ink-muted)]'
                    }`}
                  >
                    {isEn ? `All (${pages.length})` : `Tümü (${pages.length})`}
                  </button>
                </div>
              )}

              {unscannedCount > 0 && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={onScanAllPagesOcr}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-semibold disabled:opacity-45 transition"
                >
                  <ScanText className="w-3.5 h-3.5" />
                  {isEn
                    ? `Scan ${unscannedCount} page(s)`
                    : `${unscannedCount} Sayfayı Tara (OCR)`}
                </button>
              )}
            </div>
          </div>
        )}

        {/* Editable Excel A/B/C Grid */}
        <div className="flex-1 overflow-auto p-3 sm:p-4 bg-[var(--surface-canvas)]">
          {extracting && currentRows.length === 0 ? (
            <div className="py-12 text-center text-xs text-[var(--ink-muted)]">
              {isEn ? 'Analyzing table grid...' : 'Tablo ızgarası analiz ediliyor...'}
            </div>
          ) : currentRows.length === 0 ? (
            <div className="py-12 text-center space-y-3 rounded-xl border border-dashed border-[var(--border-subtle)] bg-[var(--surface-panel)]">
              <p className="text-xs text-[var(--ink-muted)]">
                {isEn
                  ? 'No OCR text detected on this page yet.'
                  : 'Bu sayfada henüz taranmış metin yok.'}
              </p>
              <button
                type="button"
                disabled={busy}
                onClick={onScanAllPagesOcr}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold disabled:opacity-45 transition"
              >
                <ScanText className="w-3.5 h-3.5" />
                {isEn ? 'Run OCR Scan' : 'Metinleri Tara (OCR)'}
              </button>
            </div>
          ) : (
            <div className="inline-block min-w-full rounded-xl overflow-hidden border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 shadow-sm">
              <table className="w-full border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300 select-none">
                    <th className="w-10 px-1.5 py-1.5 border-b border-r border-slate-300 dark:border-zinc-700 text-center font-semibold">
                      #
                    </th>
                    {Array.from({ length: colCount }, (_, cIdx) => (
                      <th
                        key={cIdx}
                        className="px-2 py-1.5 border-b border-r border-slate-300 dark:border-zinc-700 last:border-r-0 font-semibold text-center min-w-[110px]"
                      >
                        <div className="flex items-center justify-center gap-1">
                          <span>{colIndexToLetter(cIdx)}</span>
                          {colCount > 1 && (
                            <button
                              type="button"
                              onClick={() => handleDeleteCol(cIdx)}
                              title={isEn ? 'Remove column' : 'Sütunu sil'}
                              className="p-0.5 rounded text-slate-400 hover:text-red-500 hover:bg-red-500/10 transition"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      </th>
                    ))}
                    <th className="w-8 border-b border-slate-300 dark:border-zinc-700" />
                  </tr>
                </thead>
                <tbody>
                  {currentRows.map((row, rIdx) => (
                    <tr
                      key={rIdx}
                      className={
                        rIdx === 0
                          ? 'bg-emerald-50/70 dark:bg-emerald-950/30 font-semibold'
                          : rIdx % 2 === 1
                          ? 'bg-white dark:bg-zinc-900'
                          : 'bg-slate-50/60 dark:bg-zinc-900/60'
                      }
                    >
                      <td className="px-1.5 py-1 border-b border-r border-slate-200 dark:border-zinc-800 bg-slate-100/70 dark:bg-zinc-800/70 text-slate-500 dark:text-zinc-400 text-center font-mono select-none">
                        {rIdx + 1}
                      </td>
                      {Array.from({ length: colCount }, (_, cIdx) => (
                        <td
                          key={cIdx}
                          className="p-0 border-b border-r border-slate-200 dark:border-zinc-800 align-top"
                        >
                          <input
                            type="text"
                            value={row[cIdx] ?? ''}
                            onChange={(e) => handleCellChange(rIdx, cIdx, e.target.value)}
                            aria-label={`${colIndexToLetter(cIdx)}${rIdx + 1}`}
                            className="w-full bg-transparent px-2.5 py-2 text-xs text-slate-900 dark:text-zinc-100 focus:bg-blue-50 dark:focus:bg-blue-950/40 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-emerald-500"
                          />
                        </td>
                      ))}
                      <td className="px-1 py-1 border-b border-slate-200 dark:border-zinc-800 text-center">
                        {currentRows.length > 1 && (
                          <button
                            type="button"
                            onClick={() => handleDeleteRow(rIdx)}
                            title={isEn ? 'Delete row' : 'Satırı sil'}
                            className="p-1 rounded text-slate-400 hover:text-red-500 hover:bg-red-500/10 transition"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-4 sm:px-5 py-3 border-t border-[var(--border-subtle)] bg-[var(--surface-panel)] flex flex-wrap items-center justify-between gap-2 safe-pb">
          <div className="flex items-center gap-1.5">
            <input
              ref={appendInputRef}
              type="file"
              accept="image/*,application/pdf"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files && e.target.files.length > 0) {
                  onAppendFiles(e.target.files);
                  e.target.value = '';
                }
              }}
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => appendInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[var(--surface-hover)] hover:bg-[var(--surface-hover-strong)] border border-[var(--border-subtle)] text-[var(--ink-primary)] text-xs font-medium disabled:opacity-40 transition"
            >
              <FilePlus2 className="w-3.5 h-3.5" />
              {isEn ? 'Add Page' : 'Sayfa Ekle'}
            </button>
            <button
              type="button"
              disabled={currentRows.length === 0}
              onClick={handleCopyTsv}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[var(--surface-hover)] hover:bg-[var(--surface-hover-strong)] border border-[var(--border-subtle)] text-[var(--ink-primary)] text-xs font-medium disabled:opacity-40 transition"
            >
              {copiedTsv ? (
                <Check className="w-3.5 h-3.5 text-emerald-500" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              {copiedTsv
                ? isEn
                  ? 'Copied!'
                  : 'Kopyalandı!'
                : isEn
                ? 'Copy (TSV)'
                : 'Kopyala (TSV)'}
            </button>
            <button
              type="button"
              disabled={currentRows.length === 0}
              onClick={handleDownloadCsv}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[var(--surface-hover)] hover:bg-[var(--surface-hover-strong)] border border-[var(--border-subtle)] text-[var(--ink-primary)] text-xs font-medium disabled:opacity-40 transition"
            >
              <Download className="w-3.5 h-3.5" />
              .csv
            </button>
          </div>

          <div className="flex items-center gap-2 ml-auto">
            {canWebShare && (
              <button
                type="button"
                disabled={currentRows.length === 0}
                onClick={handleShareXlsx}
                className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl bg-[var(--surface-hover)] hover:bg-[var(--surface-hover-strong)] border border-[var(--border-subtle)] text-[var(--ink-primary)] text-xs font-medium disabled:opacity-40 transition"
              >
                <Share2 className="w-3.5 h-3.5" />
                {isEn ? 'Share' : 'Paylaş'}
              </button>
            )}
            <button
              type="button"
              disabled={currentRows.length === 0}
              onClick={handleExportXlsx}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold shadow-sm disabled:opacity-40 transition"
            >
              {exportedXlsx ? (
                <Check className="w-4 h-4" />
              ) : (
                <FileSpreadsheet className="w-4 h-4" />
              )}
              {exportedXlsx
                ? isEn
                  ? 'Exported (.xlsx)'
                  : 'Dışa Aktarıldı (.xlsx)'
                : isEn
                ? 'Export Excel (.xlsx)'
                : 'Excel Dışa Aktar (.xlsx)'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
