import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Clock,
  Edit2,
  FileText,
  Folder,
  FolderOpen,
  HardDrive,
  Image as ImageIcon,
  Search,
  Tag,
  Trash2,
  X
} from 'lucide-react';
import { ArchivedItem } from '../types';
import { buildArchiveSearchText, getStorageEstimate } from '../storage/archiveDb';

const PRESET_FOLDERS = ['Genel', 'Faturalar', 'Kimlikler', 'Sözleşmeler', 'Finans'] as const;

interface ArchiveDrawerProps {
  open: boolean;
  items: ArchivedItem[];
  onClose: () => void;
  onOpenItem: (item: ArchivedItem) => void;
  onRenameItem: (id: string, nextName: string) => Promise<void>;
  onUpdateMeta: (id: string, meta: { folder?: string; tags?: string[] }) => Promise<void>;
  onDeleteItem: (id: string) => void;
  onClearAll: () => Promise<void>;
}

function extractMatchSnippet(text: string, query: string): string | null {
  if (!text || !query) return null;
  const lower = text.toLocaleLowerCase('tr-TR');
  const idx = lower.indexOf(query);
  if (idx < 0) return null;
  const start = Math.max(0, idx - 26);
  const end = Math.min(text.length, idx + query.length + 42);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < text.length ? '…' : '';
  return `${prefix}${text.slice(start, end).trim()}${suffix}`;
}

export const ArchiveDrawer: React.FC<ArchiveDrawerProps> = ({
  open,
  items,
  onClose,
  onOpenItem,
  onRenameItem,
  onUpdateMeta,
  onDeleteItem,
  onClearAll
}) => {
  const [search, setSearch] = useState('');
  const [selectedFolder, setSelectedFolder] = useState<string>('Tümü');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState('');
  const [metaEditId, setMetaEditId] = useState<string | null>(null);
  const [metaFolder, setMetaFolder] = useState('Genel');
  const [metaTagsInput, setMetaTagsInput] = useState('');
  const [storageInfo, setStorageInfo] = useState<{
    usageBytes: number;
    quotaBytes: number;
  } | null>(null);

  useEffect(() => {
    if (!open) {
      setRenamingId(null);
      setMetaEditId(null);
      return;
    }
    getStorageEstimate().then(setStorageInfo).catch(() => {});
  }, [open, items.length]);

  const allFolders = useMemo(() => {
    const set = new Set<string>(PRESET_FOLDERS);
    for (const it of items) {
      if (it.folder?.trim()) set.add(it.folder.trim());
    }
    return ['Tümü', ...Array.from(set)];
  }, [items]);

  const filtered = useMemo(() => {
    const q = search.trim().toLocaleLowerCase('tr-TR');
    return items
      .filter((it) => {
        const itemFolder = it.folder?.trim() || 'Genel';
        if (selectedFolder !== 'Tümü' && itemFolder !== selectedFolder) return false;
        if (!q) return true;
        if (it.name.toLocaleLowerCase('tr-TR').includes(q)) return true;
        if (itemFolder.toLocaleLowerCase('tr-TR').includes(q)) return true;
        if ((it.tags ?? []).some((t) => t.toLocaleLowerCase('tr-TR').includes(q))) return true;
        const fullText = it.searchText || buildArchiveSearchText(it.pages);
        return fullText.toLocaleLowerCase('tr-TR').includes(q);
      })
      .map((it) => {
        const fullText = it.searchText || buildArchiveSearchText(it.pages);
        const snippet = q ? extractMatchSnippet(fullText, q) : null;
        return { item: it, snippet };
      });
  }, [items, search, selectedFolder]);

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

  const saveMeta = async (id: string) => {
    const tags = metaTagsInput
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    await onUpdateMeta(id, { folder: metaFolder.trim() || 'Genel', tags });
    setMetaEditId(null);
  };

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

        {/* Search, folder filter & storage strip */}
        {items.length > 0 && (
          <div className="px-4 py-2.5 border-b border-[var(--border-subtle)] space-y-2.5">
            <div className="flex items-center gap-2 rounded-xl bg-[var(--surface-input)] border border-[var(--border-subtle)] px-3 py-1.5">
              <Search className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Ad, etiket veya belge içi metin ara..."
                className="flex-1 bg-transparent text-xs text-[var(--ink-primary)] focus:outline-none"
              />
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
              {allFolders.map((folder) => {
                const active = selectedFolder === folder;
                return (
                  <button
                    key={folder}
                    type="button"
                    onClick={() => setSelectedFolder(folder)}
                    className={`shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium border transition ${
                      active
                        ? 'bg-[var(--btn-primary-bg)] border-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                        : 'bg-[var(--surface-input)] border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                    }`}
                  >
                    <Folder className="w-3 h-3" />
                    {folder}
                  </button>
                );
              })}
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
                  : 'Farklı bir klasör veya arama kelimesi deneyebilirsiniz.'}
              </p>
            </div>
          ) : (
            filtered.map(({ item, snippet }) => {
              const isRenaming = renamingId === item.id;
              const isMetaEditing = metaEditId === item.id;
              const itemFolder = item.folder?.trim() || 'Genel';
              const itemTags = item.tags ?? [];

              return (
                <div
                  key={item.id}
                  className="p-2.5 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] transition space-y-2"
                >
                  <div className="flex items-center gap-2.5">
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
                            <div className="flex items-center gap-1.5 text-[11px] text-[var(--ink-secondary)] flex-wrap">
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
                            <div className="flex items-center gap-1 flex-wrap">
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-[var(--surface-hover)] text-[10px] text-[var(--ink-secondary)]">
                                <Folder className="w-2.5 h-2.5" />
                                {itemFolder}
                              </span>
                              {itemTags.map((tag) => (
                                <span
                                  key={tag}
                                  className="px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-400 text-[10px]"
                                >
                                  #{tag}
                                </span>
                              ))}
                            </div>
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            if (isMetaEditing) {
                              setMetaEditId(null);
                            } else {
                              setMetaEditId(item.id);
                              setMetaFolder(itemFolder);
                              setMetaTagsInput(itemTags.join(', '));
                            }
                          }}
                          className="p-1.5 rounded-lg text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] transition shrink-0"
                          aria-label="Klasör ve etiket düzenle"
                          title="Klasör ve etiket düzenle"
                        >
                          <Tag className="w-3.5 h-3.5" />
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

                  {snippet && (
                    <div className="px-2.5 py-1.5 rounded-lg bg-blue-500/10 border border-blue-500/20 text-[11px] text-[var(--ink-secondary)]">
                      <span className="font-semibold text-blue-400 mr-1">Metin eşleşmesi:</span>
                      <span>{snippet}</span>
                    </div>
                  )}

                  {isMetaEditing && (
                    <div className="pt-2 border-t border-[var(--border-subtle)] space-y-2">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {PRESET_FOLDERS.map((f) => (
                          <button
                            key={f}
                            type="button"
                            onClick={() => setMetaFolder(f)}
                            className={`px-2 py-0.5 rounded text-[11px] border transition ${
                              metaFolder === f
                                ? 'bg-[var(--btn-primary-bg)] border-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                                : 'bg-[var(--surface-input)] border-[var(--border-subtle)] text-[var(--ink-secondary)]'
                            }`}
                          >
                            {f}
                          </button>
                        ))}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={metaTagsInput}
                          onChange={(e) => setMetaTagsInput(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') void saveMeta(item.id);
                          }}
                          placeholder="Etiketler (virgülle ayırın: 2026, vergi, acil)"
                          className="flex-1 rounded-lg bg-[var(--surface-input)] border border-[var(--border-subtle)] px-2.5 py-1 text-xs text-[var(--ink-primary)] focus:outline-none focus:border-blue-500"
                        />
                        <button
                          type="button"
                          onClick={() => void saveMeta(item.id)}
                          className="px-2.5 py-1 rounded-lg bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] text-xs font-medium"
                        >
                          Kaydet
                        </button>
                      </div>
                    </div>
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
