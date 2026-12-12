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
  file: string | null;
  reason: string | null;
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
};

export type Settings = {
  serverHost: string; // "127.0.0.1" (Termux en el mismo celular) o IP LAN
  serverPort: string;
  // URI SAF de la carpeta de música elegida por el usuario.
  musicDirUri: string | null;
};

export type TabKey = 'musica' | 'descargas' | 'karaoke' | 'ajustes';
