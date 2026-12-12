// Ajustes persistidos en AsyncStorage: servidor spo y carpeta SAF.

import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Settings } from '../types';

const KEY = 'splay:settings:v1';

export const defaultSettings: Settings = {
  // Termux corre en el mismo celular: localhost primero.
  serverHost: '127.0.0.1',
  serverPort: '3000',
  musicDirUri: null,
};

export const loadSettings = async (): Promise<Settings> => {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (!raw) return defaultSettings;
    const parsed = JSON.parse(raw) as Partial<Settings>;
    return {
      serverHost: parsed.serverHost?.trim() || defaultSettings.serverHost,
      serverPort: parsed.serverPort?.trim() || defaultSettings.serverPort,
      musicDirUri: parsed.musicDirUri ?? null,
    };
  } catch {
    return defaultSettings;
  }
};

export const saveSettings = async (settings: Settings): Promise<void> => {
  try {
    await AsyncStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    // Sin persistencia la app sigue funcionando en memoria.
  }
};

export const serverBaseUrl = (settings: Settings): string =>
  `http://${settings.serverHost.trim()}:${settings.serverPort.trim() || '3000'}`;
