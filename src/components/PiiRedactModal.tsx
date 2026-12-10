import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, ScanSearch, ShieldAlert, X } from 'lucide-react';
import { DocumentPage, PiiMatch, RedactStyle, UiLanguage } from '../types';
import { detectPiiInPages, PII_CATEGORY_LABELS } from '../engine/piiDetector';

interface PiiRedactModalProps {
  open: boolean;
  pages: DocumentPage[];
  uiLanguage: UiLanguage;
  redactStyle: RedactStyle;
  busy?: boolean;
  onClose: () => void;
  onChangeRedactStyle: (style: RedactStyle) => void;
  onScanAllPagesOcr: () => Promise<void>;
  onRedactSelected: (matches: PiiMatch[], style: RedactStyle) => Promise<void>;
}

export const PiiRedactModal: React.FC<PiiRedactModalProps> = ({
  open,
  pages,
  uiLanguage,
  redactStyle,
  busy,
  onClose,
  onChangeRedactStyle,
  onScanAllPagesOcr,
  onRedactSelected
}) => {
  const isEn = uiLanguage === 'en';
  const matches = useMemo(() => (open ? detectPiiInPages(pages) : []), [open, pages]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (open) {
      setSelectedIds(new Set(matches.map((m) => m.id)));
    }
  }, [open, matches]);

  if (!open) return null;

  const unscannedPages = pages.filter((p) => p.regions.length === 0).length;
  const selectedList = matches.filter((m) => selectedIds.has(m.id));

  const toggleId = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isEn ? 'Smart PII Scanner & Redaction' : 'Akıllı Hassas Veri Tarama'}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4"
    >
      <div className="w-full sm:max-w-lg bg-[var(--surface-panel)] border border-[var(--border-strong)] rounded-t-2xl sm:rounded-2xl max-h-[88vh] flex flex-col shadow-[var(--shadow-popover)] animate-sheet-in">
        <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--border-subtle)]">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-rose-500" />
            <h3 className="text-base font-semibold text-[var(--ink-primary)]">
              {isEn ? 'Smart PII Scan & Redact' : 'Akıllı Hassas Veri (PII) Tarama'}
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

        <div className="flex-1 overflow-y-auto p-5 space-y-4 safe-pb">
          <p className="text-xs text-[var(--ink-secondary)] leading-relaxed">
            {isEn
              ? '100% on-device regex & checksum verification for National IDs (T.C.), IBANs, phone numbers, emails, payment cards (Luhn), and license plates.'
              : 'T.C. Kimlik No (algoritma doğrulamalı), IBAN, telefon, e-posta, kredi kartı (Luhn) ve araç plakaları %100 cihaz içinde tespit edilir.'}
          </p>

          {unscannedPages > 0 && (
            <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-3 flex items-center justify-between gap-2">
              <span className="text-xs text-[var(--ink-primary)]">
                {isEn
                  ? `${unscannedPages} page(s) haven't been OCR-scanned yet.`
                  : `${unscannedPages} sayfada henüz OCR taraması yapılmadı.`}
              </span>
              <button
                type="button"
                disabled={busy}
                onClick={onScanAllPagesOcr}
                className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] text-xs font-semibold transition disabled:opacity-45"
              >
                <ScanSearch className="w-3.5 h-3.5" />
                {isEn ? 'Scan All' : 'Tümünü Tara'}
              </button>
            </div>
          )}

          {/* Redaction Style selector */}
          <div className="space-y-1.5">
            <span className="text-xs text-[var(--ink-secondary)]">
              {isEn ? 'Redaction Style' : 'Sansürleme Stili'}
            </span>
            <div className="grid grid-cols-4 gap-1.5">
              {(
                [
                  { id: 'black', tr: 'Karart', en: 'Blackout' },
                  { id: 'pixelate', tr: 'Piksel', en: 'Pixelate' },
                  { id: 'blur', tr: 'Bulanık', en: 'Blur' },
                  { id: 'white', tr: 'Beyazlat', en: 'Whiteout' }
                ] as const
              ).map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => onChangeRedactStyle(st.id)}
                  className={`py-1.5 rounded-lg border text-xs font-medium transition ${
                    redactStyle === st.id
                      ? 'bg-[var(--btn-primary-bg)] border-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                      : 'bg-[var(--surface-input)] border-[var(--border-subtle)] text-[var(--ink-secondary)]'
                  }`}
                >
                  {isEn ? st.en : st.tr}
                </button>
              ))}
            </div>
          </div>

          {/* Matches list */}
          {matches.length === 0 ? (
            <div className="rounded-xl bg-[var(--surface-input)] border border-[var(--border-subtle)] p-6 text-center space-y-2">
              <CheckCircle2 className="w-7 h-7 text-emerald-500 mx-auto" />
              <p className="text-sm font-medium text-[var(--ink-primary)]">
                {isEn ? 'No sensitive PII detected' : 'Hassas kişisel veri tespit edilmedi'}
              </p>
              <p className="text-xs text-[var(--ink-muted)]">
                {isEn
                  ? 'If text boxes are missing, run OCR first or use the manual Redact tool.'
                  : 'Metin kutuları yoksa önce "Metin Tara" çalıştırabilir veya elle "Gizle" aracını kullanabilirsiniz.'}
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-[var(--ink-primary)]">
                  {isEn
                    ? `${matches.length} item(s) found`
                    : `${matches.length} hassas veri bulundu`}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setSelectedIds(
                      selectedIds.size === matches.length
                        ? new Set()
                        : new Set(matches.map((m) => m.id))
                    )
                  }
                  className="text-blue-500 hover:underline font-medium"
                >
                  {selectedIds.size === matches.length
                    ? isEn
                      ? 'Clear selection'
                      : 'Seçimi kaldır'
                    : isEn
                    ? 'Select all'
                    : 'Tümünü seç'}
                </button>
              </div>

              <div className="space-y-1.5 max-h-60 overflow-y-auto pr-0.5">
                {matches.map((m) => {
                  const meta = PII_CATEGORY_LABELS[m.category];
                  const checked = selectedIds.has(m.id);
                  return (
                    <label
                      key={m.id}
                      className={`flex items-center gap-3 p-2.5 rounded-xl border cursor-pointer transition ${
                        checked
                          ? 'bg-rose-500/[0.06] border-rose-500/40'
                          : 'bg-[var(--surface-elevated)] border-[var(--border-subtle)]'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleId(m.id)}
                        className="w-4 h-4 accent-rose-500 rounded shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border ${meta.badgeClass}`}
                          >
                            {isEn ? meta.en : meta.tr}
                          </span>
                          {!m.verified && (
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-medium border border-amber-500/30 bg-amber-500/10 text-amber-500">
                              {isEn ? 'OCR check' : 'OCR kontrol'}
                            </span>
                          )}
                          {pages.length > 1 && (
                            <span className="text-[10px] text-[var(--ink-muted)]">
                              {isEn ? `Page ${m.pageIndex + 1}` : `Sayfa ${m.pageIndex + 1}`}
                            </span>
                          )}
                        </div>
                        <p className="text-xs font-mono font-medium text-[var(--ink-primary)] truncate mt-1">
                          {m.matchedText}
                        </p>
                      </div>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          <button
            type="button"
            disabled={busy || selectedList.length === 0}
            onClick={() => onRedactSelected(selectedList, redactStyle)}
            className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-semibold text-sm transition disabled:opacity-40"
          >
            <ShieldAlert className="w-4 h-4" />
            {busy
              ? isEn
                ? 'Redacting...'
                : 'Sansürleniyor...'
              : isEn
              ? `Redact Selected (${selectedList.length})`
              : `Seçilenleri Sansürle (${selectedList.length})`}
          </button>
        </div>
      </div>
    </div>
  );
};
