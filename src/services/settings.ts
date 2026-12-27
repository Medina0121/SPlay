// Ajustes persistidos + emparejamiento con el servidor de casa.
//
// La dirección remota ya NO vive en el código: llega por invitación
// (código pegable generado en un dispositivo ya emparejado) y se
// guarda en SecureStore junto con el código de acceso y el id del
// dispositivo. Migración: instalaciones anteriores ya traen la
// dirección guardada en sus ajustes; al primer arranque con esta
// versión se mueve a SecureStore y se borra de AsyncStorage, sin
// dejar a nadie sin conexión. Instalación nueva = sin emparejar
// hasta pegar la invitación (la biblioteca local funciona igual).
//
// Si SecureStore no está disponible (algún box de TV), se cae a
// AsyncStorage con las mismas claves: peor custodia, misma función,
// y la UI lo dice en Ajustes.

import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import type { Settings } from '../types';

const KEY = 'splay:settings:v1';
const SECURE_PAIRING_KEY = 'splay.pairing.v1';
const SECURE_DEVICE_KEY = 'splay.deviceId.v1';
const FALLBACK_PAIRING_KEY = 'splay:pairing-fallback:v1';
const FALLBACK_DEVICE_KEY = 'splay:device-fallback:v1';

// Solo el servidor local de este mismo dispositivo (Termux): no es
// un secreto ni una dirección de casa.
export const LOCAL_SERVER_URL = 'http://127.0.0.1:3000';

export type Pairing = {
  serverUrl: string;
  accessCode: string;
  // true si vino de la migración de ajustes viejos.
  migrated: boolean;
};

export const defaultSettings: Settings = {
  serverUrl: '',
  accessCode: '',
  serverHost: '127.0.0.1',
  serverPort: '3000',
  musicDirUri: null,
};

let secureAvailable: boolean | null = null;
const canUseSecureStore = async (): Promise<boolean> => {
  if (secureAvailable === null) {
    secureAvailable = await SecureStore.isAvailableAsync().catch(() => false);
  }
  return secureAvailable;
};

export const secureStoreAvailable = async (): Promise<boolean> =>
  canUseSecureStore();

const secureGet = async (key: string, fallbackKey: string): Promise<string | null> => {
  if (await canUseSecureStore()) {
    const value = await SecureStore.getItemAsync(key).catch(() => null);
    if (value !== null) return value;
  }
  return AsyncStorage.getItem(fallbackKey).catch(() => null);
};

const secureSet = async (
  key: string,
  fallbackKey: string,
  value: string | null,
): Promise<void> => {
  if (await canUseSecureStore()) {
    if (value === null) {
      await SecureStore.deleteItemAsync(key).catch(() => undefined);
      await AsyncStorage.removeItem(fallbackKey).catch(() => undefined);
      return;
    }
    const stored = await SecureStore.setItemAsync(key, value)
      .then(async () => (await SecureStore.getItemAsync(key).catch(() => null)) === value)
      .catch(() => false);
    if (stored) {
      // La copia en claro no debe sobrevivir a la custodia segura.
      await AsyncStorage.removeItem(fallbackKey).catch(() => undefined);
      return;
    }
    // SecureStore dijo estar disponible pero no guardó (pasa en
    // algunos entornos): respaldo en AsyncStorage antes que perder
    // el emparejamiento en la migración.
    await AsyncStorage.setItem(fallbackKey, value).catch(() => undefined);
    return;
  }
  if (value === null) {
    await AsyncStorage.removeItem(fallbackKey).catch(() => undefined);
  } else {
    await AsyncStorage.setItem(fallbackKey, value).catch(() => undefined);
  }
};

const parsePairing = (raw: string | null): Pairing | null => {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<Pairing>;
    const serverUrl = parsed.serverUrl?.trim().replace(/\/$/, '');
    if (!serverUrl) return null;
    return {
      serverUrl,
      accessCode: parsed.accessCode?.trim() ?? '',
      migrated: parsed.migrated === true,
    };
  } catch {
    return null;
  }
};

export const loadPairing = async (): Promise<Pairing | null> =>
  parsePairing(await secureGet(SECURE_PAIRING_KEY, FALLBACK_PAIRING_KEY));

export const savePairing = async (pairing: Pairing | null): Promise<void> =>
  secureSet(
    SECURE_PAIRING_KEY,
    FALLBACK_PAIRING_KEY,
    pairing ? JSON.stringify(pairing) : null,
  );

// Id estable del dispositivo para el servidor (clientOperationId y
// diagnóstico): aleatorio local, sin datos personales.
export const loadDeviceId = async (): Promise<string> => {
  const existing = await secureGet(SECURE_DEVICE_KEY, FALLBACK_DEVICE_KEY);
  if (existing) return existing;
  const random = Math.random().toString(36).slice(2, 10);
  const id = `dev-${Date.now().toString(36)}-${random}`;
  await secureSet(SECURE_DEVICE_KEY, FALLBACK_DEVICE_KEY, id);
  return id;
};

type StoredSettings = Partial<Settings> & { serverUrl?: string; accessCode?: string; useLocalServer?: boolean };

// Carga ajustes + emparejamiento. La migración lee la dirección y el
// código que versiones anteriores guardaron en AsyncStorage, los
// pasa a SecureStore y reescribe AsyncStorage sin ellos.
export const loadSettings = async (): Promise<Settings> => {
  let stored: StoredSettings = {};
  let hadStored = false;
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (raw) {
      stored = JSON.parse(raw) as StoredSettings;
      hadStored = true;
    }
  } catch {
    stored = {};
  }

  let pairing = await loadPairing();
  const legacyUrl = stored.serverUrl?.trim().replace(/\/$/, '') ?? '';
  const legacyCode = stored.accessCode?.trim() ?? '';
  if (!pairing && hadStored && legacyUrl && legacyUrl !== LOCAL_SERVER_URL) {
    pairing = { serverUrl: legacyUrl, accessCode: legacyCode, migrated: true };
    await savePairing(pairing);
  } else if (pairing && legacyCode && !pairing.accessCode) {
    pairing = { ...pairing, accessCode: legacyCode };
    await savePairing(pairing);
  }
  // Elegir el servidor local también era una decisión guardada: se
  // respeta como modo local sin emparejar (sin código).
  const useLocal = legacyUrl === LOCAL_SERVER_URL || stored.useLocalServer === true;

  const settings: Settings = {
    // El modo local elegido gana al emparejamiento guardado; el
    // emparejamiento se conserva para volver sin pegar invitación.
    serverUrl: useLocal ? LOCAL_SERVER_URL : (pairing?.serverUrl ?? ''),
    accessCode: pairing?.accessCode ?? '',
    serverHost: stored.serverHost?.trim() || defaultSettings.serverHost,
    serverPort: stored.serverPort?.trim() || defaultSettings.serverPort,
    musicDirUri: stored.musicDirUri ?? null,
  };
  // Reescribe sin secretos: AsyncStorage conserva solo lo no sensible.
  if (hadStored && (legacyUrl !== '' || legacyCode !== '')) {
    await saveSettings(settings).catch(() => undefined);
  }
  return settings;
};

// AsyncStorage guarda solo ajustes no sensibles. La dirección y el
// código viven en SecureStore vía savePairing.
export const saveSettings = async (settings: Settings): Promise<void> => {
  try {
    await AsyncStorage.setItem(
      KEY,
      JSON.stringify({
        serverHost: settings.serverHost,
        serverPort: settings.serverPort,
        musicDirUri: settings.musicDirUri,
        useLocalServer: settings.serverUrl === LOCAL_SERVER_URL,
      }),
    );
  } catch {
    // Sin persistencia la app sigue funcionando en memoria.
  }
};

export const isPaired = (settings: Settings): boolean =>
  settings.serverUrl.trim().length > 0 && settings.serverUrl !== LOCAL_SERVER_URL;

export const usesLocalServer = (settings: Settings): boolean =>
  settings.serverUrl === LOCAL_SERVER_URL;

// Base para descargas: '' si no hay emparejamiento ni modo local.
// Quien llama debe tratar '' como "sin emparejar", no inventar ruta.
export const serverBaseUrl = (settings: Settings): string =>
  settings.serverUrl.trim().replace(/\/$/, '');

// Transmitir a TV sirve la biblioteca del celular: siempre el
// servidor local, nunca el de descargas remoto.
export const castBaseUrl = (settings: Settings): string =>
  `http://${settings.serverHost.trim() || '127.0.0.1'}:${settings.serverPort.trim() || '3000'}`;
