// Biblioteca local sin duplicar. Tres fuentes, una sola lista:
//  1) Carpeta elegida por la persona (SAF): la que ya usa spo en
//     Termux, con subcarpetas = playlists viejas. En celular
//     Android, las descargas nuevas del servidor también van ahí.
//  2) Biblioteca interna de la app: subcarpeta por playlist
//     descargada/vinculada, sin pedir permisos de carpeta. Es el
//     destino cuando no hay carpeta elegida (o en TV), y lo que ya
//     se descargó ahí se migra a la carpeta elegida al escanear.
//  3) Descargas sueltas legadas (carpeta plana anterior).
//
// Una playlist puede vivir en 1+2 a la vez (vincular una carpeta
// vieja no mueve archivos; lo nuevo baja a la interna) y se muestra
// como una sola colección. El manifiesto aporta la identidad
// estable (songId) y la letra que viva en la otra fuente.

import { Platform } from 'react-native';
import { Directory, File, Paths } from 'expo-file-system';
import { StorageAccessFramework } from 'expo-file-system/legacy';
import type { Collection, Track } from '../types';
import {
  sanitizeFolderName,
  stableTrackKey,
  type Manifest,
  type ManifestPlaylist,
} from './manifestCore';
import { mapBounded } from './sharedLibraryCore';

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

const isPlainLyrics = (name: string): boolean =>
  name.toLowerCase().endsWith('.lyrics.txt');
const plainBaseOf = (name: string): string => name.slice(0, -'.lyrics.txt'.length);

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
  return tail.includes(':') ? (tail.split(':').pop() ?? tail) : tail;
};

type RawTrack = Omit<Track, 'id' | 'songId' | 'playlistLocalId'>;

const toRawTrack = (
  uri: string,
  fileName: string,
  collection: string,
  lyricsUri: string | null,
  plainLyricsUri: string | null,
  source: Track['source'],
): RawTrack => {
  const { artist, title } = parseFileName(fileName);
  return {
    legacyId: `${source}:${uri}`,
    title,
    artist,
    collection,
    uri,
    fileName,
    lyricsUri,
    plainLyricsUri,
    source,
  };
};

export const pickMusicDirectory = async (): Promise<string | null> => {
  if (Platform.OS !== 'android') return null;
  const result = await StorageAccessFramework.requestDirectoryPermissionsAsync();
  return result.granted ? result.directoryUri : null;
};

const scanSafFolder = async (
  dirUri: string,
  collection: string,
  depth: number,
): Promise<RawTrack[]> => {
  const entries = await StorageAccessFramework.readDirectoryAsync(dirUri);
  const lyricsByBase = new Map<string, string>();
  const plainByBase = new Map<string, string>();
  const audios: { uri: string; name: string }[] = [];
  const subdirs: { uri: string; name: string }[] = [];

  for (const uri of entries) {
    const name = nameFromUri(uri);
    const ext = extOf(name);
    if (ext === '.lrc') {
      lyricsByBase.set(baseOf(name).toLowerCase(), uri);
    } else if (isPlainLyrics(name)) {
      plainByBase.set(plainBaseOf(name).toLowerCase(), uri);
    } else if (AUDIO_EXTS.includes(ext)) {
      audios.push({ uri, name });
    } else if (
      depth === 0 &&
      !['.txt', '.jpg', '.jpeg', '.png', '.json', '.log', '.pdf', '.zip'].includes(ext)
    ) {
      subdirs.push({ uri, name });
    }
  }

  const tracks = audios.map((a) =>
    toRawTrack(
      a.uri,
      a.name,
      collection,
      lyricsByBase.get(baseOf(a.name).toLowerCase()) ?? null,
      plainByBase.get(baseOf(a.name).toLowerCase()) ?? null,
      'carpeta',
    ),
  );

  // Subcarpetas en paralelo acotado: en serie, cada playlist
  // esperaba el listado SAF de la anterior y el arranque tardaba
  // casi un minuto con la biblioteca real.
  const visible = subdirs.filter((sub) => sub.name.toLowerCase() !== 'logs');
  const perSubdir = await mapBounded(visible, 4, async (sub) => {
    try {
      return await scanSafFolder(sub.uri, sub.name, depth + 1);
    } catch {
      // Entrada que no era carpeta (o sin permiso): se ignora.
      return [] as RawTrack[];
    }
  });
  for (const list of perSubdir) tracks.push(...list);
  return tracks;
};

// Carpeta propia legada de descargas sueltas.
export const downloadsDirectory = (): Directory =>
  new Directory(Paths.document, 'splay-descargas');

// Biblioteca interna: una subcarpeta por playlist.
export const internalLibraryDirectory = (): Directory =>
  new Directory(Paths.document, 'splay-biblioteca');

export const internalPlaylistDirectory = (folder: string): Directory =>
  new Directory(internalLibraryDirectory(), sanitizeFolderName(folder));

const scanLocalFolder = (
  dir: Directory,
  collection: string,
  source: Track['source'],
): RawTrack[] => {
  if (!dir.exists) return [];
  const lyricsByBase = new Map<string, string>();
  const plainByBase = new Map<string, string>();
  const audios: File[] = [];
  for (const entry of dir.list()) {
    if (!(entry instanceof File)) continue;
    // Respaldos de reemplazo y temporales no son canciones.
    if (entry.name.includes('.bak-') || entry.name.endsWith('.tmp')) continue;
    const ext = extOf(entry.name);
    if (ext === '.lrc') lyricsByBase.set(baseOf(entry.name).toLowerCase(), entry.uri);
    else if (isPlainLyrics(entry.name)) {
      plainByBase.set(plainBaseOf(entry.name).toLowerCase(), entry.uri);
    } else if (AUDIO_EXTS.includes(ext)) audios.push(entry);
  }
  return audios.map((f) =>
    toRawTrack(
      f.uri,
      f.name,
      collection,
      lyricsByBase.get(baseOf(f.name).toLowerCase()) ?? null,
      plainByBase.get(baseOf(f.name).toLowerCase()) ?? null,
      source,
    ),
  );
};

const scanInternalLibrary = (): RawTrack[] => {
  const root = internalLibraryDirectory();
  if (!root.exists) return [];
  const tracks: RawTrack[] = [];
  for (const entry of root.list()) {
    if (entry instanceof Directory) {
      tracks.push(...scanLocalFolder(entry, entry.name, 'interna'));
    }
  }
  return tracks;
};

export type LibraryResult = {
  collections: Collection[];
  totalTracks: number;
  withLyrics: number;
  folderError: string | null;
  // Archivos presentes por carpeta (minúsculas), para Cuidado.
  presentByFolder: Map<string, Set<string>>;
};

// Aplica el manifiesto sobre lo escaneado: identidad estable,
// colección unificada por playlist y letra cruzada entre fuentes.
// Si el mismo songId aparece en carpeta vieja e interna (reemplazo
// guardado en interna), gana la interna y la copia vieja no se
// duplica en la lista (el archivo sigue donde estaba).
const applyManifest = (
  raw: RawTrack[],
  manifest: Manifest | null,
): { tracks: Track[]; playlistByCollection: Map<string, ManifestPlaylist> } => {
  const playlistByCollection = new Map<string, ManifestPlaylist>();
  if (!manifest || manifest.playlists.length === 0) {
    return {
      tracks: raw.map((t) => ({ ...t, id: t.legacyId, songId: null, playlistLocalId: null })),
      playlistByCollection,
    };
  }

  // folder (minúsculas) + fileName (minúsculas) -> entrada manifiesto
  type Entry = { playlist: ManifestPlaylist; songId: string; title: string; artists: string[] };
  const byFile = new Map<string, Entry>();
  for (const playlist of manifest.playlists) {
    playlistByCollection.set(playlist.folder.toLowerCase(), playlist);
    playlistByCollection.set(playlist.name.toLowerCase(), playlist);
    for (const track of playlist.tracks) {
      if (!track.fileName) continue;
      const folder = (track.folder ?? playlist.folder).toLowerCase();
      byFile.set(`${folder}::${track.fileName.toLowerCase()}`, {
        playlist,
        songId: track.songId,
        title: track.title,
        artists: track.artists,
      });
    }
  }

  const enriched: Track[] = raw.map((t) => {
    const entry = byFile.get(`${t.collection.toLowerCase()}::${t.fileName.toLowerCase()}`);
    if (!entry) {
      const playlist = playlistByCollection.get(t.collection.toLowerCase()) ?? null;
      return {
        ...t,
        id: t.legacyId,
        songId: null,
        playlistLocalId: playlist?.localId ?? null,
        collection: playlist?.name ?? t.collection,
      };
    }
    return {
      ...t,
      id: stableTrackKey(entry.songId, t.legacyId),
      songId: entry.songId,
      playlistLocalId: entry.playlist.localId,
      collection: entry.playlist.name,
      title: entry.title || t.title,
      artist: entry.artists.join(', ') || t.artist,
    };
  });

  // Dedupe por songId real: interna > carpeta > descargas.
  const rank = (t: Track): number =>
    t.source === 'interna' ? 0 : t.source === 'carpeta' ? 1 : 2;
  const bestBySong = new Map<string, Track>();
  const withoutSong: Track[] = [];
  for (const track of enriched) {
    if (!track.songId || track.songId.startsWith('local:')) {
      withoutSong.push(track);
      continue;
    }
    const prev = bestBySong.get(track.songId);
    if (!prev || rank(track) < rank(prev)) {
      // La letra de la copia perdedora puede ser la única: se hereda.
      const merged: Track = prev
        ? {
            ...track,
            lyricsUri: track.lyricsUri ?? prev.lyricsUri,
            plainLyricsUri: track.plainLyricsUri ?? prev.plainLyricsUri,
          }
        : track;
      bestBySong.set(track.songId, merged);
    } else if (prev && !prev.lyricsUri && track.lyricsUri) {
      bestBySong.set(track.songId, { ...prev, lyricsUri: track.lyricsUri });
    }
  }
  return { tracks: [...withoutSong, ...bestBySong.values()], playlistByCollection };
};

export const scanLibrary = async (
  musicDirUri: string | null,
  manifest: Manifest | null = null,
): Promise<LibraryResult> => {
  const raw: RawTrack[] = [];
  let folderError: string | null = null;

  if (musicDirUri) {
    try {
      raw.push(...(await scanSafFolder(musicDirUri, ROOT_COLLECTION, 0)));
    } catch {
      folderError =
        'No se pudo leer la carpeta de música. Se vuelve a elegir en Ajustes (el permiso pudo revocarse).';
    }
  }
  try {
    raw.push(...scanInternalLibrary());
  } catch {
    // Interna ilegible: la carpeta elegida sigue viva.
  }
  try {
    raw.push(...scanLocalFolder(downloadsDirectory(), DOWNLOADS_COLLECTION, 'descargas'));
  } catch {
    // Descargas legadas ilegibles: el resto sigue vivo.
  }

  const presentByFolder = new Map<string, Set<string>>();
  for (const track of raw) {
    const key = track.collection.toLowerCase();
    const set = presentByFolder.get(key) ?? new Set<string>();
    set.add(track.fileName.toLowerCase());
    presentByFolder.set(key, set);
  }

  const { tracks, playlistByCollection } = applyManifest(raw, manifest);

  const byCollection = new Map<string, Track[]>();
  for (const track of tracks) {
    const list = byCollection.get(track.collection) ?? [];
    list.push(track);
    byCollection.set(track.collection, list);
  }
  // Playlists del manifiesto sin archivos aún (descarga fallida o
  // todo faltante) también existen como colección vacía: Cuidado
  // necesita dónde mostrar los faltantes.
  if (manifest) {
    for (const playlist of manifest.playlists) {
      if (!byCollection.has(playlist.name)) byCollection.set(playlist.name, []);
    }
  }

  const collections = [...byCollection.entries()]
    .map(([name, list]) => {
      const playlist = playlistByCollection.get(name.toLowerCase()) ?? null;
      return {
        name,
        folder: playlist?.folder ?? name,
        playlistLocalId: playlist?.localId ?? null,
        tracks: list.sort((a, b) =>
          `${a.artist} ${a.title}`.localeCompare(`${b.artist} ${b.title}`, 'es'),
        ),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'es'));

  return {
    collections,
    totalTracks: tracks.length,
    withLyrics: tracks.filter((t) => t.lyricsUri).length,
    folderError,
    presentByFolder,
  };
};

// Lee la letra sincronizada (.lrc) de una pista. Null si no hay.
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

// Lee la letra sin sincronizar (.lyrics.txt). Null si no hay.
export const readPlainLyrics = async (track: Track): Promise<string | null> => {
  if (!track.plainLyricsUri) return null;
  try {
    if (track.plainLyricsUri.startsWith('content://')) {
      return await StorageAccessFramework.readAsStringAsync(track.plainLyricsUri);
    }
    return await new File(track.plainLyricsUri).text();
  } catch {
    return null;
  }
};
