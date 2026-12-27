// S!Play — rediseño 27 dic: la música pone el color y la app se
// calla. Fondo tinta casi negro, superficies neutras apenas
// levantadas, texto hueso y UN solo acento (magenta) para lo que
// actúa o suena. El cian decorativo desaparece: el token `cyan`
// queda como neutro claro para no reescribir cada uso, y el ámbar
// se reserva para el foco de TV y los avisos. Sin blur ni
// animaciones pesadas: color plano, hairlines y portadas grandes,
// amable con el box de TV de 1 GB.
// Solo arrow functions y constantes, como manda Arturo.

import { Platform } from 'react-native';

export const colors = {
  bg: '#0A0A0C',
  surface: '#141416',
  surfaceHigh: '#1F1F23',
  text: '#F5F2EE',
  muted: '#A8A29E',
  accent: '#FF2E88',
  // Neutro claro: iconos y enlaces secundarios sin segundo acento.
  cyan: '#D6D3D1',
  focus: '#FBBF24',
  border: '#26262B',
  danger: '#F87171',
  ok: '#34D399',
  warn: '#FBBF24',
  black: '#0A0A0C',
} as const;

export const isTV = Platform.isTV;

// Ancho en porcentaje con el tipo exacto que pide el estilo.
export const pct = (n: number): `${number}%` => `${n}%`;

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 } as const;

export const sizes = {
  cardRadius: 16,
  // Objetivos táctiles: 48 en celular, 56 en TV (foco con control).
  touchMin: isTV ? 56 : 48,
  titleFont: isTV ? 28 : 21,
  bodyFont: isTV ? 19 : 15,
  smallFont: isTV ? 16 : 12,
  karaokeFont: isTV ? 54 : 34,
  // Overscan TV: margen seguro para que nada quede pegado al borde.
  tvOverscan: isTV ? 32 : 0,
} as const;
