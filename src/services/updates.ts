// Actualizaciones desde GitHub Releases: consulta el release más
// reciente del repo público, compara su tag con la versión instalada
// y, si hay una mayor, devuelve el APK que toca (TV o celular).
// Sin servidor propio: la fuente de verdad es el release de GitHub.
// La descarga e instalación viven en UpdateChecker; aquí solo va la
// consulta y el aviso manual de Ajustes.

import { Platform } from 'react-native';

export interface UpdateInfo {
  tag: string;
  version: string;
  apkName: string;
  apkUrl: string;
}

export type UpdateCheckResult =
  | { status: 'available'; info: UpdateInfo }
  | { status: 'up-to-date' }
  | { status: 'error' };

const REPO = 'Medina0121/SPlay';
const LATEST_URL = 'https://api.github.com/repos/' + REPO + '/releases/latest';

// Compara versiones por segmentos numéricos, sin la 'v' inicial:
// 1.10.0 > 1.9.0 (comparar como texto fallaría aquí).
export const compareVersions = (a: string, b: string): number => {
  const pa = a.replace(/^v/, '').split('.').map((s) => parseInt(s, 10) || 0);
  const pb = b.replace(/^v/, '').split('.').map((s) => parseInt(s, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d !== 0) {
      return d;
    }
  }
  return 0;
};

export const apkNameForDevice = (): string =>
  Platform.isTV ? 'SPlay-tv.apk' : 'SPlay-phone.apk';

// Versión instalada, de expo-application. El módulo se importa
// dinámico: en Expo Go puede no estar o devolver la versión de Expo
// Go, así que si falla se devuelve vacío y no se muestra nada.
export const getInstalledVersion = async (): Promise<string> => {
  try {
    const Application = await import('expo-application');
    return Application.nativeApplicationVersion || '';
  } catch {
    return '';
  }
};

// Consulta el último release. Sin red o sin respuesta, devuelve
// 'error' para que quien llamó decida si avisa o calla.
export const checkForUpdate = async (): Promise<UpdateCheckResult> => {
  if (Platform.OS !== 'android') {
    return { status: 'error' };
  }
  const installed = await getInstalledVersion();
  if (!installed) {
    return { status: 'error' };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch(LATEST_URL, {
      headers: { Accept: 'application/vnd.github+json' },
      signal: controller.signal,
    });
    if (!res.ok) {
      return { status: 'error' };
    }
    const data = await res.json();
    const tag = String(data.tag_name || '');
    const version = tag.replace(/^v/, '');
    if (!version) {
      return { status: 'error' };
    }
    if (compareVersions(version, installed) <= 0) {
      return { status: 'up-to-date' };
    }
    const apkName = apkNameForDevice();
    return {
      status: 'available',
      info: {
        tag,
        version,
        apkName,
        apkUrl: 'https://github.com/' + REPO + '/releases/download/' + tag + '/' + apkName,
      },
    };
  } catch {
    return { status: 'error' };
  } finally {
    clearTimeout(timer);
  }
};

// Aviso manual: Ajustes pide una revisión y UpdateChecker la corre.
// Sin estado global: una lista simple de oyentes.
const listeners = new Set<() => void>();

export const onUpdateCheckRequested = (fn: () => void): (() => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};

export const requestUpdateCheck = (): void => {
  listeners.forEach((fn) => fn());
};
