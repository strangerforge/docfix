import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  FileCode2,
  Replace,
  ScanText,
  Search,
  Table2,
  X
} from 'lucide-react';
import { DocumentPage, TextRegion, UiLanguage } from '../types';
import { triggerBrowserDownload } from '../storage/archiveDb';
import {
  buildOrderedPageText,
  ExtractedTable,
  extractTableFromPage,
  extractTableFromPageAsync,
  pagesToMarkdown,
  tableToCsv,
  tableToTsv
} from '../engine/tableExtractor';

interface TextSearchModalProps {
  open: boolean;
  pages: DocumentPage[];
  activePageIndex: number;
  docName: string;
  uiLanguage: UiLanguage;
  busy: boolean;
  onClose: () => void;
  onJumpToRegion: (pageIndex: number, region: TextRegion) => void;
  onReplaceAll: (
    searchQuery: string,
    replacementText: string,
    scope: 'page' | 'all'
  ) => Promise<void>;
  onScanAllPagesOcr: () => Promise<void>;
  onOpenExcelStudio?: () => void;
  onOpenWordStudio?: () => void;
}

export const TextSearchModal: React.FC<TextSearchModalProps> = ({
  open,
  pages,
  activePageIndex,
  docName,
  uiLanguage,
  busy,
  onClose,
  onJumpToRegion,
  onReplaceAll,
  onScanAllPagesOcr,
  onOpenExcelStudio,
  onOpenWordStudio
}) => {
  const isEn = uiLanguage === 'en';
  const [tab, setTab] = useState<'search' | 'copy' | 'table'>('search');
  const [query, setQuery] = useState('');
  const [replaceWith, setReplaceWith] = useState('');
  const [scope, setScope] = useState<'page' | 'all'>('page');
  const [copied, setCopied] = useState(false);
  const [copiedTsv, setCopiedTsv] = useState(false);

  const activePage = pages[activePageIndex];

  const matches = useMemo(() => {
    const q = query.trim().toLocaleLowerCase('tr-TR');
    if (!activePage) return [];
    const targetPages =
      scope === 'all' && pages.length > 1
        ? pages.map((p, idx) => ({ page: p, pageIndex: idx }))
        : [{ page: activePage, pageIndex: activePageIndex }];

    const out: Array<{ pageIndex: number; region: TextRegion }> = [];
    for (const { page, pageIndex } of targetPages) {
      for (const r of page.regions) {
        if (r.deleted || r.text.trim().length === 0) continue;
        if (!q || r.text.toLocaleLowerCase('tr-TR').includes(q)) {
          out.push({ pageIndex, region: r });
        }
      }
    }
    return out;
  }, [activePage, activePageIndex, pages, query, scope]);

  const fullText = useMemo(() => {
    if (!activePage) return '';
    if (scope === 'page' || pages.length === 1) {
      return buildOrderedPageText(activePage);
    }
    return pages
      .map(
        (p, i) =>
          `--- ${isEn ? 'Page' : 'Sayfa'} ${i + 1} ---\n${buildOrderedPageText(p)}`
      )
      .join('\n\n');
  }, [activePage, pages, scope, isEn]);

  const syncTable = useMemo(
    () => (activePage ? extractTableFromPage(activePage) : { rows: [], columnCount: 0 }),
    [activePage]
  );
  const [refinedTable, setRefinedTable] = useState<ExtractedTable | null>(null);

  useEffect(() => {
    setRefinedTable(null);
    if (!open || tab !== 'table' || !activePage || !activePage.currentDataUrl) return;
    let cancelled = false;
    extractTableFromPageAsync(activePage).then((res) => {
      if (!cancelled) setRefinedTable(res);
    });
    return () => {
      cancelled = true;
    };
  }, [open, tab, activePage]);

  const extractedTable = refinedTable ?? syncTable;

  if (!open || !activePage) return null;

  const unscannedCount = pages.filter((p) => p.regions.length === 0).length;

  const copyString = async (val: string, onSuccess: () => void) => {
    try {
      await navigator.clipboard.writeText(val);
      onSuccess();
      return;
    } catch {
      // Fallback using a temporary off-screen textarea holding `val` so copy works in every tab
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
        if (document.execCommand('copy')) onSuccess();
      } catch {
        // ignore
      } finally {
        document.body.removeChild(ta);
      }
    }
  };

  const handleDownloadTxt = () => {
    const blob = new Blob([fullText], { type: 'text/plain;charset=utf-8' });
    const base = docName.replace(/\.[^.]+$/, '') || 'belge';
    triggerBrowserDownload(blob, `${base}-metin.txt`);
  };

  const handleDownloadMd = () => {
    const targetPages = scope === 'all' ? pages : [activePage];
    const md = pagesToMarkdown(targetPages, docName);
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const base = docName.replace(/\.[^.]+$/, '') || 'belge';
    triggerBrowserDownload(blob, `${base}.md`);
  };

  const handleDownloadCsv = () => {
    const csv = tableToCsv(extractedTable);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const base = docName.replace(/\.[^.]+$/, '') || 'belge';
    triggerBrowserDownload(blob, `${base}-tablo.csv`);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isEn ? 'Text, OCR Export & Table' : 'Metinler, Bul-Değiştir ve Tablo'}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4"
    >
      <div className="w-full sm:max-w-xl bg-[var(--surface-panel)] border border-[var(--border-strong)] rounded-t-2xl sm:rounded-2xl max-h-[88vh] flex flex-col shadow-[var(--shadow-popover)] animate-sheet-in">
        <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--border-subtle)]">
          <div className="flex items-center gap-2">
            <Search className="w-4 h-4 text-[var(--ink-secondary)]" />
            <h3 className="text-base font-semibold text-[var(--ink-primary)]">
              {isEn ? 'Find, OCR Export & Table' : 'Metinler, Dışa Aktar ve Tablo'}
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

        <div className="grid grid-cols-3 gap-1 p-1.5 mx-4 mt-3 rounded-xl bg-[var(--surface-input)] border border-[var(--border-subtle)] text-xs">
          <button
            type="button"
            onClick={() => setTab('search')}
            className={`py-2 rounded-lg font-medium transition ${
              tab === 'search'
                ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
            }`}
          >
            {isEn ? 'Find & Replace' : 'Bul / Değiştir'}
          </button>
          <button
            type="button"
            onClick={() => setTab('copy')}
            className={`py-2 rounded-lg font-medium transition ${
              tab === 'copy'
                ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
            }`}
          >
            {isEn ? 'Text / .md / .txt' : 'Metin (.txt/.md)'}
          </button>
          <button
            type="button"
            onClick={() => setTab('table')}
            className={`py-2 rounded-lg font-medium transition inline-flex items-center justify-center gap-1 ${
              tab === 'table'
                ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
            }`}
          >
            <Table2 className="w-3.5 h-3.5" />
            {isEn ? 'Table / CSV' : 'Tablo / Excel'}
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4 safe-pb">
          {pages.length > 1 && tab !== 'table' && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setScope('page')}
                  className={`px-3 py-1.5 rounded-lg border font-medium ${
                    scope === 'page'
                      ? 'bg-[var(--btn-primary-bg)] border-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                      : 'border-[var(--border-subtle)] text-[var(--ink-secondary)]'
                  }`}
                >
                  {isEn ? `Page ${activePageIndex + 1}` : `Aktif Sayfa (${activePageIndex + 1})`}
                </button>
                <button
                  type="button"
                  onClick={() => setScope('all')}
                  className={`px-3 py-1.5 rounded-lg border font-medium ${
                    scope === 'all'
                      ? 'bg-[var(--btn-primary-bg)] border-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                      : 'border-[var(--border-subtle)] text-[var(--ink-secondary)]'
                  }`}
                >
                  {isEn ? `All Pages (${pages.length})` : `Tüm PDF (${pages.length} Sayfa)`}
                </button>
              </div>
              {unscannedCount > 0 && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={onScanAllPagesOcr}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-semibold transition disabled:opacity-45"
                >
                  <ScanText className="w-3.5 h-3.5" />
                  {isEn
                    ? `Scan ${unscannedCount} unscanned`
                    : `${unscannedCount} Sayfayı Tara (OCR)`}
                </button>
              )}
            </div>
          )}

          {tab === 'search' && (
            <>
              <div className="space-y-2">
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={
                    isEn
                      ? 'Search text in document...'
                      : 'Belgede ara (ör. 2026, isim, tutar)...'
                  }
                  className="w-full rounded-xl bg-[var(--surface-input)] border border-[var(--border-subtle)] focus:border-blue-500 focus:outline-none px-3.5 py-2.5 text-sm text-[var(--ink-primary)]"
                />

                {query.trim().length > 0 && (
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={replaceWith}
                      onChange={(e) => setReplaceWith(e.target.value)}
                      placeholder={
                        isEn
                          ? 'Replacement text (leave empty to erase)...'
                          : 'Yeni metin (boş bırakırsanız siler)...'
                      }
                      className="flex-1 rounded-xl bg-[var(--surface-input)] border border-[var(--border-subtle)] focus:border-blue-500 focus:outline-none px-3.5 py-2 text-sm text-[var(--ink-primary)]"
                    />
                    <button
                      type="button"
                      disabled={busy || matches.length === 0}
                      onClick={() => onReplaceAll(query.trim(), replaceWith, scope)}
                      className="shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] text-xs font-semibold disabled:opacity-40 transition"
                    >
                      <Replace className="w-3.5 h-3.5" />
                      {replaceWith === ''
                        ? isEn
                          ? 'Erase All'
                          : 'Tümünü Sil'
                        : isEn
                        ? 'Replace All'
                        : 'Tümünü Değiştir'}{' '}
                      ({matches.length})
                    </button>
                  </div>
                )}
              </div>

              <div className="space-y-1.5 max-h-64 overflow-y-auto">
                <p className="text-[11px] text-[var(--ink-muted)]">
                  {query.trim()
                    ? `${matches.length} ${isEn ? 'matches' : 'eşleşen metin kutusu'}`
                    : `${isEn ? 'Detected text regions' : 'Algılanan metinler'} (${matches.length})`}
                </p>
                {matches.length === 0 ? (
                  <p className="text-xs text-[var(--ink-muted)] py-6 text-center">
                    {isEn ? 'No matching text found.' : 'Eşleşen metin bulunamadı.'}
                  </p>
                ) : (
                  matches.map(({ pageIndex, region }) => (
                    <button
                      key={`${pageIndex}-${region.id}`}
                      type="button"
                      onClick={() => {
                        onJumpToRegion(pageIndex, region);
                        onClose();
                      }}
                      className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-subtle)] hover:border-blue-500/60 text-left transition"
                    >
                      <span className="text-xs font-medium text-[var(--ink-primary)] truncate">
                        {pages.length > 1 && scope === 'all' && (
                          <span className="text-[10px] text-[var(--ink-muted)] mr-1.5">
                            [P{pageIndex + 1}]
                          </span>
                        )}
                        {region.text}
                      </span>
                      <span className="text-[11px] text-blue-500 shrink-0 font-medium">
                        {isEn ? 'Edit →' : 'Düzenle →'}
                      </span>
                    </button>
                  ))
                )}
              </div>
            </>
          )}

          {tab === 'copy' && (
            <div className="space-y-3">
              <textarea
                readOnly
                rows={9}
                value={fullText}
                placeholder={isEn ? 'No OCR text detected yet.' : 'Henüz algılanmış metin yok.'}
                className="w-full rounded-xl bg-[var(--surface-input)] border border-[var(--border-subtle)] p-3 text-xs font-mono text-[var(--ink-primary)] leading-relaxed focus:outline-none"
              />
              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  disabled={!fullText}
                  onClick={() =>
                    copyString(fullText, () => {
                      setCopied(true);
                      setTimeout(() => setCopied(false), 2000);
                    })
                  }
                  className="flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] text-xs font-semibold disabled:opacity-40 transition"
                >
                  {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copied ? (isEn ? 'Copied!' : 'Kopyalandı') : isEn ? 'Copy' : 'Kopyala'}
                </button>
                <button
                  type="button"
                  disabled={!fullText}
                  onClick={handleDownloadTxt}
                  className="flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-[var(--surface-hover)] hover:bg-[var(--surface-hover-strong)] border border-[var(--border-subtle)] text-[var(--ink-primary)] text-xs font-medium disabled:opacity-40 transition"
                >
                  <Download className="w-3.5 h-3.5" />
                  .txt
                </button>
                <button
                  type="button"
                  disabled={!fullText}
                  onClick={handleDownloadMd}
                  className="flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-[var(--surface-hover)] hover:bg-[var(--surface-hover-strong)] border border-[var(--border-subtle)] text-[var(--ink-primary)] text-xs font-medium disabled:opacity-40 transition"
                >
                  <FileCode2 className="w-3.5 h-3.5" />
                  .md
                </button>
              </div>
            </div>
          )}

          {tab === 'table' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs text-[var(--ink-secondary)]">
                  {isEn
                    ? 'OCR coordinates and table grid lines are automatically aligned for Excel / Google Sheets.'
                    : 'Tablo çizgileri ve OCR konumları Excel / Google E-Tablolar için otomatik satır/sütun hizasına dönüştürülür.'}
                </p>
                {extractedTable.rows.length > 0 && (
                  <span className="shrink-0 text-[11px] font-medium px-2 py-0.5 rounded-md bg-[var(--surface-hover)] text-[var(--ink-secondary)] border border-[var(--border-subtle)]">
                    {extractedTable.rows.length} {isEn ? 'rows' : 'satır'} ×{' '}
                    {extractedTable.columnCount} {isEn ? 'cols' : 'sütun'}
                  </span>
                )}
              </div>

              {extractedTable.rows.length === 0 ? (
                <p className="text-xs text-[var(--ink-muted)] py-8 text-center rounded-xl bg-[var(--surface-input)] border border-[var(--border-subtle)]">
                  {isEn ? 'No structured rows detected yet.' : 'Henüz tablo satırı algılanmadı.'}
                </p>
              ) : (
                <>
                  <div className="max-h-60 overflow-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-input)]">
                    <table className="w-full text-xs border-collapse">
                      <tbody>
                        {extractedTable.rows.map((row, rIdx) => (
                          <tr
                            key={rIdx}
                            className={`border-b border-[var(--border-subtle)] last:border-b-0 ${
                              rIdx === 0 ? 'bg-[var(--surface-hover)] font-semibold' : ''
                            }`}
                          >
                            {row.map((cell, cIdx) => (
                              <td
                                key={cIdx}
                                className="px-2.5 py-1.5 text-[var(--ink-primary)] border-r border-[var(--border-subtle)] last:border-r-0 max-w-[260px] whitespace-normal align-top"
                              >
                                {cell || '—'}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        copyString(tableToTsv(extractedTable), () => {
                          setCopiedTsv(true);
                          setTimeout(() => setCopiedTsv(false), 2000);
                        })
                      }
                      className="flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] text-xs font-semibold transition"
                    >
                      {copiedTsv ? (
                        <Check className="w-3.5 h-3.5" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      {copiedTsv
                        ? isEn
                          ? 'Copied for Excel!'
                          : 'Excel İçin Kopyalandı!'
                        : isEn
                        ? 'Copy for Excel (TSV)'
                        : 'Excel İçin Kopyala (TSV)'}
                    </button>
                    <button
                      type="button"
                      onClick={handleDownloadCsv}
                      className="flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-[var(--surface-hover)] hover:bg-[var(--surface-hover-strong)] border border-[var(--border-subtle)] text-[var(--ink-primary)] text-xs font-medium transition"
                    >
                      <Download className="w-3.5 h-3.5" />
                      {isEn ? 'Download .csv' : '.csv İndir'}
                    </button>
                  </div>

                  {(onOpenExcelStudio || onOpenWordStudio) && (
                    <div className="grid grid-cols-2 gap-2 pt-1">
                      {onOpenExcelStudio && (
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onOpenExcelStudio();
                          }}
                          className="py-2 rounded-xl bg-emerald-600/15 hover:bg-emerald-600/25 border border-emerald-500/35 text-emerald-700 dark:text-emerald-300 text-xs font-semibold transition"
                        >
                          {isEn ? 'Edit Grid & Export .xlsx →' : 'Tabloyu Düzenle & .xlsx →'}
                        </button>
                      )}
                      {onOpenWordStudio && (
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onOpenWordStudio();
                          }}
                          className="py-2 rounded-xl bg-blue-600/15 hover:bg-blue-600/25 border border-blue-500/35 text-blue-700 dark:text-blue-300 text-xs font-semibold transition"
                        >
                          {isEn ? 'Convert to Word (.docx) →' : "Word'e Dönüştür (.docx) →"}
                        </button>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
