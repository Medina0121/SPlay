// Ajustes persistidos en AsyncStorage: servidor spo y carpeta SAF.

import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Settings } from '../types';

const KEY = 'splay:settings:v1';

export const REMOTE_SERVER_URL = 'https://servidor.tail46689e.ts.net';
export const LOCAL_SERVER_URL = 'http://127.0.0.1:3000';

export const defaultSettings: Settings = {
  serverUrl: REMOTE_SERVER_URL,
  accessCode: '',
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
      serverUrl: parsed.serverUrl?.trim().replace(/\/$/, '') || defaultSettings.serverUrl,
      accessCode: parsed.accessCode?.trim() ?? '',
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
  settings.serverUrl.trim().replace(/\/$/, '') || REMOTE_SERVER_URL;

// Transmitir a TV sirve la biblioteca del celular: siempre el
// servidor local, nunca el de descargas remoto.
export const castBaseUrl = (settings: Settings): string =>
  `http://${settings.serverHost.trim() || '127.0.0.1'}:${settings.serverPort.trim() || '3000'}`;
