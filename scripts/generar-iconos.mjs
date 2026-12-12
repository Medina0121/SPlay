// Genera los iconos PNG de S!Play sin dependencias (solo zlib de Node).
// Uso: node scripts/generar-iconos.mjs
// Los PNG no se versionan en git; este script los recrea identicos en
// cualquier maquina, incluido Termux.
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const crcTable = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
};

// pixel(x, y) -> [r, g, b]
const encodePng = (width, height, pixel) => {
  const raw = Buffer.alloc(height * (1 + width * 3));
  let offset = 0;
  for (let y = 0; y < height; y += 1) {
    raw[offset] = 0;
    offset += 1;
    for (let x = 0; x < width; x += 1) {
      const [r, g, b] = pixel(x, y);
      raw[offset] = r;
      raw[offset + 1] = g;
      raw[offset + 2] = b;
      offset += 3;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bits por canal
  ihdr[9] = 2; // color RGB
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
};

const FONDO = [10, 10, 18];
const MAGENTA = [255, 46, 136];
const CIAN = [34, 211, 238];

// Ecualizador neon: barras verticales magenta con la central cian.
const ecualizador = (width, height) => (x, y) => {
  const barras = [0.32, 0.55, 0.82, 0.62, 0.4];
  const anchoBarra = width * 0.09;
  const paso = width * 0.15;
  const inicioX = width / 2 - paso * 2 - anchoBarra / 2;
  const centroY = height / 2;
  for (let i = 0; i < barras.length; i += 1) {
    const bx = inicioX + paso * i;
    const alto = height * barras[i] * 0.62;
    if (x >= bx && x < bx + anchoBarra && Math.abs(y - centroY) < alto / 2) {
      return i === 2 ? CIAN : MAGENTA;
    }
  }
  return FONDO;
};

const salida = join(dirname(fileURLToPath(import.meta.url)), "..", "assets", "images");
mkdirSync(salida, { recursive: true });
const archivos = [
  ["icon.png", 1024, 1024],
  ["adaptive-icon.png", 1024, 1024],
  ["splash.png", 1280, 720],
  ["tv-banner.png", 400, 240],
];
for (const [nombre, w, h] of archivos) {
  writeFileSync(join(salida, nombre), encodePng(w, h, ecualizador(w, h)));
  console.log(`generado assets/images/${nombre} (${w}x${h})`);
}
