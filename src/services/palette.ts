// Paleta REAL de la portada para fondos, también en Expo Go:
// expo-image-manipulator reduce la portada ya extraída a una
// miniatura PNG de 24x24 (trabajo nativo, fuera del hilo JS) y
// paletteCore decodifica esos píxeles en JS para sacar dominante
// y acento, atenuados para fondo oscuro con texto legible.
// Se calcula una vez por canción y se cachea en AsyncStorage.
// Si algo falla, fallback al degradado por bytes de cover.ts.

import AsyncStorage from '@react-native-async-storage/async-storage';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import type { Track } from '../types';
import { base64ToBytes, coverPalette, getCoverUri } from './cover';
import { decodePngPixels, paletteFromPixels } from './paletteCore';

export type CoverPalette = {
  colors: readonly [string, string, string];
  source: 'real' | 'bytes';
  dominant: string | null;
};

const CACHE_KEY = 'splay-cover-palettes-v1';
const memory = new Map<string, CoverPalette>();
let diskCache: Record<string, CoverPalette> | null = null;

const loadDiskCache = async (): Promise<Record<string, CoverPalette>> => {
  if (diskCache) return diskCache;
  try {
    const raw = await AsyncStorage.getItem(CACHE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Record<string, CoverPalette>) : {};
    diskCache = parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    diskCache = {};
  }
  return diskCache;
};

const saveDiskCache = (): void => {
  if (!diskCache) return;
  // Acotado: si crece demasiado se queda con las últimas 400.
  const entries = Object.entries(diskCache).slice(-400);
  diskCache = Object.fromEntries(entries);
  AsyncStorage.setItem(CACHE_KEY, JSON.stringify(diskCache)).catch(() => undefined);
};

// Paleta ya calculada en esta sesión, sin esperar red ni disco:
// permite teñir en el primer frame y no saltar de color tarde.
export const peekCoverPalette = (trackId: string): CoverPalette | null =>
  memory.get(trackId) ?? null;

export const getCoverPalette = async (track: Track): Promise<CoverPalette> => {
  const hit = memory.get(track.id);
  if (hit) return hit;
  const disk = await loadDiskCache();
  const cached = disk[track.id];
  if (cached?.colors?.length === 3) {
    memory.set(track.id, cached);
    return cached;
  }
  try {
    const uri = track.coverUrl ?? (await getCoverUri(track));
    if (uri) {
      const thumb = await manipulateAsync(
        uri,
        [{ resize: { width: 24, height: 24 } }],
        { format: SaveFormat.PNG, base64: true },
      );
      if (thumb.base64) {
        const decoded = decodePngPixels(base64ToBytes(thumb.base64));
        const real = decoded ? paletteFromPixels(decoded.pixels) : null;
        if (real) {
          const palette: CoverPalette = {
            colors: real.colors,
            source: 'real',
            dominant: real.dominant,
          };
          memory.set(track.id, palette);
          disk[track.id] = palette;
          saveDiskCache();
          return palette;
        }
      }
    }
  } catch {
    // Sin miniatura/píxeles: fallback honesto por bytes.
  }
  const fallback: CoverPalette = {
    colors: await coverPalette(track),
    source: 'bytes',
    dominant: null,
  };
  memory.set(track.id, fallback);
  return fallback;
};
