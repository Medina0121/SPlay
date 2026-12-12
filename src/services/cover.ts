// Portada real embebida en el audio (la que spo incrusta desde
// Spotify con mutagen: .opus Vorbis METADATA_BLOCK_PICTURE, .mp3
// ID3 APIC, .m4a covr, .flac bloque PICTURE).
//
// Se lee solo la cabecera con lectura por rango base64 de
// expo-file-system/legacy (position+length, también vía SAF), nunca
// el audio entero. La imagen se cachea en la carpeta caché de la
// app con clave estable por pista; hay cola acotada para no extraer
// las 324 de golpe al escanear: cada Cover visible pide la suya.

import { Directory, File, Paths } from 'expo-file-system';
import { readAsStringAsync, writeAsStringAsync, getInfoAsync } from 'expo-file-system/legacy';
import type { Track } from '../types';

const HEADER_BYTES = 2 * 1024 * 1024;
const TAIL_BYTES = 2 * 1024 * 1024;
const MAX_COVER_BYTES = 3 * 1024 * 1024;

// --- base64 <-> bytes sin depender de atob/btoa de Hermes ---
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_REV = new Map([...B64].map((c, i) => [c, i]));

export const base64ToBytes = (b64: string): Uint8Array => {
  const clean = b64.replace(/[^A-Za-z0-9+/=]/g, '');
  const out: number[] = [];
  for (let i = 0; i < clean.length; i += 4) {
    const a = B64_REV.get(clean[i]) ?? 0;
    const b = B64_REV.get(clean[i + 1]) ?? 0;
    const c = clean[i + 2] === '=' ? -1 : (B64_REV.get(clean[i + 2]) ?? 0);
    const d = clean[i + 3] === '=' ? -1 : (B64_REV.get(clean[i + 3]) ?? 0);
    out.push((a << 2) | (b >> 4));
    if (c >= 0) out.push(((b & 15) << 4) | (c >> 2));
    if (d >= 0) out.push(((c & 3) << 6) | d);
  }
  return Uint8Array.from(out);
};

export const bytesToBase64 = (bytes: Uint8Array): string => {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : -1;
    const c = i + 2 < bytes.length ? bytes[i + 2] : -1;
    out += B64[a >> 2] + B64[((a & 3) << 4) | (b >= 0 ? b >> 4 : 0)];
    out += b >= 0 ? B64[((b & 15) << 2) | (c >= 0 ? c >> 6 : 0)] : '=';
    out += c >= 0 ? B64[c & 63] : '=';
  }
  return out;
};

const u32be = (b: Uint8Array, o: number): number =>
  ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
const u32le = (b: Uint8Array, o: number): number =>
  (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const ascii = (b: Uint8Array, o: number, len: number): string =>
  String.fromCharCode(...b.subarray(o, o + len));
const findAscii = (b: Uint8Array, needle: string, from = 0): number => {
  outer: for (let i = from; i + needle.length <= b.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (b[i + j] !== needle.charCodeAt(j)) continue outer;
    }
    return i;
  }
  return -1;
};

type CoverData = { bytes: Uint8Array; mime: string };

const mimeOf = (bytes: Uint8Array): string | null => {
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg';
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return 'image/png';
  return null;
};

// Bloque PICTURE de FLAC (también es lo que va en base64 dentro de
// METADATA_BLOCK_PICTURE en Vorbis/Opus).
const parsePictureBlock = (b: Uint8Array): CoverData | null => {
  try {
    let o = 4; // tipo de imagen
    const mimeLen = u32be(b, o); o += 4;
    const mime = ascii(b, o, mimeLen); o += mimeLen;
    const descLen = u32be(b, o); o += 4 + descLen;
    o += 16; // ancho, alto, profundidad, colores
    const dataLen = u32be(b, o); o += 4;
    if (dataLen <= 0 || dataLen > MAX_COVER_BYTES || o + dataLen > b.length) return null;
    const bytes = b.subarray(o, o + dataLen);
    return { bytes, mime: mimeOf(bytes) ?? mime };
  } catch {
    return null;
  }
};

// Ogg (Opus/Vorbis): reensambla paquetes de las primeras páginas y
// busca METADATA_BLOCK_PICTURE en el paquete de comentarios.
const parseOgg = (b: Uint8Array): CoverData | null => {
  const packets: Uint8Array[] = [];
  let current: number[] = [];
  let o = 0;
  while (o + 27 <= b.length && packets.length < 4) {
    if (ascii(b, o, 4) !== 'OggS') break;
    const segments = b[o + 26];
    if (o + 27 + segments > b.length) break;
    let p = o + 27 + segments;
    for (let s = 0; s < segments; s++) {
      const len = b[o + 27 + s];
      for (let i = 0; i < len && p + i < b.length; i++) current.push(b[p + i]);
      p += len;
      if (len < 255) {
        packets.push(Uint8Array.from(current));
        current = [];
      }
    }
    o = p;
  }
  for (const packet of packets) {
    const text = ascii(packet, 0, Math.min(packet.length, 64));
    if (!text.startsWith('OpusTags') && !text.includes('vorbis')) continue;
    // Comentarios Vorbis: vendor + conteo + entradas len+texto.
    let p = text.startsWith('OpusTags') ? 8 : 7;
    if (p + 8 > packet.length) continue;
    p += 4 + u32le(packet, p);
    if (p + 4 > packet.length) continue;
    const count = u32le(packet, p); p += 4;
    for (let i = 0; i < count && p + 4 <= packet.length; i++) {
      const len = u32le(packet, p); p += 4;
      if (p + len > packet.length) break;
      const entry = ascii(packet, p, Math.min(len, 26)).toLowerCase();
      if (entry.startsWith('metadata_block_picture=')) {
        const b64 = ascii(packet, p + 23, len - 23);
        return parsePictureBlock(base64ToBytes(b64));
      }
      p += len;
    }
  }
  return null;
};

// MP3: ID3v2, frame APIC.
const parseId3 = (b: Uint8Array): CoverData | null => {
  if (ascii(b, 0, 3) !== 'ID3') return null;
  const major = b[3];
  const tagSize =
    ((b[6] & 0x7f) << 21) | ((b[7] & 0x7f) << 14) | ((b[8] & 0x7f) << 7) | (b[9] & 0x7f);
  let o = 10;
  const end = Math.min(b.length, 10 + tagSize);
  while (o + 10 <= end) {
    const id = ascii(b, o, 4);
    if (!/^[A-Z0-9]{4}$/.test(id)) break;
    const size = major >= 4
      ? ((b[o + 4] & 0x7f) << 21) | ((b[o + 5] & 0x7f) << 14) | ((b[o + 6] & 0x7f) << 7) | (b[o + 7] & 0x7f)
      : u32be(b, o + 4);
    const start = o + 10;
    if (id === 'APIC' && size > 0 && start + size <= b.length) {
      const encoding = b[start];
      let p = start + 1;
      while (p < start + size && b[p] !== 0) p++;
      const mime = ascii(b, start + 1, p - start - 1);
      p += 2; // nulo del mime + tipo de imagen
      if (encoding === 1 || encoding === 2) {
        while (p + 1 < start + size && !(b[p] === 0 && b[p + 1] === 0)) p += 2;
        p += 2;
      } else {
        while (p < start + size && b[p] !== 0) p++;
        p += 1;
      }
      const bytes = b.subarray(p, start + size);
      if (bytes.length > 0 && bytes.length <= MAX_COVER_BYTES) {
        return { bytes, mime: mimeOf(bytes) ?? mime };
      }
    }
    o = start + size;
  }
  return null;
};

// M4A: átomo covr > data (moov puede ir al final: se busca también
// en la cola del archivo).
const parseCovr = (b: Uint8Array): CoverData | null => {
  let from = 0;
  for (;;) {
    const at = findAscii(b, 'covr', from);
    if (at < 4) return null;
    const covrSize = u32be(b, at - 4);
    const dataAt = findAscii(b, 'data', at + 4);
    if (dataAt > 0 && dataAt < at + covrSize) {
      const dataSize = u32be(b, dataAt - 4);
      const start = dataAt + 4 + 8; // tipo + locale
      const len = dataSize - 16;
      if (len > 0 && len <= MAX_COVER_BYTES && start + len <= b.length) {
        const bytes = b.subarray(start, start + len);
        const mime = mimeOf(bytes);
        if (mime) return { bytes, mime };
      }
    }
    from = at + 4;
  }
};

// FLAC nativo: bloques de metadatos, tipo 6 = PICTURE.
const parseFlac = (b: Uint8Array): CoverData | null => {
  if (ascii(b, 0, 4) !== 'fLaC') return null;
  let o = 4;
  while (o + 4 <= b.length) {
    const last = (b[o] & 0x80) !== 0;
    const type = b[o] & 0x7f;
    const len = (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3];
    if (type === 6) return parsePictureBlock(b.subarray(o + 4, o + 4 + len));
    o += 4 + len;
    if (last) break;
  }
  return null;
};

const extractCover = (head: Uint8Array, tail: Uint8Array | null): CoverData | null =>
  parseOgg(head) ?? parseId3(head) ?? parseFlac(head) ?? parseCovr(head) ??
  (tail ? parseCovr(tail) : null);

const readRange = async (uri: string, position: number, length: number): Promise<Uint8Array> => {
  const b64 = await readAsStringAsync(uri, { encoding: 'base64', position, length });
  return base64ToBytes(b64);
};

const hashKey = (s: string): string => {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < s.length; i++) {
    h1 = Math.imul(h1 ^ s.charCodeAt(i), 0x01000193) >>> 0;
    h2 = Math.imul(h2 + s.charCodeAt(i), 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16)}${h2.toString(16)}`;
};

const coversDir = (): Directory => new Directory(Paths.cache, 'splay-covers');

const memoryCache = new Map<string, string | null>();
const pending = new Map<string, Promise<string | null>>();

// Cola acotada: máximo 2 extracciones a la vez.
let activeJobs = 0;
const waiters: (() => void)[] = [];
const withSlot = async <T>(job: () => Promise<T>): Promise<T> => {
  if (activeJobs >= 2) await new Promise<void>((resolve) => waiters.push(resolve));
  activeJobs++;
  try {
    return await job();
  } finally {
    activeJobs--;
    waiters.shift()?.();
  }
};

const extractAndCache = async (track: Track, key: string): Promise<string | null> => {
  const dir = coversDir();
  if (!dir.exists) dir.create({ intermediates: true });
  const jpg = new File(dir, `${key}.jpg`);
  const png = new File(dir, `${key}.png`);
  const none = new File(dir, `${key}.none`);
  if (jpg.exists) return jpg.uri;
  if (png.exists) return png.uri;
  if (none.exists) return null;

  const head = await readRange(track.uri, 0, HEADER_BYTES);
  let cover = extractCover(head, null);
  if (!cover && /\.(m4a|mp4)$/i.test(track.fileName)) {
    const info = await getInfoAsync(track.uri).catch(() => null);
    const size = info && info.exists ? info.size : 0;
    if (size > HEADER_BYTES) {
      const tail = await readRange(track.uri, size - TAIL_BYTES, TAIL_BYTES);
      cover = extractCover(head, tail);
    }
  }
  if (!cover) {
    await writeAsStringAsync(none.uri, 'sin portada').catch(() => undefined);
    return null;
  }
  const target = cover.mime === 'image/png' ? png : jpg;
  await writeAsStringAsync(target.uri, bytesToBase64(cover.bytes), { encoding: 'base64' });
  return target.uri;
};

// URI local de la portada real de la pista, o null si no trae.
// Cacheada en memoria y disco; negativo también se recuerda.
export const getCoverUri = (track: Track): Promise<string | null> => {
  const key = hashKey(track.id);
  const mem = memoryCache.get(key);
  if (mem !== undefined) return Promise.resolve(mem);
  const running = pending.get(key);
  if (running) return running;
  const job = withSlot(() => extractAndCache(track, key))
    .catch(() => null)
    .then((uri) => {
      memoryCache.set(key, uri);
      pending.delete(key);
      return uri;
    });
  pending.set(key, job);
  return job;
};

// Paleta para el fondo del reproductor. Sin decodificador de
// píxeles en JS dentro de Expo Go, el tono se deriva de forma
// determinista de los bytes de la portada real (muestreo de bytes,
// no de píxeles): cada portada da su propio degradado estable.
export const coverPalette = async (
  track: Track,
): Promise<readonly [string, string, string]> => {
  const uri = await getCoverUri(track).catch(() => null);
  let seed = 0;
  if (uri) {
    const sample = await readRange(uri, 0, 8192).catch(() => new Uint8Array());
    for (let i = 0; i < sample.length; i += 97) {
      seed = (Math.imul(seed ^ sample[i], 0x01000193) + i) >>> 0;
    }
  } else {
    seed = [...`${track.artist}${track.title}`].reduce(
      (acc, ch) => (Math.imul(acc ^ ch.charCodeAt(0), 0x01000193)) >>> 0,
      0x811c9dc5,
    );
  }
  const hue = seed % 360;
  const hue2 = (hue + 40 + (seed >> 8) % 60) % 360;
  return [
    `hsl(${hue}, 72%, 26%)`,
    `hsl(${hue2}, 78%, 16%)`,
    '#0A0A12',
  ] as const;
};
