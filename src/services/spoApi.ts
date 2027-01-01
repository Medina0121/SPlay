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
// Contrato v2 (servidor nuevo): GET /api/capabilities y
// POST /api/jobs {apiVersion:2, url, operation:{kind,
// clientOperationId, knownTracks:[{songId,audio:boolean,
// lyrics:synced|plain|none}], actions (solo repair),
// options:{lyrics,includePlainLyrics}}} con job.operation/
// collection/tracks enriquecidos (files{audio,lyrics,plainLyrics}
// + alias lyricsFile/plainLyricsFile, lyricsState
// synced|plain|none|unknown, fases queued|metadata|plan|execute|
// done), SSE line/track/tracks/collection/metadata (progreso de
// metadata, no tracks)/operation/plan/status/error/done,
// cancelación y archivos audio/.lrc/.lyrics.txt. Fixture
// compartida: tests/fixtures/splay-contract-v2.json.
// Contrato de salidas: capabilities.youtube.egresses[] y job/
// operation status queued|waiting_window|egress_limited|
// downloading|done|failed, con nextAttemptAt/egressId y
// errorCode YOUTUBE_EGRESS_LIMITED. Esperar no es fallar.
// Servidor viejo sin capabilities = descarga clásica.
// Al terminar, la app importa a la subcarpeta de la playlist con
// staging verificado y respaldo al reemplazar: a la carpeta
// compartida elegida en celular Android, y a la interna en el resto.

import { Directory, File, Paths } from 'expo-file-system';
import { deleteAsync, getInfoAsync } from 'expo-file-system/legacy';
import { Platform } from 'react-native';
import type { JobCollection, JobDetail, JobTrack } from '../types';
import {
  downloadsDirectory,
  internalLibraryDirectory,
  internalPlaylistDirectory,
} from './library';
import { parseLrc } from './lrc';
import {
  buildOperationBody,
  normalizeErrorCode,
  sanitizeEgresses,
  sanitizeRescueSession,
  serverLyricsStateToLocal,
  trackFilesOf,
} from './manifestCore';
import { expoSharedFsOps } from './sharedLibrary';
import {
  sanitizeCatalogAlbum,
  sanitizeCatalogArtist,
  sanitizeCatalogTrack,
  type CatalogAlbum,
  type CatalogArtist,
  type CatalogTrack,
  type SearchType,
} from './searchCore';
import { placeSharedFile, shouldUseSharedFolder } from './sharedLibraryCore';
import type {
  EgressHealth,
  RescueSession,
  KnownTrackPayload,
  OperationKind,
  RepairActionType,
} from './manifestCore';

export type { EgressHealth };

export type { KnownTrackPayload };

export class SpoApiError extends Error {
  status: number;
  retryAfter: string | null;
  errorCode: string | null;

  constructor(
    message: string,
    status: number,
    retryAfter: string | null = null,
    errorCode: string | null = null,
  ) {
    super(message);
    this.status = status;
    this.retryAfter = retryAfter;
    this.errorCode = errorCode;
  }
}

// Traduce un fallo HTTP/red a errorCode estable para la UI y el
// historial. El mensaje técnico del servidor no se muestra. El
// código del servidor viene en MAYÚSCULAS (INVALID_URL,
// PLAYLIST_NOT_FOUND…) y se normaliza: devolverlo tal cual hacía
// que la UI no lo reconociera y pintara «sin conexión» ante un
// 400 con el servidor en verde. 'offline' solo sin respuesta.
export const errorCodeOf = (err: unknown): string => {
  if (err instanceof SpoApiError) {
    if (err.errorCode) return normalizeErrorCode(err.errorCode);
    if (err.status === 401 || err.status === 403) return 'unauthorized';
    if (err.status === 429) return 'rate-limited';
    if (err.status === 400) return 'invalid-url';
    if (err.status === 404) return 'not-found';
    if (err.status === 409) return 'job-state';
    if (err.status === 413) return 'too-large';
    if (err.status >= 500) return 'server-error';
    if (err.status === 0) return 'offline';
    if (err.status > 0) return 'server-error';
  }
  return 'unknown';
};

const TIMEOUT_MS = 8000;
// Capabilities/health y Buscar toleran redes lentas (IPv6 roto que
// cae a IPv4 tras segundos): 20 s antes de declarar tardanza.
const SLOW_TIMEOUT_MS = 20_000;

export const ACCESS_CODE_HEADER = 'x-spo-access-code';
const authHeaders = (accessCode?: string): Record<string, string> =>
  accessCode?.trim() ? { [ACCESS_CODE_HEADER]: accessCode.trim() } : {};

const fetchJson = async (
  url: string,
  init?: RequestInit,
  accessCode?: string,
  timeoutMs: number = TIMEOUT_MS,
): Promise<unknown> => {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  try {
    const res = await fetch(url, { ...init, headers: { ...authHeaders(accessCode), ...(init?.headers as Record<string,string> | undefined) }, signal: controller.signal });
    const body = (await res.json().catch(() => null)) as {
      error?: string;
      errorCode?: string;
    } | null;
    if (!res.ok) {
      throw new SpoApiError(
        body?.error ?? `El servidor respondió ${res.status}.`,
        res.status,
        res.headers.get('Retry-After'),
        body?.errorCode ?? null,
      );
    }
    return body;
  } catch (err) {
    if (err instanceof SpoApiError) throw err;
    if (timedOut) {
      // Tardanza no es falta de conexión: código propio para que la
      // UI nombre la causa real.
      throw new SpoApiError(
        'El servidor de casa tarda en responder. Se reintenta.',
        0,
        null,
        'timeout',
      );
    }
    throw new SpoApiError(
      'No se pudo conectar con el servicio de descargas. Revisa tu conexión y el código de acceso en Ajustes.',
      0,
    );
  } finally {
    clearTimeout(timer);
  }
};

export type ServerCheck = {
  online: boolean;
  status: number | null;
  errorCode: string | null;
};

export const checkServerDetailed = async (
  baseUrl: string,
  accessCode?: string,
): Promise<ServerCheck> => {
  try {
    await fetchJson(`${baseUrl}/api/jobs`, undefined, accessCode, SLOW_TIMEOUT_MS);
    return { online: true, status: 200, errorCode: null };
  } catch (err) {
    return {
      online: false,
      status: err instanceof SpoApiError ? err.status : null,
      errorCode: errorCodeOf(err),
    };
  }
};

export const checkServer = async (baseUrl: string, accessCode?: string): Promise<boolean> =>
  (await checkServerDetailed(baseUrl, accessCode)).online;

export type CreatedJob = {
  id: string;
  // Nuevo: queued|waiting_window|egress_limited|downloading|…
  // Una reparación puede nacer ya esperando ventana: eso no es
  // un fallo, es la cola del servidor trabajando.
  status: string;
  position: number;
  nextAttemptAt?: string | number | null;
  egressId?: string | null;
  errorCode?: string | null;
  apiVersion?: number;
  clientOperationId?: string | null;
  deduplicated?: boolean;
  operation?: {
    kind: string;
    phase: string;
    status?: string | null;
    nextAttemptAt?: string | number | null;
    egressId?: string | null;
    errorCode?: string | null;
  } | null;
};

export const createJob = async (baseUrl: string, url: string, accessCode?: string): Promise<CreatedJob> => {
  const body = (await fetchJson(`${baseUrl}/api/jobs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
  }, accessCode)) as CreatedJob;
  return body;
};

// ── Buscar: catálogo del servidor (Deezer público vía spo) ──────
// La vista previa es una URL temporal de 30 s: se reproduce al
// momento y nunca se guarda. Descargar crea un job de pista suelta
// con la metadata del catálogo (sin la preview).
export type CatalogResults = {
  tracks: CatalogTrack[];
  albums: CatalogAlbum[];
  artists: CatalogArtist[];
};

const parseCatalogResults = (body: unknown): CatalogResults => {
  const results =
    body && typeof body === 'object' && Array.isArray((body as { results?: unknown }).results)
      ? ((body as { results: unknown[] }).results)
      : [];
  return {
    tracks: results.map(sanitizeCatalogTrack).filter((r): r is CatalogTrack => r !== null),
    albums: results.map(sanitizeCatalogAlbum).filter((r): r is CatalogAlbum => r !== null),
    artists: results.map(sanitizeCatalogArtist).filter((r): r is CatalogArtist => r !== null),
  };
};

export const searchCatalog = async (
  baseUrl: string,
  q: string,
  type: SearchType,
  accessCode?: string,
): Promise<CatalogResults> =>
  parseCatalogResults(
    await fetchJson(
      `${baseUrl}/api/search?q=${encodeURIComponent(q)}&type=${type}`,
      undefined,
      accessCode, SLOW_TIMEOUT_MS,
    ),
  );

// «Lo más escuchado» para Buscar sin buscar: chart del catálogo
// vía spo (cacheado en el servidor).
export const getChartTracks = async (
  baseUrl: string,
  accessCode?: string,
): Promise<CatalogTrack[]> =>
  parseCatalogResults(
    await fetchJson(`${baseUrl}/api/search/chart`, undefined, accessCode, SLOW_TIMEOUT_MS),
  ).tracks;

export const getAlbumTracks = async (
  baseUrl: string,
  albumId: number,
  accessCode?: string,
): Promise<CatalogTrack[]> =>
  parseCatalogResults(
    await fetchJson(`${baseUrl}/api/search/album/${albumId}`, undefined, accessCode, SLOW_TIMEOUT_MS),
  ).tracks;

export const getArtistTop = async (
  baseUrl: string,
  artistId: number,
  accessCode?: string,
): Promise<CatalogTrack[]> =>
  parseCatalogResults(
    await fetchJson(`${baseUrl}/api/search/artist/${artistId}/top`, undefined, accessCode, SLOW_TIMEOUT_MS),
  ).tracks;

export const createSearchJob = async (
  baseUrl: string,
  track: CatalogTrack,
  clientOperationId: string,
  accessCode?: string,
): Promise<CreatedJob> =>
  (await fetchJson(`${baseUrl}/api/jobs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      searchTrack: {
        deezerId: track.deezerId,
        title: track.title,
        version: track.version,
        artist: track.artist,
        album: track.album,
        durationSec: track.durationSec,
        isrc: track.isrc,
        coverUrl: track.coverUrl,
        clientOperationId,
      },
    }),
  }, accessCode)) as CreatedJob;

export const getJob = async (baseUrl: string, id: string, accessCode?: string): Promise<JobDetail> =>
  (await fetchJson(`${baseUrl}/api/jobs/${id}`, undefined, accessCode)) as JobDetail;

// ── Contrato v2 (servidor nuevo) con fallback clásico ─────────────
// GET /api/capabilities dice si el servidor admite operaciones
// check/refresh/repair. Servidor viejo (404) = solo descarga
// clásica; la app lo dice y no finge revisión.

export type Capabilities = {
  apiVersion: number;
  operations: OperationKind[];
  cancel: boolean;
  plainLyrics: boolean;
  serverName: string | null;
  youtubePoTokenAvailable: boolean;
  youtubePoTokenProviderVersion: string | null;
  youtubePoTokenPluginVersion: string | null;
  youtubeBotCheckCircuitOpen: boolean | null;
  youtubeBotCheckRetryAfterSec: number | null;
  youtubeBotCheckRetryAt: string | null;
  // Contrato nuevo de salidas, ya saneado (sin IP/host). null =
  // servidor viejo sin youtube.egresses: se conserva la espera
  // local clásica. Arreglo = el servidor encola y espera solo.
  youtubeEgresses: EgressHealth[] | null;
  // Vencimiento estimado de la sesión de rescate (servidor nuevo);
  // null = servidor viejo o sin dato: sin aviso.
  rescueSession: RescueSession | null;
};

export const getCapabilities = async (
  baseUrl: string,
  accessCode?: string,
): Promise<Capabilities | null> => {
  if (!baseUrl) return null;
  try {
    const body = (await fetchJson(
      `${baseUrl}/api/capabilities`,
      undefined,
      accessCode, SLOW_TIMEOUT_MS,
    )) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') return null;
    const ops = Array.isArray(body.operations)
      ? (body.operations.filter(
          (o): o is OperationKind =>
            o === 'download' || o === 'check' || o === 'refresh' || o === 'repair',
        ) as OperationKind[])
      : [];
    const features =
      body.features && typeof body.features === 'object'
        ? (body.features as Record<string, unknown>)
        : {};
    const youtube =
      body.youtube && typeof body.youtube === 'object'
        ? (body.youtube as Record<string, unknown>)
        : {};
    const poToken =
      youtube.poToken && typeof youtube.poToken === 'object'
        ? (youtube.poToken as Record<string, unknown>)
        : {};
    const botCheck =
      youtube.botCheck && typeof youtube.botCheck === 'object'
        ? (youtube.botCheck as Record<string, unknown>)
        : null;
    const deezer =
      body.deezer && typeof body.deezer === 'object'
        ? (body.deezer as Record<string, unknown>)
        : {};
    return {
      apiVersion: typeof body.apiVersion === 'number' ? body.apiVersion : 1,
      operations: ops.length > 0 ? ops : ['download'],
      cancel: body.cancel === true || features.cancel === true,
      plainLyrics:
        features.plainLyrics === true ||
        features.plainLyricsFile === true ||
        body.plainLyrics === true,
      serverName: typeof body.name === 'string' ? body.name : null,
      youtubePoTokenAvailable: poToken.available === true,
      youtubePoTokenProviderVersion:
        typeof poToken.providerVersion === 'string' ? poToken.providerVersion : null,
      youtubePoTokenPluginVersion:
        typeof poToken.pluginVersion === 'string' ? poToken.pluginVersion : null,
      youtubeBotCheckCircuitOpen:
        botCheck && typeof botCheck.circuitOpen === 'boolean'
          ? botCheck.circuitOpen
          : null,
      youtubeBotCheckRetryAfterSec:
        botCheck && typeof botCheck.retryAfterSec === 'number'
          ? botCheck.retryAfterSec
          : null,
      youtubeBotCheckRetryAt:
        botCheck && typeof botCheck.retryAt === 'string' ? botCheck.retryAt : null,
      youtubeEgresses: sanitizeEgresses(youtube.egresses ?? body.egresses),
      rescueSession: sanitizeRescueSession(deezer.session),
    };
  } catch (err) {
    // 404 = servidor viejo sin v2. Otro error (401/red) se propaga
    // como null también, pero checkServer distingue salud aparte.
    if (err instanceof SpoApiError && err.status === 404) return null;
    throw err;
  }
};

export type RepairActionPayload = { songId: string; type: RepairActionType };

export type CreateOperationInput = {
  url: string;
  clientOperationId: string;
  kind: OperationKind;
  knownTracks: KnownTrackPayload[];
  actions: RepairActionPayload[];
};

export const createOperationJob = async (
  baseUrl: string,
  input: CreateOperationInput,
  accessCode?: string,
): Promise<CreatedJob> => {
  const body = (await fetchJson(`${baseUrl}/api/jobs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(buildOperationBody(input)),
  }, accessCode)) as CreatedJob;
  return body;
};

export const cancelJob = async (
  baseUrl: string,
  id: string,
  accessCode?: string,
): Promise<boolean> => {
  try {
    await fetchJson(
      `${baseUrl}/api/jobs/${id}/cancel`,
      { method: 'POST' },
      accessCode,
    );
    return true;
  } catch {
    return false;
  }
};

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

export type SpotifyRef = { kind: SpotifyKind; spotifyId: string };

export const parseSpotifyRef = (input: string): SpotifyRef | null => {
  const text = input.trim();
  const uri = /^spotify:(track|playlist|album):([A-Za-z0-9]+)$/i.exec(text);
  if (uri) return { kind: uri[1].toLowerCase() as SpotifyKind, spotifyId: uri[2] };
  const match =
    /open\.spotify\.com\/(?:intl-[a-z]{2}(?:-[a-z]{2})?\/)?(track|playlist|album)\/([A-Za-z0-9]+)/i.exec(
      text,
    );
  return match
    ? { kind: match[1].toLowerCase() as SpotifyKind, spotifyId: match[2] }
    : null;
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

// Campos de espera del contrato nuevo, si el evento los trae.
export type JobWaitFields = {
  nextAttemptAt?: string | number | null;
  egressId?: string | null;
  errorCode?: string | null;
};

export type JobEvent =
  | { type: 'line'; text: string }
  | { type: 'track'; track: JobTrack }
  | { type: 'tracks'; tracks: JobTrack[] }
  | { type: 'collection'; collection: JobCollection }
  | ({ type: 'status'; status: string } & JobWaitFields)
  | ({ type: 'done'; status: string } & JobWaitFields)
  | ({ type: 'error'; message: string } & JobWaitFields)
  | {
      type: 'operation';
      operation: {
        kind?: string;
        phase?: string;
        status?: string | null;
      } & JobWaitFields;
    }
  | { type: 'plan'; plan: unknown }
  | { type: 'metadata'; progress: Record<string, unknown> };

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
        } else if (eventType === 'status' || eventType === 'done') {
          // status puede ser waiting_window/egress_limited: no es
          // terminal, trae nextAttemptAt/egressId para la UI.
          const wait = {
            nextAttemptAt:
              typeof parsed.nextAttemptAt === 'string' ||
              typeof parsed.nextAttemptAt === 'number'
                ? parsed.nextAttemptAt
                : null,
            egressId:
              typeof parsed.egressId === 'string' ? parsed.egressId : null,
            errorCode:
              typeof parsed.errorCode === 'string' ? parsed.errorCode : null,
          };
          if (eventType === 'status') {
            onEvent({ type: 'status', status: String(parsed.status ?? ''), ...wait });
          } else {
            onEvent({
              type: 'done',
              status: String(parsed.status ?? 'done'),
              ...wait,
            });
          }
        } else if (eventType === 'error') {
          onEvent({
            type: 'error',
            message: String(parsed.error ?? 'Error del job.'),
            errorCode:
              typeof parsed.errorCode === 'string' ? parsed.errorCode : null,
            nextAttemptAt:
              typeof parsed.nextAttemptAt === 'string' ||
              typeof parsed.nextAttemptAt === 'number'
                ? parsed.nextAttemptAt
                : null,
            egressId:
              typeof parsed.egressId === 'string' ? parsed.egressId : null,
          });
        } else if (eventType === 'operation') {
          const operation = (parsed.operation ?? parsed) as {
            kind?: string;
            phase?: string;
            status?: string | null;
            nextAttemptAt?: string | number | null;
            egressId?: string | null;
            errorCode?: string | null;
          };
          onEvent({ type: 'operation', operation });
        } else if (eventType === 'plan') {
          onEvent({ type: 'plan', plan: parsed.plan ?? parsed });
        } else if (eventType === 'metadata') {
          // Progreso de lectura de metadata {step,status,count,…},
          // no la lista de pistas: eso llega por track/tracks y el
          // detalle del job. El llamador refresca con polling.
          onEvent({ type: 'metadata', progress: parsed });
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

// ── Importación: staging verificado ───────────────────────────────
// Todo archivo baja primero a temporal en caché y se verifica
// tamaño antes de tocar el destino: un archivo a medias nunca
// entra a la biblioteca. El destino normal es la subcarpeta interna
// de la playlist (sin SAF); la carpeta externa elegida se lee y se
// vincula, pero no se escribe en ella desde la app.

// Topes de importación: un audio real de spo pesa unos MB; algo de
// cientos de MB o 0 bytes es error del servidor, no una canción.
const MAX_AUDIO_BYTES = 250 * 1024 * 1024;
const MAX_LRC_BYTES = 2 * 1024 * 1024;
const DOWNLOAD_TIMEOUT_MS = 120_000;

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

// ── Importación exacta de una operación v2/clásica ────────────────
// Cada pista baja a staging, se verifica (tamaño; .lrc parseable;
// .lyrics.txt no vacío) y solo entonces entra a su destino exacto:
// la subcarpeta de su playlist en la carpeta compartida elegida
// (celular Android) o en la interna. Reemplazo (repair /
// replace-audio / letra nueva): el archivo anterior se aparta a
// .bak-<fecha> y si algo falla a mitad se restaura. Nada se pisa
// sin respaldo y ningún fallo deja la canción peor que antes.

export type ImportedTrackResult = {
  songId: string | null;
  title: string;
  status: 'imported' | 'replaced' | 'skipped-existing' | 'failed' | 'no-file';
  fileName: string | null;
  lyricsFileName: string | null;
  plainLyricsFileName: string | null;
  lyricsState: 'synced' | 'plain' | 'missing' | 'unknown';
  errorCode: string | null;
};

export type ExactImportOptions = {
  // Carpeta interna destino (playlist). Sin ella, Descargas sueltas.
  folder: string | null;
  // Carpeta compartida elegida (SAF, Music/Spotify): con ella y en
  // celular Android, las descargas nuevas van ahí y no a la interna.
  sharedMusicDirUri?: string | null;
  // songIds (o títulos) cuyo audio debe reemplazar el existente.
  replaceSongIds: Set<string>;
  // Permitir reemplazar letra existente (repair de letra).
  replaceLyrics: boolean;
  // Progreso por pista durante la importación: sin esto la fase
  // «Guardando en la biblioteca» no decía qué archivo iba ni
  // cuántos faltaban, y una importación lenta parecía colgada.
  onProgress?: (done: number, total: number, title: string) => void;
};

const verifyLyricsFile = async (file: File, kind: 'lrc' | 'plain'): Promise<boolean> => {
  try {
    const text = await file.text();
    if (!text.trim()) return false;
    if (kind === 'plain') return true;
    return parseLrc(text).length > 0;
  } catch {
    return false;
  }
};

// Coloca staging en destino con respaldo/restauración (solo local).
const placeWithBackup = async (
  staging: File,
  dir: Directory,
  fileName: string,
  replace: boolean,
): Promise<'imported' | 'replaced' | 'skipped-existing'> => {
  const dest = new File(dir, fileName);
  if (dest.exists && !replace) return 'skipped-existing';
  let backup: File | null = null;
  if (dest.exists && replace) {
    backup = new File(dir, `${fileName}.bak-${Date.now()}`);
    await dest.copy(backup);
  }
  try {
    await staging.move(dest, { overwrite: true });
    if (!dest.exists || dest.size <= 0) throw new Error('destino vacío');
    return backup ? 'replaced' : 'imported';
  } catch (err) {
    // Restauración: el anterior vuelve a su sitio.
    if (backup?.exists) {
      await backup.move(dest, { overwrite: true }).catch(() => undefined);
    }
    throw err;
  }
};

export const importOperationFiles = async (
  baseUrl: string,
  job: JobDetail,
  options: ExactImportOptions,
  accessCode?: string,
): Promise<ImportedTrackResult[]> => {
  const results: ImportedTrackResult[] = [];
  // Destino: carpeta compartida elegida en celular Android; si no,
  // la biblioteca interna de siempre (y en TV, siempre la interna).
  const useShared = shouldUseSharedFolder({
    os: Platform.OS,
    isTV: Platform.isTV,
    musicDirUri: options.sharedMusicDirUri ?? null,
  });
  const sharedRootUri = useShared
    ? (options.sharedMusicDirUri as string).trim()
    : null;
  let dir: Directory | null = null;
  if (!useShared) {
    if (options.folder) {
      const root = internalLibraryDirectory();
      if (!root.exists) root.create({ intermediates: true });
      dir = internalPlaylistDirectory(options.folder);
    } else {
      dir = downloadsDirectory();
    }
    if (!dir.exists) dir.create({ intermediates: true });
  }

  // Coloca staging en destino con respaldo/restauración, en interno
  // o en compartido según toque. Misma semántica en ambos.
  const PLACE_TIMEOUT_MS = 90_000;
  const placeFileInner = async (
    staging: File,
    fileName: string,
    replace: boolean,
  ): Promise<'imported' | 'replaced' | 'skipped-existing'> => {
    if (useShared && sharedRootUri) {
      const backupRoot = options.folder
        ? internalPlaylistDirectory(options.folder)
        : downloadsDirectory();
      if (!backupRoot.exists) backupRoot.create({ intermediates: true });
      const placed = await placeSharedFile(expoSharedFsOps, {
        rootUri: sharedRootUri,
        folder: options.folder,
        stagingUri: staging.uri,
        stagingSize: staging.size,
        fileName,
        replace,
        backupDirUri: backupRoot.uri,
      });
      return placed.status;
    }
    if (!dir) throw new Error('sin destino');
    return placeWithBackup(staging, dir, fileName, replace);
  };
  // Una colocación SAF sin timeout podía dejar la operación en
  // «Guardando en la biblioteca» para siempre. Si vence, la pista
  // se marca fallida y el resto sigue; si el movimiento termina
  // tarde, el siguiente repair lo ve como ya existente y no duplica.
  const placeFile = async (
    staging: File,
    fileName: string,
    replace: boolean,
  ): Promise<'imported' | 'replaced' | 'skipped-existing'> => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      return await Promise.race([
        placeFileInner(staging, fileName, replace),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error('timeout al guardar en la biblioteca')),
            PLACE_TIMEOUT_MS,
          );
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  };

  // La misma grabación puede venir dos veces en la playlist (dos
  // songIds, un solo archivo en el job). Importarla dos veces
  // re-descargaba y re-colocaba audio y letra; la segunda copia
  // reusa el resultado de la primera con su propio songId.
  const importedByRelPath = new Map<string, ImportedTrackResult>();
  let progressDone = 0;
  for (const track of job.tracks) {
    options.onProgress?.(progressDone, job.tracks.length, track.title);
    const base: ImportedTrackResult = {
      songId: track.songId ?? null,
      title: track.title,
      status: 'no-file',
      fileName: null,
      lyricsFileName: null,
      plainLyricsFileName: null,
      lyricsState: 'unknown',
      errorCode: null,
    };
    // files{audio,lyrics,plainLyrics} canónico + alias planos.
    const files = trackFilesOf(track);
    const wantsAudio = track.status === 'ok' && Boolean(files.audio);
    const wantsLyricsOnly =
      !wantsAudio && (Boolean(files.lyrics) || Boolean(files.plainLyrics));
    if (!wantsAudio && !wantsLyricsOnly) {
      // Pista sin archivo en esta operación (ya estaba, falló o la
      // revisión no pidió bajarla): el manifiesto se actualiza con
      // el diff, no con un archivo inventado.
      progressDone += 1;
      results.push({
        ...base,
        status: track.status === 'failed' ? 'failed' : 'no-file',
        errorCode: track.reasonCode ?? (track.status === 'failed' ? 'not-found' : null),
        // Servidor: synced|plain|none|unknown -> interno missing.
        lyricsState: serverLyricsStateToLocal(track.lyricsState) ?? 'unknown',
      });
      continue;
    }

    const relPath = files.audio
      ? files.audio.split('/').filter(Boolean).join('/')
      : null;
    const fileName = relPath
      ? safeDecode(relPath.split('/').pop() ?? relPath)
      : null;
    const dedupeKey = relPath ?? (files.lyrics ?? files.plainLyrics ?? null);
    const alreadyImported = dedupeKey
      ? importedByRelPath.get(dedupeKey)
      : undefined;
    if (alreadyImported && alreadyImported.status !== 'failed') {
      progressDone += 1;
      results.push({ ...alreadyImported, songId: base.songId, title: base.title });
      continue;
    }
    const replaceAudio =
      (track.songId ? options.replaceSongIds.has(track.songId) : false) ||
      track.action === 'replace-audio';
    let audioStatus: ImportedTrackResult['status'] = 'no-file';
    let placedFileName: string | null = null;

    if (wantsAudio && relPath && fileName) {
      try {
        const staging = await downloadToTemp(
          `${baseUrl}/api/jobs/${job.id}/files/${encodeURIComponent(relPath)}`,
          fileName,
          MAX_AUDIO_BYTES,
          accessCode,
        );
        audioStatus = await placeFile(staging, fileName, replaceAudio);
        placedFileName = fileName;
        if (audioStatus === 'skipped-existing') {
          await deleteAsync(staging.uri, { idempotent: true }).catch(
            () => undefined,
          );
        }
      } catch {
        progressDone += 1;
        results.push({ ...base, status: 'failed', errorCode: 'import-failed' });
        continue;
      }
    }

    // Letra: sincronizada primero; plana como respaldo visible.
    const audioBase = (placedFileName ?? fileName ?? track.title).replace(
      /\.[^.]+$/,
      '',
    );
    let lyricsFileName: string | null = null;
    let plainLyricsFileName: string | null = null;
    let lyricsState: ImportedTrackResult['lyricsState'] = 'unknown';

    const lrcRel = files.lyrics
      ? files.lyrics.split('/').filter(Boolean).join('/')
      : track.lyrics && relPath
        ? relPath.replace(/\.[^.]+$/, '.lrc')
        : null;
    if (lrcRel) {
      const lrcName = `${audioBase}.lrc`;
      try {
        const staging = await downloadToTemp(
          `${baseUrl}/api/jobs/${job.id}/files/${encodeURIComponent(lrcRel)}`,
          lrcName,
          MAX_LRC_BYTES,
          accessCode,
        );
        if (await verifyLyricsFile(staging, 'lrc')) {
          const placed = await placeFile(
            staging,
            lrcName,
            options.replaceLyrics,
          );
          if (placed !== 'skipped-existing') lyricsFileName = lrcName;
          else {
            lyricsFileName = lrcName;
            await deleteAsync(staging.uri, { idempotent: true }).catch(
              () => undefined,
            );
          }
          lyricsState = 'synced';
        } else {
          await deleteAsync(staging.uri, { idempotent: true }).catch(
            () => undefined,
          );
        }
      } catch {
        // Sin .lrc válido: se intenta la plana, sin tumbar el audio.
      }
    }
    if (lyricsState !== 'synced' && files.plainLyrics) {
      const plainRel = files.plainLyrics.split('/').filter(Boolean).join('/');
      const plainName = `${audioBase}.lyrics.txt`;
      try {
        const staging = await downloadToTemp(
          `${baseUrl}/api/jobs/${job.id}/files/${encodeURIComponent(plainRel)}`,
          plainName,
          MAX_LRC_BYTES,
          accessCode,
        );
        if (await verifyLyricsFile(staging, 'plain')) {
          await placeFile(staging, plainName, options.replaceLyrics);
          plainLyricsFileName = plainName;
          lyricsState = 'plain';
        } else {
          await deleteAsync(staging.uri, { idempotent: true }).catch(
            () => undefined,
          );
        }
      } catch {
        // Sin letra plana tampoco: queda marcada faltante.
      }
    }
    if (lyricsState === 'unknown') {
      const fromServer = serverLyricsStateToLocal(track.lyricsState);
      lyricsState =
        fromServer && fromServer !== 'unknown'
          ? fromServer
          : track.lyrics
            ? 'synced'
            : 'missing';
    }

    const result: ImportedTrackResult = {
      ...base,
      status: wantsAudio ? audioStatus : 'imported',
      fileName: placedFileName,
      lyricsFileName,
      plainLyricsFileName,
      lyricsState,
    };
    if (dedupeKey) importedByRelPath.set(dedupeKey, result);
    progressDone += 1;
    results.push(result);
  }
  options.onProgress?.(progressDone, job.tracks.length, '');
  return results;
};
