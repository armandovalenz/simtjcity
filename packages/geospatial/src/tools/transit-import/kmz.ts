// Minimal in-process KMZ reader: finds the .kml entry through the zip central directory and
// inflates it with node:zlib. Supports stored and deflated entries only. No zip64, no encryption,
// no multi-disk archives; those are rejected, not guessed at. Output size is capped before and
// during inflation so a small archive cannot expand into memory.
import { crc32, inflateRawSync } from 'node:zlib';
import { GeoValidationError } from '../../errors.js';

/** Largest accepted input file and largest accepted decompressed KML. */
export const MAX_KML_BYTES = 20 * 1024 * 1024;

const EOCD_SIG = 0x06054b50;
const CEN_SIG = 0x02014b50;
const LOC_SIG = 0x04034b50;
const EOCD_MIN = 22;
const MAX_COMMENT = 0xffff;

const fail = (message: string): never => {
  throw new GeoValidationError(message, '/kmz');
};

/** True when the bytes start with a zip local-file-header signature. */
export const looksLikeZip = (bytes: Uint8Array): boolean =>
  bytes.length >= 4 &&
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0, true) === LOC_SIG;

interface Entry {
  readonly name: string;
  readonly method: number;
  readonly crc: number;
  readonly compressedSize: number;
  readonly size: number;
  readonly localOffset: number;
}

function readEntries(bytes: Uint8Array): Entry[] {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  const lowest = Math.max(0, bytes.length - EOCD_MIN - MAX_COMMENT);
  for (let i = bytes.length - EOCD_MIN; i >= lowest; i -= 1) {
    if (v.getUint32(i, true) === EOCD_SIG) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return fail('not a zip archive: end-of-central-directory record not found');
  const disk = v.getUint16(eocd + 4, true);
  const cdDisk = v.getUint16(eocd + 6, true);
  const total = v.getUint16(eocd + 10, true);
  const cdSize = v.getUint32(eocd + 12, true);
  const cdOffset = v.getUint32(eocd + 16, true);
  if (disk !== 0 || cdDisk !== 0) return fail('multi-disk zip archives are not supported');
  if (total === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    return fail('zip64 archives are not supported');
  }
  if (cdOffset + cdSize > eocd) return fail('corrupt zip: central directory out of range');
  const entries: Entry[] = [];
  let p = cdOffset;
  for (let n = 0; n < total; n += 1) {
    if (p + 46 > bytes.length || v.getUint32(p, true) !== CEN_SIG) {
      return fail('corrupt zip: bad central directory entry');
    }
    const flags = v.getUint16(p + 8, true);
    const nameLen = v.getUint16(p + 28, true);
    const extraLen = v.getUint16(p + 30, true);
    const commentLen = v.getUint16(p + 32, true);
    if (p + 46 + nameLen > bytes.length) return fail('corrupt zip: entry name out of range');
    if ((flags & 1) !== 0) return fail('encrypted zip entries are not supported');
    const compressedSize = v.getUint32(p + 20, true);
    const size = v.getUint32(p + 24, true);
    const localOffset = v.getUint32(p + 42, true);
    if (compressedSize === 0xffffffff || size === 0xffffffff || localOffset === 0xffffffff) {
      return fail('zip64 entries are not supported');
    }
    entries.push({
      name: new TextDecoder('utf-8').decode(bytes.subarray(p + 46, p + 46 + nameLen)),
      method: v.getUint16(p + 10, true),
      crc: v.getUint32(p + 16, true),
      compressedSize,
      size,
      localOffset,
    });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

/** Returns the text of `doc.kml`, or of the only `.kml` entry when there is no `doc.kml`. */
export function extractKmlFromKmz(bytes: Uint8Array, maxBytes = MAX_KML_BYTES): string {
  if (bytes.length > maxBytes)
    fail(`file is ${String(bytes.length)} bytes; limit is ${String(maxBytes)}`);
  const entries = readEntries(bytes);
  const kmls = entries.filter(
    (e) => e.name.toLowerCase().endsWith('.kml') && !e.name.endsWith('/'),
  );
  const entry = kmls.find((e) => e.name === 'doc.kml') ?? (kmls.length === 1 ? kmls[0] : undefined);
  if (!entry)
    return fail(`expected doc.kml or exactly one .kml entry, found ${String(kmls.length)}`);
  if (entry.size > maxBytes)
    fail(`KML entry is ${String(entry.size)} bytes; limit is ${String(maxBytes)}`);
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const lo = entry.localOffset;
  if (lo + 30 > bytes.length || v.getUint32(lo, true) !== LOC_SIG) {
    return fail('corrupt zip: bad local file header');
  }
  const start = lo + 30 + v.getUint16(lo + 26, true) + v.getUint16(lo + 28, true);
  const end = start + entry.compressedSize;
  if (end > bytes.length) return fail('corrupt zip: entry data out of range');
  const raw = bytes.subarray(start, end);
  let data: Uint8Array;
  if (entry.method === 0) data = raw;
  else if (entry.method === 8) {
    try {
      data = inflateRawSync(raw, { maxOutputLength: entry.size + 1 });
    } catch {
      return fail('corrupt zip: KML entry could not be inflated within its declared size');
    }
  } else return fail(`unsupported zip compression method ${String(entry.method)}`);
  if (data.length !== entry.size) return fail('corrupt zip: size mismatch');
  if (crc32(data) !== entry.crc) return fail('corrupt zip: CRC-32 mismatch');
  return new TextDecoder('utf-8', { fatal: true }).decode(data);
}
