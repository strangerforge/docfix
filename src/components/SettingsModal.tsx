import React, { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Cpu,
  Download,
  FolderOpen,
  KeyRound,
  Loader2,
  Moon,
  Sparkles,
  Sun,
  Trash2,
  X
} from 'lucide-react';
import { AppSettings, AutoScanMode, OcrLanguage } from '../types';
import { supportsLocalFolderPicker } from '../storage/archiveDb';
import { testGeminiConnection } from '../engine/aiService';

interface SettingsModalProps {
  open: boolean;
  settings: AppSettings;
  canInstallPwa: boolean;
  onInstallPwa: () => void;
  onChange: (next: AppSettings) => void;
  onChooseFolder: () => Promise<void>;
  onClearFolder: () => Promise<void>;
  onClose: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  settings,
  canInstallPwa,
  onInstallPwa,
  onChange,
  onChooseFolder,
  onClearFolder,
  onClose
}) => {
  const [testingKey, setTestingKey] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(
    null
  );

  if (!open) return null;

  const canPickFolder = supportsLocalFolderPicker();

  const handleTestKey = async () => {
    setTestingKey(true);
    setTestResult(null);
    const res = await testGeminiConnection(settings.geminiApiKey);
    setTestResult(res);
    setTestingKey(false);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Ayarlar"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4"
    >
      <div className="w-full sm:max-w-lg bg-[var(--surface-panel)] border border-[var(--border-strong)] rounded-t-2xl sm:rounded-2xl max-h-[88vh] flex flex-col shadow-[var(--shadow-popover)] animate-sheet-in">
        <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--border-subtle)]">
          <h3 className="text-base font-semibold text-[var(--ink-primary)]">Ayarlar</h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] transition"
            aria-label="Kapat"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-6 safe-pb">
          {/* Theme */}
          <div className="space-y-2.5">
            <h4 className="text-xs font-medium text-[var(--ink-secondary)]">Görünüm</h4>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => onChange({ ...settings, theme: 'dark' })}
                className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl border text-xs font-medium transition ${
                  settings.theme === 'dark'
                    ? 'bg-[var(--btn-primary-bg)] border-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                    : 'bg-[var(--surface-input)] border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                }`}
              >
                <Moon className="w-3.5 h-3.5" />
                Koyu Mod
              </button>
              <button
                type="button"
                onClick={() => onChange({ ...settings, theme: 'light' })}
                className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl border text-xs font-medium transition ${
                  settings.theme === 'light'
                    ? 'bg-[var(--btn-primary-bg)] border-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                    : 'bg-[var(--surface-input)] border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                }`}
              >
                <Sun className="w-3.5 h-3.5" />
                Açık Mod
              </button>
            </div>
          </div>

          {/* Processing Mode */}
          <div className="space-y-2.5">
            <h4 className="text-xs font-medium text-[var(--ink-secondary)]">
              İşleme Modu
            </h4>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => onChange({ ...settings, mode: 'local' })}
                className={`p-3.5 rounded-xl border text-left space-y-1 transition ${
                  settings.mode === 'local'
                    ? 'bg-[var(--btn-primary-bg)] border-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                    : 'bg-[var(--surface-input)] border-[var(--border-subtle)] text-[var(--ink-primary)] hover:border-[var(--border-strong)]'
                }`}
              >
                <div className="flex items-center gap-1.5 font-semibold text-xs">
                  <Cpu className="w-3.5 h-3.5" />
                  Cihaz (Çevrimdışı)
                </div>
                <p
                  className={`text-[11px] leading-snug ${
                    settings.mode === 'local'
                      ? 'opacity-75'
                      : 'text-[var(--ink-muted)]'
                  }`}
                >
                  Ücretsiz, internetsiz ve belgeler cihazdan çıkmaz.
                </p>
              </button>

              <button
                type="button"
                onClick={() => onChange({ ...settings, mode: 'ai' })}
                className={`p-3.5 rounded-xl border text-left space-y-1 transition ${
                  settings.mode === 'ai'
                    ? 'bg-[var(--btn-primary-bg)] border-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                    : 'bg-[var(--surface-input)] border-[var(--border-subtle)] text-[var(--ink-primary)] hover:border-[var(--border-strong)]'
                }`}
              >
                <div className="flex items-center gap-1.5 font-semibold text-xs">
                  <Sparkles className="w-3.5 h-3.5" />
                  Yapay Zeka (İnternetli)
                </div>
                <p
                  className={`text-[11px] leading-snug ${
                    settings.mode === 'ai' ? 'opacity-75' : 'text-[var(--ink-muted)]'
                  }`}
                >
                  Karmaşık desenlerde ve eğik yazılarda yüksek doğruluk.
                </p>
              </button>
            </div>
          </div>

          {/* API key input for AI Mode */}
          {settings.mode === 'ai' && (
            <div className="p-3.5 rounded-xl bg-[var(--surface-input)] border border-[var(--border-subtle)] space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--ink-primary)]">
                  <KeyRound className="w-3.5 h-3.5 text-[var(--ink-secondary)]" />
                  Google Gemini API Anahtarı
                </div>
                <button
                  type="button"
                  disabled={testingKey || !settings.geminiApiKey.trim()}
                  onClick={handleTestKey}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] text-[11px] font-semibold hover:bg-[var(--btn-primary-hover)] transition disabled:opacity-40"
                >
                  {testingKey && <Loader2 className="w-3 h-3 animate-spin" />}
                  {testingKey ? 'Test ediliyor...' : 'Bağlantıyı Test Et'}
                </button>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  autoCorrect="off"
                  autoCapitalize="off"
                  value={settings.geminiApiKey}
                  onChange={(e) => {
                    setTestResult(null);
                    onChange({ ...settings, geminiApiKey: e.target.value });
                  }}
                  placeholder="AIza..."
                  className="flex-1 rounded-lg bg-[var(--surface-panel)] border border-[var(--border-subtle)] focus:border-blue-500 focus:outline-none px-3 py-2 text-xs text-[var(--ink-primary)]"
                />
                {settings.geminiApiKey && (
                  <button
                    type="button"
                    onClick={() => {
                      setTestResult(null);
                      onChange({ ...settings, geminiApiKey: '' });
                    }}
                    className="p-2 rounded-lg bg-[var(--surface-hover)] text-[var(--ink-secondary)] hover:text-red-500 transition"
                    title="API Anahtarını Temizle"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              {testResult && (
                <div
                  className={`flex items-start gap-1.5 text-[11px] leading-snug p-2.5 rounded-lg border ${
                    testResult.ok
                      ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-600 dark:text-emerald-200'
                      : 'bg-red-500/10 border-red-500/30 text-red-600 dark:text-red-200'
                  }`}
                >
                  {testResult.ok ? (
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5 text-emerald-500" />
                  ) : (
                    <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-red-500" />
                  )}
                  <span>{testResult.message}</span>
                </div>
              )}
              <p className="text-[11px] text-[var(--ink-muted)] leading-relaxed">
                Anahtar sadece cihazınızda saklanır; erişilebilir en güncel Gemini modeli otomatik seçilir.
              </p>
            </div>
          )}

          {/* Default AutoScan Mode */}
          <div className="space-y-2.5">
            <h4 className="text-xs font-medium text-[var(--ink-secondary)]">
              Otomatik Düzelt Varsayılan Modu
            </h4>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: 'color', label: 'Renkli Belge' },
                  { id: 'bw', label: 'Siyah-Beyaz' },
                  { id: 'soft', label: 'Gölge Sil' }
                ] as Array<{ id: AutoScanMode; label: string }>
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onChange({ ...settings, autoScanMode: opt.id })}
                  className={`py-2.5 px-2 rounded-xl border text-xs font-medium transition ${
                    settings.autoScanMode === opt.id
                      ? 'bg-[var(--btn-primary-bg)] border-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                      : 'bg-[var(--surface-input)] border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* OCR Language */}
          <div className="space-y-2.5">
            <h4 className="text-xs font-medium text-[var(--ink-secondary)]">
              Metin Algılama (OCR) Dili
            </h4>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: 'tur+eng', label: 'Türkçe + İngilizce' },
                  { id: 'tur', label: 'Sadece Türkçe' },
                  { id: 'eng', label: 'Sadece İngilizce' }
                ] as Array<{ id: OcrLanguage; label: string }>
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onChange({ ...settings, ocrLanguage: opt.id })}
                  className={`py-2.5 px-2 rounded-xl border text-xs font-medium transition ${
                    settings.ocrLanguage === opt.id
                      ? 'bg-[var(--btn-primary-bg)] border-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                      : 'bg-[var(--surface-input)] border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Selection Granularity */}
          <div className="space-y-2.5">
            <h4 className="text-xs font-medium text-[var(--ink-secondary)]">
              Metin Seçim Şekli
            </h4>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => onChange({ ...settings, ocrGranularity: 'line' })}
                className={`py-2.5 px-3 rounded-xl border text-xs font-medium transition ${
                  settings.ocrGranularity === 'line'
                    ? 'bg-[var(--btn-primary-bg)] border-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                    : 'bg-[var(--surface-input)] border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:border-[var(--border-strong)]'
                }`}
              >
                Satır / İfade Bazlı
              </button>
              <button
                type="button"
                onClick={() => onChange({ ...settings, ocrGranularity: 'word' })}
                className={`py-2.5 px-3 rounded-xl border text-xs font-medium transition ${
                  settings.ocrGranularity === 'word'
                    ? 'bg-[var(--btn-primary-bg)] border-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                    : 'bg-[var(--surface-input)] border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:border-[var(--border-strong)]'
                }`}
              >
                Tek Tek Kelime Bazlı
              </button>
            </div>
          </div>

          {/* Local Save Folder */}
          <div className="space-y-2.5">
            <h4 className="text-xs font-medium text-[var(--ink-secondary)]">
              Yerel Saklama Konumu
            </h4>
            <div className="p-3.5 rounded-xl bg-[var(--surface-input)] border border-[var(--border-subtle)] space-y-2.5">
              <p className="text-xs text-[var(--ink-secondary)] leading-relaxed">
                {settings.storageFolderName
                  ? `Aktif klasör: ${settings.storageFolderName}`
                  : canPickFolder
                  ? 'Henüz özel klasör seçilmedi (İndirilenler + Uygulama Arşivi kullanılır).'
                  : 'Bu mobil tarayıcıda dosyalar cihaz içi uygulama arşivinde tutulur ve Kaydet / Paylaş menüsüyle aktarılır.'}
              </p>
              {canPickFolder && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onChooseFolder}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] text-xs font-semibold hover:bg-[var(--btn-primary-hover)] transition"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    {settings.storageFolderName ? 'Klasörü Değiştir' : 'Klasör Seç'}
                  </button>
                  {settings.storageFolderName && (
                    <button
                      type="button"
                      onClick={onClearFolder}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--surface-hover)] text-[var(--ink-secondary)] text-xs hover:text-[var(--ink-primary)] transition"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Varsayılana Dön
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* PWA Install */}
          <div className="space-y-2.5">
            <h4 className="text-xs font-medium text-[var(--ink-secondary)]">
              Cihaza Uygulama Olarak Kur (PWA)
            </h4>
            <div className="p-3.5 rounded-xl bg-[var(--surface-input)] border border-[var(--border-subtle)]">
              {canInstallPwa ? (
                <button
                  type="button"
                  onClick={onInstallPwa}
                  className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] text-xs font-semibold hover:bg-[var(--btn-primary-hover)] transition"
                >
                  <Download className="w-4 h-4" />
                  Ana Ekrana / Masaüstüne Kur
                </button>
              ) : (
                <p className="text-xs text-[var(--ink-secondary)] leading-relaxed">
                  Telefonda kurmak için tarayıcı menüsünden{' '}
                  <strong className="text-[var(--ink-primary)]">“Ana Ekrana Ekle”</strong>,
                  bilgisayarda ise adres çubuğundaki{' '}
                  <strong className="text-[var(--ink-primary)]">“Yükle”</strong> simgesini kullanabilirsiniz.
                </p>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
