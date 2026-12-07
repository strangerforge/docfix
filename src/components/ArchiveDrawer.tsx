import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Clock,
  Edit2,
  FileText,
  FolderOpen,
  HardDrive,
  Image as ImageIcon,
  Search,
  Trash2,
  X
} from 'lucide-react';
import { ArchivedItem } from '../types';
import { getStorageEstimate } from '../storage/archiveDb';

interface ArchiveDrawerProps {
  open: boolean;
  items: ArchivedItem[];
  onClose: () => void;
  onOpenItem: (item: ArchivedItem) => void;
  onRenameItem: (id: string, nextName: string) => Promise<void>;
  onDeleteItem: (id: string) => void;
  onClearAll: () => Promise<void>;
}

export const ArchiveDrawer: React.FC<ArchiveDrawerProps> = ({
  open,
  items,
  onClose,
  onOpenItem,
  onRenameItem,
  onDeleteItem,
  onClearAll
}) => {
  const [search, setSearch] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState('');
  const [storageInfo, setStorageInfo] = useState<{
    usageBytes: number;
    quotaBytes: number;
  } | null>(null);

  useEffect(() => {
    if (!open) {
      setRenamingId(null);
      return;
    }
    getStorageEstimate().then(setStorageInfo).catch(() => {});
  }, [open, items.length]);

  const filtered = useMemo(() => {
    const q = search.trim().toLocaleLowerCase('tr-TR');
    if (!q) return items;
    return items.filter((it) => it.name.toLocaleLowerCase('tr-TR').includes(q));
  }, [items, search]);

  if (!open) return null;

  const formatDate = (ts: number) => {
    try {
      return new Intl.DateTimeFormat('tr-TR', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit'
      }).format(new Date(ts));
    } catch {
      return '';
    }
  };

  const formatMb = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Geçmiş ve Arşiv"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex justify-end bg-black/55"
    >
      <div className="w-full max-w-md bg-[var(--surface-chrome)] border-l border-[var(--border-subtle)] h-full flex flex-col shadow-[var(--shadow-popover)] animate-sheet-in">
        <div className="safe-pt flex items-center justify-between px-4 py-3.5 border-b border-[var(--border-subtle)]">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-[var(--ink-secondary)]" />
            <h3 className="font-semibold text-sm text-[var(--ink-primary)]">
              Geçmiş ve Arşiv ({items.length})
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

        {/* Search & storage strip */}
        {items.length > 0 && (
          <div className="px-4 py-2.5 border-b border-[var(--border-subtle)] space-y-2">
            <div className="flex items-center gap-2 rounded-xl bg-[var(--surface-input)] border border-[var(--border-subtle)] px-3 py-1.5">
              <Search className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Arşivde belge ara..."
                className="flex-1 bg-transparent text-xs text-[var(--ink-primary)] focus:outline-none"
              />
            </div>

            <div className="flex items-center justify-between text-[11px] text-[var(--ink-muted)]">
              <span className="inline-flex items-center gap-1">
                <HardDrive className="w-3 h-3" />
                {storageInfo
                  ? `Cihaz alanı: ${formatMb(storageInfo.usageBytes)}`
                  : 'Yerel cihaz arşivi'}
              </span>
              <button
                type="button"
                onClick={() => {
                  if (
                    window.confirm(
                      'Arşivdeki tüm kayıtlı belgeler cihazdan silinsin mi?'
                    )
                  ) {
                    onClearAll();
                  }
                }}
                className="text-red-500 hover:underline font-medium"
              >
                Tümünü Temizle
              </button>
            </div>
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-4 space-y-2.5 safe-pb">
          {filtered.length === 0 ? (
            <div className="text-center py-16 space-y-2">
              <FolderOpen className="w-8 h-8 text-[var(--ink-muted)] mx-auto" />
              <p className="text-sm text-[var(--ink-primary)] font-medium">
                {items.length === 0 ? 'Henüz kaydedilmiş belge yok' : 'Eşleşen belge yok'}
              </p>
              <p className="text-xs text-[var(--ink-muted)] max-w-xs mx-auto leading-relaxed">
                {items.length === 0
                  ? 'Düzenleyip kaydettiğiniz fotoğraflar ve PDF belgeleri otomatik olarak burada saklanır.'
                  : 'Farklı bir arama kelimesi deneyebilirsiniz.'}
              </p>
            </div>
          ) : (
            filtered.map((item) => {
              const isRenaming = renamingId === item.id;
              return (
                <div
                  key={item.id}
                  className="flex items-center gap-2.5 p-2.5 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] transition"
                >
                  {isRenaming ? (
                    <div className="flex items-center gap-1.5 flex-1">
                      <input
                        type="text"
                        value={renameText}
                        onChange={(e) => setRenameText(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && renameText.trim()) {
                            onRenameItem(item.id, renameText);
                            setRenamingId(null);
                          }
                        }}
                        autoFocus
                        className="flex-1 rounded-lg bg-[var(--surface-input)] border border-blue-500 px-2.5 py-1.5 text-xs text-[var(--ink-primary)] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          if (renameText.trim()) onRenameItem(item.id, renameText);
                          setRenamingId(null);
                        }}
                        className="p-1.5 rounded-lg bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]"
                        aria-label="Kaydet"
                      >
                        <Check className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setRenamingId(null)}
                        className="p-1.5 rounded-lg text-[var(--ink-muted)]"
                        aria-label="İptal"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => onOpenItem(item)}
                        className="flex items-center gap-3 flex-1 min-w-0 text-left"
                      >
                        <img
                          src={item.thumbnailDataUrl}
                          alt={item.name}
                          className="w-14 h-14 rounded-lg object-cover bg-[var(--surface-input)] shrink-0"
                        />
                        <div className="min-w-0 space-y-1">
                          <p className="text-sm font-medium text-[var(--ink-primary)] truncate">
                            {item.name}
                          </p>
                          <div className="flex items-center gap-2 text-[11px] text-[var(--ink-secondary)]">
                            <span className="inline-flex items-center gap-1">
                              {item.sourceType === 'pdf' ? (
                                <FileText className="w-3 h-3" />
                              ) : (
                                <ImageIcon className="w-3 h-3" />
                              )}
                              {item.sourceType === 'pdf'
                                ? `PDF (${item.pages.length} syf)`
                                : 'Fotoğraf'}
                            </span>
                            <span>·</span>
                            <span className="tabular-nums">{formatDate(item.updatedAt)}</span>
                          </div>
                          <p className="text-[10px] text-[var(--ink-muted)] truncate">
                            {item.savedLocationLabel}
                          </p>
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setRenamingId(item.id);
                          setRenameText(item.name);
                        }}
                        className="p-1.5 rounded-lg text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] transition shrink-0"
                        aria-label="Yeniden adlandır"
                        title="Yeniden adlandır"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                      </button>

                      <button
                        type="button"
                        onClick={() => onDeleteItem(item.id)}
                        className="p-1.5 rounded-lg text-[var(--ink-muted)] hover:text-red-500 hover:bg-red-500/10 transition shrink-0"
                        aria-label="Arşivden sil"
                        title="Arşivden sil"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
