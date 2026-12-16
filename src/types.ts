// Tipos compartidos de S!Play.

export type Track = {
  id: string;
  title: string;
  artist: string;
  // Carpeta = playlist ("Banda", "Guar", "Descargas", raíz = "Música").
  collection: string;
  // URI reproducible: content:// (SAF) o file:// (descargas de la app).
  uri: string;
  fileName: string;
  // URI del .lrc hermano, si existe.
  lyricsUri: string | null;
  source: 'carpeta' | 'descargas';
};

export type Collection = {
  name: string;
  tracks: Track[];
};

export type LyricLine = {
  time: number; // segundos
  text: string;
};

export type JobTrackStatus = 'ok' | 'failed' | 'skipped' | 'pending' | 'downloading';

export type JobTrack = {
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
};

export type JobSummary = {
  total: number;
  ok: number;
  failed: number;
  withLyrics: number;
  official: number;
  reuploads: number;
};

export type JobDetail = {
  id: string;
  url: string;
  status: string;
  createdAt: string;
  tracks: JobTrack[];
  summary: JobSummary | null;
  error: string | null;
  collection?: JobCollection | null;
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

export type TabKey = 'musica' | 'descargas' | 'karaoke' | 'ajustes';
