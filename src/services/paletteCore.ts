// Núcleo puro de color de portada: decodifica una miniatura PNG
// (la genera expo-image-manipulator a 24x24) y calcula una paleta
// de fondo atenuada. Sin imports de React Native: se puede probar
// en Node tal cual.

import { unzlibSync } from 'fflate';

export type Rgb = readonly [number, number, number];

const u32be = (b: Uint8Array, o: number): number =>
  ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;

// PNG de 8 bits por canal, tipos de color 0 (gris), 2 (RGB),
// 3 (paleta), 4 (gris+alfa) y 6 (RGBA), sin entrelazado. Es lo
// que produce expo-image-manipulator al guardar en PNG; cualquier
// otra cosa devuelve null y el llamador usa su fallback.
export const decodePngPixels = (
  bytes: Uint8Array,
): { width: number; height: number; pixels: Rgb[] } | null => {
  try {
    if (bytes.length < 8 || bytes[0] !== 0x89 || bytes[1] !== 0x50) return null;
    let width = 0;
    let height = 0;
    let bitDepth = 0;
    let colorType = -1;
    let interlace = 0;
    let palette: Uint8Array | null = null;
    const idat: Uint8Array[] = [];
    let o = 8;
    while (o + 12 <= bytes.length) {
      const len = u32be(bytes, o);
      const type = String.fromCharCode(bytes[o + 4], bytes[o + 5], bytes[o + 6], bytes[o + 7]);
      const data = bytes.subarray(o + 8, o + 8 + len);
      if (type === 'IHDR') {
        width = u32be(data, 0);
        height = u32be(data, 4);
        bitDepth = data[8];
        colorType = data[9];
        interlace = data[12];
      } else if (type === 'PLTE') {
        palette = data;
      } else if (type === 'IDAT') {
        idat.push(data);
      } else if (type === 'IEND') {
        break;
      }
      o += 12 + len;
    }
    if (!width || !height || bitDepth !== 8 || interlace !== 0) return null;
    const channels = colorType === 0 ? 1 : colorType === 2 ? 3 : colorType === 3 ? 1 : colorType === 4 ? 2 : colorType === 6 ? 4 : 0;
    if (!channels || idat.length === 0) return null;
    const joined = new Uint8Array(idat.reduce((acc, c) => acc + c.length, 0));
    let at = 0;
    for (const c of idat) { joined.set(c, at); at += c.length; }
    const raw = unzlibSync(joined);
    const stride = width * channels;
    if (raw.length < height * (stride + 1)) return null;

    // Deshacer filtros PNG por fila (None/Sub/Up/Average/Paeth).
    const rows: Uint8Array[] = [];
    let prev = new Uint8Array(stride);
    for (let y = 0; y < height; y++) {
      const filter = raw[y * (stride + 1)];
      const row = raw.slice(y * (stride + 1) + 1, y * (stride + 1) + 1 + stride);
      for (let i = 0; i < stride; i++) {
        const left = i >= channels ? row[i - channels] : 0;
        const up = prev[i];
        const upLeft = i >= channels ? prev[i - channels] : 0;
        let value = row[i];
        if (filter === 1) value = (value + left) & 255;
        else if (filter === 2) value = (value + up) & 255;
        else if (filter === 3) value = (value + ((left + up) >> 1)) & 255;
        else if (filter === 4) {
          const p = left + up - upLeft;
          const pa = Math.abs(p - left);
          const pb = Math.abs(p - up);
          const pc = Math.abs(p - upLeft);
          value = (value + (pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft)) & 255;
        } else if (filter !== 0) return null;
        row[i] = value;
      }
      rows.push(row);
      prev = row;
    }

    const pixels: Rgb[] = [];
    for (const row of rows) {
      for (let x = 0; x < width; x++) {
        const i = x * channels;
        if (colorType === 0 || colorType === 4) pixels.push([row[i], row[i], row[i]]);
        else if (colorType === 3) {
          const p = row[i] * 3;
          if (!palette || p + 2 >= palette.length) return null;
          pixels.push([palette[p], palette[p + 1], palette[p + 2]]);
        } else pixels.push([row[i], row[i + 1], row[i + 2]]);
      }
    }
    return { width, height, pixels };
  } catch {
    return null;
  }
};

const rgbToHsl = ([r, g, b]: Rgb): [number, number, number] => {
  const rn = r / 255; const gn = g / 255; const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60;
  else if (max === gn) h = ((bn - rn) / d + 2) * 60;
  else h = ((rn - gn) / d + 4) * 60;
  return [h, s, l];
};

const hslToHex = (h: number, s: number, l: number): string => {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] =
    h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x]
      : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return `#${[r, g, b]
    .map((v) => Math.round((v + m) * 255).toString(16).padStart(2, '0'))
    .join('')}`;
};

const hueDistance = (a: number, b: number): number => {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
};

export type RealPalette = {
  colors: readonly [string, string, string];
  dominant: string;
  accent: string;
};

// Paleta de fondo desde los píxeles reales: dominante por cubetas
// de color ponderadas por saturación (los grises/blancos de fondo
// de portada no deben ganarle al color de identidad), acento de
// tono distinto si existe. Todo atenuado: luminosidad acotada para
// que el texto blanco siempre se lea encima.
export const paletteFromPixels = (pixels: Rgb[]): RealPalette | null => {
  if (pixels.length === 0) return null;
  type Bucket = { r: number; g: number; b: number; weight: number; count: number };
  const buckets = new Map<string, Bucket>();
  for (const px of pixels) {
    const [, s, l] = rgbToHsl(px);
    // Casi blanco / casi negro: fondo de portada, peso mínimo.
    const edge = l > 0.93 || l < 0.05 ? 0.08 : 1;
    const weight = edge * (0.35 + s * 1.6);
    const key = `${px[0] >> 4}-${px[1] >> 4}-${px[2] >> 4}`;
    const bucket = buckets.get(key) ?? { r: 0, g: 0, b: 0, weight: 0, count: 0 };
    bucket.r += px[0] * weight;
    bucket.g += px[1] * weight;
    bucket.b += px[2] * weight;
    bucket.weight += weight;
    bucket.count += 1;
    buckets.set(key, bucket);
  }
  const ranked = [...buckets.values()]
    .map((b) => ({
      rgb: [b.r / b.weight, b.g / b.weight, b.b / b.weight] as Rgb,
      score: b.weight,
    }))
    .sort((a, b) => b.score - a.score);
  if (ranked.length === 0) return null;

  const [domH, domS] = rgbToHsl(ranked[0].rgb);
  const accentBucket =
    ranked.find((b) => {
      const [h, s] = rgbToHsl(b.rgb);
      return s > 0.25 && hueDistance(h, domH) > 35;
    }) ?? ranked[1] ?? ranked[0];
  const [accH, accS] = rgbToHsl(accentBucket.rgb);

  // Atenuación: mismo tono, saturación contenida, luminosidad de
  // fondo oscuro. Portada blanca/roja -> fondo rojo vino oscuro,
  // no rosa brillante que se coma el texto.
  const main = hslToHex(domH, Math.min(domS, 0.62), 0.27);
  const deep = hslToHex(accH, Math.min(Math.max(accS, 0.2), 0.58), 0.15);
  return {
    colors: [main, deep, '#100B10'],
    dominant: hslToHex(domH, domS, 0.5),
    accent: hslToHex(accH, accS, 0.5),
  };
};

// Tinte translúcido de un hex #rrggbb para lavar superficies
// (mini-reproductor, fila sonando) sin tapar el texto. Si el
// color no es hex (fallback hsl), se devuelve tal cual.
export const hexWithAlpha = (hex: string, alpha: number): string => {
  if (!/^#[0-9a-fA-F]{6}$/.test(hex)) return hex;
  const a = Math.round(Math.min(1, Math.max(0, alpha)) * 255)
    .toString(16)
    .padStart(2, '0');
  return `${hex}${a}`;
};
