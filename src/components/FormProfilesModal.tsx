import React, { useEffect, useState } from 'react';
import { Calendar, Plus, Trash2, UserCheck, X } from 'lucide-react';
import { FormProfileField, UiLanguage } from '../types';

const PROFILES_KEY = 'docfix-form-profiles-v1';

const DEFAULT_FIELDS: FormProfileField[] = [
  { id: 'name', label: 'Ad Soyad', value: '' },
  { id: 'phone', label: 'Telefon', value: '' },
  { id: 'email', label: 'E-posta', value: '' },
  { id: 'address', label: 'Adres', value: '' },
  { id: 'id-no', label: 'T.C. / Vergi No', value: '' }
];

function loadProfileFields(): FormProfileField[] {
  try {
    const raw = localStorage.getItem(PROFILES_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_FIELDS;
}

interface FormProfilesModalProps {
  open: boolean;
  uiLanguage: UiLanguage;
  onClose: () => void;
  onInsertTextLayer: (text: string, label: string) => void;
}

export const FormProfilesModal: React.FC<FormProfilesModalProps> = ({
  open,
  uiLanguage,
  onClose,
  onInsertTextLayer
}) => {
  const isEn = uiLanguage === 'en';
  const [fields, setFields] = useState<FormProfileField[]>(loadProfileFields);
  const [newLabel, setNewLabel] = useState('');
  const [newValue, setNewValue] = useState('');

  useEffect(() => {
    try {
      localStorage.setItem(PROFILES_KEY, JSON.stringify(fields));
    } catch {
      // ignore
    }
  }, [fields]);

  if (!open) return null;

  const todayStr = new Intl.DateTimeFormat(isEn ? 'en-GB' : 'tr-TR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric'
  }).format(new Date());

  const handleAddField = () => {
    if (!newLabel.trim() || !newValue.trim()) return;
    setFields((prev) => [
      ...prev,
      {
        id: `field-${Date.now()}`,
        label: newLabel.trim(),
        value: newValue.trim()
      }
    ]);
    setNewLabel('');
    setNewValue('');
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isEn ? 'Quick Form Fill Profiles' : 'Hızlı Form Doldurma Profilleri'}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4"
    >
      <div className="w-full sm:max-w-lg bg-[var(--surface-panel)] border border-[var(--border-strong)] rounded-t-2xl sm:rounded-2xl max-h-[88vh] flex flex-col shadow-[var(--shadow-popover)] animate-sheet-in">
        <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--border-subtle)]">
          <div className="flex items-center gap-2">
            <UserCheck className="w-4 h-4 text-emerald-500" />
            <h3 className="text-base font-semibold text-[var(--ink-primary)]">
              {isEn ? 'Quick Form Fill Drawer' : 'Hızlı Form Doldurma Profilleri'}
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
              ? 'Stored strictly in your browser localStorage. Click "Place" on any field to drop it onto the form as a movable text layer.'
              : 'Bilgiler yalnızca tarayıcınızda yerel olarak saklanır. Herhangi bir satırdaki "Yerleştir" butonuyla belgeye sürüklenebilir metin katmanı olarak ekleyin.'}
          </p>

          {/* One-tap today date */}
          <div className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-blue-500/[0.08] border border-blue-500/25">
            <div className="flex items-center gap-2 text-xs text-[var(--ink-primary)]">
              <Calendar className="w-4 h-4 text-blue-500" />
              <span>
                {isEn ? 'Today’s Date:' : 'Bugünün Tarihi:'}{' '}
                <strong className="font-mono">{todayStr}</strong>
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                onInsertTextLayer(todayStr, isEn ? 'Date' : 'Tarih');
                onClose();
              }}
              className="px-3 py-1.5 rounded-lg bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] text-xs font-semibold"
            >
              {isEn ? 'Place' : 'Yerleştir'}
            </button>
          </div>

          {/* Editable fields */}
          <div className="space-y-2">
            {fields.map((f) => (
              <div
                key={f.id}
                className="flex items-center gap-2 p-2 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-subtle)]"
              >
                <div className="flex-1 min-w-0 space-y-1">
                  <span className="text-[10px] font-medium text-[var(--ink-muted)] block">
                    {f.label}
                  </span>
                  <input
                    type="text"
                    value={f.value}
                    onChange={(e) =>
                      setFields((prev) =>
                        prev.map((x) =>
                          x.id === f.id ? { ...x, value: e.target.value } : x
                        )
                      )
                    }
                    placeholder={isEn ? `Enter ${f.label}...` : `${f.label} girin...`}
                    className="w-full rounded-lg bg-[var(--surface-input)] border border-[var(--border-subtle)] focus:border-blue-500 focus:outline-none px-2.5 py-1.5 text-xs text-[var(--ink-primary)]"
                  />
                </div>
                <button
                  type="button"
                  disabled={!f.value.trim()}
                  onClick={() => {
                    onInsertTextLayer(f.value.trim(), f.label);
                    onClose();
                  }}
                  className="shrink-0 px-2.5 py-2 rounded-lg bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] text-xs font-semibold disabled:opacity-35 transition"
                >
                  {isEn ? 'Place' : 'Yerleştir'}
                </button>
                <button
                  type="button"
                  onClick={() => setFields((prev) => prev.filter((x) => x.id !== f.id))}
                  className="shrink-0 p-1.5 rounded-lg text-[var(--ink-muted)] hover:text-rose-500 hover:bg-rose-500/10"
                  title={isEn ? 'Remove field' : 'Alanı sil'}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>

          {/* Add new custom field */}
          <div className="p-3 rounded-xl bg-[var(--surface-input)] border border-[var(--border-subtle)] space-y-2">
            <p className="text-[11px] font-medium text-[var(--ink-secondary)]">
              {isEn ? 'Add Custom Profile Field' : 'Yeni Profil Alanı Ekle'}
            </p>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={newLabel}
                onChange={(e) => setNewLabel(e.target.value)}
                placeholder={isEn ? 'Label (e.g. Company)' : 'Başlık (ör. Şirket / IBAN)'}
                className="rounded-lg bg-[var(--surface-panel)] border border-[var(--border-subtle)] px-2.5 py-1.5 text-xs text-[var(--ink-primary)]"
              />
              <input
                type="text"
                value={newValue}
                onChange={(e) => setNewValue(e.target.value)}
                placeholder={isEn ? 'Value...' : 'Değer...'}
                className="rounded-lg bg-[var(--surface-panel)] border border-[var(--border-subtle)] px-2.5 py-1.5 text-xs text-[var(--ink-primary)]"
              />
            </div>
            <button
              type="button"
              disabled={!newLabel.trim() || !newValue.trim()}
              onClick={handleAddField}
              className="w-full inline-flex items-center justify-center gap-1.5 py-2 rounded-lg bg-[var(--surface-hover)] hover:bg-[var(--surface-hover-strong)] text-xs font-semibold text-[var(--ink-primary)] disabled:opacity-40 transition"
            >
              <Plus className="w-3.5 h-3.5" />
              {isEn ? 'Save Field Locally' : 'Alanı Yerel Olarak Kaydet'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
