// Núcleo puro del manifiesto local de playlists vinculadas.
//
// Sin imports de React Native ni de Expo a propósito: esta lógica
// (parseo/saneado, emparejamiento con carpetas viejas, cálculo de
// "Cuidado", estado de operación, invitación de emparejamiento) se
// prueba con node --test en tests/ sin emulador.
//
// Regla de oro: el manifiesto es un índice, no la música. Si se
// corrompe, se pierde el vínculo, jamás un archivo de audio.

export type LyricsState = 'synced' | 'plain' | 'missing' | 'unknown';
export type AudioState = 'present' | 'missing';
export type OperationKind = 'download' | 'check' | 'refresh' | 'repair';
export type RepairActionType = 'download-missing' | 'lyrics' | 'replace-audio';

export type ManifestTrack = {
  // Identidad estable de la canción en el origen (id de Spotify
  // cuando el servidor v2 lo conoce; "local:<hash>" mientras tanto).
  songId: string;
  title: string;
  artists: string[];
  album: string | null;
  durationSec: number | null;
  // Archivo local que representa a la canción. fileName es el
  // nombre dentro de su carpeta; folder es la subcarpeta interna
  // de la app o el nombre de la colección SAF de origen.
  fileName: string | null;
  folder: string | null;
  // 'interna' = subcarpeta propia de la app; 'carpeta' = carpeta
  // elegida por la persona (SAF); null = aún sin archivo.
  fileSource: 'interna' | 'carpeta' | null;
  lyricsFileName: string | null;
  plainLyricsFileName: string | null;
  lyricsState: LyricsState;
  quality: { bitrateKbps: number | null; codec: string | null } | null;
  addedAt: number | null;
  lastCheckedAt: number | null;
  // attempts/nextRetryAt: backoff persistido del bloqueo de
  // YouTube (YOUTUBE_BOT_CHECK). Reintentar en bucle lo alarga;
  // la app deshabilita esas reparaciones hasta nextRetryAt.
  lastFailure: {
    at: number;
    reasonCode: string;
    attempts?: number;
    nextRetryAt?: number | null;
  } | null;
  // true: ya no está en el origen remoto (o nunca estuvo) pero el
  // archivo local se conserva. Nunca se borra por esto.
  localOnly: boolean;
  removedFromRemoteAt: number | null;
  // Último diff conocido de la revisión remota (v2): 'new',
  // 'missing-audio', 'missing-lyrics', 'plain-lyrics',
  // 'wrong-version', 'low-quality', 'ok', 'removed'…
  lastDiff: string | null;
};

export type ManifestPlaylist = {
  // Identidad local estable: no cambia si la playlist se renombra
  // en el origen ni si cambia la carpeta.
  localId: string;
  name: string;
  folder: string;
  kind: 'playlist' | 'album' | 'track' | 'local';
  source: {
    provider: 'spotify' | 'local';
    spotifyId: string | null;
    url: string | null;
  };
  linked: boolean;
  createdAt: number;
  lastCheckedAt: number | null;
  lastRefreshAt: number | null;
  tracks: ManifestTrack[];
};

export type Manifest = {
  version: 1;
  playlists: ManifestPlaylist[];
  updatedAt: number;
};

export const emptyManifest = (now: number): Manifest => ({
  version: 1,
  playlists: [],
  updatedAt: now,
});

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() ? v : null;
const num = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v : null;

const sanitizeTrack = (raw: unknown): ManifestTrack | null => {
  if (!isRecord(raw)) return null;
  const songId = str(raw.songId);
  const title = str(raw.title);
  if (!songId || !title) return null;
  const lyricsState: LyricsState =
    raw.lyricsState === 'synced' ||
    raw.lyricsState === 'plain' ||
    raw.lyricsState === 'missing'
      ? raw.lyricsState
      : 'unknown';
  const quality = isRecord(raw.quality)
    ? { bitrateKbps: num(raw.quality.bitrateKbps), codec: str(raw.quality.codec) }
    : null;
  const failure = isRecord(raw.lastFailure) && num(raw.lastFailure.at) !== null
    ? {
        at: num(raw.lastFailure.at) ?? 0,
        reasonCode: str(raw.lastFailure.reasonCode) ?? 'unknown',
        attempts: Math.max(1, Math.floor(num(raw.lastFailure.attempts) ?? 1)),
        nextRetryAt: num(raw.lastFailure.nextRetryAt),
      }
    : null;
  return {
    songId,
    title,
    artists: Array.isArray(raw.artists)
      ? raw.artists.filter((a): a is string => typeof a === 'string' && a.trim().length > 0)
      : [],
    album: str(raw.album),
    durationSec: num(raw.durationSec),
    fileName: str(raw.fileName),
    folder: str(raw.folder),
    fileSource:
      raw.fileSource === 'interna' || raw.fileSource === 'carpeta'
        ? raw.fileSource
        : null,
    lyricsFileName: str(raw.lyricsFileName),
    plainLyricsFileName: str(raw.plainLyricsFileName),
    lyricsState,
    quality,
    addedAt: num(raw.addedAt),
    lastCheckedAt: num(raw.lastCheckedAt),
    lastFailure: failure,
    localOnly: raw.localOnly === true,
    removedFromRemoteAt: num(raw.removedFromRemoteAt),
    lastDiff: str(raw.lastDiff),
  };
};

const sanitizePlaylist = (raw: unknown): ManifestPlaylist | null => {
  if (!isRecord(raw)) return null;
  const localId = str(raw.localId);
  const name = str(raw.name);
  if (!localId || !name) return null;
  const source = isRecord(raw.source) ? raw.source : {};
  const tracksRaw = Array.isArray(raw.tracks) ? raw.tracks : [];
  const seen = new Set<string>();
  const tracks: ManifestTrack[] = [];
  for (const entry of tracksRaw) {
    const track = sanitizeTrack(entry);
    if (!track || seen.has(track.songId)) continue;
    seen.add(track.songId);
    tracks.push(track);
  }
  return {
    localId,
    name,
    folder: str(raw.folder) ?? name,
    kind:
      raw.kind === 'album' || raw.kind === 'track' || raw.kind === 'local'
        ? raw.kind
        : 'playlist',
    source: {
      provider: source.provider === 'spotify' ? 'spotify' : 'local',
      spotifyId: str(source.spotifyId),
      url: str(source.url),
    },
    linked: raw.linked === true && source.provider === 'spotify',
    createdAt: num(raw.createdAt) ?? 0,
    lastCheckedAt: num(raw.lastCheckedAt),
    lastRefreshAt: num(raw.lastRefreshAt),
    tracks,
  };
};

// Parsea y sanea. Devuelve null si el contenido no es un manifiesto
// utilizable (JSON roto, versión futura desconocida): el llamador
// cae al respaldo y, si tampoco sirve, empieza vacío SIN tocar la
// música. Entradas individuales dañadas se descartan, no tumban todo.
export const parseManifest = (raw: string | null): Manifest | null => {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || parsed.version !== 1 || !Array.isArray(parsed.playlists)) {
    return null;
  }
  const seen = new Set<string>();
  const playlists: ManifestPlaylist[] = [];
  for (const entry of parsed.playlists) {
    const playlist = sanitizePlaylist(entry);
    if (!playlist || seen.has(playlist.localId)) continue;
    seen.add(playlist.localId);
    playlists.push(playlist);
  }
  return { version: 1, playlists, updatedAt: num(parsed.updatedAt) ?? 0 };
};

export const findPlaylist = (
  manifest: Manifest,
  localId: string,
): ManifestPlaylist | null =>
  manifest.playlists.find((p) => p.localId === localId) ?? null;

export const findPlaylistBySource = (
  manifest: Manifest,
  spotifyId: string | null,
  url: string | null,
): ManifestPlaylist | null => {
  if (spotifyId) {
    const byId = manifest.playlists.find((p) => p.source.spotifyId === spotifyId);
    if (byId) return byId;
  }
  if (url) {
    return manifest.playlists.find((p) => p.source.url === url) ?? null;
  }
  return null;
};

export const findPlaylistByFolder = (
  manifest: Manifest,
  folder: string,
): ManifestPlaylist | null =>
  manifest.playlists.find(
    (p) => p.folder.toLowerCase() === folder.toLowerCase(),
  ) ?? null;

// Inserta o reemplaza una playlist por localId, sin mutar el original.
export const upsertPlaylist = (
  manifest: Manifest,
  playlist: ManifestPlaylist,
  now: number,
): Manifest => {
  const exists = manifest.playlists.some((p) => p.localId === playlist.localId);
  return {
    version: 1,
    updatedAt: now,
    playlists: exists
      ? manifest.playlists.map((p) => (p.localId === playlist.localId ? playlist : p))
      : [...manifest.playlists, playlist],
  };
};

// Nombre de carpeta seguro para la subcarpeta interna: sin separadores
// ni caracteres que Android/FAT rechacen, sin puntos finales, acotado.
export const sanitizeFolderName = (name: string): string => {
  const clean = name
    .replace(/[\\/:*?"<>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '')
    .slice(0, 80)
    .trim();
  return clean || 'Playlist';
};

export const normalizeText = (s: string): string =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

// Hash corto y estable (FNV-1a) para ids locales y de operación.
export const stableHash = (input: string): string => {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
};

export const localSongId = (title: string, artists: string[]): string =>
  `local:${stableHash(`${normalizeText(artists.join(' '))}::${normalizeText(title)}`)}`;

// Clave estable de pista para favoritos/estadísticas/offset: si la
// canción tiene songId real, sobrevive a renombres y reemplazos de
// archivo; si no, se usa el id legado de la biblioteca.
export const stableTrackKey = (songId: string | null, legacyId: string): string =>
  songId && !songId.startsWith('local:') ? `song:${songId}` : legacyId;

// ── Emparejamiento carpeta vieja ↔ origen remoto ──────────────────

export type LocalFileRef = {
  fileName: string;
  title: string;
  artist: string;
  hasSyncedLyrics: boolean;
  hasPlainLyrics: boolean;
};

export type RemoteTrackRef = {
  songId: string;
  title: string;
  artists: string[];
  album: string | null;
  durationSec: number | null;
};

export type MatchResult = {
  // songId -> archivo local, solo emparejamientos únicos y seguros.
  matched: Map<string, LocalFileRef>;
  // songId -> candidatos en conflicto (la persona elige; nada se
  // vincula a ciegas).
  conflicts: Map<string, LocalFileRef[]>;
  // Canciones remotas sin archivo local: faltan por descargar.
  missingRemote: RemoteTrackRef[];
  // Archivos locales que no corresponden a ninguna canción remota:
  // se conservan como locales, jamás se borran.
  unmatchedLocal: LocalFileRef[];
};

const titleKey = (title: string): string => normalizeText(title);
const artistKey = (artists: string[]): string =>
  normalizeText(artists.join(' '));

// Empareja por título normalizado + artista. Solo se acepta solo
// cuando es único en ambos lados; cualquier ambigüedad (dos archivos
// con el mismo título, dos canciones remotas iguales) va a
// conflictos para decisión humana. Sin coincidencias de artista se
// acepta título único exacto solo si tampoco hay ambigüedad.
export const matchLocalToRemote = (
  local: LocalFileRef[],
  remote: RemoteTrackRef[],
): MatchResult => {
  const localByTitle = new Map<string, LocalFileRef[]>();
  for (const file of local) {
    const key = titleKey(file.title);
    const list = localByTitle.get(key) ?? [];
    list.push(file);
    localByTitle.set(key, list);
  }
  const remoteTitleCount = new Map<string, number>();
  for (const track of remote) {
    const key = titleKey(track.title);
    remoteTitleCount.set(key, (remoteTitleCount.get(key) ?? 0) + 1);
  }

  const matched = new Map<string, LocalFileRef>();
  const conflicts = new Map<string, LocalFileRef[]>();
  const missingRemote: RemoteTrackRef[] = [];
  const claimedLocal = new Set<string>();

  for (const track of remote) {
    const candidates = localByTitle.get(titleKey(track.title)) ?? [];
    if (candidates.length === 0) {
      missingRemote.push(track);
      continue;
    }
    const remoteArtist = artistKey(track.artists);
    const byArtist = candidates.filter(
      (c) => artistKey([c.artist]) === remoteArtist && remoteArtist.length > 0,
    );
    const pool = byArtist.length > 0 ? byArtist : candidates;
    const unique =
      pool.length === 1 &&
      (remoteTitleCount.get(titleKey(track.title)) ?? 0) === 1 &&
      !claimedLocal.has(pool[0].fileName);
    if (unique) {
      matched.set(track.songId, pool[0]);
      claimedLocal.add(pool[0].fileName);
    } else {
      conflicts.set(track.songId, pool);
    }
  }

  const unmatchedLocal = local.filter((f) => !claimedLocal.has(f.fileName));
  return { matched, conflicts, missingRemote, unmatchedLocal };
};

// ── Cuidado: qué necesita atención en una playlist ────────────────

export type CareIssueKind =
  | 'missing-audio'
  | 'missing-lyrics'
  | 'plain-lyrics'
  | 'wrong-version'
  | 'low-quality'
  | 'removed-from-remote'
  | 'local-only'
  | 'duplicate'
  | 'failed';

export type CareIssue = {
  kind: CareIssueKind;
  songId: string;
  title: string;
  detail: string;
  action: RepairActionType | null;
  // Motivo del último intento fallido (reasonCode del servidor),
  // ya fusionado en esta tarjeta: una canción, una tarjeta.
  reasonCode: string | null;
  // Bloqueo temporal de YouTube: hasta cuándo no se reintenta.
  retryAt: number | null;
  blocked: boolean;
  // La operación de esta playlist ya está en curso esperando
  // ventana en el servidor: la tarjeta informa la hora del
  // próximo intento, no pide pedirla de nuevo.
  waiting?: boolean;
};

export const LOW_BITRATE_KBPS = 96;

// reasonCode exacto del contrato spo cuando YouTube pone el
// bot-check al servidor de casa. Viaja por pista (track.reasonCode)
// y por operación (job/operation reasonCode o errorCode).
export const YOUTUBE_BOT_CHECK = 'YOUTUBE_BOT_CHECK';

// Contrato nuevo de salidas (egress): YouTube limita UNA salida de
// descarga, no «el servidor» entero. El job no falla de inmediato:
// queda queued/waiting_window/egress_limited en el servidor, que
// reintenta solo a nextAttemptAt. Este código solo llega como
// fallo si la operación termina sin lograrlo; mientras espera, la
// app lo muestra como espera, jamás como error ni como parcial.
export const YOUTUBE_EGRESS_LIMITED = 'YOUTUBE_EGRESS_LIMITED';

export const isBotCheck = (code: string | null | undefined): boolean =>
  code === YOUTUBE_BOT_CHECK;

export const isEgressLimited = (code: string | null | undefined): boolean =>
  code === YOUTUBE_EGRESS_LIMITED;

// Ambos códigos son «YouTube está limitando la descarga»: para
// backoff local, historial y Cuidado se tratan igual; el texto
// humano distingue salida limitada de bloqueo clásico.
export const isYouTubeLimited = (code: string | null | undefined): boolean =>
  isBotCheck(code) || isEgressLimited(code);

// Espera antes de reintentar tras un bot-check. Insistir de
// inmediato solo alarga el bloqueo: primera vez media hora y
// luego escala si al reintentar sigue bloqueado.
const BOT_CHECK_BACKOFF_MS = [
  30 * 60_000,
  60 * 60_000,
  3 * 60 * 60_000,
  6 * 60 * 60_000,
  12 * 60 * 60_000,
];

export const botCheckBackoffMs = (attempts: number): number =>
  BOT_CHECK_BACKOFF_MS[
    Math.min(Math.max(1, Math.floor(attempts) || 1), BOT_CHECK_BACKOFF_MS.length) - 1
  ];

// Cuándo se puede reintentar una canción bloqueada. Manifiestos
// viejos sin nextRetryAt se calculan desde el intento fallido.
export const retryAtForFailure = (
  failure: ManifestTrack['lastFailure'],
): number | null => {
  if (!failure || !isYouTubeLimited(failure.reasonCode)) return null;
  if (failure.nextRetryAt) return failure.nextRetryAt;
  return failure.at + botCheckBackoffMs(failure.attempts ?? 1);
};

export const isRetryBlocked = (
  failure: ManifestTrack['lastFailure'],
  now: number,
): boolean => {
  const retryAt = retryAtForFailure(failure);
  return retryAt !== null && retryAt > now;
};

// Registra un fallo nuevo conservando la escalada del backoff:
// si ya venía bloqueada por bot-check y vuelve a fallar por lo
// mismo, la espera crece; cualquier otro motivo reinicia.
export const failureRecord = (
  prev: ManifestTrack['lastFailure'],
  reasonCode: string,
  now: number,
): NonNullable<ManifestTrack['lastFailure']> => {
  if (!isYouTubeLimited(reasonCode)) {
    return { at: now, reasonCode, attempts: 1, nextRetryAt: null };
  }
  const attempts =
    prev && isYouTubeLimited(prev.reasonCode) ? (prev.attempts ?? 1) + 1 : 1;
  return {
    at: now,
    reasonCode,
    attempts,
    nextRetryAt: now + botCheckBackoffMs(attempts),
  };
};

// Motivo humano del último intento, para la tarjeta de Cuidado.
// El bot-check se nombra como lo que es: un bloqueo temporal al
// servidor de casa, no un problema de la playlist ni de la canción.
export const failureDetail = (reasonCode: string | null): string => {
  switch (normalizeErrorCode(reasonCode)) {
    case YOUTUBE_EGRESS_LIMITED:
      return 'YouTube está limitando esta salida de descarga. No es un problema de la playlist: la operación espera su ventana y reintenta sola.';
    case YOUTUBE_BOT_CHECK:
      return 'YouTube bloqueó temporalmente las descargas del servidor de casa. No es un problema de la playlist: se espera y se reintenta más tarde.';
    case 'not-found':
      return 'El último intento no encontró una versión confiable.';
    case 'wrong-version':
      return 'El último intento encontró una versión distinta a la original.';
    case 'import-failed':
      return 'Se descargó, pero no se pudo guardar en la biblioteca.';
    case 'rate-limited':
      return 'Se alcanzó el límite de descargas por ahora; se reintenta en un rato.';
    default:
      // Cualquier otro código del servidor se explica con el mismo
      // texto humano de operación, no con un genérico que oculte
      // la causa (fuente de respaldo, letra, espacio, etc.).
      return reasonCode ? humanError(reasonCode) : 'El último intento no se completó.';
  }
};

const careKindPriority: Record<CareIssueKind, number> = {
  'missing-audio': 0,
  failed: 1,
  'wrong-version': 2,
  'low-quality': 3,
  'missing-lyrics': 4,
  'plain-lyrics': 5,
  duplicate: 6,
  'removed-from-remote': 7,
  'local-only': 8,
};

// Una canción, una tarjeta por acción (o por tipo si no hay
// acción): "falta el audio" y "el último intento falló" son el
// mismo pendiente con su motivo, no dos pendientes. Sin esto,
// 2 faltantes se volvían Cuidado (4) tras un Reparar fallido y
// el conteo dejaba de cuadrar con Reparar todo.
export const dedupeCareIssues = (issues: CareIssue[]): CareIssue[] => {
  const byKey = new Map<string, CareIssue>();
  for (const issue of issues) {
    const key = issue.action
      ? `${issue.songId}:${issue.action}`
      : `${issue.songId}:${issue.kind}`;
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, issue);
      continue;
    }
    const winner =
      careKindPriority[issue.kind] < careKindPriority[prev.kind] ? issue : prev;
    const loser = winner === issue ? prev : issue;
    const details = [winner.detail, loser.detail].filter(
      (detail, index, all) => detail && all.indexOf(detail) === index,
    );
    byKey.set(key, {
      ...winner,
      detail: details.join(' '),
      reasonCode: winner.reasonCode ?? loser.reasonCode,
      retryAt:
        winner.retryAt === null
          ? loser.retryAt
          : loser.retryAt === null
            ? winner.retryAt
            : Math.max(winner.retryAt, loser.retryAt),
      blocked: winner.blocked || loser.blocked,
      waiting: Boolean(winner.waiting || loser.waiting),
    });
  }
  return [...byKey.values()];
};

// Acciones de Reparar todo desde las tarjetas ya deduplicadas:
// el conteo del botón sale de aquí, igual que header y pestaña
// salen de issues.length. blocked = en espera por bot-check.
export type CareRepairSummary = {
  actions: { songId: string; type: RepairActionType }[];
  enabled: { songId: string; type: RepairActionType }[];
  blockedCount: number;
  retryAt: number | null;
};

export const careRepairSummary = (issues: CareIssue[]): CareRepairSummary => {
  const seen = new Set<string>();
  const actions: CareRepairSummary['actions'] = [];
  const enabled: CareRepairSummary['actions'] = [];
  let blockedCount = 0;
  let retryAt: number | null = null;
  for (const issue of issues) {
    if (!issue.action) continue;
    const key = `${issue.songId}:${issue.action}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const action = { songId: issue.songId, type: issue.action };
    actions.push(action);
    if (issue.blocked) {
      blockedCount += 1;
      if (issue.retryAt !== null) {
        retryAt = retryAt === null ? issue.retryAt : Math.max(retryAt, issue.retryAt);
      }
    } else {
      enabled.push(action);
    }
  }
  return { actions, enabled, blockedCount, retryAt };
};

// Operación activa de ESTA playlist esperando ventana en el
// servidor (waiting_window/egress_limited persistente): sus
// tarjetas de Cuidado muestran la misma espera y la misma hora
// que el detalle y Actividad, y no se ofrecen como acción nueva.
export type CareActiveWait = {
  nextAttemptAt: number | null;
  egressLimited: boolean;
};

// Calcula los pendientes desde el manifiesto + presencia real de
// archivos (presentFiles: fileName en minúsculas que el escaneo vio).
// No inventa: sin revisión remota no afirma "versión incorrecta".
export const careIssues = (
  playlist: ManifestPlaylist,
  presentFiles: Set<string> | null,
  now: number = Date.now(),
  // Espera efectiva ya reconciliada (effectiveBotCheckRetryAt):
  // sin capabilities es el máximo local de manifiesto/historial;
  // con circuito del servidor abierto manda su hora, aunque la
  // espera local escalada de una pista llegue más lejos. Es del
  // servidor de casa, así que también frena descargar o
  // reemplazar aquí (la letra no depende de YouTube).
  globalRetryAt: number | null = null,
  activeWait: CareActiveWait | null = null,
): CareIssue[] => {
  const issues: CareIssue[] = [];
  const byIdentity = new Map<string, ManifestTrack[]>();
  for (const track of playlist.tracks) {
    const key = `${normalizeText(track.artists.join(' '))}::${normalizeText(track.title)}`;
    const list = byIdentity.get(key) ?? [];
    list.push(track);
    byIdentity.set(key, list);
  }

  const push = (
    track: ManifestTrack,
    kind: CareIssueKind,
    detail: string,
    action: RepairActionType | null,
  ): void => {
    // El motivo del último intento se pega a la tarjeta de la
    // acción que falló (descargar/reemplazar), no crea otra.
    const failure =
      action === 'download-missing' ||
      action === 'replace-audio' ||
      kind === 'failed'
        ? track.lastFailure
        : null;
    const ownRetryAt = failure ? retryAtForFailure(failure) : null;
    const needsYouTube = action === 'download-missing' || action === 'replace-audio';
    // globalRetryAt=0 es centinela: capabilities confirmó PO token
    // activo y circuito del servidor cerrado, así que la espera
    // local vieja ya no frena un reintento inmediato.
    // Con espera efectiva vigente manda esa hora en la tarjeta,
    // igual que en el encabezado y en el mensaje al tocar Reparar:
    // el máximo con la espera local escalada mostraba p. ej.
    // 02:11 del día siguiente en la tarjeta mientras el
    // encabezado decía reintentar desde las 14:41 (2026-12-25).
    // Sin espera efectiva (null o vencida) manda la propia.
    // Operación activa esperando ventana: manda su nextAttemptAt
    // (la misma hora del detalle y Actividad), aunque la espera
    // efectiva sea 0 porque el servidor encola solo. Sin esto la
    // tarjeta decía «se puede reparar ahora» sin hora mientras la
    // operación ya estaba esperando (captura 2026-12-25 16:40).
    const waiting = needsYouTube && activeWait !== null;
    const retryAt = waiting
      ? activeWait.nextAttemptAt
      : needsYouTube && globalRetryAt === 0
        ? null
        : needsYouTube && globalRetryAt !== null && globalRetryAt > now
          ? globalRetryAt
          : ownRetryAt;
    const blocked = waiting || (retryAt !== null && retryAt > now);
    const waitDetail = waiting
      ? `${
          activeWait.egressLimited
            ? 'YouTube está limitando esta salida.'
            : 'La operación está esperando ventana para descargar.'
        } Ya está en curso y reintenta sola${
          activeWait.nextAttemptAt !== null
            ? ` a las ${formatLocalTime(activeWait.nextAttemptAt, now)}`
            : ''
        }; no hace falta pedirla de nuevo.`
      : null;
    issues.push({
      kind,
      songId: track.songId,
      title: track.title,
      detail: waitDetail
        ? `${detail} ${waitDetail}`
        : failure && !(needsYouTube && globalRetryAt === 0 && isYouTubeLimited(failure.reasonCode))
          ? `${detail} ${failureDetail(failure.reasonCode)}`
          : failure && needsYouTube && globalRetryAt === 0 && isYouTubeLimited(failure.reasonCode)
            ? `${detail} Se puede reparar ahora: si YouTube limita la salida, la operación queda en cola y espera su ventana.`
          : blocked
            ? `${detail} ${failureDetail(YOUTUBE_BOT_CHECK)}`
            : detail,
      action,
      reasonCode: waiting
        ? activeWait.egressLimited
          ? YOUTUBE_EGRESS_LIMITED
          : (failure?.reasonCode ?? YOUTUBE_BOT_CHECK)
        : (failure?.reasonCode ?? (blocked ? YOUTUBE_BOT_CHECK : null)),
      retryAt,
      blocked,
      waiting,
    });
  };

  for (const track of playlist.tracks) {
    const filePresent =
      track.fileName !== null &&
      (presentFiles === null || presentFiles.has(track.fileName.toLowerCase()));
    const removed = track.removedFromRemoteAt !== null;
    if (!track.localOnly && !removed && !filePresent) {
      // Faltante + fallo anterior = una sola tarjeta con motivo.
      push(track, 'missing-audio', 'Falta el audio en este dispositivo.', 'download-missing');
    } else if (track.lastFailure && !filePresent && !removed) {
      // Solo local sin archivo: no hay descarga que ofrecer desde
      // el origen, pero el fallo se explica igual.
      push(track, 'failed', 'Falta el audio en este dispositivo.', null);
    }
    if (filePresent && track.lyricsState === 'missing') {
      push(track, 'missing-lyrics', 'Sin letra.', 'lyrics');
    }
    if (filePresent && track.lyricsState === 'plain') {
      push(
        track,
        'plain-lyrics',
        'Letra sin sincronizar; se puede buscar la sincronizada.',
        'lyrics',
      );
    }
    if (filePresent && track.lastDiff === 'wrong-version') {
      push(
        track,
        'wrong-version',
        'La revisión marcó una versión distinta a la original.',
        'replace-audio',
      );
    }
    const bitrate = track.quality?.bitrateKbps ?? null;
    if (
      filePresent &&
      (track.lastDiff === 'low-quality' ||
        (bitrate !== null && bitrate > 0 && bitrate < LOW_BITRATE_KBPS))
    ) {
      push(
        track,
        'low-quality',
        bitrate !== null
          ? `Calidad baja (${Math.round(bitrate)} kbps).`
          : 'La revisión marcó calidad baja.',
        'replace-audio',
      );
    }
    if (removed) {
      push(
        track,
        'removed-from-remote',
        filePresent
          ? 'Ya no está en la playlist de origen. El archivo se conserva.'
          : 'Ya no está en la playlist de origen y falta el audio, así que no se puede descargar desde esta playlist.',
        null,
      );
    } else if (track.localOnly) {
      push(
        track,
        'local-only',
        'Solo está en este dispositivo; no aparece en el origen.',
        null,
      );
    }
  }

  for (const group of byIdentity.values()) {
    // La misma canción repetida (mismo songId) no es una copia
    // duplicada: es la misma tarjeta de siempre.
    const distinct = [...new Map(group.map((t) => [t.songId, t])).values()];
    if (distinct.length < 2) continue;
    for (const track of distinct) {
      issues.push({
        kind: 'duplicate',
        songId: track.songId,
        title: track.title,
        detail: 'Hay más de una copia con el mismo título y artista.',
        action: null,
        reasonCode: null,
        retryAt: null,
        blocked: false,
      });
    }
  }
  return dedupeCareIssues(issues);
};

// ── Contrato API v2 con spo (fixture compartida en tests/) ───────
// Forma canónica que el servidor valida estricto:
//   POST /api/jobs {apiVersion:2, url, operation:{kind,
//   clientOperationId, knownTracks:[{songId, audio:boolean,
//   lyrics:'synced'|'plain'|'none'}], actions (solo repair),
//   options:{lyrics, includePlainLyrics}}}
// El estado interno de la app ('present'/'missing', letra
// 'missing'/'unknown') se traduce aquí, en un solo sitio.

export type KnownTrackPayload = {
  songId: string;
  audio: boolean;
  lyrics: 'synced' | 'plain' | 'none';
};

export const MAX_KNOWN_TRACKS = 1000;

const lyricsRank = (lyrics: KnownTrackPayload['lyrics']): number =>
  lyrics === 'synced' ? 2 : lyrics === 'plain' ? 1 : 0;

// knownTracks para el contrato v2: lo que el dispositivo ya tiene,
// para que el servidor solo baje lo que falta o se pidió reparar.
// Sin duplicados por songId (el servidor los rechaza): si el
// manifiesto repite una canción se queda la mejor copia conocida.
// Tope del servidor: 1000; por encima se manda lo primero (la
// playlist fresca del servidor admite 300 por defecto).
export const knownTracksPayload = (
  playlist: ManifestPlaylist,
  presentFiles: Set<string> | null,
): KnownTrackPayload[] => {
  const bySongId = new Map<string, KnownTrackPayload>();
  for (const t of playlist.tracks) {
    if (t.songId.startsWith('local:')) continue;
    const entry: KnownTrackPayload = {
      songId: t.songId,
      audio:
        t.fileName !== null &&
        (presentFiles === null || presentFiles.has(t.fileName.toLowerCase())),
      lyrics:
        t.lyricsState === 'synced' || t.lyricsState === 'plain'
          ? t.lyricsState
          : 'none',
    };
    const prev = bySongId.get(t.songId);
    if (!prev) {
      bySongId.set(t.songId, entry);
    } else {
      bySongId.set(t.songId, {
        songId: t.songId,
        audio: prev.audio || entry.audio,
        lyrics:
          lyricsRank(entry.lyrics) > lyricsRank(prev.lyrics)
            ? entry.lyrics
            : prev.lyrics,
      });
    }
  }
  return [...bySongId.values()].slice(0, MAX_KNOWN_TRACKS);
};

export type OperationRequestBody = {
  apiVersion: 2;
  url: string;
  operation: {
    kind: OperationKind;
    clientOperationId: string;
    knownTracks: KnownTrackPayload[];
    actions?: { type: RepairActionType; songId: string }[];
    options: { lyrics: boolean; includePlainLyrics: boolean };
  };
};

// Cuerpo exacto de POST /api/jobs v2. actions solo viaja en repair
// (el servidor rechaza acciones fuera de repair) y sin duplicados.
export const buildOperationBody = (input: {
  url: string;
  clientOperationId: string;
  kind: OperationKind;
  knownTracks: KnownTrackPayload[];
  actions: { songId: string; type: RepairActionType }[];
}): OperationRequestBody => {
  const seen = new Set<string>();
  const actions = input.actions.filter((a) => {
    const key = `${a.type}:${a.songId}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return {
    apiVersion: 2,
    url: input.url,
    operation: {
      kind: input.kind,
      clientOperationId: input.clientOperationId,
      knownTracks: input.knownTracks.slice(0, MAX_KNOWN_TRACKS),
      ...(input.kind === 'repair' ? { actions } : {}),
      options: { lyrics: true, includePlainLyrics: true },
    },
  };
};

// lyricsState del servidor: 'synced'|'plain'|'none'|'unknown'
// (servidores viejos podían decir 'missing'). Interno: 'missing'
// es "se sabe que no hay letra"; 'unknown' no afirma nada.
export const serverLyricsStateToLocal = (
  value: string | null | undefined,
): LyricsState | null => {
  if (value === 'synced' || value === 'plain') return value;
  if (value === 'none' || value === 'missing') return 'missing';
  if (value === 'unknown') return 'unknown';
  return null;
};

// Archivos entregables de una track del job: forma canónica
// files{audio,lyrics,plainLyrics} y alias planos
// file/lyricsFile/plainLyricsFile. Se lee lo que venga.
export const trackFilesOf = (track: {
  file?: string | null;
  lyricsFile?: string | null;
  plainLyricsFile?: string | null;
  files?: {
    audio?: string | null;
    lyrics?: string | null;
    plainLyrics?: string | null;
  } | null;
}): { audio: string | null; lyrics: string | null; plainLyrics: string | null } => ({
  audio: track.files?.audio ?? track.file ?? null,
  lyrics: track.files?.lyrics ?? track.lyricsFile ?? null,
  plainLyrics: track.files?.plainLyrics ?? track.plainLyricsFile ?? null,
});

// ── Operación activa e historial ──────────────────────────────────

export type OperationPhase =
  | 'queued'
  | 'waiting-window'
  | 'egress-limited'
  | 'metadata'
  | 'planning'
  | 'downloading'
  | 'importing'
  | 'done'
  | 'failed'
  | 'cancelled';

// Esperas vivas del servidor nuevo: la operación sigue en curso y
// reintenta sola. Nunca se pintan como fallo ni se cierran como
// parcial; la app solo informa y no insiste.
export const isWaitingPhase = (phase: OperationPhase): boolean =>
  phase === 'queued' || phase === 'waiting-window' || phase === 'egress-limited';

// Fase del servidor (operation.phase: queued|metadata|plan|
// execute|done) + status del job -> fase interna. El status
// terminal manda: un job failed/cancelled puede conservar la
// última fase (execute/done) y no debe leerse como en curso.
// Contrato nuevo: status (u operation.status) puede ser queued|
// waiting_window|egress_limited|downloading|done|failed; las
// esperas mandan sobre la fase guardada (execute) porque describen
// lo que pasa ahora. Servidor viejo no manda esos status y todo
// sigue como antes.
export const operationPhaseFromServer = (
  phase: string | null | undefined,
  status: string | null | undefined,
): OperationPhase => {
  if (status === 'cancelled' || status === 'canceled') return 'cancelled';
  if (status === 'failed' || status === 'error') return 'failed';
  if (status === 'done') return 'done';
  if (status === 'egress_limited' || status === 'egress-limited') {
    return 'egress-limited';
  }
  if (status === 'waiting_window' || status === 'waiting-window') {
    return 'waiting-window';
  }
  const raw = phase ?? status;
  if (raw === 'queued' || raw === 'pending') return 'queued';
  if (raw === 'waiting_window' || raw === 'waiting-window') return 'waiting-window';
  if (raw === 'egress_limited' || raw === 'egress-limited') return 'egress-limited';
  if (raw === 'metadata') return 'metadata';
  if (raw === 'planning' || raw === 'plan') return 'planning';
  if (raw === 'importing') return 'importing';
  if (raw === 'cancelled' || raw === 'canceled') return 'cancelled';
  if (raw === 'failed' || raw === 'error') return 'failed';
  if (raw === 'done') return 'done';
  // 'execute' (servidor) / 'downloading' / 'running' y cualquier
  // fase futura desconocida con el job vivo: está trabajando.
  return 'downloading';
};

export type ActiveOperation = {
  clientOperationId: string;
  jobId: string | null;
  kind: OperationKind;
  phase: OperationPhase;
  playlistLocalId: string | null;
  playlistName: string;
  url: string | null;
  startedAt: number;
  updatedAt: number;
  total: number;
  completed: number;
  failed: number;
  currentTitle: string | null;
  errorCode: string | null;
  // Contrato nuevo: próximo intento que el servidor ya programó
  // (epoch ms) y salida asignada. Se persisten con la operación
  // para que al reabrir la app la espera se reconcilie contra el
  // job sin inventar hora ni duplicar la operación. El egressId
  // es interno: nunca se muestra tal cual.
  nextAttemptAt: number | null;
  egressId: string | null;
  // true si corre contra un servidor viejo (descarga clásica).
  legacy: boolean;
  // Buscar: carpeta destino elegida (null = Descargas/raíz) y
  // título a reproducir al terminar. undefined = operación normal.
  destFolder?: string | null;
  autoplayTitle?: string | null;
};

// ¿El parche cambia algo visible/persistible? El polling y el SSE
// reportan el mismo estado muchas veces; sin este filtro cada
// reporte era setState (re-render de consumidores) + escritura en
// AsyncStorage, y la app iba con lag durante Reparar. updatedAt
// no cuenta: solo marca actividad.
export const activePatchChanges = (
  prev: ActiveOperation,
  patch: Partial<ActiveOperation>,
): boolean =>
  (Object.keys(patch) as (keyof ActiveOperation)[]).some(
    (key) => key !== 'updatedAt' && prev[key] !== patch[key],
  );

export type HistoryEntry = {
  clientOperationId: string;
  kind: OperationKind;
  playlistName: string;
  finishedAt: number;
  // 'partial': algo quedó listo y algo con problema. Nunca se
  // pinta como éxito total (verde) aunque el job haya "terminado".
  status: 'done' | 'partial' | 'failed' | 'cancelled';
  total: number;
  completed: number;
  failed: number;
  errorCode: string | null;
  // Job del servidor que la produjo: si una espera se cerró mal
  // como parcial y el job sigue waiting en el servidor, al reabrir
  // se reconcilia contra él y la entrada se reemplaza, no se
  // duplica. Entradas viejas no lo traen (null).
  jobId?: string | null;
  nextAttemptAt?: number | null;
  egressId?: string | null;
  playlistLocalId?: string | null;
  url?: string | null;
};

// Estado real de una entrada de historial. Entradas viejas
// guardadas como 'done' con canciones con problema se leen como
// parciales: el historial ya guardado también se corrige.
export const historyStatusOf = (
  entry: Pick<HistoryEntry, 'status' | 'failed' | 'errorCode'>,
): HistoryEntry['status'] => {
  if (entry.status === 'cancelled' || entry.status === 'failed') {
    return entry.status;
  }
  if (
    entry.status === 'partial' ||
    entry.failed > 0 ||
    entry.errorCode === 'OPERATION_PARTIAL' ||
    isYouTubeLimited(entry.errorCode)
  ) {
    return 'partial';
  }
  return 'done';
};

// Resultado de una operación terminada: si algo quedó listo y
// algo falló es parcial, diga lo que diga el status del job
// (done con fallos, o failed/OPERATION_PARTIAL con descargas).
export const operationOutcomeStatus = (input: {
  cancelled: boolean;
  importFailed: boolean;
  completed: number;
  failed: number;
  jobFailed: boolean;
}): HistoryEntry['status'] => {
  if (input.cancelled) return 'cancelled';
  if (input.importFailed) return 'failed';
  if (input.failed > 0) return input.completed > 0 ? 'partial' : 'failed';
  return input.jobFailed ? 'failed' : 'done';
};

// reasonCode de la operación: el bot-check manda venga por pista,
// por operación o como errorCode del job. Si no, el código del job.
export const operationReasonCodeOf = (job: {
  errorCode?: string | null;
  reasonCode?: string | null;
  operation?: { reasonCode?: string | null; errorCode?: string | null } | null;
  tracks?: { status: string; reasonCode?: string | null }[];
}): string | null => {
  const codes = [
    job.reasonCode,
    job.operation?.reasonCode,
    job.operation?.errorCode,
    job.errorCode,
    ...(job.tracks ?? [])
      .filter((t) => t.status === 'failed')
      .map((t) => t.reasonCode),
  ];
  if (codes.some((code) => isEgressLimited(code))) return YOUTUBE_EGRESS_LIMITED;
  if (codes.some((code) => isBotCheck(code))) return YOUTUBE_BOT_CHECK;
  return job.errorCode ?? job.operation?.errorCode ?? job.reasonCode ?? null;
};

// Hasta cuándo dura el bloqueo de YouTube según lo que la app ya
// sabe (manifiesto + historial): ninguna descarga nueva se lanza
// antes, venga de la playlist que venga, porque el bloqueo es
// del servidor de casa, no de una playlist.
export const botCheckRetryAt = (
  manifest: Manifest,
  history: HistoryEntry[],
  now: number,
): number | null => {
  let retryAt: number | null = null;
  const consider = (value: number | null): void => {
    if (value !== null && value > now) {
      retryAt = retryAt === null ? value : Math.max(retryAt, value);
    }
  };
  for (const playlist of manifest.playlists) {
    for (const track of playlist.tracks) {
      consider(retryAtForFailure(track.lastFailure));
    }
  }
  for (const entry of history) {
    if (isYouTubeLimited(entry.errorCode)) {
      consider(entry.finishedAt + botCheckBackoffMs(1));
    }
  }
  return retryAt;
};

// Espera efectiva: local, salvo que capabilities pruebe PO token
// activo + circuito servidor cerrado (0 = reintentar ya). Si el
// servidor sigue con circuito abierto, manda su retryAt.
export type BotCheckCapabilities = {
  youtubePoTokenAvailable?: boolean;
  youtubeBotCheckCircuitOpen?: boolean | null;
  youtubeBotCheckRetryAfterSec?: number | null;
  youtubeBotCheckRetryAt?: string | null;
  // Contrato nuevo: capabilities.youtube.egresses ya saneado.
  // null/ausente = servidor viejo (espera local clásica); arreglo
  // (aunque vacío) = el servidor encola y espera solo, así que la
  // app no bloquea Reparar ni descarga por su cuenta.
  youtubeEgresses?: EgressHealth[] | null;
};

// Capabilities frescas mandan sobre la espera guardada: tras un
// reinicio del servidor su circuito en memoria nace cerrado y la
// espera local escalada ya no describe al servidor. Si el circuito
// sigue abierto, manda su hora, no el máximo con la espera vieja.
export const effectiveBotCheckRetryAt = (
  localRetryAt: number | null,
  caps: BotCheckCapabilities | null,
  now: number,
): number | null => {
  // Servidor nuevo con salidas: él encola (queued), espera ventana
  // y reintenta a su nextAttemptAt. Bloquear además en la app
  // convertiría una espera programada en un «fallo» para la
  // persona; 0 = se puede pedir ya, el servidor decide la ventana.
  if (Array.isArray(caps?.youtubeEgresses)) return 0;
  if (caps?.youtubeBotCheckCircuitOpen === false && (caps.youtubeBotCheckRetryAfterSec ?? 0) <= 0) {
    return 0;
  }
  if (caps?.youtubeBotCheckCircuitOpen === true) {
    const parsed = caps.youtubeBotCheckRetryAt ? Date.parse(caps.youtubeBotCheckRetryAt) : Number.NaN;
    const serverRetryAt = Number.isFinite(parsed) && parsed > now
      ? parsed
      : now + Math.max(1, caps.youtubeBotCheckRetryAfterSec ?? 0) * 1000;
    return serverRetryAt > now ? serverRetryAt : now + 30 * 60_000;
  }
  return localRetryAt !== null && localRetryAt > now ? localRetryAt : null;
};

export type OperationStartDecision =
  | {
      allowed: true;
      actions: { songId: string; type: RepairActionType }[];
      retryAt: number | null;
    }
  | {
      allowed: false;
      reason: 'bot-check' | 'offline' | 'timeout' | 'unauthorized' | 'legacy' | 'unpaired' | 'error';
      retryAt: number | null;
      message: string;
    };

// Hora local en 24 h, siempre igual en detalle, tarjetas,
// Actividad y mensajes. Sin toLocaleTimeString('es-MX', ...):
// ese locale es de 12 h (14:41 se lee «2:41 p.m.» en Node) y en
// Hermes/Android el «p.m.» puede perderse, dejando un «02:11»
// ambiguo. Los getters locales de Date no convierten a UTC ni
// dependen del Intl del motor: un instante guardado en epoch o
// ISO con Z se muestra en la hora del dispositivo. Si no es
// hoy se agrega la fecha («02:11 del 26 dic»): una espera que
// cruza medianoche no debe leerse como si ya hubiera pasado.
const MONTHS_ES = [
  'ene', 'feb', 'mar', 'abr', 'may', 'jun',
  'jul', 'ago', 'sep', 'oct', 'nov', 'dic',
] as const;

const clockText = (date: Date): string =>
  `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;

export const formatLocalTime = (
  at: number,
  now: number = Date.now(),
): string => {
  const date = new Date(at);
  const today = new Date(now);
  const sameDay =
    date.getFullYear() === today.getFullYear() &&
    date.getMonth() === today.getMonth() &&
    date.getDate() === today.getDate();
  if (sameDay) return clockText(date);
  const year =
    date.getFullYear() === today.getFullYear() ? '' : ` de ${date.getFullYear()}`;
  return `${clockText(date)} del ${date.getDate()} ${MONTHS_ES[date.getMonth()]}${year}`;
};

// Fecha + hora local 24 h para el historial de Actividad.
export const formatLocalDateTime = (
  at: number,
  now: number = Date.now(),
): string => {
  const date = new Date(at);
  const year =
    date.getFullYear() === new Date(now).getFullYear()
      ? ''
      : ` de ${date.getFullYear()}`;
  return `${date.getDate()} ${MONTHS_ES[date.getMonth()]}${year}, ${clockText(date)}`;
};

// ── Salidas de descarga (egress) ──────────────────────────────────
// capabilities.youtube.egresses[] del servidor nuevo:
// {id,kind,state,nextAttemptAt,poAvailable,proxyConfigured}.
// Se sanea a solo esos campos: si el servidor mandara IP, host o
// cualquier detalle de red, aquí se descarta y jamás llega a la UI.
// id/kind tampoco se muestran crudos: se traducen a nombres de
// salida en tercera persona.

export type EgressHealth = {
  id: string | null;
  kind: string | null;
  state: string | null;
  nextAttemptAt: number | null;
  poAvailable: boolean;
  proxyConfigured: boolean;
};

// nextAttemptAt puede venir ISO, epoch ms o epoch s según el
// servidor; todo se normaliza a epoch ms o null si no se entiende.
export const parseAttemptAt = (value: unknown): number | null => {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    // Segundos epoch rondan 1.7e9; milisegundos, 1.7e12.
    return value < 100_000_000_000 ? Math.round(value * 1000) : Math.round(value);
  }
  if (typeof value === 'string' && value.trim()) {
    // Epoch como texto («1766…» en s o ms): Date.parse no lo lee
    // y la hora se perdía sin decir por qué.
    if (/^\d+(\.\d+)?$/.test(value.trim())) {
      return parseAttemptAt(Number(value.trim()));
    }
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
};

// null = el campo no vino (servidor viejo). Arreglo = contrato
// nuevo, aunque venga vacío o con entradas inservibles.
export const sanitizeEgresses = (raw: unknown): EgressHealth[] | null => {
  if (!Array.isArray(raw)) return null;
  const out: EgressHealth[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) continue;
    out.push({
      id: str(entry.id),
      kind: str(entry.kind),
      state: str(entry.state),
      nextAttemptAt: parseAttemptAt(entry.nextAttemptAt),
      poAvailable: entry.poAvailable === true,
      proxyConfigured: entry.proxyConfigured === true,
    });
  }
  return out;
};

const EGRESS_KIND_NAMES: Record<string, string> = {
  direct: 'Salida principal',
  principal: 'Salida principal',
  home: 'Salida principal',
  main: 'Salida principal',
  warp: 'Salida alterna',
  proxy: 'Salida alterna',
  alternate: 'Salida alterna',
  backup: 'Salida alterna',
  local: 'Salida local',
  phone: 'Salida del teléfono',
  mobile: 'Salida del teléfono',
};

// Nombre visible de una salida, sin id ni host: por tipo conocido
// o por orden. Si dos salidas comparten nombre se numeran.
export const egressDisplayName = (
  egress: EgressHealth,
  index: number,
  all: EgressHealth[],
): string => {
  const base =
    EGRESS_KIND_NAMES[(egress.kind ?? '').toLowerCase()] ?? `Salida ${index + 1}`;
  const same = all.filter(
    (other) =>
      (EGRESS_KIND_NAMES[(other.kind ?? '').toLowerCase()] ?? '') === base,
  ).length;
  if (same <= 1 || base.startsWith('Salida ') && /\d+$/.test(base)) return base;
  const ordinal =
    all
      .slice(0, index + 1)
      .filter(
        (other) =>
          (EGRESS_KIND_NAMES[(other.kind ?? '').toLowerCase()] ?? '') === base,
      ).length;
  return `${base} ${ordinal}`;
};

// Estado de una salida en lenguaje humano y tercera persona, con
// la hora local del próximo intento cuando el servidor la conoce.
export const egressStateText = (
  egress: EgressHealth,
  now: number = Date.now(),
): string => {
  const state = (egress.state ?? '').toLowerCase();
  // La hora se muestra aunque ya haya vencido: si el servidor aún
  // no retoma, ocultar la hora hacía parecer terminal la espera.
  const retry =
    egress.nextAttemptAt !== null
      ? ` Próximo intento a las ${formatLocalTime(egress.nextAttemptAt, now)}.`
      : '';
  if (
    state === 'available' || state === 'ready' || state === 'ok' ||
    state === 'healthy' || state === 'idle' || state === 'active' ||
    state === 'downloading'
  ) {
    return 'Lista para descargar.';
  }
  if (
    state === 'limited' || state === 'egress_limited' ||
    state === 'egress-limited' || state === 'bot_check' ||
    state === 'bot-check' || state === 'cooldown' ||
    state === 'rate_limited' || state === 'blocked'
  ) {
    return `YouTube está limitando esta salida.${retry}`;
  }
  if (
    state === 'waiting' || state === 'waiting_window' ||
    state === 'waiting-window' || state === 'queued'
  ) {
    return `Esperando ventana.${retry}`;
  }
  if (
    state === 'unavailable' || state === 'down' || state === 'offline' ||
    state === 'disabled' || state === 'error'
  ) {
    return `No disponible por ahora.${retry}`;
  }
  return 'Estado no confirmado.';
};

// Espera de un job/operación del contrato nuevo, venga en la raíz
// del job o dentro de operation{}. Servidor viejo: todo null y la
// fase sale del status clásico.
//
// Precedencia (contrato spo corregido, 2026-12-25): el job en
// waiting_window/egress_limited es persistente y reanuda solo a
// nextAttemptAt. Esa espera manda sobre un status/phase
// failed/partial/execute que la acompañe: cerrarla como parcial
// terminal con Cuidado en 2 y sin hora fue la captura de las
// 16:40. Solo cancelada manda sobre la espera, y un done en la
// raíz manda sobre una espera anidada vieja. Servidor viejo:
// failed + YOUTUBE_BOT_CHECK sin nextAttemptAt sigue terminal.
export type OperationWait = {
  phase: OperationPhase;
  nextAttemptAt: number | null;
  egressId: string | null;
  errorCode: string | null;
  // true si el job sigue vivo esperando ventana/salida.
  waiting: boolean;
  // true solo si el job terminó de verdad (done/failed/partial/
  // cancelled sin espera viva que lo contradiga).
  terminal: boolean;
};

export type OperationWaitJob = {
  status?: string | null;
  nextAttemptAt?: unknown;
  nextRetryAt?: unknown;
  retryAt?: unknown;
  egressId?: string | null;
  errorCode?: string | null;
  reasonCode?: string | null;
  operation?: {
    kind?: string | null;
    phase?: string | null;
    status?: string | null;
    nextAttemptAt?: unknown;
    nextRetryAt?: unknown;
    retryAt?: unknown;
    egressId?: string | null;
    errorCode?: string | null;
    reasonCode?: string | null;
  } | null;
};

const waitingPhaseOf = (
  value: string | null | undefined,
): OperationPhase | null => {
  if (value === 'waiting_window' || value === 'waiting-window' || value === 'waiting') {
    return 'waiting-window';
  }
  if (value === 'egress_limited' || value === 'egress-limited') {
    return 'egress-limited';
  }
  return null;
};

export const operationWaitOf = (job: OperationWaitJob): OperationWait => {
  const op = job.operation ?? null;
  const nextAttemptAt =
    parseAttemptAt(job.nextAttemptAt) ??
    parseAttemptAt(op?.nextAttemptAt) ??
    parseAttemptAt(job.nextRetryAt) ??
    parseAttemptAt(op?.nextRetryAt) ??
    parseAttemptAt(job.retryAt) ??
    parseAttemptAt(op?.retryAt);
  const egressId = str(job.egressId) ?? str(op?.egressId);
  const errorCode =
    str(job.errorCode) ?? str(op?.errorCode) ??
    str(job.reasonCode) ?? str(op?.reasonCode);
  const cancelled =
    job.status === 'cancelled' || job.status === 'canceled' ||
    op?.status === 'cancelled' || op?.status === 'canceled';
  if (cancelled) {
    return {
      phase: 'cancelled', nextAttemptAt, egressId, errorCode,
      waiting: false, terminal: true,
    };
  }
  // Espera declarada en raíz u operation (status o phase).
  // egress_limited es más específico que waiting_window: si una
  // capa dice salida limitada, ese es el mensaje y la hora.
  const declaredCandidates = [
    waitingPhaseOf(job.status),
    waitingPhaseOf(op?.status),
    waitingPhaseOf(op?.phase),
  ];
  const declaredWait =
    declaredCandidates.find((phase) => phase === 'egress-limited') ??
    declaredCandidates.find((phase) => phase !== null) ??
    null;
  // done en la raíz con espera solo anidada = espera vieja de un
  // job que ya terminó; done no se resucita.
  const rootDone = job.status === 'done';
  // failed/partial + salida limitada + próximo intento programado
  // = espera viva aunque el status aún diga failed/partial.
  const impliedWait =
    !rootDone &&
    isEgressLimited(errorCode) &&
    nextAttemptAt !== null &&
    (job.status === 'failed' || job.status === 'error' ||
      job.status === 'partial' || op?.status === 'failed' ||
      op?.status === 'partial');
  const waitPhase = rootDone && !waitingPhaseOf(job.status)
    ? null
    : (declaredWait ?? (impliedWait ? 'egress-limited' : null));
  if (waitPhase) {
    return {
      phase: waitPhase,
      nextAttemptAt,
      egressId,
      errorCode: errorCode ?? YOUTUBE_EGRESS_LIMITED,
      waiting: true,
      terminal: false,
    };
  }
  const phase = operationPhaseFromServer(
    op?.phase ?? op?.status,
    job.status ?? op?.status ?? null,
  );
  const terminal =
    rootDone ||
    job.status === 'failed' || job.status === 'error' ||
    job.status === 'partial' ||
    phase === 'done' || phase === 'failed' || phase === 'cancelled';
  return {
    phase: job.status === 'partial' ? 'failed' : phase,
    nextAttemptAt,
    egressId,
    errorCode,
    waiting: isWaitingPhase(phase) && !terminal,
    terminal,
  };
};

// Único sitio que decide si un job terminó. Nada de sets
// terminales repartidos: un waiting jamás se cierra como parcial.
export const jobIsTerminal = (job: OperationWaitJob): boolean =>
  operationWaitOf(job).terminal;

// Reconcilia la espera recién leída con la operación persistida:
// un evento/poll que omite nextAttemptAt o egressId no borra la
// hora ya conocida mientras siga esperando; al salir de la espera
// (descargando/terminal) la hora vieja se limpia.
export const reconcileOperationWait = (
  prev: Pick<ActiveOperation, 'nextAttemptAt' | 'egressId' | 'errorCode'> | null,
  wait: OperationWait,
): Pick<ActiveOperation, 'phase' | 'nextAttemptAt' | 'egressId' | 'errorCode'> => ({
  phase: wait.phase,
  nextAttemptAt: wait.waiting
    ? (wait.nextAttemptAt ?? prev?.nextAttemptAt ?? null)
    : wait.terminal
      ? wait.nextAttemptAt
      : null,
  egressId: wait.egressId ?? (wait.waiting ? (prev?.egressId ?? null) : null),
  errorCode: wait.errorCode ?? (wait.waiting ? (prev?.errorCode ?? null) : null),
});

// Hora de la salida asignada según capabilities, respaldo cuando
// el job/evento no trae nextAttemptAt pero sí egressId.
export const nextAttemptForEgress = (
  egresses: EgressHealth[] | null | undefined,
  egressId: string | null | undefined,
): number | null => {
  if (!egresses || egresses.length === 0) return null;
  const byId = egressId
    ? egresses.find((egress) => egress.id === egressId)
    : undefined;
  if (byId) return byId.nextAttemptAt;
  // Sin id (o id que capabilities no conoce): si una sola salida
  // está limitada con hora, esa es la hora de la espera.
  const limited = egresses.filter(
    (egress) =>
      egress.nextAttemptAt !== null &&
      ['limited', 'egress_limited', 'egress-limited', 'waiting',
        'waiting_window', 'waiting-window', 'cooldown', 'bot_check']
        .includes((egress.state ?? '').toLowerCase()),
  );
  return limited.length === 1 ? limited[0].nextAttemptAt : null;
};

// Texto de espera para la operación activa. Tercera persona, hora
// local y sin pedir insistencia: el servidor reintenta solo.
export const operationWaitText = (
  phase: OperationPhase,
  nextAttemptAt: number | null,
  now: number = Date.now(),
): string | null => {
  // Con hora conocida se muestra siempre, también si ya venció y
  // el servidor aún no retoma: sin hora la espera parecía un
  // parcial terminal (captura 2026-12-25 16:40).
  const retry =
    nextAttemptAt === null
      ? ''
      : nextAttemptAt > now
        ? ` El próximo intento es a las ${formatLocalTime(nextAttemptAt, now)}.`
        : ` El próximo intento era a las ${formatLocalTime(nextAttemptAt, now)} y reanuda en cuanto el servidor lo retome.`;
  switch (phase) {
    case 'queued':
      return `En cola en el servidor de casa.${retry} No hace falta insistir: la operación sigue sola.`;
    case 'waiting-window':
      return `Esperando ventana para descargar.${retry} No hace falta insistir ni dejar la app abierta: al reabrirla, el estado se reconcilia.`;
    case 'egress-limited':
      return `YouTube está limitando esta salida. La operación espera su ventana y reintenta sola.${retry} No es un problema de la playlist.`;
    default:
      return null;
  }
};

// Decisión única al tocar Descargar/Reparar, con capabilities
// recién leídas. Nunca devuelve un rechazo sin motivo visible:
// conexión/código/servidor viejo se nombran como lo que son, no
// como espera por bot-check, y la espera lleva su hora exacta.
export const operationStartDecision = (input: {
  kind: OperationKind;
  actions: { songId: string; type: RepairActionType }[];
  mode: 'unknown' | 'v2' | 'legacy' | 'unauthorized' | 'offline' | 'timeout' | 'unpaired' | 'error';
  caps: BotCheckCapabilities | null;
  localRetryAt: number | null;
  now: number;
}): OperationStartDecision => {
  if (input.mode === 'unpaired') {
    return {
      allowed: false,
      reason: 'unpaired',
      retryAt: null,
      message: 'Este dispositivo aún no está emparejado. La invitación se pega en Ajustes, Descargas.',
    };
  }
  if (input.mode === 'unauthorized') {
    return {
      allowed: false,
      reason: 'unauthorized',
      retryAt: null,
      message: 'Falta el código de acceso o no es correcto. Se escribe en Ajustes, Descargas, y se reintenta.',
    };
  }
  if (input.mode === 'timeout') {
    return {
      allowed: false,
      reason: 'timeout',
      retryAt: null,
      message: 'El servidor de casa tarda en responder. Se reintenta.',
    };
  }
  if (input.mode === 'offline' || input.mode === 'unknown') {
    return {
      allowed: false,
      reason: 'offline',
      retryAt: null,
      message: 'Sin conexión con el servicio de descargas. Se revisa la conexión y se reintenta.',
    };
  }
  if (input.mode === 'error') {
    // El servidor respondió, pero con error (límite, fallo interno):
    // no es la conexión de este dispositivo.
    return {
      allowed: false,
      reason: 'error',
      retryAt: null,
      message: 'El servidor de casa respondió con un error. Se espera un rato y se reintenta.',
    };
  }
  if (input.mode === 'legacy' && input.kind !== 'download') {
    return {
      allowed: false,
      reason: 'legacy',
      retryAt: null,
      message: 'El servidor de casa aún no admite revisión de playlists. La descarga clásica sigue disponible desde Actividad.',
    };
  }
  const retryAt = effectiveBotCheckRetryAt(input.localRetryAt, input.caps, input.now);
  if (retryAt !== null && retryAt > input.now && input.kind !== 'check') {
    if (input.kind === 'repair') {
      const lyrics = input.actions.filter((action) => action.type === 'lyrics');
      if (lyrics.length > 0) return { allowed: true, actions: lyrics, retryAt };
    }
    return {
      allowed: false,
      reason: 'bot-check',
      retryAt,
      message: `YouTube bloqueó temporalmente las descargas del servidor de casa. Se reintenta desde las ${formatLocalTime(retryAt, input.now)}; insistir antes solo alarga el bloqueo.`,
    };
  }
  return { allowed: true, actions: input.actions, retryAt };
};

export const phaseLabel = (phase: OperationPhase): string => {
  switch (phase) {
    case 'queued':
      return 'En cola';
    case 'waiting-window':
      return 'Esperando ventana';
    case 'egress-limited':
      return 'YouTube está limitando esta salida';
    case 'metadata':
      return 'Leyendo la playlist';
    case 'planning':
      return 'Comparando con la biblioteca';
    case 'downloading':
      return 'Descargando';
    case 'importing':
      return 'Guardando en la biblioteca';
    case 'done':
      return 'Terminada';
    case 'failed':
      return 'No se completó';
    case 'cancelled':
      return 'Cancelada';
  }
};

export const operationKindLabel = (kind: OperationKind): string => {
  switch (kind) {
    case 'download':
      return 'Descarga';
    case 'check':
      return 'Revisión';
    case 'refresh':
      return 'Buscar nuevas';
    case 'repair':
      return 'Reparación';
  }
};

// ETA honesto: solo con al menos 2 pistas completadas y ritmo
// medible; si no, null (la UI no inventa minutos).
export const estimateEtaSec = (op: ActiveOperation, now: number): number | null => {
  // En cola/esperando ventana no hay ritmo que medir: el tiempo
  // transcurrido es espera del servidor, no descarga.
  if (isWaitingPhase(op.phase)) return null;
  if (op.total <= 0 || op.completed < 2 || op.completed >= op.total) return null;
  const elapsedSec = (now - op.startedAt) / 1000;
  if (elapsedSec < 5) return null;
  const perTrack = elapsedSec / op.completed;
  const remaining = op.total - op.completed - op.failed;
  if (remaining <= 0) return null;
  return Math.round(perTrack * remaining);
};

export const formatEta = (etaSec: number | null): string | null => {
  if (etaSec === null) return null;
  if (etaSec < 60) return 'menos de un minuto';
  const min = Math.round(etaSec / 60);
  return min === 1 ? 'alrededor de un minuto' : `alrededor de ${min} minutos`;
};

// El servidor spo nombra sus errores en MAYÚSCULAS_CON_GUION_BAJO
// (INVALID_URL, PLAYLIST_NOT_FOUND, RATE_LIMITED…) y la app, en
// minúsculas-con-guion. Sin traducir, un 400 del preflight caía en
// el mensaje genérico de «sin conexión» con el servidor en verde
// (27 dic). Aquí se normaliza TODO código conocido del servidor a
// un código estable de la app; los códigos viejos ya guardados en
// historial/manifiesto pasan tal cual. Un código desconocido del
// servidor es 'server-error', jamás 'offline': offline solo cuando
// de verdad no hubo respuesta.
const SERVER_ERROR_CODE_MAP: Record<string, string> = {
  UNAUTHORIZED: 'unauthorized',
  AUTH_RATE_LIMITED: 'rate-limited',
  RATE_LIMITED: 'rate-limited',
  DEEZER_RATE_LIMITED: 'rate-limited',
  SOUNDCLOUD_RATE_LIMITED: 'rate-limited',
  LYRICS_RATE_LIMITED: 'rate-limited',
  METADATA_PATHFINDER_429: 'rate-limited',
  INVALID_URL: 'invalid-url',
  INVALID_SPOTIFY_URL: 'invalid-url',
  UNSUPPORTED_SPOTIFY_TYPE: 'unsupported-type',
  PLAYLIST_NOT_FOUND: 'playlist-not-found',
  PLAYLIST_EMPTY: 'playlist-empty',
  PLAYLIST_TOO_LARGE: 'too-large',
  JOB_TOO_LARGE: 'too-large',
  ACTIONS_TOO_MANY: 'too-large',
  KNOWN_TRACKS_TOO_MANY: 'too-large',
  BODY_TOO_LARGE: 'too-large',
  DISK_SPACE_LOW: 'disk-full',
  INVALID_BODY: 'bad-request',
  INVALID_JSON: 'bad-request',
  INVALID_OPERATION: 'bad-request',
  INVALID_ACTIONS: 'bad-request',
  INVALID_KNOWN_TRACKS: 'bad-request',
  INVALID_OPTIONS: 'bad-request',
  INVALID_CLIENT_OPERATION_ID: 'bad-request',
  UNSUPPORTED_API_VERSION: 'bad-request',
  IDEMPOTENCY_KEY_REUSED: 'bad-request',
  JOB_NOT_FOUND: 'job-not-found',
  FILE_NOT_FOUND: 'job-not-found',
  JOB_ALREADY_FINISHED: 'job-state',
  JOB_NOT_FINISHED: 'job-state',
  JOB_CANCELLED: 'cancelled',
  JOB_TIMEOUT: 'timeout',
  JOB_ABORTED: 'interrupted',
  SERVER_RESTARTED: 'interrupted',
  TOO_MANY_ACTIVE_JOBS: 'too-many-active',
  INVALID_SEARCH: 'invalid-search',
  CATALOG_SEARCH_FAILED: 'catalog-failed',
  SERVER_QUEUE_FULL: 'queue-full',
  PROCESS_TIMEOUT: 'timeout',
  TRACK_SEARCH_TIMEOUT: 'timeout',
  COVER_TIMEOUT: 'timeout',
  JOB_FAILED: 'download-failed',
  OPERATION_FAILED: 'download-failed',
  DOWNLOAD_FAILED: 'download-failed',
  TRACK_DOWNLOAD_FAILED: 'download-failed',
  ALL_SOURCES_FAILED: 'download-failed',
  DEEZER_AUTH: 'deezer-auth',
  DEEZER_NOT_READABLE: 'not-found',
  DEEZER_NO_MATCH: 'not-found',
  SOUNDCLOUD_NO_MATCH: 'not-found',
  SOUNDCLOUD_DRM: 'drm',
  YOUTUBE_NO_MATCH: 'not-found',
  YTDLP_NO_MATCH: 'not-found',
  YTDLP_SABR_ONLY: 'sabr-only',
  LYRICS_NOT_FOUND: 'lyrics-missing',
  LYRICS_PLAIN_ONLY: 'lyrics-missing',
  LYRICS_FETCH_FAILED: 'lyrics-missing',
};

export const normalizeErrorCode = (
  code: string | null | undefined,
): string => {
  if (!code) return 'unknown';
  const mapped = SERVER_ERROR_CODE_MAP[code];
  if (mapped) return mapped;
  // Códigos que la app ya usa tal cual (espera de YouTube, parcial).
  if (
    code === YOUTUBE_BOT_CHECK ||
    code === YOUTUBE_EGRESS_LIMITED ||
    code === 'OPERATION_PARTIAL'
  ) {
    return code;
  }
  if (code.startsWith('METADATA_') || code.startsWith('SPOTDL_')) {
    return 'metadata-failed';
  }
  if (code === 'SPOTIFY_CLIENT_TOKEN_FAILED') return 'metadata-failed';
  if (
    code.startsWith('DEEZER_') ||
    code === 'DEEMIX_DOWN' ||
    code.startsWith('SOUNDCLOUD_')
  ) {
    return 'backup-source-failed';
  }
  if (
    code.startsWith('YOUTUBE_PROXY_') ||
    code.startsWith('PO_TOKEN_') ||
    code === 'FFMPEG_UNAVAILABLE' ||
    code === 'FFPROBE_UNAVAILABLE' ||
    code === 'PYTHON_NOT_FOUND' ||
    code === 'CONFIG_NOT_FOUND' ||
    code === 'INVALID_CONFIG'
  ) {
    return 'server-config';
  }
  // Código del servidor que esta versión no conoce: el servidor
  // respondió, así que no es un problema de conexión.
  if (/^[A-Z][A-Z0-9_]*$/.test(code)) return 'server-error';
  // Código propio de la app (actual o de historial viejo).
  return code;
};

// errorCode del servidor/operación -> texto humano con acción.
// Nunca se muestra el código crudo como explicación.
// Un 401/403 no es "sin conexión": el servidor respondió y rechazó
// el código. Pasa al probar en Expo Go, cuyo almacenamiento es otro
// que el del APK: puede migrar la dirección sin el código guardado
// en la app instalada. La UI debe pedir el código, no culpar la red.
// Igual con cualquier otro status: si hubo respuesta HTTP, el modo
// es 'error', no 'offline'.
export type ServerProbeMode = 'legacy' | 'unauthorized' | 'offline' | 'timeout' | 'error';
export const serverModeForProbe = (
  status: number | null,
  online: boolean,
  errorCode?: string | null,
): ServerProbeMode =>
  errorCode === 'timeout'
    ? 'timeout'
    : status === 401 || status === 403
      ? 'unauthorized'
      : online
      ? 'legacy'
      : status !== null && status > 0
        ? 'error'
        : 'offline';

export const humanError = (errorCode: string | null): string => {
  switch (normalizeErrorCode(errorCode)) {
    case 'unauthorized':
    case 'access-code':
      return 'El código de acceso no es correcto. Se revisa en Ajustes, Descargas.';
    case 'not-paired':
      return 'Este dispositivo aún no está emparejado con el servidor de casa. La invitación se pega en Ajustes, Descargas.';
    case 'timeout':
      return 'El servidor de casa tarda en responder. Se reintenta.';
    case 'offline':
    case 'network':
      return 'Sin conexión con el servicio de descargas. Se revisa la conexión y se reintenta.';
    case 'rate-limited':
      return 'Se alcanzó el límite de descargas por ahora. Se reintenta en un rato.';
    case 'too-many-active':
      return 'Ya hay descargas en curso en este dispositivo. Se espera a que termine una y se reintenta.';
    case 'queue-full':
      return 'La cola de descargas del servidor de casa está llena por ahora. Se espera a que avance y se reintenta.';
    case 'invalid-search':
      return 'Se escribe al menos dos letras para buscar.';
    case 'catalog-failed':
      return 'No se pudo consultar el catálogo de música. Se reintenta en unos minutos.';
    case YOUTUBE_EGRESS_LIMITED:
      return 'YouTube está limitando esta salida de descarga. No es un problema de la playlist: la operación espera su ventana y reintenta sola.';
    case YOUTUBE_BOT_CHECK:
      return 'YouTube bloqueó temporalmente las descargas del servidor de casa. No es un problema de la playlist: se espera y se reintenta más tarde.';
    case 'OPERATION_PARTIAL':
      return 'Quedó parcial: algunas canciones no se pudieron bajar. El detalle está en Cuidado.';
    case 'invalid-url':
      return 'Ese link no es válido. Se pega un link de playlist, álbum o canción de Spotify.';
    case 'not-found':
      return 'No se encontró una versión confiable de esa canción.';
    case 'wrong-version':
      return 'La versión encontrada no coincidía con la original.';
    case 'cancelled':
      return 'La operación se canceló. Lo ya guardado se conserva.';
    case 'import-failed':
      return 'Se descargó, pero no se pudo guardar en la biblioteca. Se reintenta sin perder lo anterior.';
    case 'server-old':
      return 'El servidor de casa aún no admite revisión de playlists. La descarga clásica sigue disponible.';
    case 'playlist-not-found':
      return 'Esa playlist o álbum no existe en Spotify o no es público. Se revisa el link y se pega otro.';
    case 'unsupported-type':
      return 'Ese link no es de playlist, álbum o canción. Se pega uno de esos tres.';
    case 'playlist-empty':
      return 'Esa playlist no tiene canciones para descargar.';
    case 'too-large':
      return 'Es demasiado para una sola descarga. Se prueba con una playlist más chica.';
    case 'disk-full':
      return 'El servidor de casa se quedó sin espacio para guardar la descarga. Se libera espacio y se reintenta.';
    case 'bad-request':
      return 'El servidor de casa rechazó la petición. Se reintenta; si se repite, conviene actualizar la app y el servidor.';
    case 'job-not-found':
      return 'Esa operación ya no está en el servidor de casa. Se puede pedir de nuevo desde la playlist.';
    case 'job-state':
      return 'Esa operación ya cambió de estado en el servidor de casa. Se revisa en Actividad.';
    case 'interrupted':
      return 'La operación quedó interrumpida antes de terminar. Se puede reintentar desde la playlist.';
    case 'download-failed':
      return 'No se pudo descargar. El detalle por canción está en Cuidado y se puede reintentar.';
    case 'metadata-failed':
      return 'No se pudo leer la lista de canciones en Spotify. Se reintenta en unos minutos.';
    case 'deezer-auth':
      return 'La fuente de respaldo necesita renovar su acceso en el servidor de casa. Mientras tanto, las demás fuentes siguen trabajando.';
    case 'backup-source-failed':
      return 'La fuente de respaldo no pudo entregar esa canción. Se reintenta más tarde desde Cuidado.';
    case 'drm':
      return 'Esa canción está protegida en la fuente de respaldo y no se puede bajar de ahí.';
    case 'sabr-only':
      return 'YouTube solo ofrece esa canción en un formato que por ahora no se puede descargar. Se reintenta más tarde desde Cuidado.';
    case 'lyrics-missing':
      return 'No se encontró una letra confiable para esa canción. Se vuelve a buscar más adelante.';
    case 'server-config':
      return 'El servidor de casa necesita un ajuste para completar esto. La biblioteca local sigue funcionando.';
    case 'server-error':
      return 'El servidor de casa respondió con un error. Se reintenta en unos minutos.';
    default:
      return 'No se pudo completar. Se reintenta en unos minutos.';
  }
};

// Aviso discreto de la sesión de rescate (capabilities.deezer.session
// del servidor): solo cuando vence pronto o ya venció la estimación.
// Sin fecha configurada, servidor viejo o estado ok → null, sin
// aviso falso. Texto llano, sin jerga (nada de ARL/Deemix aquí).
export type RescueSession = {
  state: string;
  daysLeft: number | null;
};

export const sanitizeRescueSession = (raw: unknown): RescueSession | null => {
  if (!isRecord(raw) || typeof raw.state !== 'string') return null;
  return {
    state: raw.state,
    daysLeft: typeof raw.daysLeft === 'number' ? raw.daysLeft : null,
  };
};

export const rescueSessionNotice = (
  session: RescueSession | null | undefined,
): string | null => {
  if (!session) return null;
  if (session.state === 'expired') {
    return 'La sesión de rescate venció y hay que renovarla en el servidor de casa. Las demás fuentes siguen trabajando.';
  }
  if (session.state === 'expiring') {
    const days =
      session.daysLeft !== null && session.daysLeft > 0
        ? ` en unos ${session.daysLeft} día${session.daysLeft === 1 ? '' : 's'}`
        : ' pronto';
    return `La sesión de rescate vence${days}; hay que renovarla en el servidor de casa.`;
  }
  return null;
};

export const sanitizeActiveOperation = (raw: unknown): ActiveOperation | null => {
  if (!isRecord(raw)) return null;
  const id = str(raw.clientOperationId);
  if (!id) return null;
  const kind: OperationKind =
    raw.kind === 'check' || raw.kind === 'refresh' || raw.kind === 'repair'
      ? raw.kind
      : 'download';
  const phases: OperationPhase[] = [
    'queued', 'waiting-window', 'egress-limited', 'metadata',
    'planning', 'downloading', 'importing',
    'done', 'failed', 'cancelled',
  ];
  const phase = phases.includes(raw.phase as OperationPhase)
    ? (raw.phase as OperationPhase)
    : 'queued';
  return {
    clientOperationId: id,
    jobId: str(raw.jobId),
    kind,
    phase,
    playlistLocalId: str(raw.playlistLocalId),
    playlistName: str(raw.playlistName) ?? 'Playlist',
    url: str(raw.url),
    startedAt: num(raw.startedAt) ?? 0,
    updatedAt: num(raw.updatedAt) ?? 0,
    total: Math.max(0, Math.floor(num(raw.total) ?? 0)),
    completed: Math.max(0, Math.floor(num(raw.completed) ?? 0)),
    failed: Math.max(0, Math.floor(num(raw.failed) ?? 0)),
    currentTitle: str(raw.currentTitle),
    errorCode: str(raw.errorCode),
    nextAttemptAt: parseAttemptAt(raw.nextAttemptAt),
    egressId: str(raw.egressId),
    legacy: raw.legacy === true,
    destFolder:
      raw.destFolder === null ? null : str(raw.destFolder) ?? undefined,
    autoplayTitle: str(raw.autoplayTitle),
  };
};

export const sanitizeHistory = (raw: unknown): HistoryEntry[] => {
  if (!Array.isArray(raw)) return [];
  const out: HistoryEntry[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) continue;
    const id = str(entry.clientOperationId);
    if (!id) continue;
    out.push({
      clientOperationId: id,
      kind:
        entry.kind === 'check' || entry.kind === 'refresh' || entry.kind === 'repair'
          ? entry.kind
          : 'download',
      playlistName: str(entry.playlistName) ?? 'Playlist',
      finishedAt: num(entry.finishedAt) ?? 0,
      status:
        entry.status === 'failed' ||
        entry.status === 'cancelled' ||
        entry.status === 'partial'
          ? entry.status
          : 'done',
      total: Math.max(0, Math.floor(num(entry.total) ?? 0)),
      completed: Math.max(0, Math.floor(num(entry.completed) ?? 0)),
      failed: Math.max(0, Math.floor(num(entry.failed) ?? 0)),
      errorCode: str(entry.errorCode),
      jobId: str(entry.jobId),
      nextAttemptAt: parseAttemptAt(entry.nextAttemptAt),
      egressId: str(entry.egressId),
      playlistLocalId: str(entry.playlistLocalId),
      url: str(entry.url),
    });
  }
  return out
    .map((entry) => ({ ...entry, status: historyStatusOf(entry) }))
    .slice(0, 50);
};

// ── Invitación de emparejamiento ──────────────────────────────────
// Código pegable que lleva la dirección del servidor y el código de
// acceso, para no incrustar la dirección en la app. Es un secreto de
// círculo cerrado: se comparte en persona, no se publica.

export type PairingInvite = { serverUrl: string; accessCode: string };

const b64urlEncode = (text: string): string => {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

const b64urlDecode = (value: string): string | null => {
  try {
    const padded = value.replace(/-/g, '+').replace(/_/g, '/');
    const binary = atob(padded + '='.repeat((4 - (padded.length % 4)) % 4));
    const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
};

export const encodeInvite = (invite: PairingInvite): string =>
  `SPLAY1.${b64urlEncode(JSON.stringify({ v: 1, u: invite.serverUrl, c: invite.accessCode }))}`;

export const decodeInvite = (text: string): PairingInvite | null => {
  const trimmed = text.trim();
  if (!trimmed.startsWith('SPLAY1.')) return null;
  const decoded = b64urlDecode(trimmed.slice('SPLAY1.'.length));
  if (!decoded) return null;
  try {
    const parsed = JSON.parse(decoded) as Record<string, unknown>;
    const serverUrl = str(parsed.u);
    if (!serverUrl || !/^https?:\/\//i.test(serverUrl)) return null;
    return {
      serverUrl: serverUrl.replace(/\/$/, ''),
      accessCode: typeof parsed.c === 'string' ? parsed.c : '',
    };
  } catch {
    return null;
  }
};

// Remapeo de identidad: favoritos (lista), estadísticas y offsets
// (mapas) pasan de la clave legada a la estable sin perder datos;
// si ambas existen, se fusionan (conteo mayor, fecha más reciente).
export const remapIdList = (ids: string[], idMap: Map<string, string>): string[] => {
  const out: string[] = [];
  for (const id of ids) {
    const next = idMap.get(id) ?? id;
    if (!out.includes(next)) out.push(next);
  }
  return out;
};

export const remapStatMap = <T extends { count: number; lastAt: number }>(
  stats: Record<string, T>,
  idMap: Map<string, string>,
): Record<string, T> => {
  const out: Record<string, T> = {};
  for (const [id, stat] of Object.entries(stats)) {
    const next = idMap.get(id) ?? id;
    const prev = out[next];
    out[next] = prev
      ? {
          ...prev,
          count: Math.max(prev.count, stat.count),
          lastAt: Math.max(prev.lastAt, stat.lastAt),
        }
      : stat;
  }
  return out;
};

export const remapOffsetMap = <T extends { source: string }>(
  offsets: Record<string, T>,
  idMap: Map<string, string>,
): Record<string, T> => {
  const out: Record<string, T> = {};
  for (const [id, entry] of Object.entries(offsets)) {
    const next = idMap.get(id) ?? id;
    const prev = out[next];
    // El ajuste manual gana sobre el automático al fusionar.
    if (!prev || (entry.source === 'manual' && prev.source !== 'manual')) {
      out[next] = entry;
    }
  }
  return out;
};
