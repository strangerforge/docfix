import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  CreditCard,
  Download,
  Loader2,
  ShieldAlert,
  ShieldCheck,
  Upload,
  Wand2,
  X
} from 'lucide-react';
import { autoEnhanceDocumentDataUrl } from '../engine/autoScan';
import { composeIdCardA4DataUrl } from '../engine/idCardWizard';
import { dataUrlToImageBlob, triggerBrowserDownload } from '../storage/archiveDb';

interface IdCardWizardModalProps {
  open: boolean;
  onClose: () => void;
  onOpenInEditor: (dataUrl: string, fileName: string) => void;
}

const WATERMARK_PRESETS = [
  'YALNIZCA BANKA İŞLEMİ İÇİNDİR',
  'YALNIZCA NOTER İŞLEMİ İÇİNDİR',
  'YALNIZCA ABONELİK BAŞVURUSU İÇİNDİR',
  'YALNIZCA İNSAN KAYNAKLARI İÇİNDİR'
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

export const IdCardWizardModal: React.FC<IdCardWizardModalProps> = ({
  open,
  onClose,
  onOpenInEditor
}) => {
  const [frontUrl, setFrontUrl] = useState<string | null>(null);
  const [backUrl, setBackUrl] = useState<string | null>(null);
  const [autoClean, setAutoClean] = useState(true);
  const [watermarkText, setWatermarkText] = useState('YALNIZCA KURUM BAŞVURUSU İÇİNDİR');
  const [useWatermark, setUseWatermark] = useState(true);
  const [includeDate, setIncludeDate] = useState(true);
  const [autoRedactPii, setAutoRedactPii] = useState(false);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [resultUrl, setResultUrl] = useState<string | null>(null);
  const [redactedCount, setRedactedCount] = useState(0);

  const frontInputRef = useRef<HTMLInputElement | null>(null);
  const backInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, busy, onClose]);

  if (!open) return null;

  const handlePickSide = async (side: 'front' | 'back', file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setStatusMsg(side === 'front' ? 'Ön yüz hazırlanıyor...' : 'Arka yüz hazırlanıyor...');
    try {
      let url = await fileToDataUrl(file);
      if (autoClean) {
        try {
          const cleaned = await autoEnhanceDocumentDataUrl(url, { mode: 'soft' });
          url = cleaned.dataUrl;
        } catch {
          // keep original if auto-clean fails
        }
      }
      if (side === 'front') setFrontUrl(url);
      else setBackUrl(url);
      setResultUrl(null);
    } finally {
      setBusy(false);
      setStatusMsg(null);
    }
  };

  const handleCompose = async () => {
    if (!frontUrl) return;
    setBusy(true);
    setStatusMsg(
      autoRedactPii
        ? 'A4 hazırlanıyor, T.C. No/hassas veri taranıp sansürleniyor...'
        : 'ISO ID-1 oranında A4 kimlik kopyası oluşturuluyor...'
    );
    try {
      const res = await composeIdCardA4DataUrl(frontUrl, backUrl, {
        watermarkText: useWatermark ? watermarkText : undefined,
        includeDate,
        autoRedactPii,
        drawGuideBorder: true
      });
      setResultUrl(res.dataUrl);
      setRedactedCount(res.redactedCount);
    } finally {
      setBusy(false);
      setStatusMsg(null);
    }
  };

  const handleDownloadPng = async () => {
    if (!resultUrl) return;
    const blob = await dataUrlToImageBlob(resultUrl, 'png', 0.95);
    triggerBrowserDownload(blob, `Kimlik-A4-${new Date().toISOString().slice(0, 10)}.png`);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Kimlik ve Kart Tarama Sihirbazı"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/65 p-0 sm:p-4"
    >
      <div className="w-full sm:max-w-2xl bg-[var(--surface-panel)] border border-[var(--border-strong)] rounded-t-2xl sm:rounded-2xl p-5 space-y-4 safe-pb shadow-[var(--shadow-popover)] max-h-[92vh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <CreditCard className="w-4 h-4 text-sky-400" />
            <h3 className="text-base font-semibold text-[var(--ink-primary)]">
              Kimlik / Kart Ön-Arka A4 Sihirbazı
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

        <p className="text-xs text-[var(--ink-secondary)] leading-relaxed">
          Kimlik, ehliyet veya kartın ön ve arka yüzünü ISO standart oranında (85,6×54 mm) tek A4
          sayfaya ortalar; isterseniz tek tıkla kuruma özel güvenlik filigranı ve hassas veri sansürü
          ekler. %100 cihaz içinde çalışır.
        </p>

        {/* Step 1 & 2: Front and Back slots */}
        <div className="grid grid-cols-2 gap-3">
          <input
            ref={frontInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(e) => {
              void handlePickSide('front', e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          <input
            ref={backInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(e) => {
              void handlePickSide('back', e.target.files?.[0]);
              e.target.value = '';
            }}
          />

          <button
            type="button"
            disabled={busy}
            onClick={() => frontInputRef.current?.click()}
            className="group relative aspect-[1.586] rounded-xl border-2 border-dashed border-[var(--border-strong)] bg-[var(--surface-input)] hover:border-sky-500 overflow-hidden flex flex-col items-center justify-center gap-1.5 transition"
          >
            {frontUrl ? (
              <>
                <img src={frontUrl} alt="Ön yüz" className="w-full h-full object-contain" />
                <span className="absolute bottom-1.5 left-1.5 px-2 py-0.5 rounded bg-black/75 text-[10px] font-medium text-emerald-300 inline-flex items-center gap-1">
                  <Check className="w-3 h-3" /> Ön Yüz Hazır
                </span>
              </>
            ) : (
              <>
                <Upload className="w-5 h-5 text-[var(--ink-muted)] group-hover:text-sky-400" />
                <span className="text-xs font-medium text-[var(--ink-primary)]">1. Ön Yüzü Seç / Çek</span>
                <span className="text-[10px] text-[var(--ink-muted)]">Kimlik / Ehliyet Ön</span>
              </>
            )}
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => backInputRef.current?.click()}
            className="group relative aspect-[1.586] rounded-xl border-2 border-dashed border-[var(--border-strong)] bg-[var(--surface-input)] hover:border-sky-500 overflow-hidden flex flex-col items-center justify-center gap-1.5 transition"
          >
            {backUrl ? (
              <>
                <img src={backUrl} alt="Arka yüz" className="w-full h-full object-contain" />
                <span className="absolute bottom-1.5 left-1.5 px-2 py-0.5 rounded bg-black/75 text-[10px] font-medium text-emerald-300 inline-flex items-center gap-1">
                  <Check className="w-3 h-3" /> Arka Yüz Hazır
                </span>
              </>
            ) : (
              <>
                <Upload className="w-5 h-5 text-[var(--ink-muted)] group-hover:text-sky-400" />
                <span className="text-xs font-medium text-[var(--ink-primary)]">2. Arka Yüzü Seç / Çek</span>
                <span className="text-[10px] text-[var(--ink-muted)]">İsteğe bağlı</span>
              </>
            )}
          </button>
        </div>

        {/* Security options */}
        <div className="p-3.5 rounded-xl bg-[var(--surface-input)] border border-[var(--border-subtle)] space-y-3">
          <div className="flex flex-wrap gap-x-5 gap-y-2 text-xs text-[var(--ink-secondary)]">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={autoClean}
                onChange={(e) => setAutoClean(e.target.checked)}
                className="w-4 h-4 accent-sky-500"
              />
              <span className="inline-flex items-center gap-1">
                <Wand2 className="w-3.5 h-3.5" /> Otomatik kırp & gölge sil
              </span>
            </label>

            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={useWatermark}
                onChange={(e) => setUseWatermark(e.target.checked)}
                className="w-4 h-4 accent-red-500"
              />
              <span className="inline-flex items-center gap-1">
                <ShieldCheck className="w-3.5 h-3.5 text-red-400" /> Kuruma özel filigran ekle
              </span>
            </label>

            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={autoRedactPii}
                onChange={(e) => setAutoRedactPii(e.target.checked)}
                className="w-4 h-4 accent-amber-500"
              />
              <span className="inline-flex items-center gap-1">
                <ShieldAlert className="w-3.5 h-3.5 text-amber-400" /> Otomatik T.C. / Hassas Veri Sansürü
              </span>
            </label>
          </div>

          {useWatermark && (
            <div className="space-y-2 pt-1 border-t border-[var(--border-subtle)]">
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={watermarkText}
                  onChange={(e) => setWatermarkText(e.target.value)}
                  placeholder="Örn: YALNIZCA X BANKASI İŞLEMİ İÇİNDİR"
                  className="flex-1 rounded-lg bg-[var(--surface-panel)] border border-[var(--border-subtle)] px-2.5 py-1.5 text-xs text-[var(--ink-primary)] focus:outline-none focus:border-sky-500"
                />
                <label className="inline-flex items-center gap-1.5 text-xs text-[var(--ink-secondary)] shrink-0 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeDate}
                    onChange={(e) => setIncludeDate(e.target.checked)}
                    className="w-3.5 h-3.5 accent-sky-500"
                  />
                  Tarih
                </label>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {WATERMARK_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setWatermarkText(preset)}
                    className="px-2 py-0.5 rounded bg-[var(--surface-panel)] border border-[var(--border-subtle)] text-[10px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {statusMsg && (
          <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-sky-500/10 border border-sky-500/30 text-xs text-sky-300">
            <Loader2 className="w-4 h-4 animate-spin shrink-0" />
            <span>{statusMsg}</span>
          </div>
        )}

        {resultUrl && (
          <div className="rounded-xl bg-[var(--surface-input)] border border-[var(--border-subtle)] p-3 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-emerald-400">
                A4 Kimlik Kopyası Hazır (1654×2339)
              </span>
              {autoRedactPii && (
                <span className="text-[11px] text-[var(--ink-muted)]">
                  Sansürlenen hassas alan: {redactedCount}
                </span>
              )}
            </div>
            <img
              src={resultUrl}
              alt="A4 kimlik önizleme"
              className="max-h-72 mx-auto rounded-lg border border-[var(--border-subtle)] bg-white"
            />
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          <button
            type="button"
            disabled={!frontUrl || busy}
            onClick={() => void handleCompose()}
            className="px-4 py-2 rounded-xl bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] text-xs font-semibold disabled:opacity-40 transition"
          >
            {resultUrl ? 'Yeniden Oluştur' : 'A4 Kimlik Oluştur'}
          </button>

          {resultUrl && (
            <>
              <button
                type="button"
                onClick={() => void handleDownloadPng()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[var(--surface-input)] border border-[var(--border-strong)] text-xs font-medium text-[var(--ink-primary)] hover:bg-[var(--surface-hover)]"
              >
                <Download className="w-3.5 h-3.5" /> PNG İndir
              </button>
              <button
                type="button"
                onClick={() => {
                  onOpenInEditor(resultUrl, `Kimlik-A4-${new Date().toISOString().slice(0, 10)}.png`);
                  onClose();
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold"
              >
                Editörde Aç & Paylaş
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
