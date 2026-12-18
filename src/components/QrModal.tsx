import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Plus,
  QrCode,
  ScanLine,
  ShieldAlert,
  X
} from 'lucide-react';
import { BoundingBox, UiLanguage } from '../types';
import { DetectedCode, generateQrDataUrl, scanCodesInDataUrl } from '../engine/qrTools';

interface QrModalProps {
  open: boolean;
  pageDataUrl: string | null;
  uiLanguage: UiLanguage;
  onClose: () => void;
  onRedactCodeBox: (bbox: BoundingBox) => Promise<void>;
  onInsertQrLayer: (item: { dataUrl: string; width: number; height: number }, label: string) => void;
}

export const QrModal: React.FC<QrModalProps> = ({
  open,
  pageDataUrl,
  uiLanguage,
  onClose,
  onRedactCodeBox,
  onInsertQrLayer
}) => {
  const isEn = uiLanguage === 'en';
  const [tab, setTab] = useState<'scan' | 'generate'>('scan');
  const [scanning, setScanning] = useState(false);
  const [codes, setCodes] = useState<DetectedCode[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Generator state
  const [qrInput, setQrInput] = useState('https://docfix-studio.vercel.app');
  const [qrColor, setQrColor] = useState('#111827');
  const [previewQr, setPreviewQr] = useState<{
    dataUrl: string;
    width: number;
    height: number;
  } | null>(null);

  useEffect(() => {
    if (!open || tab !== 'scan' || !pageDataUrl) return;
    let cancelled = false;
    setScanning(true);
    scanCodesInDataUrl(pageDataUrl)
      .then((found) => {
        if (!cancelled) setCodes(found);
      })
      .catch(() => {
        if (!cancelled) setCodes([]);
      })
      .finally(() => {
        if (!cancelled) setScanning(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, tab, pageDataUrl]);

  useEffect(() => {
    if (!open || tab !== 'generate' || !qrInput.trim()) {
      setPreviewQr(null);
      return;
    }
    let cancelled = false;
    generateQrDataUrl(qrInput, qrColor, '#ffffff')
      .then((res) => {
        if (!cancelled) setPreviewQr(res);
      })
      .catch(() => {
        if (!cancelled) setPreviewQr(null);
      });
    return () => {
      cancelled = true;
    };
  }, [open, tab, qrInput, qrColor]);

  if (!open) return null;

  const isSafeHttpUrl = (val: string) => /^https?:\/\//i.test(val.trim());

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isEn ? 'QR & Barcode Tools' : 'QR Kod ve Barkod Araçları'}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4"
    >
      <div className="w-full sm:max-w-md bg-[var(--surface-panel)] border border-[var(--border-strong)] rounded-t-2xl sm:rounded-2xl max-h-[88vh] flex flex-col shadow-[var(--shadow-popover)] animate-sheet-in">
        <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--border-subtle)]">
          <div className="flex items-center gap-2">
            <QrCode className="w-4 h-4 text-blue-500" />
            <h3 className="text-base font-semibold text-[var(--ink-primary)]">
              {isEn ? 'QR & Barcode Tools' : 'QR Kod & Barkod'}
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

        <div className="grid grid-cols-2 gap-1 p-1.5 mx-4 mt-3 rounded-xl bg-[var(--surface-input)] border border-[var(--border-subtle)] text-xs">
          <button
            type="button"
            onClick={() => setTab('scan')}
            className={`py-2 rounded-lg font-medium transition inline-flex items-center justify-center gap-1.5 ${
              tab === 'scan'
                ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
            }`}
          >
            <ScanLine className="w-3.5 h-3.5" />
            {isEn ? 'Read from Document' : 'Belgeden Oku'}
          </button>
          <button
            type="button"
            onClick={() => setTab('generate')}
            className={`py-2 rounded-lg font-medium transition inline-flex items-center justify-center gap-1.5 ${
              tab === 'generate'
                ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
            }`}
          >
            <Plus className="w-3.5 h-3.5" />
            {isEn ? 'Insert QR Code' : 'Belgeye QR Ekle'}
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4 safe-pb">
          {tab === 'scan' ? (
            scanning ? (
              <p className="text-xs text-[var(--ink-secondary)] text-center py-8">
                {isEn ? 'Scanning page locally...' : 'Sayfa yerelde taranıyor...'}
              </p>
            ) : codes.length === 0 ? (
              <div className="rounded-xl bg-[var(--surface-input)] border border-[var(--border-subtle)] p-6 text-center space-y-1.5">
                <QrCode className="w-7 h-7 text-[var(--ink-muted)] mx-auto" />
                <p className="text-sm font-medium text-[var(--ink-primary)]">
                  {isEn ? 'No QR / barcode found on this page' : 'Bu sayfada QR / barkod bulunamadı'}
                </p>
                <p className="text-xs text-[var(--ink-muted)]">
                  {isEn
                    ? 'Make sure the QR code is crisp and uncropped.'
                    : 'QR kodun net ve kesilmemiş olduğundan emin olun.'}
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {codes.map((c) => (
                  <div
                    key={c.id}
                    className="p-3 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-subtle)] space-y-2.5"
                  >
                    <div className="flex items-center justify-between">
                      <span className="px-2 py-0.5 rounded bg-blue-500/15 text-blue-500 text-[10px] font-semibold">
                        {c.format}
                      </span>
                      <span className="text-[10px] text-[var(--ink-muted)] font-mono">
                        {c.bbox.width}×{c.bbox.height}px
                      </span>
                    </div>
                    <p className="text-xs font-mono text-[var(--ink-primary)] break-all bg-[var(--surface-input)] rounded-lg p-2 border border-[var(--border-subtle)]">
                      {c.text}
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(c.text);
                            setCopiedId(c.id);
                            setTimeout(() => setCopiedId(null), 1800);
                          } catch {
                            // ignore
                          }
                        }}
                        className="flex-1 inline-flex items-center justify-center gap-1 py-1.5 px-2.5 rounded-lg bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] text-xs font-semibold"
                      >
                        {copiedId === c.id ? (
                          <Check className="w-3.5 h-3.5" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        {copiedId === c.id
                          ? isEn
                            ? 'Copied'
                            : 'Kopyalandı'
                          : isEn
                          ? 'Copy'
                          : 'Kopyala'}
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await onRedactCodeBox(c.bbox);
                          onClose();
                        }}
                        className="inline-flex items-center justify-center gap-1 py-1.5 px-2.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold"
                      >
                        <ShieldAlert className="w-3.5 h-3.5" />
                        {isEn ? 'Redact QR' : 'QR Gizle'}
                      </button>
                      {isSafeHttpUrl(c.text) && (
                        <a
                          href={c.text}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center justify-center gap-1 py-1.5 px-2.5 rounded-lg bg-[var(--surface-hover)] text-[var(--ink-primary)] text-xs font-medium"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          {isEn ? 'Open' : 'Aç'}
                        </a>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )
          ) : (
            <div className="space-y-4">
              <label className="block space-y-1">
                <span className="text-xs text-[var(--ink-secondary)]">
                  {isEn ? 'URL, IBAN, Phone, or Text' : 'Bağlantı, IBAN, Telefon veya Metin'}
                </span>
                <textarea
                  rows={3}
                  value={qrInput}
                  onChange={(e) => setQrInput(e.target.value)}
                  placeholder="https://... veya TR00 0000 ..."
                  className="w-full rounded-xl bg-[var(--surface-input)] border border-[var(--border-subtle)] focus:border-blue-500 focus:outline-none p-2.5 text-xs text-[var(--ink-primary)]"
                />
              </label>

              <div className="flex items-center justify-between">
                <span className="text-xs text-[var(--ink-secondary)]">
                  {isEn ? 'QR Color' : 'QR Rengi'}
                </span>
                <div className="flex items-center gap-2">
                  {['#111827', '#1d4ed8', '#0f766e', '#b91c1c'].map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      onClick={() => setQrColor(hex)}
                      className={`w-6 h-6 rounded-full border-2 ${
                        qrColor === hex
                          ? 'border-blue-500 scale-110'
                          : 'border-[var(--border-strong)]'
                      }`}
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                </div>
              </div>

              {previewQr && (
                <div className="flex justify-center p-3 rounded-xl bg-white border border-[var(--border-strong)]">
                  <img
                    src={previewQr.dataUrl}
                    alt="QR Önizleme"
                    className="w-36 h-36 object-contain"
                  />
                </div>
              )}

              <button
                type="button"
                disabled={!previewQr}
                onClick={() => {
                  if (!previewQr) return;
                  onInsertQrLayer(previewQr, `QR: ${qrInput.trim().slice(0, 22)}`);
                  onClose();
                }}
                className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] font-semibold text-sm hover:bg-[var(--btn-primary-hover)] transition disabled:opacity-40"
              >
                <Plus className="w-4 h-4" />
                {isEn ? 'Place QR as Editable Layer' : 'QR Kodu Belgeye Yerleştir'}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
