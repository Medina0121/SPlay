// Ajuste de sincronía de letra por canción, solo en el cliente:
// el .lrc en disco nunca se toca.
//
// Signo: offsetSegundos se SUMA al tiempo de reproducción para
// decidir qué línea se muestra (tiempo efectivo = tiempo + offset).
// - Letra ADELANTADA (se muestra antes de que se cante): offset
//   negativo, porque hay que esperar más para mostrarla.
// - Letra ATRASADA (se muestra después): offset positivo.
//
// Origen: 'manual' (ajuste del usuario, gana siempre) o 'auto'
// (detectado por autoSync contra LRCLIB). Una entrada auto con
// seconds=0 significa "ya se revisó y estaba bien": no se vuelve
// a consultar hasta que venza el plazo de revisión.

import AsyncStorage from '@react-native-async-storage/async-storage';

export type LyricsOffsetSource = 'manual' | 'auto';
export type LyricsOffsetEntry = {
  seconds: number;
  source: LyricsOffsetSource;
  checkedAt: number;
};
export type LyricsOffsets = Record<string, LyricsOffsetEntry>;

const KEY = 'splay-lyrics-offsets-v2';
const LEGACY_KEY = 'splay-lyrics-offsets-v1';
export const MAX_OFFSET_SEC = 15;
// Una canción revisada sin hallazgo se vuelve a revisar al mes:
// LRCLIB puede ganar la versión correcta con el tiempo.
export const AUTO_RECHECK_MS = 30 * 24 * 60 * 60 * 1000;

export const clampOffset = (seconds: number): number =>
  Math.max(-MAX_OFFSET_SEC, Math.min(MAX_OFFSET_SEC, Math.round(seconds * 10) / 10));

export const loadLyricsOffsets = async (): Promise<LyricsOffsets> => {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, Partial<LyricsOffsetEntry>>;
      const clean: LyricsOffsets = {};
      if (parsed && typeof parsed === 'object') {
        for (const [id, entry] of Object.entries(parsed)) {
          if (entry && typeof entry.seconds === 'number' && Number.isFinite(entry.seconds)) {
            clean[id] = {
              seconds: clampOffset(entry.seconds),
              source: entry.source === 'auto' ? 'auto' : 'manual',
              checkedAt: typeof entry.checkedAt === 'number' ? entry.checkedAt : 0,
            };
          }
        }
      }
      return clean;
    }
    // Migración v1: números sueltos eran ajustes manuales.
    const legacy = await AsyncStorage.getItem(LEGACY_KEY);
    if (!legacy) return {};
    const parsed = JSON.parse(legacy) as Record<string, unknown>;
    const migrated: LyricsOffsets = {};
    if (parsed && typeof parsed === 'object') {
      for (const [id, value] of Object.entries(parsed)) {
        if (typeof value === 'number' && Number.isFinite(value) && value !== 0) {
          migrated[id] = { seconds: clampOffset(value), source: 'manual', checkedAt: 0 };
        }
      }
    }
    return migrated;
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
