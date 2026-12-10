import React, { useEffect, useState } from 'react';
import { Lock, Unlock, X } from 'lucide-react';
import { UiLanguage } from '../types';

interface PdfPasswordModalProps {
  open: boolean;
  fileName: string;
  incorrect?: boolean;
  uiLanguage: UiLanguage;
  busy?: boolean;
  onSubmit: (password: string) => void;
  onClose: () => void;
}

export const PdfPasswordModal: React.FC<PdfPasswordModalProps> = ({
  open,
  fileName,
  incorrect,
  uiLanguage,
  busy,
  onSubmit,
  onClose
}) => {
  const isEn = uiLanguage === 'en';
  const [password, setPassword] = useState('');

  useEffect(() => {
    if (open) setPassword('');
  }, [open, fileName]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isEn ? 'Password-Protected PDF' : 'Şifreli PDF'}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4"
    >
      <div className="w-full sm:max-w-sm bg-[var(--surface-panel)] border border-[var(--border-strong)] rounded-t-2xl sm:rounded-2xl p-5 space-y-4 safe-pb shadow-[var(--shadow-popover)] animate-sheet-in">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Lock className="w-4 h-4 text-amber-500" />
            <h3 className="text-base font-semibold text-[var(--ink-primary)]">
              {isEn ? 'Password-Protected PDF' : 'Şifreli PDF Dosyası'}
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

        <p className="text-xs text-[var(--ink-secondary)] leading-relaxed">
          <strong className="text-[var(--ink-primary)]">{fileName}</strong>{' '}
          {isEn
            ? 'is encrypted. Enter the password to unlock it 100% locally in your browser.'
            : 'parola ile korunuyor. Tarayıcıda %100 yerel olarak açmak için şifreyi girin.'}
        </p>

        {incorrect && (
          <p className="text-xs text-rose-500 font-medium bg-rose-500/10 border border-rose-500/30 rounded-lg px-3 py-2">
            {isEn
              ? 'Incorrect password. Please try again.'
              : 'Hatalı şifre. Lütfen tekrar deneyin.'}
          </p>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (password) onSubmit(password);
          }}
          className="space-y-3"
        >
          <input
            type="password"
            autoFocus
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={isEn ? 'Enter PDF password...' : 'PDF şifresini girin...'}
            className="w-full rounded-xl bg-[var(--surface-input)] border border-[var(--border-subtle)] focus:border-blue-500 focus:outline-none px-3.5 py-2.5 text-sm text-[var(--ink-primary)]"
          />

          <button
            type="submit"
            disabled={busy || !password}
            className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] font-semibold text-sm hover:bg-[var(--btn-primary-hover)] transition disabled:opacity-45"
          >
            <Unlock className="w-4 h-4" />
            {busy
              ? isEn
                ? 'Unlocking...'
                : 'Açılıyor...'
              : isEn
              ? 'Unlock & Open PDF'
              : 'Kilidi Aç ve Yükle'}
          </button>
        </form>
      </div>
    </div>
  );
};
