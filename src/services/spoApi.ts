// Cliente de spo-server (verificado en spo-motor-fase0/server):
//   POST /api/jobs {url}        -> 201 {id,status:'queued',position}
//                                  400 URL no Spotify / tipo no aceptado
//                                  429 límite 10 jobs/hora/IP (Retry-After)
//   GET  /api/jobs              -> lista (sirve de chequeo de salud)
//   GET  /api/jobs/:id          -> detalle tracks[] + summary + collection
//   GET  /api/jobs/:id/events   -> SSE line/track/tracks/collection/
//                                  status/done, con replay
//   GET  /api/jobs/:id/files/:name -> audio/.lrc (409 si no terminó;
//                                  :name puede traer subcarpeta %2F)
// Los jobs escriben en server/data/jobs/<id> (playlist/álbum en
// subcarpeta con su nombre), NO en la carpeta de música: al terminar,
// la app importa los archivos al destino elegido (colección SAF,
// carpeta nueva con el nombre original, o Descargas) sin sobrescribir.

import { Directory, File, Paths } from 'expo-file-system';
import {
  StorageAccessFramework,
  deleteAsync,
  getInfoAsync,
  moveAsync,
  readAsStringAsync,
  writeAsStringAsync,
} from 'expo-file-system/legacy';
import type { JobCollection, JobDetail, JobTrack } from '../types';
import { downloadsDirectory } from './library';

export class SpoApiError extends Error {
  status: number;
  retryAfter: string | null;

  constructor(message: string, status: number, retryAfter: string | null = null) {
    super(message);
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

const TIMEOUT_MS = 8000;

export const ACCESS_CODE_HEADER = 'x-spo-access-code';
const authHeaders = (accessCode?: string): Record<string, string> =>
  accessCode?.trim() ? { [ACCESS_CODE_HEADER]: accessCode.trim() } : {};

const fetchJson = async (url: string, init?: RequestInit, accessCode?: string): Promise<unknown> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { ...init, headers: { ...authHeaders(accessCode), ...(init?.headers as Record<string,string> | undefined) }, signal: controller.signal });
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    if (!res.ok) {
      throw new SpoApiError(
        body?.error ?? `El servidor respondió ${res.status}.`,
        res.status,
        res.headers.get('Retry-After'),
      );
    }
    return body;
  } catch (err) {
    if (err instanceof SpoApiError) throw err;
    throw new SpoApiError(
      'No se pudo conectar con el servicio de descargas. Revisa tu conexión y el código de acceso en Ajustes.',
      0,
    );
  } finally {
    clearTimeout(timer);
  }
};

export const checkServer = async (baseUrl: string, accessCode?: string): Promise<boolean> => {
  try {
    await fetchJson(`${baseUrl}/api/jobs`, undefined, accessCode);
    return true;
  } catch {
    return false;
  }
};

export type CreatedJob = { id: string; status: string; position: number };

export const createJob = async (baseUrl: string, url: string, accessCode?: string): Promise<CreatedJob> => {
  const body = (await fetchJson(`${baseUrl}/api/jobs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
  }, accessCode)) as CreatedJob;
  return body;
};

export const getJob = async (baseUrl: string, id: string, accessCode?: string): Promise<JobDetail> =>
  (await fetchJson(`${baseUrl}/api/jobs/${id}`, undefined, accessCode)) as JobDetail;

// Tipo de link de Spotify pegado, para decidir la UI de destino:
// track suelto elige colección; playlist/álbum va a carpeta con su
// nombre original. Acepta intl-xx y URI spotify:tipo:id.
export type SpotifyKind = 'track' | 'playlist' | 'album';

export const parseSpotifyKind = (input: string): SpotifyKind | null => {
  const text = input.trim();
  const uri = /^spotify:(track|playlist|album):[A-Za-z0-9]+$/i.exec(text);
  if (uri) return uri[1].toLowerCase() as SpotifyKind;
  const match =
    /open\.spotify\.com\/(?:intl-[a-z]{2}(?:-[a-z]{2})?\/)?(track|playlist|album)\/[A-Za-z0-9]+/i.exec(
      text,
    );
  return match ? (match[1].toLowerCase() as SpotifyKind) : null;
};

// decodeURIComponent que nunca truena: nombres con % suelto (p. ej.
// "100%.opus" de la biblioteca real) se quedan tal cual.
export const safeDecode = (value: string): string => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

export type JobEvent =
  | { type: 'line'; text: string }
  | { type: 'track'; track: JobTrack }
  | { type: 'tracks'; tracks: JobTrack[] }
  | { type: 'collection'; collection: JobCollection }
  | { type: 'status'; status: string }
  | { type: 'done'; status: string }
  | { type: 'error'; message: string };

// SSE con XMLHttpRequest (fetch en RN no expone stream de forma
// fiable). Si la conexión en vivo falla, el llamador cae a polling.
export const subscribeJobEvents = (
  baseUrl: string,
  id: string,
  onEvent: (event: JobEvent) => void,
  onFailure: () => void,
  accessCode?: string,
): (() => void) => {
  const xhr = new XMLHttpRequest();
  let seen = 0;
  let buffer = '';
  let closed = false;
  let failed = false;
  const failOnce = (): void => {
    if (!closed && !failed) { failed = true; onFailure(); }
  };

  const parseChunk = (chunk: string): void => {
    buffer += chunk;
    let sep = buffer.indexOf('\n\n');
    while (sep >= 0) {
      const block = buffer.slice(0, sep);
      buffer = buffer.slice(sep + 2);
      sep = buffer.indexOf('\n\n');
      let eventType = 'message';
      let data = '';
      for (const line of block.split('\n')) {
        if (line.startsWith('event:')) eventType = line.slice(6).trim();
        else if (line.startsWith('data:')) data += line.slice(5).trim();
        // ':' = heartbeat, se ignora.
      }
      if (!data) continue;
      try {
        const parsed = JSON.parse(data) as Record<string, unknown>;
        if (eventType === 'line') {
          const text =
            typeof parsed === 'string'
              ? parsed
              : typeof parsed.text === 'string'
                ? parsed.text
                : typeof parsed.msg === 'string'
                  ? parsed.msg
                  : '';
          if (text) onEvent({ type: 'line', text });
        } else if (eventType === 'track') {
          const track = (parsed.track ?? parsed) as JobTrack;
          if (track?.title) onEvent({ type: 'track', track });
        } else if (eventType === 'tracks') {
          const tracks = parsed.tracks as JobTrack[] | undefined;
          if (Array.isArray(tracks)) onEvent({ type: 'tracks', tracks });
        } else if (eventType === 'collection') {
          const collection = parsed.collection as JobCollection | undefined;
          if (collection?.name) onEvent({ type: 'collection', collection });
        } else if (eventType === 'status') {
          onEvent({ type: 'status', status: String(parsed.status ?? '') });
        } else if (eventType === 'done') {
          onEvent({ type: 'done', status: String(parsed.status ?? 'done') });
        } else if (eventType === 'error') {
          onEvent({ type: 'error', message: String(parsed.error ?? 'Error del job.') });
        }
      } catch {
        // Bloque incompleto o no-JSON: se ignora, el polling cubre.
      }
    }
  };

  xhr.open('GET', `${baseUrl}/api/jobs/${id}/events`);
  xhr.setRequestHeader('Accept', 'text/event-stream');
  if (accessCode?.trim()) xhr.setRequestHeader(ACCESS_CODE_HEADER, accessCode.trim());
  xhr.onreadystatechange = () => {
    if (closed) return;
    if (xhr.readyState === 3 || xhr.readyState === 4) {
      const text = xhr.responseText ?? '';
      if (text.length > seen) {
        parseChunk(text.slice(seen));
        seen = text.length;
      }
    }
    // Cierre del stream (con o sin error): polling de respaldo.
    if (xhr.readyState === 4) failOnce();
  };
  xhr.onerror = () => failOnce();
  xhr.ontimeout = () => failOnce();
  xhr.send();

  return () => {
    closed = true;
    xhr.abort();
  };
};

// ── Destino de importación ──────────────────────────────────────────
// La pantalla lo resuelve desde el contexto (collections + settings,
// sin tocar el estado): track suelto -> colección elegida o
// Descargas; playlist/álbum -> subcarpeta con el nombre original
// dentro de la carpeta de música SAF, o Descargas si no hay SAF.
export type ImportDestination =
  | { kind: 'descargas'; label: string }
  | { kind: 'saf'; label: string; dirUri: string }
  | { kind: 'saf-collection'; label: string; musicDirUri: string };

export type ImportResult = {
  imported: number;
  // Ya existía un archivo con ese nombre: no se sobrescribe nada.
  skipped: number;
  failed: number;
  destinationLabel: string;
};

// URI SAF de la carpeta que contiene una pista de la biblioteca:
// content://…/document/primary%3AMusic%2FSpotify%2FBanda%2Fx.opus
// -> …/document/primary%3AMusic%2FSpotify%2FBanda (documento carpeta,
// válido para createFileAsync/readDirectoryAsync con el permiso ya
// concedido sobre el árbol). Null si la URI no tiene esa forma.
export const safParentDirUri = (trackUri: string): string | null => {
  if (!trackUri.startsWith('content://')) return null;
  const marker = '/document/';
  const at = trackUri.indexOf(marker);
  if (at < 0) return null;
  const docId = trackUri.slice(at + marker.length);
  const lastSep = docId.lastIndexOf('%2F');
  if (lastSep <= 0) return null;
  return `${trackUri.slice(0, at + marker.length)}${docId.slice(0, lastSep)}`;
};

// Nombre visible desde una URI SAF (último segmento, decodificado
// sin tronar con % sueltos).
const nameFromSafUri = (uri: string): string => {
  const decoded = safeDecode(uri);
  const tail = decoded.split('/').filter(Boolean).pop() ?? decoded;
  return tail.includes(':') ? (tail.split(':').pop() ?? tail) : tail;
};

// SAF createFileAsync con mime "correcto" puede renombrar al crear
// (audio/ogg -> "x.opus.ogg", text/plain -> "x.lrc.txt") y romper el
// par audio/.lrc que busca la biblioteca. Octet-stream conserva el
// nombre exacto; los reproductores usan la extensión.

// Topes de importación: un audio real de spo pesa unos MB; algo de
// cientos de MB o 0 bytes es error del servidor, no una canción.
const MAX_AUDIO_BYTES = 250 * 1024 * 1024;
const MAX_LRC_BYTES = 2 * 1024 * 1024;
const DOWNLOAD_TIMEOUT_MS = 120_000;

type ResolvedTarget =
  | { type: 'local'; dir: Directory; label: string }
  | { type: 'saf'; dirUri: string; label: string };

const resolveTarget = async (
  job: JobDetail,
  destination: ImportDestination,
): Promise<ResolvedTarget> => {
  if (destination.kind === 'saf') {
    return { type: 'saf', dirUri: destination.dirUri, label: destination.label };
  }
  if (destination.kind === 'saf-collection') {
    const folder = job.collection?.folder?.trim();
    if (folder) {
      // Reusar la subcarpeta si ya existe (misma playlist otra vez),
      // crearla con el nombre original saneado si no.
      const entries = await StorageAccessFramework.readDirectoryAsync(
        destination.musicDirUri,
      );
      const existing = entries.find(
        (uri) => nameFromSafUri(uri).toLowerCase() === folder.toLowerCase(),
      );
      const dirUri =
        existing ??
        (await StorageAccessFramework.makeDirectoryAsync(
          destination.musicDirUri,
          folder,
        ));
      return { type: 'saf', dirUri, label: job.collection?.name ?? folder };
    }
    // Sin nombre de colección del servidor: no se inventa carpeta.
  }
  const dir = downloadsDirectory();
  if (!dir.exists) dir.create({ intermediates: true });
  return { type: 'local', dir, label: 'Descargas' };
};

const existingNames = async (target: ResolvedTarget): Promise<Set<string>> => {
  const names = new Set<string>();
  try {
    if (target.type === 'local') {
      for (const entry of target.dir.list()) names.add(entry.name.toLowerCase());
    } else {
      const entries = await StorageAccessFramework.readDirectoryAsync(target.dirUri);
      for (const uri of entries) names.add(nameFromSafUri(uri).toLowerCase());
    }
  } catch {
    // Sin listado no se puede garantizar no-sobrescribir en SAF:
    // createFileAsync en Android crea "nombre (1)" si choca, así que
    // aun así no se pisa el original. En local, moveAsync sin destino
    // existente se verifica abajo con exists.
  }
  return names;
};

// Descarga a temporal en caché con timeout y valida tamaño antes de
// tocar el destino: un archivo a medias nunca entra a la biblioteca.
const downloadToTemp = async (
  url: string,
  fileName: string,
  maxBytes: number,
  accessCode?: string,
): Promise<File> => {
  const tempDir = new Directory(Paths.cache, 'splay-import');
  if (!tempDir.exists) tempDir.create({ intermediates: true });
  const temp = new File(tempDir, `${Date.now()}-${fileName}`);
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    await Promise.race([
      File.downloadFileAsync(url, temp, { idempotent: true, headers: authHeaders(accessCode) }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error('timeout de importación')),
          DOWNLOAD_TIMEOUT_MS,
        );
      }),
    ]);
    const info = await getInfoAsync(temp.uri);
    const size = info.exists ? (info.size ?? 0) : 0;
    if (size <= 0 || size > maxBytes) {
      throw new Error(`tamaño inválido (${size} bytes)`);
    }
    return temp;
  } catch (err) {
    await deleteAsync(temp.uri, { idempotent: true }).catch(() => undefined);
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
  }
};

const placeFile = async (
  temp: File,
  target: ResolvedTarget,
  fileName: string,
): Promise<void> => {
  if (target.type === 'local') {
    const dest = new File(target.dir, fileName);
    if (dest.exists) throw new Error('ya existe');
    await moveAsync({ from: temp.uri, to: dest.uri });
    return;
  }
  // SAF: no hay move desde file:// a content://; se copia en base64.
  // Un opus de spo pesa unos MB: base64 en memoria es aceptable y el
  // tope de tamaño ya se validó antes de leer.
  const base64 = await readAsStringAsync(temp.uri, { encoding: 'base64' });
  const createdUri = await StorageAccessFramework.createFileAsync(
    target.dirUri,
    fileName,
    'application/octet-stream',
  );
  await writeAsStringAsync(createdUri, base64, { encoding: 'base64' });
  await deleteAsync(temp.uri, { idempotent: true }).catch(() => undefined);
};

// Importa los archivos terminados del job al destino elegido (audio
// + .lrc hermano junto a él). Nunca sobrescribe: si el nombre ya
// existe en el destino, la pista se omite y se cuenta en skipped.
export const importJobFiles = async (
  baseUrl: string,
  job: JobDetail,
  destination: ImportDestination = { kind: 'descargas', label: 'Descargas' },
  accessCode?: string,
): Promise<ImportResult> => {
  const target = await resolveTarget(job, destination);
  const existing = await existingNames(target);
  const result: ImportResult = {
    imported: 0,
    skipped: 0,
    failed: 0,
    destinationLabel: target.label,
  };

  for (const track of job.tracks) {
    if (track.status !== 'ok' || !track.file) continue;
    // track.file puede traer subcarpeta de la colección; en el destino
    // el archivo va plano dentro de su carpeta (la elegida o la nueva).
    const relPath = track.file.split('/').filter(Boolean).join('/');
    const fileName = safeDecode(relPath.split('/').pop() ?? relPath);
    if (!fileName || existing.has(fileName.toLowerCase())) {
      result.skipped += 1;
      continue;
    }
    const fileUrl = `${baseUrl}/api/jobs/${job.id}/files/${encodeURIComponent(relPath)}`;
    try {
      const temp = await downloadToTemp(fileUrl, fileName, MAX_AUDIO_BYTES, accessCode);
      await placeFile(temp, target, fileName);
    } catch {
      // Una pista que no baja no debe tumbar la importación entera.
      result.failed += 1;
      continue;
    }
    existing.add(fileName.toLowerCase());
    result.imported += 1;

    if (track.lyrics) {
      const lrcName = fileName.replace(/\.[^.]+$/, '.lrc');
      if (existing.has(lrcName.toLowerCase())) continue;
      const lrcRel = relPath.replace(/\.[^.]+$/, '.lrc');
      try {
        const temp = await downloadToTemp(
          `${baseUrl}/api/jobs/${job.id}/files/${encodeURIComponent(lrcRel)}`,
          lrcName,
          MAX_LRC_BYTES,
          accessCode,
        );
        await placeFile(temp, target, lrcName);
        existing.add(lrcName.toLowerCase());
      } catch {
        // Sin .lrc válido en el servidor: la pista queda sin letra.
      }
    }
  }
  return result;
};
