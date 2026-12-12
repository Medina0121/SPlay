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

// Lectura por tramos crecientes: la mayoria de portadas (JPEG de
// Spotify ~50-150KB, en base64 dentro de OpusTags) cabe en el primer
// tramo; solo se lee mas si no aparecio. Antes se leian 2MB en
// base64 por cancion visible: eso saturaba el hilo JS.
const HEADER_STAGES = [192 * 1024, 640 * 1024, 1536 * 1024];
const TAIL_BYTES = 768 * 1024;
const MAX_COVER_BYTES = 3 * 1024 * 1024;

// --- base64 <-> bytes sin depender de atob/btoa de Hermes ---
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_REV = new Map([...B64].map((c, i) => [c, i]));

export const base64ToBytes = (b64: string): Uint8Array => {
  const clean = b64.replace(/[^A-Za-z0-9+/=]/g, '');
  // atob nativo (Hermes) decodifica fuera del bucle JS; el respaldo
  // escribe en un Uint8Array preasignado, sin push por byte.
  if (typeof globalThis.atob === 'function') {
    const bin = globalThis.atob(clean);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  const len = Math.floor(clean.length / 4) * 3;
  const out = new Uint8Array(len);
  let o = 0;
  for (let i = 0; i + 3 < clean.length; i += 4) {
    const a = B64_REV.get(clean[i]) ?? 0;
    const b = B64_REV.get(clean[i + 1]) ?? 0;
    const c = clean[i + 2] === '=' ? -1 : (B64_REV.get(clean[i + 2]) ?? 0);
    const d = clean[i + 3] === '=' ? -1 : (B64_REV.get(clean[i + 3]) ?? 0);
    out[o++] = (a << 2) | (b >> 4);
    if (c >= 0) out[o++] = ((b & 15) << 4) | (c >> 2);
    if (d >= 0) out[o++] = ((c & 3) << 6) | d;
  }
  return out.subarray(0, o);
};

export const bytesToBase64 = (bytes: Uint8Array): string => {
  if (typeof globalThis.btoa === 'function') {
    let bin = '';
    const CHUNK = 0x8000;
    for (let i = 0; i < bytes.length; i += CHUNK) {
      bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
    }
    return globalThis.btoa(bin);
  }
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
// Por tramos: expandir de golpe el base64 completo de una portada
// (100k+ caracteres) con spread revienta/tarda en Hermes; era la
// causa de que solo cargaran las portadas chicas.
const ascii = (b: Uint8Array, o: number, len: number): string => {
  let out = '';
  const end = Math.min(b.length, o + len);
  for (let i = o; i < end; i += 8192) {
    out += String.fromCharCode(...b.subarray(i, Math.min(end, i + 8192)));
  }
  return out;
};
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
  // Solo interesan los dos primeros paquetes (identificacion y
  // comentarios con la portada); no se reensambla audio. Los
  // segmentos se guardan como vistas, sin copiar byte por byte.
  const packets: Uint8Array[] = [];
  let chunks: Uint8Array[] = [];
  let chunksLen = 0;
  let o = 0;
  while (o + 27 <= b.length && packets.length < 2) {
    if (ascii(b, o, 4) !== 'OggS') break;
    const segments = b[o + 26];
    if (o + 27 + segments > b.length) break;
    let pos = o + 27 + segments;
    for (let s = 0; s < segments && packets.length < 2; s++) {
      const len = b[o + 27 + s];
      const slice = b.subarray(pos, Math.min(b.length, pos + len));
      chunks.push(slice);
      chunksLen += slice.length;
      pos += len;
      if (len < 255) {
        const packet = new Uint8Array(chunksLen);
        let at = 0;
        for (const c of chunks) { packet.set(c, at); at += c.length; }
        packets.push(packet);
        chunks = [];
        chunksLen = 0;
      }
    }
    o = pos;
  }
  for (const packet of packets) {
    const text = ascii(packet, 0, Math.min(packet.length, 64));
    if (!text.startsWith('OpusTags') && !text.includes('vorbis')) continue;
    let pos = text.startsWith('OpusTags') ? 8 : 7;
    if (pos + 8 > packet.length) continue;
    pos += 4 + u32le(packet, pos);
    if (pos + 4 > packet.length) continue;
    const count = u32le(packet, pos); pos += 4;
    for (let i = 0; i < count && pos + 4 <= packet.length; i++) {
      const len = u32le(packet, pos); pos += 4;
      if (pos + len > packet.length) break;
      const entry = ascii(packet, pos, Math.min(len, 26)).toLowerCase();
      if (entry.startsWith('metadata_block_picture=')) {
        const b64 = ascii(packet, pos + 23, len - 23);
        return parsePictureBlock(base64ToBytes(b64));
      }
      pos += len;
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

// v2: la v1 enveneno negativos (.none) de portadas que fallaron
// por el bug de ascii()/lectura truncada; se ignora esa carpeta.
const coversDir = (): Directory => new Directory(Paths.cache, 'splay-covers-v2');

const memoryCache = new Map<string, string | null>();

type CoverResult = { uri: string | null; conclusive: boolean };
type PendingJob = {
  promise: Promise<string | null>;
  refs: number;
  started: boolean;
  cancelled: boolean;
  resolve: (uri: string | null) => void;
  run: () => Promise<CoverResult>;
};
const pending = new Map<string, PendingJob>();

// Cola acotada con prioridad a lo ultimo pedido (lo visible tras
// scroll rapido) y cancelacion de lo que ya nadie mira.
const MAX_ACTIVE = 3;
let activeJobs = 0;
const queue: PendingJob[] = [];

const pumpQueue = (): void => {
  while (activeJobs < MAX_ACTIVE && queue.length > 0) {
    const job = queue.pop() as PendingJob;
    if (job.cancelled) continue;
    job.started = true;
    activeJobs++;
    job.run()
      .catch((): CoverResult => ({ uri: null, conclusive: false }))
      .then((result) => {
        job.resolve(result.uri);
      })
      .finally(() => {
        activeJobs--;
        pumpQueue();
      });
  }
};

const extractAndCache = async (track: Track, key: string): Promise<CoverResult> => {
  const dir = coversDir();
  if (!dir.exists) dir.create({ intermediates: true });
  const jpg = new File(dir, `${key}.jpg`);
  const png = new File(dir, `${key}.png`);
  const none = new File(dir, `${key}.none`);
  if (jpg.exists) return { uri: jpg.uri, conclusive: true };
  if (png.exists) return { uri: png.uri, conclusive: true };
  if (none.exists) return { uri: null, conclusive: true };

  const info = await getInfoAsync(track.uri).catch(() => null);
  const size = info && info.exists ? info.size : 0;

  // Tramos crecientes: se lee solo el delta y se concatena.
  let head = new Uint8Array(0);
  let cover: CoverData | null = null;
  let reachedEof = false;
  for (const stage of HEADER_STAGES) {
    const target = size > 0 ? Math.min(stage, size) : stage;
    if (target <= head.length) { reachedEof = size > 0 && head.length >= size; break; }
    const delta = await readRange(track.uri, head.length, target - head.length);
    const merged = new Uint8Array(head.length + delta.length);
    merged.set(head); merged.set(delta, head.length);
    head = merged;
    if (delta.length < target - (head.length - delta.length)) reachedEof = true;
    cover = extractCover(head, null);
    if (cover) break;
    if (reachedEof || (size > 0 && head.length >= size)) { reachedEof = true; break; }
  }
  if (!cover && /\.(m4a|mp4)$/i.test(track.fileName) && size > head.length) {
    const tail = await readRange(track.uri, size - Math.min(TAIL_BYTES, size), Math.min(TAIL_BYTES, size));
    cover = extractCover(head, tail);
    reachedEof = true;
  }
  if (!cover) {
    // Negativo en disco SOLO si se leyo todo lo relevante: si la
    // portada pudiera estar mas alla del ultimo tramo, no se
    // envenena; se reintentara en otra sesion.
    if (reachedEof) {
      await writeAsStringAsync(none.uri, 'sin portada').catch(() => undefined);
      return { uri: null, conclusive: true };
    }
    return { uri: null, conclusive: false };
  }
  const target = cover.mime === 'image/png' ? png : jpg;
  await writeAsStringAsync(target.uri, bytesToBase64(cover.bytes), { encoding: 'base64' });
  return { uri: target.uri, conclusive: true };
};

// URI ya resuelta en memoria, para pintar sin parpadeo ni efecto.
export const peekCoverUri = (track: Track): string | null | undefined =>
  memoryCache.get(hashKey(track.id));

// Pide la portada; release() al desmontar cancela el trabajo si
// aun estaba en cola y nadie mas lo espera.
export const requestCover = (
  track: Track,
): { promise: Promise<string | null>; release: () => void } => {
  const key = hashKey(track.id);
  const mem = memoryCache.get(key);
  if (mem !== undefined) return { promise: Promise.resolve(mem), release: () => undefined };
  let job = pending.get(key);
  if (!job) {
    let resolveJob: (uri: string | null) => void = () => undefined;
    const promise = new Promise<string | null>((resolve) => { resolveJob = resolve; });
    job = {
      promise,
      refs: 0,
      started: false,
      cancelled: false,
      resolve: resolveJob,
      run: async () => {
        const result = await extractAndCache(track, key);
        if (result.uri || result.conclusive) memoryCache.set(key, result.uri);
        pending.delete(key);
        return result;
      },
    };
    pending.set(key, job);
    queue.push(job);
    pumpQueue();
  }
  job.refs++;
  let released = false;
  return {
    promise: job.promise,
    release: () => {
      if (released || !job) return;
      released = true;
      job.refs--;
      if (job.refs <= 0 && !job.started && !job.cancelled) {
        job.cancelled = true;
        pending.delete(key);
        job.resolve(null);
      }
    },
  };
};

// URI local de la portada real de la pista, o null si no trae.
export const getCoverUri = (track: Track): Promise<string | null> =>
  requestCover(track).promise;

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
