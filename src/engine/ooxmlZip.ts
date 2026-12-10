/**
 * Lightweight, zero-dependency, ECMA-376 / PKZIP compliant ZIP archive builder
 * (STORE method 0 with exact IEEE CRC-32 and UTF-8 filename flag).
 * Used locally for generating 100% offline .xlsx and .docx files.
 */

export interface ZipEntryInput {
  path: string;
  data: Uint8Array | string;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

export function escapeXml(value: string): string {
  // Strip XML 1.0 illegal control characters while preserving tab/LF/CR
  const sanitized = value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '');
  return sanitized
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function getDosDateTime(date = new Date()): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, date.getFullYear());
  const dosTime =
    ((date.getHours() & 0x1f) << 11) |
    ((date.getMinutes() & 0x3f) << 5) |
    ((date.getSeconds() >> 1) & 0x1f);
  const dosDate =
    (((year - 1980) & 0x7f) << 9) |
    (((date.getMonth() + 1) & 0x0f) << 5) |
    (date.getDate() & 0x1f);
  return { dosTime, dosDate };
}

export function createZipBytes(entries: ZipEntryInput[]): Uint8Array {
  const encoder = new TextEncoder();
  const { dosTime, dosDate } = getDosDateTime();

  interface Prepared {
    nameBytes: Uint8Array;
    dataBytes: Uint8Array;
    crc: number;
    offset: number;
  }

  const prepared: Prepared[] = [];
  let offset = 0;

  for (const entry of entries) {
    const cleanPath = entry.path.replace(/^\/+/, '');
    const nameBytes = encoder.encode(cleanPath);
    const dataBytes =
      typeof entry.data === 'string' ? encoder.encode(entry.data) : entry.data;
    const crc = crc32(dataBytes);
    prepared.push({ nameBytes, dataBytes, crc, offset });
    offset += 30 + nameBytes.length + dataBytes.length;
  }

  const centralDirStart = offset;
  let centralDirSize = 0;
  for (const p of prepared) {
    centralDirSize += 46 + p.nameBytes.length;
  }

  const totalSize = centralDirStart + centralDirSize + 22;
  const out = new Uint8Array(totalSize);
  const view = new DataView(out.buffer);

  // 1. Write local file headers + file payloads
  for (const p of prepared) {
    let pos = p.offset;
    view.setUint32(pos, 0x04034b50, true); // Local file header signature
    view.setUint16(pos + 4, 20, true); // Version needed (2.0)
    view.setUint16(pos + 6, 0x0800, true); // General purpose bit flag: UTF-8
    view.setUint16(pos + 8, 0, true); // Compression method: 0 (STORE)
    view.setUint16(pos + 10, dosTime, true);
    view.setUint16(pos + 12, dosDate, true);
    view.setUint32(pos + 14, p.crc, true);
    view.setUint32(pos + 18, p.dataBytes.length, true); // Compressed size
    view.setUint32(pos + 22, p.dataBytes.length, true); // Uncompressed size
    view.setUint16(pos + 26, p.nameBytes.length, true);
    view.setUint16(pos + 28, 0, true); // Extra field length
    pos += 30;
    out.set(p.nameBytes, pos);
    pos += p.nameBytes.length;
    out.set(p.dataBytes, pos);
  }

  // 2. Write central directory entries
  let cdPos = centralDirStart;
  for (const p of prepared) {
    view.setUint32(cdPos, 0x02014b50, true); // Central file header signature
    view.setUint16(cdPos + 4, 20, true); // Version made by
    view.setUint16(cdPos + 6, 20, true); // Version needed
    view.setUint16(cdPos + 8, 0x0800, true); // UTF-8 flag
    view.setUint16(cdPos + 10, 0, true); // Method: STORE
    view.setUint16(cdPos + 12, dosTime, true);
    view.setUint16(cdPos + 14, dosDate, true);
    view.setUint32(cdPos + 16, p.crc, true);
    view.setUint32(cdPos + 20, p.dataBytes.length, true);
    view.setUint32(cdPos + 24, p.dataBytes.length, true);
    view.setUint16(cdPos + 28, p.nameBytes.length, true);
    view.setUint16(cdPos + 30, 0, true); // Extra length
    view.setUint16(cdPos + 32, 0, true); // Comment length
    view.setUint16(cdPos + 34, 0, true); // Disk number start
    view.setUint16(cdPos + 36, 0, true); // Internal attributes
    view.setUint32(cdPos + 38, 0, true); // External attributes
    view.setUint32(cdPos + 42, p.offset, true); // Relative offset of local header
    cdPos += 46;
    out.set(p.nameBytes, cdPos);
    cdPos += p.nameBytes.length;
  }

  // 3. End of central directory record (EOCD)
  view.setUint32(cdPos, 0x06054b50, true);
  view.setUint16(cdPos + 4, 0, true); // Disk number
  view.setUint16(cdPos + 6, 0, true); // Start disk
  view.setUint16(cdPos + 8, prepared.length, true); // Entries on disk
  view.setUint16(cdPos + 10, prepared.length, true); // Total entries
  view.setUint32(cdPos + 12, centralDirSize, true);
  view.setUint32(cdPos + 16, centralDirStart, true);
  view.setUint16(cdPos + 20, 0, true); // Comment length

  return out;
}

export function createZipBlob(entries: ZipEntryInput[], mimeType: string): Blob {
  const bytes = createZipBytes(entries);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Blob([copy.buffer], { type: mimeType });
}
