// Caché de la última biblioteca escaneada, en lógica pura.
//
// Al abrir, la app pintaba 0 canciones hasta terminar migración +
// reparación + escaneo SAF en serie (casi un minuto en el celular
// de Arturo). Con esta caché se pinta al instante lo último
// conocido y el escaneo refresca en segundo plano: si un archivo
// ya no existe, desaparece al terminar el escaneo, sin bloquear
// el arranque. La caché solo vale para la misma carpeta elegida;
// cambiar de carpeta la invalida.

import type { Collection, Track } from '../types';

export type LibraryCache = {
  version: 1;
  savedAt: number;
  musicDirUri: string | null;
  collections: Collection[];
  totalTracks: number;
  withLyrics: number;
};

const MAX_COLLECTIONS = 300;
const MAX_TRACKS = 20000;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const str = (value: unknown): string | null =>
  typeof value === 'string' && value.length > 0 ? value : null;

const sanitizeTrack = (raw: unknown, collection: string): Track | null => {
  if (!isRecord(raw)) return null;
  const id = str(raw.id);
  const uri = str(raw.uri);
  const fileName = str(raw.fileName);
  if (!id || !uri || !fileName) return null;
  const source =
    raw.source === 'carpeta' || raw.source === 'descargas' || raw.source === 'interna'
      ? raw.source
      : null;
  if (!source) return null;
  return {
    id,
    legacyId: str(raw.legacyId) ?? id,
    songId: str(raw.songId),
    playlistLocalId: str(raw.playlistLocalId),
    title: str(raw.title) ?? fileName,
    artist: str(raw.artist) ?? 'Artista desconocido',
    collection,
    uri,
    fileName,
    lyricsUri: str(raw.lyricsUri),
    plainLyricsUri: str(raw.plainLyricsUri),
    source,
  };
};

export const sanitizeLibraryCache = (raw: unknown): LibraryCache | null => {
  if (!isRecord(raw) || raw.version !== 1) return null;
  if (!Array.isArray(raw.collections)) return null;
  const collections: Collection[] = [];
  let totalTracks = 0;
  let withLyrics = 0;
  for (const entry of raw.collections.slice(0, MAX_COLLECTIONS)) {
    if (!isRecord(entry)) continue;
    const name = str(entry.name);
    if (!name || !Array.isArray(entry.tracks)) continue;
    const tracks: Track[] = [];
    for (const rawTrack of entry.tracks) {
      if (totalTracks >= MAX_TRACKS) break;
      const track = sanitizeTrack(rawTrack, name);
      if (!track) continue;
      tracks.push(track);
      totalTracks += 1;
      if (track.lyricsUri) withLyrics += 1;
    }
    collections.push({
      name,
      folder: str(entry.folder) ?? name,
      playlistLocalId: str(entry.playlistLocalId),
      tracks,
    });
  }
  return {
    version: 1,
    savedAt: typeof raw.savedAt === 'number' ? raw.savedAt : 0,
    musicDirUri: typeof raw.musicDirUri === 'string' ? raw.musicDirUri : null,
    collections,
    // Los conteos se recalculan de lo saneado: un total guardado
    // corrupto no debe pintar un número que no cuadra.
    totalTracks,
    withLyrics,
  };
};

export const buildLibraryCache = (input: {
  musicDirUri: string | null;
  collections: Collection[];
  savedAt: number;
}): LibraryCache => {
  const tracks = input.collections.flatMap((collection) => collection.tracks);
  return {
    version: 1,
    savedAt: input.savedAt,
    musicDirUri: input.musicDirUri,
    collections: input.collections,
    totalTracks: tracks.length,
    withLyrics: tracks.filter((track) => track.lyricsUri).length,
  };
};

// La caché solo se pinta si es de la carpeta hoy elegida: pintar la
// biblioteca de otra carpeta sería mentir sobre lo que hay.
export const libraryCacheApplies = (
  cache: LibraryCache | null,
  musicDirUri: string | null,
): cache is LibraryCache =>
  cache !== null && cache.musicDirUri === musicDirUri;

// Archivos presentes por carpeta desde la caché, para que Cuidado
// y las operaciones no crean que falta todo mientras escanea.
export const presentByFolderFromCache = (
  cache: LibraryCache,
): Map<string, Set<string>> => {
  const present = new Map<string, Set<string>>();
  for (const collection of cache.collections) {
    for (const key of [collection.name.toLowerCase(), collection.folder.toLowerCase()]) {
      const set = present.get(key) ?? new Set<string>();
      for (const track of collection.tracks) {
        set.add(track.fileName.toLowerCase());
      }
      present.set(key, set);
    }
  }
  return present;
};
