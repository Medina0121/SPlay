// Persistencia de la caché de biblioteca (AsyncStorage), mismo
// patrón que favorites.ts. Solo nombres/URIs locales de la
// biblioteca: nada del servidor ni del código de acceso.

import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  sanitizeLibraryCache,
  type LibraryCache,
} from './libraryCacheCore';

const KEY = 'splay-library-cache-v1';

export const loadLibraryCache = async (): Promise<LibraryCache | null> => {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (!raw) return null;
    return sanitizeLibraryCache(JSON.parse(raw) as unknown);
  } catch {
    return null;
  }
};

export const saveLibraryCache = async (cache: LibraryCache): Promise<void> => {
  await AsyncStorage.setItem(KEY, JSON.stringify(cache)).catch(() => undefined);
};
