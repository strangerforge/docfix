import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Check,
  Copy,
  FilePlus2,
  FileText,
  Info,
  Redo2,
  ScanText,
  Share2,
  Table2,
  Trash2,
  Undo2,
  X
} from 'lucide-react';
import { DocumentPage, UiLanguage } from '../types';
import { triggerBrowserDownload } from '../storage/archiveDb';
import {
  buildDocxBlob,
  countWordCharacters,
  DOCX_MIME,
  extractWordPage,
  extractWordPageAsync,
  WordBlock,
  WordPageDoc,
  wordPagesToHtml,
  wordPagesToPlainText,
  WordTextAlign
} from '../engine/wordExport';

interface WordConvertModalProps {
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

function cloneWordPages(pages: WordPageDoc[]): WordPageDoc[] {
  return pages.map((p) => ({
    pageIndex: p.pageIndex,
    blocks: p.blocks.map((b) =>
      b.kind === 'table'
        ? { ...b, rows: b.rows.map((r) => [...r]) }
        : { ...b }
    )
  }));
}

async function copyRichWordContent(html: string, plain: string): Promise<boolean> {
  try {
    if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
      const item = new ClipboardItem({
        'text/html': new Blob([html], { type: 'text/html' }),
        'text/plain': new Blob([plain], { type: 'text/plain' })
      });
      await navigator.clipboard.write([item]);
      return true;
    }
    await navigator.clipboard.writeText(plain);
    return true;
  } catch {
    try {
      await navigator.clipboard.writeText(plain);
      return true;
    } catch {
      const ta = document.createElement('textarea');
      ta.value = plain;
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
}

export const WordConvertModal: React.FC<WordConvertModalProps> = ({
  open,
  pages,
  docName,
  uiLanguage,
  busy,
  onClose,
  onScanAllPagesOcr,
  onAppendFiles,
  onNotify
}) => {
  const isEn = uiLanguage === 'en';
  const [recognizeTables, setRecognizeTables] = useState(true);
  const [fileTitle, setFileTitle] = useState('');
  const [wordPages, setWordPages] = useState<WordPageDoc[]>([]);
  const [past, setPast] = useState<WordPageDoc[][]>([]);
  const [future, setFuture] = useState<WordPageDoc[][]>([]);
  const [focusedBlockId, setFocusedBlockId] = useState<string | null>(null);
  const [extracting, setExtracting] = useState(false);
  const [copied, setCopied] = useState(false);
  const [exported, setExported] = useState(false);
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
    setFileTitle(`Word_${base}`);
  }, [open, docName]);

  useEffect(() => {
    if (!open || pages.length === 0) return;

    const initial = pages.map((p) => extractWordPage(p, undefined, recognizeTables));
    setWordPages(initial);
    setPast([]);
    setFuture([]);
    setFocusedBlockId(null);

    let cancelled = false;
    setExtracting(true);
    Promise.all(pages.map((p) => extractWordPageAsync(p, recognizeTables)))
      .then((refined) => {
        if (!cancelled) {
          setWordPages(refined);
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
  }, [open, recognizeTables, pagesSignature, pages]);

  const charCount = useMemo(() => countWordCharacters(wordPages), [wordPages]);

  if (!open) return null;

  const unscannedCount = pages.filter((p) => p.regions.length === 0).length;
  const hasContent = wordPages.some((p) => p.blocks.length > 0);

  const commitPages = (next: WordPageDoc[]) => {
    setPast((prev) => [...prev.slice(-29), cloneWordPages(wordPages)]);
    setFuture([]);
    setWordPages(next);
  };

  const handleUndo = () => {
    if (past.length === 0) return;
    const previous = past[past.length - 1];
    setFuture((prev) => [cloneWordPages(wordPages), ...prev.slice(0, 29)]);
    setPast((prev) => prev.slice(0, -1));
    setWordPages(previous);
  };

  const handleRedo = () => {
    if (future.length === 0) return;
    const next = future[0];
    setPast((prev) => [...prev.slice(-29), cloneWordPages(wordPages)]);
    setFuture((prev) => prev.slice(1));
    setWordPages(next);
  };

  const updateTextBlock = (pIdx: number, bIdx: number, text: string) => {
    const next = cloneWordPages(wordPages);
    const blk = next[pIdx]?.blocks[bIdx];
    if (blk && blk.kind !== 'table') {
      blk.text = text;
      commitPages(next);
    }
  };

  const updateBlockAlign = (pIdx: number, bIdx: number, align: WordTextAlign) => {
    const next = cloneWordPages(wordPages);
    const blk = next[pIdx]?.blocks[bIdx];
    if (blk && blk.kind !== 'table') {
      blk.align = align;
      commitPages(next);
    }
  };

  const updateTableCell = (
    pIdx: number,
    bIdx: number,
    rIdx: number,
    cIdx: number,
    value: string
  ) => {
    const next = cloneWordPages(wordPages);
    const blk = next[pIdx]?.blocks[bIdx];
    if (blk && blk.kind === 'table' && blk.rows[rIdx]) {
      blk.rows[rIdx][cIdx] = value;
      commitPages(next);
    }
  };

  const deleteBlock = (pIdx: number, bIdx: number) => {
    const next = cloneWordPages(wordPages);
    if (!next[pIdx]) return;
    next[pIdx].blocks.splice(bIdx, 1);
    commitPages(next);
    setFocusedBlockId(null);
  };

  const cleanFileBase = (fileTitle || docName.replace(/\.[^.]+$/, '') || 'belge')
    .replace(/[\\/:*?"<>|]+/g, '-')
    .trim();

  const handleExportDocx = () => {
    const blob = buildDocxBlob(wordPages);
    triggerBrowserDownload(blob, `${cleanFileBase}.docx`);
    setExported(true);
    setTimeout(() => setExported(false), 2200);
    onNotify?.(
      isEn
        ? `${cleanFileBase}.docx exported.`
        : `${cleanFileBase}.docx olarak dışa aktarıldı.`
    );
  };

  const handleShareDocx = async () => {
    const blob = buildDocxBlob(wordPages);
    const file = new File([blob], `${cleanFileBase}.docx`, { type: DOCX_MIME });
    if (navigator.share && (!navigator.canShare || navigator.canShare({ files: [file] }))) {
      try {
        await navigator.share({ files: [file], title: `${cleanFileBase}.docx` });
        return;
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return;
      }
    }
    handleExportDocx();
  };

  const handleCopy = async () => {
    const html = wordPagesToHtml(wordPages);
    const plain = wordPagesToPlainText(wordPages);
    if (await copyRichWordContent(html, plain)) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
      onNotify?.(
        isEn
          ? 'Document copied — paste into Word or Google Docs.'
          : 'Belge kopyalandı — Word veya Google Dokümanlar’a yapıştırabilirsiniz.'
      );
    }
  };

  const alignClass = (align: WordTextAlign) =>
    align === 'center' ? 'text-center' : align === 'right' ? 'text-right' : 'text-left';

  const canWebShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isEn ? 'Convert to Word' : "Word'e Dönüştür"}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 p-0 sm:p-4"
    >
      <div className="w-full sm:max-w-3xl bg-[var(--surface-panel)] border border-[var(--border-strong)] rounded-t-2xl sm:rounded-2xl max-h-[92vh] flex flex-col shadow-[var(--shadow-popover)] animate-sheet-in">
        {/* Top Bar (CamScanner-inspired editable title + undo/redo) */}
        <div className="flex items-center justify-between gap-2 px-4 sm:px-5 py-3.5 border-b border-[var(--border-subtle)]">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <div className="w-8 h-8 rounded-lg bg-blue-500/15 border border-blue-500/30 flex items-center justify-center shrink-0">
              <FileText className="w-4 h-4 text-blue-500" />
            </div>
            <input
              type="text"
              value={fileTitle}
              onChange={(e) => setFileTitle(e.target.value)}
              aria-label={isEn ? 'Word file name' : 'Word dosya adı'}
              className="w-full bg-transparent text-sm sm:text-base font-semibold text-[var(--ink-primary)] border-b border-dashed border-[var(--border-subtle)] focus:border-blue-500 focus:outline-none pb-0.5 truncate"
            />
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

        {/* Info Strip: "Düzenlemek için metne dokunun" + character count */}
        <div className="px-4 sm:px-5 py-2 border-b border-[var(--border-subtle)] bg-[var(--surface-elevated)] flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--ink-secondary)]">
          <div className="inline-flex items-center gap-1.5">
            <Info className="w-3.5 h-3.5 text-[var(--ink-muted)]" />
            <span>
              {isEn ? 'Tap text to edit directly' : 'Düzenlemek için metne dokunun'}
            </span>
          </div>

          <div className="flex items-center gap-2.5">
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
            <span className="font-medium text-[var(--ink-primary)]">
              {charCount} {isEn ? 'chars' : 'karakter'}
            </span>
          </div>
        </div>

        {/* A4 White Document Preview Canvas */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5 bg-zinc-200/70 dark:bg-zinc-950/90">
          {extracting && !hasContent ? (
            <div className="py-16 text-center text-xs text-[var(--ink-muted)]">
              {isEn ? 'Building Word layout...' : 'Word belge düzeni oluşturuluyor...'}
            </div>
          ) : (
            wordPages.map((wPage, pIdx) => (
              <div
                key={wPage.pageIndex}
                className="relative mx-auto max-w-[680px] min-h-[360px] bg-white text-slate-900 rounded-md shadow-md border border-slate-300/80 px-6 sm:px-10 py-8 sm:py-10"
              >
                {/* Page counter badge ("1/1") like CamScanner */}
                <div className="absolute top-3 left-3 px-2 py-0.5 rounded bg-zinc-700/85 text-white text-[11px] font-semibold select-none">
                  {pIdx + 1}/{wordPages.length}
                </div>

                {wPage.blocks.length === 0 ? (
                  <div className="py-14 text-center space-y-2.5">
                    <p className="text-xs text-slate-500">
                      {isEn
                        ? 'This page has not been scanned with OCR yet.'
                        : 'Bu sayfa henüz OCR ile taranmadı.'}
                    </p>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={onScanAllPagesOcr}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold disabled:opacity-45 transition"
                    >
                      <ScanText className="w-3.5 h-3.5" />
                      {isEn ? 'Scan Page (OCR)' : 'Sayfayı Tara (OCR)'}
                    </button>
                  </div>
                ) : (
                  <div className="space-y-3 pt-4">
                    {wPage.blocks.map((block: WordBlock, bIdx: number) => {
                      const isFocused = focusedBlockId === block.id;

                      if (block.kind === 'table') {
                        const cols = Math.max(
                          1,
                          ...block.rows.map((r) => r.length)
                        );
                        return (
                          <div
                            key={block.id}
                            className="relative group overflow-x-auto my-2"
                          >
                            <table className="w-full border-collapse border border-slate-600 text-xs sm:text-[13px]">
                              <tbody>
                                {block.rows.map((row, rIdx) => (
                                  <tr
                                    key={rIdx}
                                    className={
                                      rIdx === 0
                                        ? 'bg-slate-100 font-semibold'
                                        : 'bg-white'
                                    }
                                  >
                                    {Array.from({ length: cols }, (_, cIdx) => (
                                      <td
                                        key={cIdx}
                                        className="border border-slate-500 p-0 align-top"
                                      >
                                        <input
                                          type="text"
                                          value={row[cIdx] ?? ''}
                                          onFocus={() => setFocusedBlockId(block.id)}
                                          onChange={(e) =>
                                            updateTableCell(
                                              pIdx,
                                              bIdx,
                                              rIdx,
                                              cIdx,
                                              e.target.value
                                            )
                                          }
                                          className={`w-full bg-transparent px-2 py-1.5 text-slate-900 focus:bg-blue-50 focus:outline-none ${
                                            rIdx === 0 ? 'font-semibold text-center' : ''
                                          }`}
                                        />
                                      </td>
                                    ))}
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        );
                      }

                      return (
                        <div
                          key={block.id}
                          className={`relative rounded transition ${
                            isFocused
                              ? 'ring-2 ring-blue-500/70 bg-blue-50/40 p-1 -m-1'
                              : 'hover:bg-slate-100/80'
                          }`}
                        >
                          {isFocused && (
                            <div className="flex items-center justify-end gap-1 mb-1">
                              {(['left', 'center', 'right'] as WordTextAlign[]).map((a) => (
                                <button
                                  key={a}
                                  type="button"
                                  onMouseDown={(e) => e.preventDefault()}
                                  onClick={() => updateBlockAlign(pIdx, bIdx, a)}
                                  className={`p-1 rounded text-xs ${
                                    block.align === a
                                      ? 'bg-blue-600 text-white'
                                      : 'bg-slate-200 text-slate-700 hover:bg-slate-300'
                                  }`}
                                >
                                  {a === 'left' ? (
                                    <AlignLeft className="w-3 h-3" />
                                  ) : a === 'center' ? (
                                    <AlignCenter className="w-3 h-3" />
                                  ) : (
                                    <AlignRight className="w-3 h-3" />
                                  )}
                                </button>
                              ))}
                              <button
                                type="button"
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={() => deleteBlock(pIdx, bIdx)}
                                className="p-1 rounded bg-red-100 text-red-600 hover:bg-red-200"
                                title={isEn ? 'Delete block' : 'Bloğu sil'}
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          )}

                          {block.kind === 'heading' ? (
                            <input
                              type="text"
                              value={block.text}
                              onFocus={() => setFocusedBlockId(block.id)}
                              onChange={(e) =>
                                updateTextBlock(pIdx, bIdx, e.target.value)
                              }
                              className={`w-full bg-transparent text-base sm:text-lg font-bold text-slate-900 focus:outline-none px-1 py-0.5 ${alignClass(
                                block.align
                              )}`}
                            />
                          ) : (
                            <textarea
                              rows={Math.max(1, Math.ceil(block.text.length / 72))}
                              value={block.text}
                              onFocus={() => setFocusedBlockId(block.id)}
                              onChange={(e) =>
                                updateTextBlock(pIdx, bIdx, e.target.value)
                              }
                              className={`w-full bg-transparent text-xs sm:text-sm leading-relaxed text-slate-800 focus:outline-none resize-none px-1 py-0.5 ${alignClass(
                                block.align
                              )}`}
                            />
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ))
          )}
        </div>

        {/* Bottom Action Bar (CamScanner style: Tablo Tanı + Ekle + Kopyala + Belgeyi Dışa Aktar) */}
        <div className="px-4 sm:px-5 py-3 border-t border-[var(--border-subtle)] bg-[var(--surface-panel)] space-y-2.5 safe-pb">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setRecognizeTables((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold transition ${
                recognizeTables
                  ? 'bg-blue-600/15 border-blue-500/45 text-blue-600 dark:text-blue-400'
                  : 'bg-[var(--surface-hover)] border-[var(--border-subtle)] text-[var(--ink-secondary)]'
              }`}
            >
              <Table2 className="w-3.5 h-3.5" />
              {isEn ? 'Recognize Tables' : 'Tablo Tanı'}
              <span className="text-[10px] opacity-80">
                {recognizeTables ? (isEn ? 'ON' : 'AÇIK') : isEn ? 'OFF' : 'KAPALI'}
              </span>
            </button>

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
                {isEn ? 'Add' : 'Ekle'}
              </button>

              <button
                type="button"
                disabled={!hasContent}
                onClick={handleCopy}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[var(--surface-hover)] hover:bg-[var(--surface-hover-strong)] border border-[var(--border-subtle)] text-[var(--ink-primary)] text-xs font-medium disabled:opacity-40 transition"
              >
                {copied ? (
                  <Check className="w-3.5 h-3.5 text-emerald-500" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                {copied ? (isEn ? 'Copied!' : 'Kopyalandı') : isEn ? 'Copy' : 'Kopyala'}
              </button>

              {canWebShare && (
                <button
                  type="button"
                  disabled={!hasContent}
                  onClick={handleShareDocx}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[var(--surface-hover)] hover:bg-[var(--surface-hover-strong)] border border-[var(--border-subtle)] text-[var(--ink-primary)] text-xs font-medium disabled:opacity-40 transition"
                >
                  <Share2 className="w-3.5 h-3.5" />
                  {isEn ? 'Share' : 'Paylaş'}
                </button>
              )}

              <button
                type="button"
                disabled={!hasContent}
                onClick={handleExportDocx}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold shadow-sm disabled:opacity-40 transition"
              >
                {exported ? (
                  <Check className="w-4 h-4" />
                ) : (
                  <FileText className="w-4 h-4" />
                )}
                {exported
                  ? isEn
                    ? 'Exported (.docx)'
                    : 'Dışa Aktarıldı (.docx)'
                  : isEn
                  ? 'Export Document (.docx)'
                  : 'Belgeyi Dışa Aktar (.docx)'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
