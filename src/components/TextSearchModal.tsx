import React, { useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Replace,
  Search,
  X
} from 'lucide-react';
import { DocumentPage, TextRegion } from '../types';
import { triggerBrowserDownload } from '../storage/archiveDb';

interface TextSearchModalProps {
  open: boolean;
  pages: DocumentPage[];
  activePageIndex: number;
  busy: boolean;
  onClose: () => void;
  onJumpToRegion: (pageIndex: number, region: TextRegion) => void;
  onReplaceAll: (
    searchQuery: string,
    replacementText: string,
    scope: 'page' | 'all'
  ) => Promise<void>;
}

function buildOrderedPageText(page: DocumentPage): string {
  const active = page.regions
    .filter((r) => !r.deleted && r.text.trim().length > 0)
    .slice()
    .sort((a, b) => {
      const rowTol = Math.max(10, Math.min(a.bbox.height, b.bbox.height) * 0.6);
      if (Math.abs(a.bbox.y - b.bbox.y) <= rowTol) {
        return a.bbox.x - b.bbox.x;
      }
      return a.bbox.y - b.bbox.y;
    });

  const lines: string[] = [];
  let curLine: TextRegion[] = [];

  for (const r of active) {
    if (curLine.length === 0) {
      curLine.push(r);
      continue;
    }
    const prev = curLine[curLine.length - 1];
    const tol = Math.max(10, Math.min(prev.bbox.height, r.bbox.height) * 0.6);
    if (Math.abs(r.bbox.y - prev.bbox.y) <= tol) {
      curLine.push(r);
    } else {
      lines.push(curLine.map((x) => x.text).join('   '));
      curLine = [r];
    }
  }
  if (curLine.length > 0) {
    lines.push(curLine.map((x) => x.text).join('   '));
  }
  return lines.join('\n');
}

export const TextSearchModal: React.FC<TextSearchModalProps> = ({
  open,
  pages,
  activePageIndex,
  busy,
  onClose,
  onJumpToRegion,
  onReplaceAll
}) => {
  const [tab, setTab] = useState<'search' | 'copy'>('search');
  const [query, setQuery] = useState('');
  const [replaceWith, setReplaceWith] = useState('');
  const [scope, setScope] = useState<'page' | 'all'>('page');
  const [copied, setCopied] = useState(false);
  const copyAreaRef = useRef<HTMLTextAreaElement | null>(null);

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
      .map((p, i) => `--- Sayfa ${i + 1} ---\n${buildOrderedPageText(p)}`)
      .join('\n\n');
  }, [activePage, pages, scope]);

  if (!open || !activePage) return null;

  const handleCopyClipboard = async () => {
    try {
      await navigator.clipboard.writeText(fullText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
      return;
    } catch {
      // Fallback for restricted/non-HTTPS contexts
      if (copyAreaRef.current) {
        copyAreaRef.current.focus();
        copyAreaRef.current.select();
        try {
          if (document.execCommand('copy')) {
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          }
        } catch {
          // user can copy manually from selected textarea
        }
      }
    }
  };

  const handleDownloadTxt = () => {
    const blob = new Blob([fullText], { type: 'text/plain;charset=utf-8' });
    triggerBrowserDownload(blob, 'belge-metinleri.txt');
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Metinler ve Hızlı Bul-Değiştir"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4"
    >
      <div className="w-full sm:max-w-lg bg-[var(--surface-panel)] border border-[var(--border-strong)] rounded-t-2xl sm:rounded-2xl max-h-[88vh] flex flex-col shadow-[var(--shadow-popover)] animate-sheet-in">
        <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--border-subtle)]">
          <div className="flex items-center gap-2">
            <Search className="w-4 h-4 text-[var(--ink-secondary)]" />
            <h3 className="text-base font-semibold text-[var(--ink-primary)]">
              Metinler ve Hızlı Bul-Değiştir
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

        <div className="grid grid-cols-2 gap-1 p-2 mx-4 mt-3 rounded-xl bg-[var(--surface-input)] border border-[var(--border-subtle)] text-xs">
          <button
            type="button"
            onClick={() => setTab('search')}
            className={`py-2 rounded-lg font-medium transition ${
              tab === 'search'
                ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
            }`}
          >
            Bul ve Değiştir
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
            Tüm Metni Kopyala
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4 safe-pb">
          {pages.length > 1 && (
            <div className="flex gap-2 text-xs">
              <button
                type="button"
                onClick={() => setScope('page')}
                className={`px-3 py-1.5 rounded-lg border font-medium ${
                  scope === 'page'
                    ? 'bg-[var(--btn-primary-bg)] border-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                    : 'border-[var(--border-subtle)] text-[var(--ink-secondary)]'
                }`}
              >
                Aktif Sayfa ({activePageIndex + 1})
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
                Tüm PDF ({pages.length} Sayfa)
              </button>
            </div>
          )}

          {tab === 'search' ? (
            <>
              <div className="space-y-2">
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Belgede ara (ör. 2023, isim, tutar)..."
                  className="w-full rounded-xl bg-[var(--surface-input)] border border-[var(--border-subtle)] focus:border-blue-500 focus:outline-none px-3.5 py-2.5 text-sm text-[var(--ink-primary)]"
                />

                {query.trim().length > 0 && (
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={replaceWith}
                      onChange={(e) => setReplaceWith(e.target.value)}
                      placeholder="Yeni metin (boş bırakırsanız siler)..."
                      className="flex-1 rounded-xl bg-[var(--surface-input)] border border-[var(--border-subtle)] focus:border-blue-500 focus:outline-none px-3.5 py-2 text-sm text-[var(--ink-primary)]"
                    />
                    <button
                      type="button"
                      disabled={busy || matches.length === 0}
                      onClick={() => onReplaceAll(query.trim(), replaceWith, scope)}
                      className="shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] text-xs font-semibold disabled:opacity-40 transition"
                    >
                      <Replace className="w-3.5 h-3.5" />
                      {replaceWith === '' ? 'Tümünü Sil' : 'Tümünü Değiştir'} ({matches.length})
                    </button>
                  </div>
                )}
              </div>

              <div className="space-y-1.5 max-h-64 overflow-y-auto">
                <p className="text-[11px] text-[var(--ink-muted)]">
                  {query.trim()
                    ? `${matches.length} eşleşen metin kutusu (düzenlemek için dokunun)`
                    : `Algılanan metinler (${matches.length})`}
                </p>
                {matches.length === 0 ? (
                  <p className="text-xs text-[var(--ink-muted)] py-6 text-center">
                    Eşleşen metin bulunamadı.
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
                            [Syf {pageIndex + 1}]
                          </span>
                        )}
                        {region.text}
                      </span>
                      <span className="text-[11px] text-blue-500 shrink-0 font-medium">
                        Düzenle →
                      </span>
                    </button>
                  ))
                )}
              </div>
            </>
          ) : (
            <div className="space-y-3">
              <textarea
                ref={copyAreaRef}
                readOnly
                rows={9}
                value={fullText}
                placeholder="Henüz algılanmış metin yok."
                className="w-full rounded-xl bg-[var(--surface-input)] border border-[var(--border-subtle)] p-3 text-xs font-mono text-[var(--ink-primary)] leading-relaxed focus:outline-none"
              />

              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={!fullText}
                  onClick={handleCopyClipboard}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] text-xs font-semibold disabled:opacity-40 transition"
                >
                  {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                  {copied ? 'Panoya Kopyalandı!' : 'Tüm Metni Kopyala'}
                </button>
                <button
                  type="button"
                  disabled={!fullText}
                  onClick={handleDownloadTxt}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-[var(--surface-hover)] hover:bg-[var(--surface-hover-strong)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--ink-primary)] disabled:opacity-40 transition"
                >
                  <Download className="w-4 h-4" />
                  .TXT İndir
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
