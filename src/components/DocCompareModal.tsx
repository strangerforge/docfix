import React, { useEffect, useRef, useState } from 'react';
import {
  FileDiff,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  Type,
  Upload,
  X
} from 'lucide-react';
import { ActiveDocument, ArchivedItem, DocumentPage, OcrLanguage } from '../types';
import {
  computeTextDiff,
  computeVisualDiff,
  TextDiffResult,
  VisualDiffResult
} from '../engine/docDiff';
import { runLocalOcr } from '../engine/ocr';
import { loadPdfPages } from '../engine/pdfHandler';

interface DocCompareModalProps {
  open: boolean;
  activeDoc: ActiveDocument | null;
  archiveItems: ArchivedItem[];
  ocrLanguage: OcrLanguage;
  onClose: () => void;
}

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

export const DocCompareModal: React.FC<DocCompareModalProps> = ({
  open,
  activeDoc,
  archiveItems,
  ocrLanguage,
  onClose
}) => {
  const [pageIdxA, setPageIdxA] = useState(0);
  const [pagesB, setPagesB] = useState<DocumentPage[]>([]);
  const [nameB, setNameB] = useState('');
  const [pageIdxB, setPageIdxB] = useState(0);
  const [tab, setTab] = useState<'visual' | 'text'>('visual');
  const [visualView, setVisualView] = useState<'diff' | 'a' | 'b'>('diff');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [visualResult, setVisualResult] = useState<VisualDiffResult | null>(null);
  const [textResult, setTextResult] = useState<TextDiffResult | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, busy, onClose]);

  if (!open || !activeDoc) return null;

  const pageA = activeDoc.pages[Math.min(pageIdxA, activeDoc.pages.length - 1)] ?? activeDoc.pages[0];
  const pageB = pagesB[Math.min(pageIdxB, Math.max(0, pagesB.length - 1))] ?? null;

  const handleLoadFileB = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setStatus('Karşılaştırma belgesi yükleniyor...');
    try {
      if (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
        const loaded = await loadPdfPages(file);
        setPagesB(loaded);
      } else {
        const url = await fileToDataUrl(file);
        setPagesB([
          {
            index: 0,
            originalDataUrl: url,
            currentDataUrl: url,
            width: 0,
            height: 0,
            regions: []
          }
        ]);
      }
      setNameB(file.name);
      setPageIdxB(0);
      setVisualResult(null);
      setTextResult(null);
    } catch {
      setStatus('Belge yüklenemedi (şifreli PDF ise önce şifresini açın).');
    } finally {
      setBusy(false);
    }
  };

  const handlePickArchiveB = (item: ArchivedItem) => {
    setPagesB(item.pages);
    setNameB(item.name);
    setPageIdxB(0);
    setVisualResult(null);
    setTextResult(null);
    setStatus(null);
  };

  const handleRunCompare = async () => {
    if (!pageA || !pageB) return;
    setBusy(true);
    setStatus('Görsel piksel farkı hesaplanıyor...');
    try {
      const vRes = await computeVisualDiff(pageA.currentDataUrl, pageB.currentDataUrl);
      setVisualResult(vRes);

      let textA = pageA.regions
        .filter((r) => !r.deleted)
        .map((r) => r.text)
        .join(' ')
        .trim();
      let textB = pageB.regions
        .filter((r) => !r.deleted)
        .map((r) => r.text)
        .join(' ')
        .trim();

      if (!textA) {
        setStatus('Belge A metni yerelde taranıyor (OCR)...');
        const regA = await runLocalOcr(pageA.currentDataUrl, ocrLanguage, 'line');
        textA = regA.map((r) => r.text).join(' ');
      }
      if (!textB) {
        setStatus('Belge B metni yerelde taranıyor (OCR)...');
        const regB = await runLocalOcr(pageB.currentDataUrl, ocrLanguage, 'line');
        textB = regB.map((r) => r.text).join(' ');
      }

      setTextResult(computeTextDiff(textA, textB));
      setStatus(null);
    } catch {
      setStatus('Karşılaştırma sırasında bir hata oluştu.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="İki Belgeyi Karşılaştır"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/65 p-0 sm:p-4"
    >
      <div className="w-full sm:max-w-4xl bg-[var(--surface-panel)] border border-[var(--border-strong)] rounded-t-2xl sm:rounded-2xl p-5 space-y-4 safe-pb shadow-[var(--shadow-popover)] max-h-[92vh] flex flex-col">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <FileDiff className="w-4 h-4 text-violet-400" />
            <h3 className="text-base font-semibold text-[var(--ink-primary)]">
              İki Belgeyi Karşılaştır (Görsel + Metin Farkı)
            </h3>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="p-1.5 rounded-lg text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)]"
            aria-label="Kapat"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Document A & B selector bar */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="p-3 rounded-xl bg-[var(--surface-input)] border border-[var(--border-subtle)] space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-[var(--ink-primary)] truncate">
                Belge A: {activeDoc.name}
              </span>
              {activeDoc.pages.length > 1 && (
                <select
                  value={pageIdxA}
                  onChange={(e) => setPageIdxA(Number(e.target.value))}
                  className="rounded bg-[var(--surface-panel)] border border-[var(--border-subtle)] px-2 py-0.5 text-[11px] text-[var(--ink-primary)]"
                >
                  {activeDoc.pages.map((p) => (
                    <option key={p.index} value={p.index}>
                      Sayfa {p.index + 1}
                    </option>
                  ))}
                </select>
              )}
            </div>
            <img
              src={pageA.currentDataUrl}
              alt="Belge A"
              className="h-24 mx-auto object-contain rounded border border-[var(--border-subtle)] bg-white"
            />
          </div>

          <div className="p-3 rounded-xl bg-[var(--surface-input)] border border-[var(--border-subtle)] space-y-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*,application/pdf"
              className="hidden"
              onChange={(e) => {
                void handleLoadFileB(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-[var(--ink-primary)] truncate">
                Belge B: {nameB || 'Seçilmedi'}
              </span>
              {pagesB.length > 1 && (
                <select
                  value={pageIdxB}
                  onChange={(e) => setPageIdxB(Number(e.target.value))}
                  className="rounded bg-[var(--surface-panel)] border border-[var(--border-subtle)] px-2 py-0.5 text-[11px] text-[var(--ink-primary)]"
                >
                  {pagesB.map((p) => (
                    <option key={p.index} value={p.index}>
                      Sayfa {p.index + 1}
                    </option>
                  ))}
                </select>
              )}
            </div>

            {pageB ? (
              <div className="flex items-center justify-between gap-2">
                <img
                  src={pageB.currentDataUrl}
                  alt="Belge B"
                  className="h-24 mx-auto object-contain rounded border border-[var(--border-subtle)] bg-white"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="px-2.5 py-1 rounded-lg bg-[var(--surface-panel)] border border-[var(--border-subtle)] text-[11px] text-[var(--ink-secondary)] shrink-0"
                >
                  Değiştir
                </button>
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center h-24 gap-2">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] text-xs font-medium"
                >
                  <Upload className="w-3.5 h-3.5" /> Fotoğraf / PDF Seç
                </button>
                {archiveItems.length > 0 && (
                  <select
                    defaultValue=""
                    onChange={(e) => {
                      const found = archiveItems.find((a) => a.id === e.target.value);
                      if (found) handlePickArchiveB(found);
                    }}
                    className="max-w-full rounded-lg bg-[var(--surface-panel)] border border-[var(--border-subtle)] px-2 py-1 text-[11px] text-[var(--ink-secondary)]"
                  >
                    <option value="" disabled>
                      veya Arşivden Seç ({archiveItems.length})
                    </option>
                    {archiveItems.map((it) => (
                      <option key={it.id} value={it.id}>
                        {it.name}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex rounded-xl bg-[var(--surface-input)] border border-[var(--border-subtle)] p-1">
            <button
              type="button"
              onClick={() => setTab('visual')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition ${
                tab === 'visual'
                  ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                  : 'text-[var(--ink-secondary)]'
              }`}
            >
              <ImageIcon className="w-3.5 h-3.5" /> Görsel Fark
            </button>
            <button
              type="button"
              onClick={() => setTab('text')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition ${
                tab === 'text'
                  ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                  : 'text-[var(--ink-secondary)]'
              }`}
            >
              <Type className="w-3.5 h-3.5" /> Metin Farkı
            </button>
          </div>

          <button
            type="button"
            disabled={!pageB || busy}
            onClick={() => void handleRunCompare()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold disabled:opacity-40 transition"
          >
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileDiff className="w-3.5 h-3.5" />}
            Farkları Analiz Et
          </button>
        </div>

        {status && (
          <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-violet-500/10 border border-violet-500/30 text-xs text-violet-300">
            {busy && <Loader2 className="w-4 h-4 animate-spin shrink-0" />}
            <span>{status}</span>
          </div>
        )}

        {/* Result viewport */}
        <div className="flex-1 overflow-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-input)] p-3 min-h-[220px]">
          {tab === 'visual' ? (
            visualResult ? (
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-3">
                    <span className="text-[var(--ink-secondary)]">
                      Değişim oranı:{' '}
                      <strong className="text-[var(--ink-primary)] tabular-nums">
                        %{visualResult.changedPercent}
                      </strong>
                    </span>
                    <span className="inline-flex items-center gap-1 text-rose-400">
                      <span className="w-2.5 h-2.5 rounded-sm bg-rose-500 inline-block" /> Silinen (A)
                    </span>
                    <span className="inline-flex items-center gap-1 text-emerald-400">
                      <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500 inline-block" /> Eklenen (B)
                    </span>
                  </div>
                  <div className="inline-flex rounded-lg bg-[var(--surface-panel)] border border-[var(--border-subtle)] p-0.5 text-[11px]">
                    {(['a', 'diff', 'b'] as const).map((v) => (
                      <button
                        key={v}
                        type="button"
                        onClick={() => setVisualView(v)}
                        className={`px-2 py-0.5 rounded ${
                          visualView === v
                            ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] font-semibold'
                            : 'text-[var(--ink-secondary)]'
                        }`}
                      >
                        {v === 'a' ? 'Belge A' : v === 'b' ? 'Belge B' : 'Fark Haritası'}
                      </button>
                    ))}
                  </div>
                </div>
                <img
                  src={
                    visualView === 'a'
                      ? pageA.currentDataUrl
                      : visualView === 'b' && pageB
                      ? pageB.currentDataUrl
                      : visualResult.diffDataUrl
                  }
                  alt="Görsel fark"
                  className="max-h-[45vh] mx-auto rounded-lg border border-[var(--border-subtle)] bg-white"
                />
              </div>
            ) : (
              <div className="h-full flex flex-col items-center justify-center py-10 text-center space-y-1.5">
                <FolderOpen className="w-7 h-7 text-[var(--ink-muted)]" />
                <p className="text-xs text-[var(--ink-muted)]">
                  Belge B'yi seçip <strong>Farkları Analiz Et</strong> butonuna basın.
                </p>
              </div>
            )
          ) : textResult ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-4 text-xs pb-2 border-b border-[var(--border-subtle)]">
                <span className="text-[var(--ink-secondary)]">
                  Benzerlik: <strong className="text-[var(--ink-primary)]">%{textResult.similarityPct}</strong>
                </span>
                <span className="text-rose-400">
                  Silinen kelime: <strong>-{textResult.removedWords}</strong>
                </span>
                <span className="text-emerald-400">
                  Eklenen kelime: <strong>+{textResult.addedWords}</strong>
                </span>
              </div>
              <div className="text-xs leading-relaxed whitespace-pre-wrap break-words font-sans">
                {textResult.segments.length === 0 ? (
                  <span className="text-[var(--ink-muted)]">Her iki belgede de karşılaştırılacak metin bulunamadı.</span>
                ) : (
                  textResult.segments.map((seg, idx) => {
                    if (seg.kind === 'removed') {
                      return (
                        <del
                          key={idx}
                          className="bg-rose-500/20 text-rose-300 px-1 rounded mx-0.5"
                        >
                          {seg.text}
                        </del>
                      );
                    }
                    if (seg.kind === 'added') {
                      return (
                        <ins
                          key={idx}
                          className="bg-emerald-500/20 text-emerald-300 no-underline px-1 rounded mx-0.5 font-medium"
                        >
                          {seg.text}
                        </ins>
                      );
                    }
                    return (
                      <span key={idx} className="text-[var(--ink-secondary)]">
                        {' '}
                        {seg.text}{' '}
                      </span>
                    );
                  })
                )}
              </div>
            </div>
          ) : (
            <div className="h-full flex flex-col items-center justify-center py-10 text-center">
              <p className="text-xs text-[var(--ink-muted)]">
                Kelime bazlı fark analizi için <strong>Farkları Analiz Et</strong> butonuna basın.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
