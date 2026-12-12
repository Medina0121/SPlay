// Favoritos locales (AsyncStorage), mismo patrón que stats.ts.
// Se guardan ids de pista; la colección se arma contra la
// biblioteca escaneada, así una canción borrada simplemente
// deja de aparecer sin romper nada.

import AsyncStorage from '@react-native-async-storage/async-storage';

const KEY = 'splay-favorites-v1';

export const loadFavorites = async (): Promise<string[]> => {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === 'string')
      : [];
  } catch {
    return [];
  }
};

export const saveFavorites = async (ids: string[]): Promise<void> => {
  await AsyncStorage.setItem(KEY, JSON.stringify(ids)).catch(() => undefined);
};
