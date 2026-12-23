import {
  PDFArray,
  PDFContentStream,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFObject,
  PDFRawStream,
  PDFRef,
  PDFString,
  PDFWriter
} from 'pdf-lib';

// PDF Reference 1.7 Standard Padding String (32 bytes)
const PDF_PADDING = new Uint8Array([
  0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41,
  0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08,
  0x2e, 0x2e, 0x00, 0xb6, 0xd0, 0x68, 0x3e, 0x80,
  0x2f, 0x0c, 0xa9, 0xfe, 0x64, 0x53, 0x69, 0x7a
]);

/** Pure-TS RFC 1321 MD5 (returns 16-byte digest) — zero external dependencies. */
export function md5Bytes(input: Uint8Array): Uint8Array {
  const s = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21
  ];
  const K = new Uint32Array(64);
  for (let i = 0; i < 64; i++) {
    K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0;
  }

  const origLen = input.length;
  const paddedLen = (((origLen + 8) >> 6) + 1) << 6;
  const buf = new Uint8Array(paddedLen);
  buf.set(input);
  buf[origLen] = 0x80;

  const bitLenLo = (origLen << 3) >>> 0;
  const bitLenHi = (origLen >>> 29) >>> 0;
  const view = new DataView(buf.buffer);
  view.setUint32(paddedLen - 8, bitLenLo, true);
  view.setUint32(paddedLen - 4, bitLenHi, true);

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;

  const M = new Uint32Array(16);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let j = 0; j < 16; j++) {
      M[j] = view.getUint32(offset + j * 4, true);
    }
    let A = a0;
    let B = b0;
    let C = c0;
    let D = d0;
    for (let i = 0; i < 64; i++) {
      let F: number;
      let g: number;
      if (i < 16) {
        F = (B & C) | (~B & D);
        g = i;
      } else if (i < 32) {
        F = (D & B) | (~D & C);
        g = (5 * i + 1) & 15;
      } else if (i < 48) {
        F = B ^ C ^ D;
        g = (3 * i + 5) & 15;
      } else {
        F = C ^ (B | ~D);
        g = (7 * i) & 15;
      }
      const tmp = D;
      D = C;
      C = B;
      const sum = (A + F + K[i] + M[g]) >>> 0;
      const rot = (sum << s[i]) | (sum >>> (32 - s[i]));
      B = (B + rot) >>> 0;
      A = tmp;
    }
    a0 = (a0 + A) >>> 0;
    b0 = (b0 + B) >>> 0;
    c0 = (c0 + C) >>> 0;
    d0 = (d0 + D) >>> 0;
  }

  const out = new Uint8Array(16);
  const ov = new DataView(out.buffer);
  ov.setUint32(0, a0, true);
  ov.setUint32(4, b0, true);
  ov.setUint32(8, c0, true);
  ov.setUint32(12, d0, true);
  return out;
}

/** Pure-TS RC4 stream cipher. */
export function rc4Crypt(key: Uint8Array, data: Uint8Array): Uint8Array {
  const S = new Uint8Array(256);
  for (let i = 0; i < 256; i++) S[i] = i;
  let j = 0;
  for (let i = 0; i < 256; i++) {
    j = (j + S[i] + key[i % key.length]) & 0xff;
    const t = S[i];
    S[i] = S[j];
    S[j] = t;
  }
  const out = new Uint8Array(data.length);
  let i = 0;
  j = 0;
  for (let k = 0; k < data.length; k++) {
    i = (i + 1) & 0xff;
    j = (j + S[i]) & 0xff;
    const t = S[i];
    S[i] = S[j];
    S[j] = t;
    out[k] = data[k] ^ S[(S[i] + S[j]) & 0xff];
  }
  return out;
}

function concatBytes(...arrays: Uint8Array[]): Uint8Array {
  const total = arrays.reduce((s, a) => s + a.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.length;
  }
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0').toUpperCase();
  }
  return hex;
}

function padPassword(password: string): Uint8Array {
  const raw = new TextEncoder().encode(password);
  const out = new Uint8Array(32);
  const len = Math.min(32, raw.length);
  out.set(raw.subarray(0, len), 0);
  if (len < 32) {
    out.set(PDF_PADDING.subarray(0, 32 - len), len);
  }
  return out;
}

function randomFileId(): Uint8Array {
  const id = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(id);
  } else {
    for (let i = 0; i < 16; i++) id[i] = Math.floor(Math.random() * 256);
  }
  return id;
}

function computeOwnerValue(ownerPassword: string, userPassword: string): Uint8Array {
  const ownerPad = padPassword(ownerPassword || userPassword);
  let hash = md5Bytes(ownerPad);
  for (let i = 0; i < 50; i++) hash = md5Bytes(hash);
  const key = hash.subarray(0, 16);
  let enc = padPassword(userPassword);
  for (let i = 0; i < 20; i++) {
    const iterKey = new Uint8Array(16);
    for (let j = 0; j < 16; j++) iterKey[j] = key[j] ^ i;
    enc = rc4Crypt(iterKey, enc);
  }
  return enc;
}

function computeFileEncryptionKey(
  userPassword: string,
  ownerValue: Uint8Array,
  permissions: number,
  fileId: Uint8Array
): Uint8Array {
  const permBytes = new Uint8Array(4);
  new DataView(permBytes.buffer).setInt32(0, permissions, true);
  let hash = md5Bytes(concatBytes(padPassword(userPassword), ownerValue, permBytes, fileId));
  for (let i = 0; i < 50; i++) {
    hash = md5Bytes(hash.subarray(0, 16));
  }
  return hash.subarray(0, 16);
}

function computeUserValue(encKey: Uint8Array, fileId: Uint8Array): Uint8Array {
  let enc = md5Bytes(concatBytes(PDF_PADDING, fileId));
  for (let i = 0; i < 20; i++) {
    const iterKey = new Uint8Array(16);
    for (let j = 0; j < 16; j++) iterKey[j] = encKey[j] ^ i;
    enc = rc4Crypt(iterKey, enc);
  }
  const out = new Uint8Array(32);
  out.set(enc, 0);
  // Remaining 16 bytes are arbitrary padding per PDF Algorithm 3.5
  out.set(PDF_PADDING.subarray(0, 16), 16);
  return out;
}

function deriveObjectKey(encKey: Uint8Array, objectNumber: number, generationNumber: number): Uint8Array {
  const extra = new Uint8Array(5);
  extra[0] = objectNumber & 0xff;
  extra[1] = (objectNumber >> 8) & 0xff;
  extra[2] = (objectNumber >> 16) & 0xff;
  extra[3] = generationNumber & 0xff;
  extra[4] = (generationNumber >> 8) & 0xff;
  const digest = md5Bytes(concatBytes(encKey, extra));
  return digest.subarray(0, Math.min(16, encKey.length + 5));
}

function encryptObjectTree(obj: PDFObject, objKey: Uint8Array): PDFObject {
  if (obj instanceof PDFHexString) {
    const raw = obj.asBytes();
    return PDFHexString.of(bytesToHex(rc4Crypt(objKey, raw)));
  }
  if (obj instanceof PDFString) {
    const raw = obj.asBytes();
    return PDFHexString.of(bytesToHex(rc4Crypt(objKey, raw)));
  }
  if (obj instanceof PDFArray) {
    for (let i = 0; i < obj.size(); i++) {
      const item = obj.get(i);
      if (!(item instanceof PDFRef)) {
        const replaced = encryptObjectTree(item, objKey);
        if (replaced !== item) obj.set(i, replaced);
      }
    }
    return obj;
  }
  if (obj instanceof PDFDict) {
    for (const [k, v] of obj.entries()) {
      if (!(v instanceof PDFRef)) {
        const replaced = encryptObjectTree(v, objKey);
        if (replaced !== v) obj.set(k, replaced);
      }
    }
    return obj;
  }
  if (obj instanceof PDFRawStream) {
    encryptObjectTree(obj.dict, objKey);
    const encData = rc4Crypt(objKey, obj.contents);
    obj.dict.set(PDFName.of('Length'), PDFNumber.of(encData.length));
    return PDFRawStream.of(obj.dict, encData);
  }
  if (obj instanceof PDFContentStream) {
    encryptObjectTree(obj.dict, objKey);
    const encData = rc4Crypt(objKey, obj.getContents());
    obj.dict.set(PDFName.of('Length'), PDFNumber.of(encData.length));
    return PDFRawStream.of(obj.dict, encData);
  }
  return obj;
}

/**
 * Encrypts a pdf-lib PDFDocument with standard PDF RC4-128 (V=2, R=3) password protection
 * completely offline in pure TypeScript. Flushes all embedded assets first and serializes
 * with `PDFWriter` (non-ObjStm classic XRef) so Adobe, Chrome, and pdfjs-dist open it cleanly.
 */
export async function saveEncryptedPdfBytes(
  pdfDoc: PDFDocument,
  userPassword: string,
  ownerPassword?: string
): Promise<Uint8Array> {
  // Flush embedded JPEG images, fonts, and page content streams into context.indirectObjects
  await pdfDoc.flush();

  const ctx = pdfDoc.context;
  const fileId = randomFileId();
  // Permissions: allow printing & high-res printing + copying; standard -4 (0xFFFFFFFC)
  const permissions = -4;
  const ownerVal = computeOwnerValue(ownerPassword || `${userPassword}#docfix-owner`, userPassword);
  const encKey = computeFileEncryptionKey(userPassword, ownerVal, permissions, fileId);
  const userVal = computeUserValue(encKey, fileId);

  // Encrypt every existing indirect object BEFORE registering /Encrypt dictionary
  const entries = ctx.enumerateIndirectObjects();
  for (const [ref, obj] of entries) {
    const objKey = deriveObjectKey(encKey, ref.objectNumber, ref.generationNumber);
    const updated = encryptObjectTree(obj, objKey);
    if (updated !== obj) {
      ctx.assign(ref, updated);
    }
  }

  // Register unencrypted /Encrypt dictionary and /ID array in trailer
  const encryptDict = ctx.obj({
    Filter: PDFName.of('Standard'),
    V: PDFNumber.of(2),
    R: PDFNumber.of(3),
    Length: PDFNumber.of(128),
    P: PDFNumber.of(permissions),
    O: PDFHexString.of(bytesToHex(ownerVal)),
    U: PDFHexString.of(bytesToHex(userVal))
  });
  const encryptRef = ctx.register(encryptDict);
  const idHex = PDFHexString.of(bytesToHex(fileId));
  ctx.trailerInfo.ID = ctx.obj([idHex, idHex]);
  ctx.trailerInfo.Encrypt = encryptRef;

  // Serialize directly via classic PDFWriter (no ObjStm, no extra unencrypted mutations)
  return PDFWriter.forContext(ctx, 50).serializeToBuffer();
}
