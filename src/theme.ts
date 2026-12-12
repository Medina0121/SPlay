// S!Play — diseño "Neón karaoke": misma familia que H!Play
// (fondo oscuro, foco visible en TV), acento propio magenta.
// Solo arrow functions y constantes, como manda Arturo.

import { Platform } from 'react-native';

export const colors = {
  bg: '#0A0A12',
  surface: '#14141F',
  surfaceHigh: '#1E1E2E',
  text: '#FFFFFF',
  muted: '#9CA3AF',
  accent: '#FF2E88',
  cyan: '#22D3EE',
  border: '#2A2A3D',
  danger: '#F87171',
  ok: '#34D399',
  warn: '#FBBF24',
  black: '#000000',
} as const;

export const isTV = Platform.isTV;

// Ancho en porcentaje con el tipo exacto que pide el estilo.
export const pct = (n: number): `${number}%` => `${n}%`;

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 } as const;

export const sizes = {
  cardRadius: 14,
  touchMin: 44,
  titleFont: isTV ? 28 : 21,
  bodyFont: isTV ? 19 : 15,
  smallFont: isTV ? 16 : 12,
  karaokeFont: isTV ? 54 : 34,
} as const;
