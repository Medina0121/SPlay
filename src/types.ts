// Tipos compartidos de S!Play.

export type Track = {
  // Clave estable: "song:<songId>" si la playlist vinculada conoce
  // la canción; si no, el id legado por URI. Favoritos, estadísticas
  // y offset de letra usan esta clave y sobreviven a reemplazos.
  id: string;
  legacyId: string;
  songId: string | null;
  playlistLocalId: string | null;
  title: string;
  artist: string;
  // Carpeta = playlist ("Banda", "Guar", "Descargas", raíz = "Música").
  collection: string;
  // URI reproducible: content:// (SAF) o file:// (descargas de la app).
  uri: string;
  fileName: string;
  // URI del .lrc hermano, si existe.
  lyricsUri: string | null;
  // Letra sin sincronizar (.lyrics.txt), si existe.
  plainLyricsUri: string | null;
  source: 'carpeta' | 'descargas' | 'interna';
  // Vista previa de Buscar (30 s, URL temporal): no es biblioteca,
  // no cuenta estadísticas.
  preview?: boolean;
  coverUrl?: string | null;
};

export type Collection = {
  name: string;
  tracks: Track[];
  // Playlist vinculada del manifiesto que respalda esta colección.
  playlistLocalId: string | null;
  folder: string;
};

export type LyricLine = {
  time: number; // segundos
  text: string;
};

export type JobTrackStatus =
  | 'ok'
  | 'failed'
  | 'skipped'
  | 'pending'
  | 'planned'
  | 'present'
  | 'downloading';

export type JobTrack = {
  songId?: string | null;
  album?: string | null;
  durationSec?: number | null;
  action?: string | null;
  diff?: string | null;
  localState?: string | null;
  lyricsState?: string | null;
  lyricsFile?: string | null;
  plainLyricsFile?: string | null;
  // Forma canónica v2 de archivos entregables (rutas relativas al
  // job); lyricsFile/plainLyricsFile son sus alias planos.
  files?: {
    audio: string | null;
    lyrics: string | null;
    plainLyrics: string | null;
  } | null;
  plain?: boolean;
  quality?: { bitrateKbps?: number | null; codec?: string | null } | null;
  reasonCode?: string | null;
  title: string;
  artists: string[];
  status: JobTrackStatus | string;
  source: 'official' | 'reupload' | 'unknown' | string;
  lyrics: boolean;
  // Ruta relativa dentro del job: "Carpeta/Artista - Título.opus" en
  // playlist/álbum, plana en track suelto.
  file: string | null;
  reason: string | null;
  // Portada de Spotify (https) si el servidor la conoce.
  coverUrl?: string | null;
  // % real cuando se conoce: 0 en espera, 100 lista, null
  // indeterminado mientras descarga (sin % honesto por pista).
  progress?: number | null;
};

export type JobCollection = {
  // Nombre original de la playlist/álbum, para mostrar.
  name: string;
  // Nombre de carpeta saneado: la subcarpeta real en el job y el
  // nombre que se crea en la biblioteca al importar.
  folder: string;
  kind: 'playlist' | 'album' | 'track' | string;
  spotifyId?: string | null;
  url?: string | null;
};

export type JobSummary = {
  total: number;
  ok: number;
  failed: number;
  withLyrics: number;
  official: number;
  reuploads: number;
  // Resumen v2 separado del clásico (summary.operation).
  operation?: OperationResultCounts | null;
};

// Conteos del plan v2 (operation.plan) y del resultado
// (operation.result / summary.operation). Fixture compartida:
// tests/fixtures/splay-contract-v2.json.
export type OperationPlanCounts = {
  total: number;
  download: number;
  lyrics: number;
  replaceAudio: number;
  none: number;
  new: number;
  missingAudio: number;
  missingLyrics: number;
  plainLyrics: number;
  upToDate: number;
};

export type OperationResultCounts = {
  total: number;
  planned: number;
  downloaded: number;
  lyricsOnly: number;
  replaced: number;
  skipped: number;
  present: number;
  failed: number;
  withSyncedLyrics: number;
  withPlainLyrics: number;
  withoutLyrics: number;
};

export type JobDetail = {
  id: string;
  url: string;
  // Clásico: queued|running|done|failed|cancelled. Contrato nuevo
  // de salidas: queued|waiting_window|egress_limited|downloading|
  // done|failed. waiting_window/egress_limited NO son terminales:
  // el servidor reintenta solo a nextAttemptAt.
  status: string;
  createdAt: string;
  tracks: JobTrack[];
  summary: JobSummary | null;
  error: string | null;
  errorCode?: string | null;
  // Motivo exacto de la operación (p. ej. YOUTUBE_BOT_CHECK o
  // YOUTUBE_EGRESS_LIMITED), también por pista en
  // JobTrack.reasonCode.
  reasonCode?: string | null;
  // Contrato nuevo: próximo intento programado (ISO o epoch) y
  // salida asignada (interno, no se muestra crudo).
  nextAttemptAt?: string | number | null;
  nextRetryAt?: string | number | null;
  retryAt?: string | number | null;
  egressId?: string | null;
  collection?: JobCollection | null;
  clientOperationId?: string | null;
  apiVersion?: number;
  operation?: {
    // kind: download|check|refresh|repair
    kind: string;
    // phase: queued|metadata|plan|execute|done
    phase: string;
    // status nuevo, si el servidor lo manda dentro de operation.
    status?: string | null;
    nextAttemptAt?: string | number | null;
    nextRetryAt?: string | number | null;
    retryAt?: string | number | null;
    egressId?: string | null;
    reasonCode?: string | null;
    errorCode?: string | null;
    plan?: OperationPlanCounts | null;
    result?: OperationResultCounts | null;
  } | null;
};

export type Settings = {
  // Dirección completa del servicio de descargas. Por defecto el
  // servidor de casa (HTTPS); en Avanzado se puede volver al local
  // de Termux (http://127.0.0.1:3000) sin código.
  serverUrl: string;
  accessCode: string;
  serverHost: string; // biblioteca local para transmitir a TV
  serverPort: string;
  // URI SAF de la carpeta de música elegida por el usuario.
  musicDirUri: string | null;
};

export type TabKey = 'inicio' | 'buscar' | 'actividad' | 'karaoke' | 'ajustes';
