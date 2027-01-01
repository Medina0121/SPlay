// Núcleo puro de Buscar: resultados del catálogo del servidor
// (Deezer público vía spo), coincidencia con la biblioteca local y
// pista de vista previa para el reproductor existente. Sin red ni
// React: se prueba con node --test.

import type { Collection, Track } from '../types';

export type CatalogTrack = {
  deezerId: number;
  title: string;
  version: string | null;
  artist: string;
  album: string | null;
  albumId: number | null;
  durationSec: number | null;
  isrc: string | null;
  coverUrl: string | null;
  previewUrl: string | null;
  readable: boolean;
  explicit: boolean;
};

export type CatalogAlbum = {
  deezerId: number;
  title: string;
  artist: string | null;
  coverUrl: string | null;
  trackCount: number | null;
  releaseDate: string | null;
};

export type CatalogArtist = {
  deezerId: number;
  name: string;
  coverUrl: string | null;
  albumCount: number | null;
};

export type SearchType = 'track' | 'album' | 'artist';

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null =>
  typeof v === 'string' && v ? v : null;
const num = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v : null;

export const sanitizeCatalogTrack = (raw: unknown): CatalogTrack | null => {
  if (!isRecord(raw)) return null;
  const deezerId = num(raw.deezerId);
  const title = str(raw.title);
  const artist = str(raw.artist);
  if (!deezerId || !title || !artist) return null;
  return {
    deezerId,
    title,
    version: str(raw.version),
    artist,
    album: str(raw.album),
    albumId: num(raw.albumId),
    durationSec: num(raw.durationSec),
    isrc: str(raw.isrc),
    coverUrl: str(raw.coverUrl),
    previewUrl: str(raw.previewUrl),
    readable: raw.readable !== false,
    explicit: raw.explicit === true,
  };
};

export const sanitizeCatalogAlbum = (raw: unknown): CatalogAlbum | null => {
  if (!isRecord(raw)) return null;
  const deezerId = num(raw.deezerId);
  const title = str(raw.title);
  if (!deezerId || !title) return null;
  return {
    deezerId,
    title,
    artist: str(raw.artist),
    coverUrl: str(raw.coverUrl),
    trackCount: num(raw.trackCount),
    releaseDate: str(raw.releaseDate),
  };
};

export const sanitizeCatalogArtist = (raw: unknown): CatalogArtist | null => {
  if (!isRecord(raw)) return null;
  const deezerId = num(raw.deezerId);
  const name = str(raw.name);
  if (!deezerId || !name) return null;
  return {
    deezerId,
    name,
    coverUrl: str(raw.coverUrl),
    albumCount: num(raw.albumCount),
  };
};

export const catalogTitleOf = (track: CatalogTrack): string =>
  track.version ? `${track.title} ${track.version}`.trim() : track.title;

const normalizeName = (value: string): string =>
  value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

// ¿Ya está en la biblioteca? Título+artista normalizados; el primer
// artista basta (la biblioteca guarda "A, B" y el catálogo "A").
// Índice precalculado una vez por biblioteca: buscar fila por fila
// normalizando cientos de títulos en cada render hacía lento el
// toque en Buscar.
export type LibraryIndex = Map<string, Track>;

export const libraryIndexOf = (collections: Collection[]): LibraryIndex => {
  const index: LibraryIndex = new Map();
  for (const collection of collections) {
    for (const local of collection.tracks) {
      const key = `${normalizeName(local.title)}|${normalizeName(local.artist.split(',')[0])}`;
      if (!index.has(key)) index.set(key, local);
    }
  }
  return index;
};

export const findInLibraryIndex = (
  track: CatalogTrack,
  index: LibraryIndex,
): Track | null => {
  const artist = normalizeName(track.artist.split(',')[0]);
  return (
    index.get(`${normalizeName(catalogTitleOf(track))}|${artist}`) ??
    index.get(`${normalizeName(track.title)}|${artist}`) ??
    null
  );
};

export const findInLibrary = (
  track: CatalogTrack,
  collections: Collection[],
): Track | null => findInLibraryIndex(track, libraryIndexOf(collections));

// Vista previa en el reproductor existente: pista sintética con la
// URL temporal de 30 s. preview=true para no contar estadísticas ni
// tratarla como biblioteca.
export const previewTrackOf = (track: CatalogTrack): Track | null => {
  if (!track.previewUrl) return null;
  return {
    id: `preview:${track.deezerId}`,
    legacyId: `preview:${track.deezerId}`,
    songId: null,
    playlistLocalId: null,
    title: catalogTitleOf(track),
    artist: track.artist,
    collection: 'Vista previa',
    uri: track.previewUrl,
    fileName: '',
    lyricsUri: null,
    plainLyricsUri: null,
    source: 'descargas',
    preview: true,
    coverUrl: track.coverUrl,
  };
};

export const formatDuration = (sec: number | null): string | null => {
  if (sec === null || sec <= 0) return null;
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
};

// Búsquedas recientes locales y sugerencias para que Buscar no
// amanezca muerto: tocar una dispara la búsqueda de canciones.
export const RECENT_SEARCHES_KEY = 'splay:recent-searches';
export const MAX_RECENT_SEARCHES = 8;

export const pushRecentSearch = (list: string[], query: string): string[] => {
  const q = query.trim();
  if (q.length < 2) return list;
  const rest = list.filter((item) => item.toLowerCase() !== q.toLowerCase());
  return [q, ...rest].slice(0, MAX_RECENT_SEARCHES);
};

export const sanitizeRecentSearches = (raw: unknown): string[] => {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const q = item.trim();
    if (q.length < 2 || q.length > 80) continue;
    if (out.some((seen) => seen.toLowerCase() === q.toLowerCase())) continue;
    out.push(q);
    if (out.length >= MAX_RECENT_SEARCHES) break;
  }
  return out;
};

export const SEARCH_SUGGESTIONS: readonly string[] = [
  'Cumbia',
  'Banda',
  'Reguetón',
  'Rock en español',
  'Pop',
  'Norteño',
  'Electrónica',
  'Baladas',
];
