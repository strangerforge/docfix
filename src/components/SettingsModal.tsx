import React from 'react';
import {
  Download,
  FolderOpen,
  Moon,
  Sun,
  Trash2,
  X
} from 'lucide-react';
import { AppSettings, AutoScanMode, OcrLanguage, UiLanguage } from '../types';
import { supportsLocalFolderPicker } from '../storage/archiveDb';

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
  if (!open) return null;

  const canPickFolder = supportsLocalFolderPicker();
  const isEn = settings.uiLanguage === 'en';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isEn ? 'Settings' : 'Ayarlar'}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4"
    >
      <div className="w-full sm:max-w-lg bg-[var(--surface-panel)] border border-[var(--border-strong)] rounded-t-2xl sm:rounded-2xl max-h-[88vh] flex flex-col shadow-[var(--shadow-popover)] animate-sheet-in">
        <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--border-subtle)]">
          <h3 className="text-base font-semibold text-[var(--ink-primary)]">
            {isEn ? 'Settings' : 'Ayarlar'}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] transition"
            aria-label={isEn ? 'Close' : 'Kapat'}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-6 safe-pb">
          {/* UI Language */}
          <div className="space-y-2.5">
            <h4 className="text-xs font-medium text-[var(--ink-secondary)]">
              {isEn ? 'Interface Language' : 'Arayüz Dili'}
            </h4>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  { id: 'tr', label: '🇹🇷 Türkçe' },
                  { id: 'en', label: '🇬🇧 English' }
                ] as Array<{ id: UiLanguage; label: string }>
              ).map((lang) => (
                <button
                  key={lang.id}
                  type="button"
                  onClick={() => onChange({ ...settings, uiLanguage: lang.id })}
                  className={`py-2.5 px-3 rounded-xl border text-xs font-medium transition ${
                    settings.uiLanguage === lang.id
                      ? 'bg-[var(--btn-primary-bg)] border-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                      : 'bg-[var(--surface-input)] border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  {lang.label}
                </button>
              ))}
            </div>
          </div>

          {/* Theme */}
          <div className="space-y-2.5">
            <h4 className="text-xs font-medium text-[var(--ink-secondary)]">
              {isEn ? 'Appearance' : 'Görünüm'}
            </h4>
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
                {isEn ? 'Dark Mode' : 'Koyu Mod'}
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
                {isEn ? 'Light Mode' : 'Açık Mod'}
              </button>
            </div>
          </div>

          {/* Default AutoScan Mode */}
          <div className="space-y-2.5">
            <h4 className="text-xs font-medium text-[var(--ink-secondary)]">
              {isEn ? 'Default Auto-Scan Mode' : 'Otomatik Düzelt Varsayılan Modu'}
            </h4>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  { id: 'color', label: isEn ? 'Color Document' : 'Renkli Belge' },
                  { id: 'bw', label: isEn ? 'Black & White' : 'Siyah-Beyaz' },
                  { id: 'soft', label: isEn ? 'Soft Shadow' : 'Gölge Sil' },
                  { id: 'adaptive', label: isEn ? 'Adaptive Clean' : 'Adaptif Işık' }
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

          {/* Auto OCR on Load */}
          <div className="space-y-2">
            <h4 className="text-xs font-medium text-[var(--ink-secondary)]">
              {settings.uiLanguage === 'en'
                ? 'Text Recognition (OCR) on Open'
                : 'Belge Açınca Metin Tanıma (OCR)'}
            </h4>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => onChange({ ...settings, autoOcrOnLoad: false })}
                className={`py-2.5 px-3 rounded-xl border text-xs font-medium transition ${
                  !settings.autoOcrOnLoad
                    ? 'bg-[var(--btn-primary-bg)] border-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                    : 'bg-[var(--surface-input)] border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:border-[var(--border-strong)]'
                }`}
              >
                {settings.uiLanguage === 'en' ? 'On Demand (Fast)' : 'İsteğe Bağlı (Hızlı)'}
              </button>
              <button
                type="button"
                onClick={() => onChange({ ...settings, autoOcrOnLoad: true })}
                className={`py-2.5 px-3 rounded-xl border text-xs font-medium transition ${
                  settings.autoOcrOnLoad
                    ? 'bg-[var(--btn-primary-bg)] border-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                    : 'bg-[var(--surface-input)] border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:border-[var(--border-strong)]'
                }`}
              >
                {settings.uiLanguage === 'en' ? 'Auto-Scan OCR' : 'Otomatik Tara'}
              </button>
            </div>
            <p className="text-[11px] text-[var(--ink-muted)] leading-relaxed">
              {settings.uiLanguage === 'en'
                ? 'On-demand mode displays photos and PDFs immediately; use “Scan OCR” in the toolbar whenever needed.'
                : 'İsteğe bağlı modda fotoğraf ve PDF’ler anında açılır; gerektiğinde alt menüdeki “Metin Tara” ile tarayabilirsiniz.'}
            </p>
          </div>

          {/* Selection Granularity */}
          <div className="space-y-2.5">
            <h4 className="text-xs font-medium text-[var(--ink-secondary)]">
              Metin Seçim Şekli
            </h4>
            <div className="grid grid-cols-2 gap-2">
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

          {/* About */}
          <div className="space-y-2.5">
            <h4 className="text-xs font-medium text-[var(--ink-secondary)]">
              {settings.uiLanguage === 'en' ? 'About' : 'Hakkında'}
            </h4>
            <div className="p-3.5 rounded-xl bg-[var(--surface-input)] border border-[var(--border-subtle)] divide-y divide-[var(--border-subtle)] text-xs">
              <div className="flex items-center justify-between gap-3 pb-2.5">
                <span className="text-[var(--ink-secondary)]">
                  {settings.uiLanguage === 'en' ? 'Version' : 'Sürüm'}
                </span>
                <span className="font-mono font-semibold text-[var(--ink-primary)]">
                  v{__APP_VERSION__}
                </span>
              </div>
              <div className="flex items-center justify-between gap-3 py-2.5">
                <span className="text-[var(--ink-secondary)]">
                  {settings.uiLanguage === 'en' ? 'Website' : 'İnternet Sitesi'}
                </span>
                <a
                  href="https://docfix-studio.vercel.app"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-medium text-sky-400 hover:underline truncate"
                >
                  https://docfix-studio.vercel.app
                </a>
              </div>
              <div className="flex items-center justify-between gap-3 pt-2.5">
                <span className="text-[var(--ink-secondary)]">
                  {settings.uiLanguage === 'en' ? 'Developer' : 'Geliştirici'}
                </span>
                <a
                  href="https://github.com/strangerforge"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-medium text-sky-400 hover:underline"
                >
                  strangerforge
                </a>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
