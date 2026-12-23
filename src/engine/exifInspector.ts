import { SourceImageMetadata } from '../types';

const MAX_HEADER_BYTES = 262_144; // 256 KiB is plenty for JPEG APP1/EXIF and PNG header chunks

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  const end = Math.min(bytes.length, offset + length);
  let out = '';
  for (let i = offset; i < end; i++) {
    const ch = bytes[i];
    if (ch === 0) break;
    if (ch >= 32 && ch <= 126) out += String.fromCharCode(ch);
  }
  return out.trim();
}

function readU16(bytes: Uint8Array, offset: number, littleEndian: boolean): number {
  if (offset + 2 > bytes.length) return 0;
  return littleEndian
    ? bytes[offset] | (bytes[offset + 1] << 8)
    : (bytes[offset] << 8) | bytes[offset + 1];
}

function readU32(bytes: Uint8Array, offset: number, littleEndian: boolean): number {
  if (offset + 4 > bytes.length) return 0;
  return littleEndian
    ? (bytes[offset] |
        (bytes[offset + 1] << 8) |
        (bytes[offset + 2] << 16) |
        (bytes[offset + 3] << 24)) >>>
        0
    : ((bytes[offset] << 24) |
        (bytes[offset + 1] << 16) |
        (bytes[offset + 2] << 8) |
        bytes[offset + 3]) >>>
        0;
}

function parseTiffExif(bytes: Uint8Array, tiffStart: number): SourceImageMetadata {
  const meta: SourceImageMetadata = {
    hasExif: true,
    hasGps: false,
    detectedFields: ['EXIF']
  };
  if (tiffStart + 8 > bytes.length) return meta;
  const order = readAscii(bytes, tiffStart, 2);
  if (order !== 'II' && order !== 'MM') return meta;
  const le = order === 'II';
  if (readU16(bytes, tiffStart + 2, le) !== 42) return meta;
  const ifd0Rel = readU32(bytes, tiffStart + 4, le);
  const ifd0 = tiffStart + ifd0Rel;
  if (ifd0 + 2 > bytes.length) return meta;

  const readIfd = (ifdOffset: number) => {
    const count = readU16(bytes, ifdOffset, le);
    for (let i = 0; i < count; i++) {
      const entry = ifdOffset + 2 + i * 12;
      if (entry + 12 > bytes.length) break;
      const tag = readU16(bytes, entry, le);
      const type = readU16(bytes, entry + 2, le);
      const cnt = readU32(bytes, entry + 4, le);
      const valOffsetField = entry + 8;

      const getStringVal = (): string | undefined => {
        if (type !== 2 || cnt === 0 || cnt > 256) return undefined;
        const pos = cnt <= 4 ? valOffsetField : tiffStart + readU32(bytes, valOffsetField, le);
        if (pos < 0 || pos >= bytes.length) return undefined;
        const s = readAscii(bytes, pos, cnt);
        return s || undefined;
      };

      if (tag === 0x010f) {
        meta.cameraMake = getStringVal();
      } else if (tag === 0x0110) {
        meta.cameraModel = getStringVal();
      } else if (tag === 0x0132 || tag === 0x9003) {
        const dt = getStringVal();
        if (dt && !meta.dateTime) meta.dateTime = dt;
      } else if (tag === 0x8825) {
        // GPSInfo IFD pointer present
        const gpsPtr = readU32(bytes, valOffsetField, le);
        if (gpsPtr > 0 && tiffStart + gpsPtr + 2 <= bytes.length) {
          const gpsEntries = readU16(bytes, tiffStart + gpsPtr, le);
          if (gpsEntries > 0) meta.hasGps = true;
        } else {
          meta.hasGps = true;
        }
      } else if (tag === 0x8769) {
        // Exif SubIFD pointer (DateTimeOriginal lives here)
        const subPtr = readU32(bytes, valOffsetField, le);
        if (subPtr > 0 && tiffStart + subPtr + 2 <= bytes.length && tiffStart + subPtr !== ifdOffset) {
          readIfd(tiffStart + subPtr);
        }
      }
    }
  };

  readIfd(ifd0);

  const fields: string[] = [];
  if (meta.hasGps) fields.push('GPS Konum');
  if (meta.cameraMake || meta.cameraModel) {
    fields.push(
      `Cihaz (${[meta.cameraMake, meta.cameraModel].filter(Boolean).join(' ').slice(0, 36)})`
    );
  }
  if (meta.dateTime) fields.push(`Çekim Tarihi (${meta.dateTime.slice(0, 19)})`);
  if (fields.length === 0) fields.push('EXIF Başlığı');
  meta.detectedFields = fields;
  return meta;
}

/**
 * Inspects JPEG (APP1 EXIF/GPS/XMP) or PNG (eXIf/tEXt/iTXt) metadata headers purely
 * in-memory without touching any network or external libraries.
 */
export function inspectImageMetadataFromBytes(bytes: Uint8Array): SourceImageMetadata {
  const empty: SourceImageMetadata = {
    hasExif: false,
    hasGps: false,
    detectedFields: []
  };
  if (bytes.length < 12) return empty;

  // JPEG signature: FF D8
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2;
    const fields = new Set<string>();
    let result: SourceImageMetadata | null = null;
    while (offset + 4 <= bytes.length) {
      if (bytes[offset] !== 0xff) break;
      while (offset < bytes.length && bytes[offset] === 0xff) offset++;
      if (offset >= bytes.length) break;
      const marker = bytes[offset++];
      if (marker === 0xda || marker === 0xd9) break; // SOS or EOI
      if (marker >= 0xd0 && marker <= 0xd8) continue;
      if (offset + 2 > bytes.length) break;
      const segLen = (bytes[offset] << 8) | bytes[offset + 1];
      if (segLen < 2) break;
      const segStart = offset + 2;
      if (marker === 0xe1 && segStart + 6 <= bytes.length) {
        const sig = readAscii(bytes, segStart, 6);
        if (sig === 'Exif') {
          result = parseTiffExif(bytes, segStart + 6);
          for (const f of result.detectedFields) fields.add(f);
        } else if (readAscii(bytes, segStart, 28).includes('adobe.com/xap')) {
          fields.add('XMP Meta Veri');
        }
      }
      offset += segLen;
    }
    if (result) {
      result.detectedFields = Array.from(fields);
      return result;
    }
    if (fields.size > 0) {
      return { hasExif: true, hasGps: false, detectedFields: Array.from(fields) };
    }
    return empty;
  }

  // PNG signature: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    let offset = 8;
    const pngKeys: string[] = [];
    let hasExif = false;
    let hasGps = false;
    while (offset + 8 <= bytes.length) {
      const len = readU32(bytes, offset, false);
      const chunkType = readAscii(bytes, offset + 4, 4);
      const dataStart = offset + 8;
      if (chunkType === 'IDAT' || chunkType === 'IEND') break;
      if (chunkType === 'eXIf') {
        const parsed = parseTiffExif(bytes, dataStart);
        hasExif = true;
        if (parsed.hasGps) hasGps = true;
        for (const f of parsed.detectedFields) pngKeys.push(f);
      } else if (chunkType === 'tEXt' || chunkType === 'iTXt' || chunkType === 'zTXt') {
        const key = readAscii(bytes, dataStart, Math.min(len, 40));
        if (key) pngKeys.push(`PNG:${key}`);
      }
      offset = dataStart + len + 4;
    }
    if (hasExif || pngKeys.length > 0) {
      return {
        hasExif: true,
        hasGps,
        pngTextKeys: pngKeys,
        detectedFields: Array.from(new Set(pngKeys))
      };
    }
  }

  return empty;
}

export function inspectImageMetadataFromDataUrl(dataUrl: string): SourceImageMetadata {
  try {
    const comma = dataUrl.indexOf(',');
    if (comma < 0) return { hasExif: false, hasGps: false, detectedFields: [] };
    // Decode only the first ~256 KiB of base64 (~350,000 chars) to avoid allocating huge buffers
    const b64Prefix = dataUrl.slice(comma + 1, comma + 1 + Math.ceil((MAX_HEADER_BYTES * 4) / 3));
    const alignedLen = b64Prefix.length - (b64Prefix.length % 4);
    const bin = atob(b64Prefix.slice(0, alignedLen));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return inspectImageMetadataFromBytes(bytes);
  } catch {
    return { hasExif: false, hasGps: false, detectedFields: [] };
  }
}

export async function inspectImageMetadataFromFile(file: File): Promise<SourceImageMetadata> {
  try {
    const slice = file.slice(0, MAX_HEADER_BYTES);
    const buf = await slice.arrayBuffer();
    return inspectImageMetadataFromBytes(new Uint8Array(buf));
  } catch {
    return { hasExif: false, hasGps: false, detectedFields: [] };
  }
}
