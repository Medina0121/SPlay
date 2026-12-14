// Biblioteca local sin duplicar: lee la carpeta compartida que ya
// usa spo en Termux (~/storage/music/Spotify/<Playlist>/ con .opus
// + .lrc) vía Storage Access Framework de Android, más la carpeta
// propia de la app donde caen las descargas importadas de jobs.
//
// SAF en expo-file-system SDK 58 vive en el módulo legacy
// ('expo-file-system/legacy'): requestDirectoryPermissionsAsync pide
// la carpeta una vez y Android persiste el permiso; readDirectoryAsync
// lista URIs content://. En TV el selector SAF puede no existir en
// todos los boxes: si falla, la UI lo dice y queda la ruta de
// descargas + servidor por IP como respaldo.

import { Platform } from 'react-native';
import { Directory, File, Paths } from 'expo-file-system';
import { StorageAccessFramework } from 'expo-file-system/legacy';
import type { Collection, Track } from '../types';

const AUDIO_EXTS = ['.opus', '.mp3', '.m4a', '.ogg', '.flac', '.wav'];
export const DOWNLOADS_COLLECTION = 'Descargas';
export const ROOT_COLLECTION = 'Música';

const extOf = (name: string): string => {
  const i = name.lastIndexOf('.');
  return i >= 0 ? name.slice(i).toLowerCase() : '';
};

const baseOf = (name: string): string => {
  const i = name.lastIndexOf('.');
  return i >= 0 ? name.slice(0, i) : name;
};

// "Artista - Título.opus" -> artista/título. Sin guion, todo título.
export const parseFileName = (fileName: string): { artist: string; title: string } => {
  const base = baseOf(fileName);
  const sep = base.indexOf(' - ');
  if (sep <= 0) return { artist: 'Artista desconocido', title: base };
  return { artist: base.slice(0, sep).trim(), title: base.slice(sep + 3).trim() };
};

// Nombre visible desde una URI SAF: último segmento decodificado.
const nameFromUri = (uri: string): string => {
  let decoded = uri;
  try { decoded = decodeURIComponent(uri); } catch { /* nombre con % suelto: se usa tal cual */ }
  const tail = decoded.split('/').filter(Boolean).pop() ?? decoded;
  // Las URIs de documento traen "primary:Music/Spotify/Banda/x.opus".
  return tail.includes(':') ? (tail.split(':').pop() ?? tail) : tail;
};

const toTrack = (
  uri: string,
  fileName: string,
  collection: string,
  lyricsUri: string | null,
  source: Track['source'],
): Track => {
  const { artist, title } = parseFileName(fileName);
  return {
    id: `${source}:${uri}`,
    title,
    artist,
    collection,
    uri,
    fileName,
    lyricsUri,
    source,
  };
};

// Pide la carpeta de música al usuario (solo Android). Devuelve la
// URI SAF persistible o null si canceló / no hay selector.
export const pickMusicDirectory = async (): Promise<string | null> => {
  if (Platform.OS !== 'android') return null;
  const result = await StorageAccessFramework.requestDirectoryPermissionsAsync();
  return result.granted ? result.directoryUri : null;
};

const scanSafFolder = async (
  dirUri: string,
  collection: string,
  depth: number,
): Promise<Track[]> => {
  const entries = await StorageAccessFramework.readDirectoryAsync(dirUri);
  const lyricsByBase = new Map<string, string>();
  const audios: { uri: string; name: string }[] = [];
  const subdirs: { uri: string; name: string }[] = [];

  for (const uri of entries) {
    const name = nameFromUri(uri);
    const ext = extOf(name);
    if (ext === '.lrc') {
      lyricsByBase.set(baseOf(name).toLowerCase(), uri);
    } else if (AUDIO_EXTS.includes(ext)) {
      audios.push({ uri, name });
    } else if (
      depth === 0 &&
      !['.txt', '.jpg', '.jpeg', '.png', '.json', '.log', '.pdf', '.zip'].includes(ext)
    ) {
      // Carpeta posible (también con punto en el nombre, p. ej.
      // "Rock 2.0"); si no era carpeta, el catch de abajo la ignora.
      subdirs.push({ uri, name });
    }
  }

  const tracks = audios.map((a) =>
    toTrack(a.uri, a.name, collection, lyricsByBase.get(baseOf(a.name).toLowerCase()) ?? null, 'carpeta'),
  );

  // Un nivel de subcarpetas = playlists. `logs` se ignora: es estado
  // del motor, no música.
  for (const sub of subdirs) {
    if (sub.name.toLowerCase() === 'logs') continue;
    try {
      tracks.push(...(await scanSafFolder(sub.uri, sub.name, depth + 1)));
    } catch {
      // Entrada que no era carpeta (o sin permiso): se ignora.
    }
  }
  return tracks;
};

// Carpeta propia de la app para descargas importadas de jobs.
export const downloadsDirectory = (): Directory =>
  new Directory(Paths.document, 'splay-descargas');

const scanDownloads = (): Track[] => {
  const dir = downloadsDirectory();
  if (!dir.exists) return [];
  const entries = dir.list();
  const lyricsByBase = new Map<string, string>();
  const audios: File[] = [];
  for (const entry of entries) {
    if (!(entry instanceof File)) continue;
    const ext = extOf(entry.name);
    if (ext === '.lrc') lyricsByBase.set(baseOf(entry.name).toLowerCase(), entry.uri);
    else if (AUDIO_EXTS.includes(ext)) audios.push(entry);
  }
  return audios.map((f) =>
    toTrack(f.uri, f.name, DOWNLOADS_COLLECTION, lyricsByBase.get(baseOf(f.name).toLowerCase()) ?? null, 'descargas'),
  );
};

export type LibraryResult = {
  collections: Collection[];
  totalTracks: number;
  withLyrics: number;
  // Error legible si la carpeta SAF no se pudo leer (permiso revocado…).
  folderError: string | null;
};

export const scanLibrary = async (musicDirUri: string | null): Promise<LibraryResult> => {
  const tracks: Track[] = [];
  let folderError: string | null = null;

  if (musicDirUri) {
    try {
      tracks.push(...(await scanSafFolder(musicDirUri, ROOT_COLLECTION, 0)));
    } catch {
      folderError =
        'No se pudo leer la carpeta de música. Vuelve a elegirla en Ajustes (el permiso pudo revocarse).';
    }
  }
  try {
    tracks.push(...scanDownloads());
  } catch {
    // Carpeta de descargas ilegible: la biblioteca SAF sigue viva.
  }

  const byCollection = new Map<string, Track[]>();
  for (const track of tracks) {
    const list = byCollection.get(track.collection) ?? [];
    list.push(track);
    byCollection.set(track.collection, list);
  }
  const collections = [...byCollection.entries()]
    .map(([name, list]) => ({
      name,
      tracks: list.sort((a, b) =>
        `${a.artist} ${a.title}`.localeCompare(`${b.artist} ${b.title}`, 'es'),
      ),
    }))
    .sort((a, b) => a.name.localeCompare(b.name, 'es'));

  return {
    collections,
    totalTracks: tracks.length,
    withLyrics: tracks.filter((t) => t.lyricsUri).length,
    folderError,
  };
};

// Lee el .lrc de una pista (SAF o archivo local). Null si no hay.
export const readLyrics = async (track: Track): Promise<string | null> => {
  if (!track.lyricsUri) return null;
  try {
    if (track.lyricsUri.startsWith('content://')) {
      return await StorageAccessFramework.readAsStringAsync(track.lyricsUri);
    }
    return await new File(track.lyricsUri).text();
  } catch {
    return null;
  }
};
