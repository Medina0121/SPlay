// Ajuste de sincronía de letra por canción, solo en el cliente:
// el .lrc en disco nunca se toca.
//
// Signo: offsetSegundos se SUMA al tiempo de reproducción para
// decidir qué línea se muestra (tiempo efectivo = tiempo + offset).
// - Letra ADELANTADA (se muestra antes de que se cante): offset
//   negativo, porque hay que esperar más para mostrarla.
// - Letra ATRASADA (se muestra después): offset positivo.
// La UI lo explica con esas palabras para no pensar el signo.

import AsyncStorage from '@react-native-async-storage/async-storage';

export type LyricsOffsets = Record<string, number>;

const KEY = 'splay-lyrics-offsets-v1';
export const MAX_OFFSET_SEC = 15;

export const clampOffset = (seconds: number): number =>
  Math.max(-MAX_OFFSET_SEC, Math.min(MAX_OFFSET_SEC, Math.round(seconds * 10) / 10));

export const loadLyricsOffsets = async (): Promise<LyricsOffsets> => {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return {};
    const clean: LyricsOffsets = {};
    for (const [id, value] of Object.entries(parsed)) {
      if (typeof value === 'number' && Number.isFinite(value) && value !== 0) {
        clean[id] = clampOffset(value);
      }
    }
    return clean;
  } catch {
    return {};
  }
};

export const saveLyricsOffsets = async (offsets: LyricsOffsets): Promise<void> => {
  await AsyncStorage.setItem(KEY, JSON.stringify(offsets)).catch(() => undefined);
};

export const formatOffset = (seconds: number): string => {
  if (seconds === 0) return 'Sin ajuste';
  const sign = seconds > 0 ? '+' : '−';
  return `${sign}${Math.abs(seconds).toFixed(1)} s`;
};
