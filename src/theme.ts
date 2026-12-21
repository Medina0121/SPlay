// S!Play — diseño "cartel de baile / cabina": fondo ciruela casi
// negro, superficies cálidas, texto crema, magenta y cian como
// acentos de cartel, ámbar solo para el foco de TV/control.
// Sin blur ni animaciones pesadas: color plano y bordes claros,
// amable con el box de TV de 1 GB.
// Solo arrow functions y constantes, como manda Arturo.

import { Platform } from 'react-native';

export const colors = {
  bg: '#100B10',
  surface: '#1B121A',
  surfaceHigh: '#281A24',
  text: '#FFF7ED',
  muted: '#C9B8C4',
  accent: '#FF2E88',
  cyan: '#22D3EE',
  focus: '#FBBF24',
  border: '#3A2733',
  danger: '#F87171',
  ok: '#34D399',
  warn: '#FBBF24',
  black: '#100B10',
} as const;

export const isTV = Platform.isTV;

// Ancho en porcentaje con el tipo exacto que pide el estilo.
export const pct = (n: number): `${number}%` => `${n}%`;

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 } as const;

export const sizes = {
  cardRadius: 14,
  // Objetivos táctiles: 48 en celular, 56 en TV (foco con control).
  touchMin: isTV ? 56 : 48,
  titleFont: isTV ? 28 : 21,
  bodyFont: isTV ? 19 : 15,
  smallFont: isTV ? 16 : 12,
  karaokeFont: isTV ? 54 : 34,
  // Overscan TV: margen seguro para que nada quede pegado al borde.
  tvOverscan: isTV ? 32 : 0,
} as const;
