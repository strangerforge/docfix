import { openDB, IDBPDatabase } from 'idb';
import { ActiveDocument, ArchivedItem, SavedSignature } from '../types';

const DB_NAME = 'belgemetin-local-db';
const DB_VERSION = 3;
const STORE_ARCHIVE = 'archive';
const STORE_HANDLES = 'handles';
const STORE_SIGNATURES = 'signatures';
const STORE_DRAFT = 'draft';
const FOLDER_KEY = 'preferred-save-folder';
const DRAFT_KEY = 'active-draft';
const MAX_ARCHIVED_DOCS = 25;

export interface DirectoryHandleLike {
  name: string;
  queryPermission?: (desc?: { mode?: 'read' | 'readwrite' }) => Promise<PermissionState>;
  requestPermission?: (desc?: { mode?: 'read' | 'readwrite' }) => Promise<PermissionState>;
  getFileHandle: (
    name: string,
    options?: { create?: boolean }
  ) => Promise<{
    createWritable: () => Promise<{
      write: (data: Blob) => Promise<void>;
      close: () => Promise<void>;
    }>;
  }>;
}

let dbPromise: Promise<IDBPDatabase> | null = null;

function getDb(): Promise<IDBPDatabase> {
  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains(STORE_ARCHIVE)) {
          db.createObjectStore(STORE_ARCHIVE, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_HANDLES)) {
          db.createObjectStore(STORE_HANDLES);
        }
        if (!db.objectStoreNames.contains(STORE_SIGNATURES)) {
          db.createObjectStore(STORE_SIGNATURES, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_DRAFT)) {
          db.createObjectStore(STORE_DRAFT);
        }
      }
    });
  }
  return dbPromise;
}

const MAX_SEARCH_TEXT_CHARS = 40_000;

export function buildArchiveSearchText(pages: ArchivedItem['pages']): string {
  const parts: string[] = [];
  let len = 0;
  for (const p of pages) {
    for (const r of p.regions ?? []) {
      if (r.deleted) continue;
      const t = r.text.trim();
      if (!t) continue;
      if (len + t.length + 1 > MAX_SEARCH_TEXT_CHARS) {
        return parts.join(' ');
      }
      parts.push(t);
      len += t.length + 1;
    }
  }
  return parts.join(' ');
}

export async function saveArchivedItem(item: ArchivedItem): Promise<void> {
  const db = await getDb();
  // Preserve user-assigned folder & tags when an already-archived document is re-saved
  const existing = (await db.get(STORE_ARCHIVE, item.id)) as ArchivedItem | undefined;
  const computedSearch = item.searchText ?? buildArchiveSearchText(item.pages);
  const merged: ArchivedItem = {
    ...item,
    folder: item.folder ?? existing?.folder ?? 'Genel',
    tags: item.tags ?? existing?.tags ?? [],
    searchText: computedSearch || existing?.searchText || ''
  };
  await db.put(STORE_ARCHIVE, merged);
  // Keep IndexedDB quota healthy by pruning oldest items beyond MAX_ARCHIVED_DOCS
  const all = (await db.getAll(STORE_ARCHIVE)) as ArchivedItem[];
  if (all.length > MAX_ARCHIVED_DOCS) {
    all.sort((a, b) => b.updatedAt - a.updatedAt);
    const stale = all.slice(MAX_ARCHIVED_DOCS);
    for (const old of stale) {
      await db.delete(STORE_ARCHIVE, old.id);
    }
  }
}

export async function updateArchivedItemMeta(
  id: string,
  meta: { folder?: string; tags?: string[] }
): Promise<void> {
  const db = await getDb();
  const existing = (await db.get(STORE_ARCHIVE, id)) as ArchivedItem | undefined;
  if (!existing) return;
  const cleanFolder = meta.folder !== undefined ? meta.folder.trim() || 'Genel' : existing.folder ?? 'Genel';
  const cleanTags =
    meta.tags !== undefined
      ? Array.from(new Set(meta.tags.map((t) => t.trim()).filter(Boolean))).slice(0, 12)
      : existing.tags ?? [];
  await db.put(STORE_ARCHIVE, {
    ...existing,
    folder: cleanFolder,
    tags: cleanTags,
    updatedAt: Date.now()
  });
}

export async function listArchivedItems(): Promise<ArchivedItem[]> {
  const db = await getDb();
  const all = (await db.getAll(STORE_ARCHIVE)) as ArchivedItem[];
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function deleteArchivedItem(id: string): Promise<void> {
  const db = await getDb();
  await db.delete(STORE_ARCHIVE, id);
}

export async function renameArchivedItem(id: string, nextName: string): Promise<void> {
  const clean = nextName.trim();
  if (!clean) return;
  const db = await getDb();
  const existing = (await db.get(STORE_ARCHIVE, id)) as ArchivedItem | undefined;
  if (!existing) return;
  await db.put(STORE_ARCHIVE, { ...existing, name: clean, updatedAt: Date.now() });
}

export async function clearAllArchivedItems(): Promise<void> {
  const db = await getDb();
  await db.clear(STORE_ARCHIVE);
}

export async function saveDraftDocument(doc: ActiveDocument): Promise<void> {
  try {
    const db = await getDb();
    await db.put(STORE_DRAFT, { doc, savedAt: Date.now() }, DRAFT_KEY);
  } catch {
    // ignore quota errors for background draft save
  }
}

export async function loadDraftDocument(): Promise<{
  doc: ActiveDocument;
  savedAt: number;
} | null> {
  try {
    const db = await getDb();
    const res = (await db.get(STORE_DRAFT, DRAFT_KEY)) as
      | { doc: ActiveDocument; savedAt: number }
      | undefined;
    return res ?? null;
  } catch {
    return null;
  }
}

export async function clearDraftDocument(): Promise<void> {
  try {
    const db = await getDb();
    await db.delete(STORE_DRAFT, DRAFT_KEY);
  } catch {
    // ignore
  }
}

export async function getStorageEstimate(): Promise<{
  usageBytes: number;
  quotaBytes: number;
} | null> {
  try {
    if (typeof navigator === 'undefined' || !navigator.storage?.estimate) {
      return null;
    }
    const est = await navigator.storage.estimate();
    return {
      usageBytes: est.usage ?? 0,
      quotaBytes: est.quota ?? 0
    };
  } catch {
    return null;
  }
}

export async function saveSignatureItem(sig: SavedSignature): Promise<void> {
  const db = await getDb();
  await db.put(STORE_SIGNATURES, sig);
}

export async function listSignatureItems(): Promise<SavedSignature[]> {
  const db = await getDb();
  const all = (await db.getAll(STORE_SIGNATURES)) as SavedSignature[];
  return all.sort((a, b) => b.createdAt - a.createdAt);
}

export async function deleteSignatureItem(id: string): Promise<void> {
  const db = await getDb();
  await db.delete(STORE_SIGNATURES, id);
}

/**
 * Converts a dataUrl into a native Blob stored outside the V8 JS string heap
 * so Undo/Redo snapshots consume minimal RAM on mobile devices.
 */
export async function dataUrlToBlobFast(dataUrl: string): Promise<Blob> {
  const res = await fetch(dataUrl);
  return res.blob();
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Blob okunamadı.'));
    };
    reader.onerror = () => reject(new Error('Blob okunamadı.'));
    reader.readAsDataURL(blob);
  });
}

export function supportsLocalFolderPicker(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker ===
      'function'
  );
}

export async function pickAndStoreSaveFolder(): Promise<string | null> {
  if (!supportsLocalFolderPicker()) return null;
  const picker = (
    window as unknown as {
      showDirectoryPicker: (opts?: { mode?: 'readwrite' }) => Promise<DirectoryHandleLike>;
    }
  ).showDirectoryPicker;

  const handle = await picker({ mode: 'readwrite' });
  const db = await getDb();
  await db.put(STORE_HANDLES, handle, FOLDER_KEY);
  return handle.name;
}

export async function clearStoredSaveFolder(): Promise<void> {
  const db = await getDb();
  await db.delete(STORE_HANDLES, FOLDER_KEY);
}

export async function getStoredSaveFolderHandle(): Promise<DirectoryHandleLike | null> {
  try {
    const db = await getDb();
    const handle = (await db.get(STORE_HANDLES, FOLDER_KEY)) as
      | DirectoryHandleLike
      | undefined;
    return handle ?? null;
  } catch {
    return null;
  }
}

/**
 * Attempts to write a Blob directly into the user's chosen local folder.
 * Returns { savedToFolder: true, folderName } on success, or { savedToFolder: false }
 * so the caller can gracefully fall back to browser download.
 */
export async function saveBlobToChosenFolder(
  blob: Blob,
  fileName: string
): Promise<{ savedToFolder: boolean; folderName?: string }> {
  const handle = await getStoredSaveFolderHandle();
  if (!handle) return { savedToFolder: false };

  try {
    let perm: PermissionState = 'granted';
    if (handle.queryPermission) {
      perm = await handle.queryPermission({ mode: 'readwrite' });
    }
    if (perm !== 'granted' && handle.requestPermission) {
      perm = await handle.requestPermission({ mode: 'readwrite' });
    }
    if (perm !== 'granted') return { savedToFolder: false };

    const safeName = fileName.replace(/[<>:"/\\|?*]+/g, '_');
    const fileHandle = await handle.getFileHandle(safeName, { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(blob);
    await writable.close();
    return { savedToFolder: true, folderName: handle.name };
  } catch {
    return { savedToFolder: false };
  }
}

export function triggerBrowserDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export async function shareBlobNative(
  blob: Blob,
  fileName: string,
  _title?: string
): Promise<'shared' | 'unsupported' | 'cancelled'> {
  void _title;
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') {
    return 'unsupported';
  }
  const file = new File([blob], fileName, { type: blob.type });
  if (
    typeof navigator.canShare === 'function' &&
    !navigator.canShare({ files: [file] })
  ) {
    return 'unsupported';
  }
  try {
    // Share only the file so apps like WhatsApp do not attach a caption under the photo/document
    await navigator.share({ files: [file] });
    return 'shared';
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return 'cancelled';
    }
    return 'unsupported';
  }
}

export async function dataUrlToImageBlob(
  dataUrl: string,
  format: 'png' | 'jpeg' | 'webp' = 'png',
  quality: number = 0.94
): Promise<Blob> {
  const img = new Image();
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('Görsel dönüştürülemedi.'));
    img.src = dataUrl;
  });

  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas oluşturulamadı.');
  if (format === 'jpeg') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  ctx.drawImage(img, 0, 0);

  const mime =
    format === 'jpeg'
      ? 'image/jpeg'
      : format === 'webp'
      ? 'image/webp'
      : 'image/png';

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Dosya oluşturulamadı.'))),
      mime,
      quality
    );
  });
}
