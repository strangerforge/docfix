import React from 'react';
import { Keyboard, X } from 'lucide-react';
import { UiLanguage } from '../types';

interface ShortcutsModalProps {
  open: boolean;
  uiLanguage: UiLanguage;
  onClose: () => void;
}

const SHORTCUTS = [
  { keys: 'Space + Sürükle', keysEn: 'Space + Drag', tr: 'Tuvali kaydır (Pan)', en: 'Pan canvas' },
  { keys: 'Ctrl + Tekerlek', keysEn: 'Ctrl + Wheel', tr: 'İmleç odaklı yakınlaştır / uzaklaştır', en: 'Cursor-centered zoom' },
  { keys: 'Ctrl + Z / Y', keysEn: 'Ctrl + Z / Y', tr: 'Geri Al / İleri Al', en: 'Undo / Redo' },
  { keys: 'Ctrl + F', keysEn: 'Ctrl + F', tr: 'Bul, Değiştir ve Tablo Çıkar', en: 'Find, Replace & Table Export' },
  { keys: 'Ctrl + V', keysEn: 'Ctrl + V', tr: 'Panodan görsel yapıştır', en: 'Paste image from clipboard' },
  { keys: 'V', keysEn: 'V', tr: 'Seçim Aracı', en: 'Select Tool' },
  { keys: 'B', keysEn: 'B', tr: 'Fırça Silgi (Serbest / Dörtgen)', en: 'Brush / Rect Eraser' },
  { keys: 'T', keysEn: 'T', tr: 'Metin Ekle', en: 'Add Text' },
  { keys: 'R', keysEn: 'R', tr: 'Gizle (Sansürle)', en: 'Redact Tool' },
  { keys: 'H', keysEn: 'H', tr: 'İşaretle (Ok / Fosforlu / Tik)', en: 'Annotate Tool' },
  { keys: 'K', keysEn: 'K', tr: 'Klonla', en: 'Clone Stamp' },
  { keys: 'C', keysEn: 'C', tr: 'Kırp / Perspektif', en: 'Crop / Perspective' },
  { keys: 'W', keysEn: 'W', tr: 'Filigran Penceresi', en: 'Watermark Modal' },
  { keys: 'Ok Tuşları', keysEn: 'Arrow Keys', tr: 'Metni 1px kaydır (Shift: 5px)', en: 'Nudge text 1px (Shift: 5px)' },
  { keys: 'Esc', keysEn: 'Esc', tr: 'Aktif aracı veya pencereyi kapat', en: 'Cancel tool / close modal' },
  { keys: '?', keysEn: '?', tr: 'Bu kısayol kılavuzunu aç', en: 'Open shortcuts guide' }
];

export const ShortcutsModal: React.FC<ShortcutsModalProps> = ({
  open,
  uiLanguage,
  onClose
}) => {
  if (!open) return null;
  const isEn = uiLanguage === 'en';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isEn ? 'Keyboard Shortcuts' : 'Klavye Kısayolları'}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4"
    >
      <div className="w-full sm:max-w-md bg-[var(--surface-panel)] border border-[var(--border-strong)] rounded-t-2xl sm:rounded-2xl max-h-[85vh] flex flex-col shadow-[var(--shadow-popover)] animate-sheet-in">
        <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--border-subtle)]">
          <div className="flex items-center gap-2">
            <Keyboard className="w-4 h-4 text-blue-500" />
            <h3 className="text-base font-semibold text-[var(--ink-primary)]">
              {isEn ? 'Keyboard Shortcuts' : 'Klavye Kısayolları'}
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

        <div className="flex-1 overflow-y-auto p-4 space-y-1.5 safe-pb">
          {SHORTCUTS.map((s) => (
            <div
              key={s.keys}
              className="flex items-center justify-between gap-3 px-3 py-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-subtle)]"
            >
              <span className="text-xs text-[var(--ink-secondary)]">
                {isEn ? s.en : s.tr}
              </span>
              <kbd className="shrink-0 px-2 py-0.5 rounded-md bg-[var(--surface-input)] border border-[var(--border-strong)] text-[11px] font-mono font-semibold text-[var(--ink-primary)]">
                {isEn ? s.keysEn : s.keys}
              </kbd>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
