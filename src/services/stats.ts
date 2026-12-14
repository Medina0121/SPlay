// Contador local de reproducciones significativas y recientes
// (AsyncStorage). Una reproducción cuenta solo cuando se escucha
// de verdad: 30 s o la mitad de la canción, lo que sea menor.
// "Más escuchadas" ordena por count; "Recientes", por lastAt
// (cuándo se alcanzó ese umbral por última vez). No se mezclan.
//
// Migración: se conserva la clave y la forma v1
// ({ [trackId]: { count, lastAt } }), así que el historial
// existente se lee tal cual y solo se sanea (números válidos).
// Los conteos viejos se sumaban al arrancar la canción y no hay
// forma de recalcularlos: quedan como base y los nuevos ya son
// significativos.

import AsyncStorage from '@react-native-async-storage/async-storage';

export type PlayStat = { count: number; lastAt: number };
export type PlayStats = Record<string, PlayStat>;

const KEY = 'splay-play-stats-v1';

export const MEANINGFUL_MAX_SEC = 30;

// Segundos de escucha real para que una reproducción cuente.
// Sin duración conocida se piden los 30 s completos.
export const meaningfulThresholdSec = (durationSec: number): number =>
  durationSec > 0
    ? Math.min(MEANINGFUL_MAX_SEC, durationSec / 2)
    : MEANINGFUL_MAX_SEC;

// Deja solo entradas utilizables sin perder las válidas: un
// count/lastAt corrupto no debe tirar todo el historial.
export const sanitizePlayStats = (raw: unknown): PlayStats => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const stats: PlayStats = {};
  for (const [id, value] of Object.entries(raw)) {
    if (!id || !value || typeof value !== 'object') continue;
    const { count, lastAt } = value as Partial<PlayStat>;
    const safeCount =
      typeof count === 'number' && Number.isFinite(count)
        ? Math.max(0, Math.floor(count))
        : 0;
    const safeLastAt =
      typeof lastAt === 'number' && Number.isFinite(lastAt)
        ? Math.max(0, Math.floor(lastAt))
        : 0;
    if (safeCount > 0 || safeLastAt > 0) {
      stats[id] = { count: safeCount, lastAt: safeLastAt };
    }
  }
  return stats;
};

export const loadPlayStats = async (): Promise<PlayStats> => {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (!raw) return {};
    return sanitizePlayStats(JSON.parse(raw) as unknown);
  } catch {
    return {};
  }
};

export const savePlayStats = async (stats: PlayStats): Promise<void> => {
  await AsyncStorage.setItem(KEY, JSON.stringify(sanitizePlayStats(stats))).catch(
    () => undefined,
  );
};

// Suma una reproducción significativa ya confirmada.
export const recordMeaningfulPlay = (
  stats: PlayStats,
  trackId: string,
  at: number,
): PlayStats => ({
  ...stats,
  [trackId]: { count: (stats[trackId]?.count ?? 0) + 1, lastAt: at },
});

// Une lo cargado de disco con lo que se haya contado mientras
// cargaba, sin pisar ninguno de los dos.
export const mergePlayStats = (base: PlayStats, overlay: PlayStats): PlayStats => {
  const merged: PlayStats = { ...base };
  for (const [id, stat] of Object.entries(overlay)) {
    const prev = merged[id];
    merged[id] = prev
      ? { count: prev.count + stat.count, lastAt: Math.max(prev.lastAt, stat.lastAt) }
      : stat;
  }
  return merged;
};

type SortableTrack = { id: string; title: string };

const byTitle = (a: SortableTrack, b: SortableTrack): number =>
  a.title.localeCompare(b.title, 'es');

// Más escuchadas: solo por conteo acumulado. El desempate por
// lastAt/título es solo para que el orden sea estable.
export const sortByMostPlayed = <T extends SortableTrack>(
  tracks: readonly T[],
  stats: PlayStats,
): T[] =>
  tracks
    .filter((t) => (stats[t.id]?.count ?? 0) > 0)
    .sort(
      (a, b) =>
        (stats[b.id]?.count ?? 0) - (stats[a.id]?.count ?? 0) ||
        (stats[b.id]?.lastAt ?? 0) - (stats[a.id]?.lastAt ?? 0) ||
        byTitle(a, b),
    );

// Recientes: solo por última reproducción significativa.
export const sortByRecent = <T extends SortableTrack>(
  tracks: readonly T[],
  stats: PlayStats,
): T[] =>
  tracks
    .filter((t) => (stats[t.id]?.lastAt ?? 0) > 0)
    .sort(
      (a, b) =>
        (stats[b.id]?.lastAt ?? 0) - (stats[a.id]?.lastAt ?? 0) ||
        (stats[b.id]?.count ?? 0) - (stats[a.id]?.count ?? 0) ||
        byTitle(a, b),
    );
