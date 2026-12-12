// Paleta de la portada para fondos: interfaz lista para color
// dominante REAL en el APK, con fallback honesto en Expo Go.
//
// Candidata verificada: react-native-image-colors 2.7.0, módulo
// Expo (SDK 47+) que en Android usa AndroidX Palette y devuelve
// dominant/vibrant/muted; requiere prebuild, o sea APK propio,
// no corre en Expo Go. Todavía NO es dependencia del proyecto:
// cuando se compile el APK se instala con `npx expo install
// react-native-image-colors` y se registra su proveedor aquí con
// registerNativePaletteProvider, sin tocar las pantallas.
//
// Mientras tanto (Expo Go) se usa el degradado determinista
// derivado de los bytes de la portada real (coverPalette): estable
// por canción, pero no es el color dominante exacto.

import type { Track } from '../types';
import { coverPalette, getCoverUri } from './cover';

export type CoverPalette = {
  colors: readonly [string, string, string];
  // De dónde salió: módulo nativo (APK) o fallback por bytes.
  source: 'nativo' | 'bytes';
  dominant: string | null;
};

// El proveedor nativo recibe la URI local de la portada ya
// extraída y devuelve el color dominante en hex, o null.
export type NativePaletteProvider = (coverUri: string) => Promise<string | null>;

let nativeProvider: NativePaletteProvider | null = null;

export const registerNativePaletteProvider = (
  provider: NativePaletteProvider | null,
): void => {
  nativeProvider = provider;
};

const hexToRgb = (hex: string): [number, number, number] | null => {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) return null;
  const n = parseInt(match[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

const darken = (hex: string, factor: number): string => {
  const rgb = hexToRgb(hex);
  if (!rgb) return hex;
  const [r, g, b] = rgb.map((v) => Math.max(0, Math.min(255, Math.round(v * factor))));
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
};

export const getCoverPalette = async (track: Track): Promise<CoverPalette> => {
  if (nativeProvider) {
    const uri = await getCoverUri(track).catch(() => null);
    if (uri) {
      const dominant = await nativeProvider(uri).catch(() => null);
      if (dominant && hexToRgb(dominant)) {
        return {
          colors: [darken(dominant, 0.55), darken(dominant, 0.3), '#0A0A12'],
          source: 'nativo',
          dominant,
        };
      }
    }
  }
  return { colors: await coverPalette(track), source: 'bytes', dominant: null };
};
