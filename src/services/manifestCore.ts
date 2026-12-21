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
  lastFailure: { at: number; reasonCode: string } | null;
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
};

export const LOW_BITRATE_KBPS = 96;

// Calcula los pendientes desde el manifiesto + presencia real de
// archivos (presentFiles: fileName en minúsculas que el escaneo vio).
// No inventa: sin revisión remota no afirma "versión incorrecta".
export const careIssues = (
  playlist: ManifestPlaylist,
  presentFiles: Set<string> | null,
): CareIssue[] => {
  const issues: CareIssue[] = [];
  const byIdentity = new Map<string, ManifestTrack[]>();
  for (const track of playlist.tracks) {
    const key = `${normalizeText(track.artists.join(' '))}::${normalizeText(track.title)}`;
    const list = byIdentity.get(key) ?? [];
    list.push(track);
    byIdentity.set(key, list);
  }

  for (const track of playlist.tracks) {
    const filePresent =
      track.fileName !== null &&
      (presentFiles === null || presentFiles.has(track.fileName.toLowerCase()));
    if (!track.localOnly && !filePresent) {
      issues.push({
        kind: 'missing-audio',
        songId: track.songId,
        title: track.title,
        detail: 'Falta el audio en este dispositivo.',
        action: 'download-missing',
      });
    }
    if (filePresent && track.lyricsState === 'missing') {
      issues.push({
        kind: 'missing-lyrics',
        songId: track.songId,
        title: track.title,
        detail: 'Sin letra.',
        action: 'lyrics',
      });
    }
    if (filePresent && track.lyricsState === 'plain') {
      issues.push({
        kind: 'plain-lyrics',
        songId: track.songId,
        title: track.title,
        detail: 'Letra sin sincronizar; se puede buscar la sincronizada.',
        action: 'lyrics',
      });
    }
    if (track.lastDiff === 'wrong-version') {
      issues.push({
        kind: 'wrong-version',
        songId: track.songId,
        title: track.title,
        detail: 'La revisión marcó una versión distinta a la original.',
        action: 'replace-audio',
      });
    }
    const bitrate = track.quality?.bitrateKbps ?? null;
    if (
      filePresent &&
      (track.lastDiff === 'low-quality' ||
        (bitrate !== null && bitrate > 0 && bitrate < LOW_BITRATE_KBPS))
    ) {
      issues.push({
        kind: 'low-quality',
        songId: track.songId,
        title: track.title,
        detail:
          bitrate !== null
            ? `Calidad baja (${Math.round(bitrate)} kbps).`
            : 'La revisión marcó calidad baja.',
        action: 'replace-audio',
      });
    }
    if (track.removedFromRemoteAt !== null) {
      issues.push({
        kind: 'removed-from-remote',
        songId: track.songId,
        title: track.title,
        detail: 'Ya no está en la playlist de origen. El archivo se conserva.',
        action: null,
      });
    } else if (track.localOnly) {
      issues.push({
        kind: 'local-only',
        songId: track.songId,
        title: track.title,
        detail: 'Solo está en este dispositivo; no aparece en el origen.',
        action: null,
      });
    }
    if (track.lastFailure && !filePresent) {
      issues.push({
        kind: 'failed',
        songId: track.songId,
        title: track.title,
        detail: 'El último intento no se completó.',
        action: 'download-missing',
      });
    }
  }

  for (const group of byIdentity.values()) {
    if (group.length < 2) continue;
    for (const track of group) {
      issues.push({
        kind: 'duplicate',
        songId: track.songId,
        title: track.title,
        detail: 'Hay más de una copia con el mismo título y artista.',
        action: null,
      });
    }
  }
  return issues;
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
  | 'metadata'
  | 'planning'
  | 'downloading'
  | 'importing'
  | 'done'
  | 'failed'
  | 'cancelled';

// Fase del servidor (operation.phase: queued|metadata|plan|
// execute|done) + status del job -> fase interna. El status
// terminal manda: un job failed/cancelled puede conservar la
// última fase (execute/done) y no debe leerse como en curso.
export const operationPhaseFromServer = (
  phase: string | null | undefined,
  status: string | null | undefined,
): OperationPhase => {
  if (status === 'cancelled' || status === 'canceled') return 'cancelled';
  if (status === 'failed' || status === 'error') return 'failed';
  if (status === 'done') return 'done';
  const raw = phase ?? status;
  if (raw === 'queued' || raw === 'pending') return 'queued';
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
  // true si corre contra un servidor viejo (descarga clásica).
  legacy: boolean;
};

export type HistoryEntry = {
  clientOperationId: string;
  kind: OperationKind;
  playlistName: string;
  finishedAt: number;
  status: 'done' | 'failed' | 'cancelled';
  total: number;
  completed: number;
  failed: number;
  errorCode: string | null;
};

export const phaseLabel = (phase: OperationPhase): string => {
  switch (phase) {
    case 'queued':
      return 'En espera';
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

// errorCode del servidor/operación -> texto humano con acción.
// Nunca se muestra el código crudo como explicación.
// Un 401/403 no es "sin conexión": el servidor respondió y rechazó
// el código. Pasa al probar en Expo Go, cuyo almacenamiento es otro
// que el del APK: puede migrar la dirección sin el código guardado
// en la app instalada. La UI debe pedir el código, no culpar la red.
export type ServerProbeMode = 'legacy' | 'unauthorized' | 'offline';
export const serverModeForProbe = (
  status: number | null,
  online: boolean,
): ServerProbeMode =>
  status === 401 || status === 403
    ? 'unauthorized'
    : online
      ? 'legacy'
      : 'offline';

export const humanError = (errorCode: string | null): string => {
  switch (errorCode) {
    case 'unauthorized':
    case 'access-code':
      return 'El código de acceso no es correcto. Se revisa en Ajustes, Descargas.';
    case 'not-paired':
      return 'Este dispositivo aún no está emparejado con el servidor de casa. La invitación se pega en Ajustes, Descargas.';
    case 'offline':
    case 'network':
      return 'Sin conexión con el servicio de descargas. Se revisa la conexión y se reintenta.';
    case 'rate-limited':
      return 'Se alcanzó el límite de descargas por ahora. Se reintenta en un rato.';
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
    default:
      return 'No se pudo completar. Se reintenta en unos minutos.';
  }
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
    'queued', 'metadata', 'planning', 'downloading', 'importing',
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
    legacy: raw.legacy === true,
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
        entry.status === 'failed' || entry.status === 'cancelled'
          ? entry.status
          : 'done',
      total: Math.max(0, Math.floor(num(entry.total) ?? 0)),
      completed: Math.max(0, Math.floor(num(entry.completed) ?? 0)),
      failed: Math.max(0, Math.floor(num(entry.failed) ?? 0)),
      errorCode: str(entry.errorCode),
    });
  }
  return out.slice(0, 50);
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
