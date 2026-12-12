// Contador local de reproducciones y recientes (AsyncStorage).
// Empieza en cero y crece con el uso real en la app.

import AsyncStorage from '@react-native-async-storage/async-storage';

export type PlayStat = { count: number; lastAt: number };
export type PlayStats = Record<string, PlayStat>;

const KEY = 'splay-play-stats-v1';

export const loadPlayStats = async (): Promise<PlayStats> => {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as PlayStats;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
};

export const savePlayStats = async (stats: PlayStats): Promise<void> => {
  await AsyncStorage.setItem(KEY, JSON.stringify(stats)).catch(() => undefined);
};
