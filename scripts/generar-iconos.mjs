// Genera el logo y los iconos PNG de S!Play sin dependencias (solo zlib).
// Uso: node scripts/generar-iconos.mjs
// Los PNG no se versionan en git; este script los recrea identicos en
// cualquier maquina, incluido Termux.
//
// Concepto: una S geometrica magenta (dos arcos elipticos unidos por una
// diagonal) cuya cintura atraviesa un triangulo "play" cian con esquinas
// redondeadas, separado de la S por un contorno fino del color de fondo. Sin
// degradados, sin brillos, sin nota musical: solo la S y el play.
// Colores de src/theme.ts: fondo #100B10, acento #FF2E88, cian #22D3EE.
// Todo se dibuja con distancias con signo (SDF), asi los bordes salen
// suavizados a cualquier tamano sin librerias de imagen.
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// ---------- PNG RGBA minimo ----------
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

// pixel(x, y) -> [r, g, b, a] premultiplicado (r,g,b ya por alfa)
const encodePng = (width, height, pixel) => {
  const raw = Buffer.alloc(height * (1 + width * 4));
  let offset = 0;
  for (let y = 0; y < height; y += 1) {
    raw[offset] = 0;
    offset += 1;
    for (let x = 0; x < width; x += 1) {
      const [r, g, b, a] = pixel(x, y);
      const inv = a > 0 ? 255 / a : 0;
      raw[offset] = Math.round(r * inv);
      raw[offset + 1] = Math.round(g * inv);
      raw[offset + 2] = Math.round(b * inv);
      raw[offset + 3] = Math.round(a);
      offset += 4;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bits por canal
  ihdr[9] = 6; // color RGBA
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
};

// ---------- Geometria (distancias con signo, en pixeles) ----------
const FONDO = [16, 11, 16]; // #100B10
const MAGENTA = [255, 46, 136]; // #FF2E88
const CIAN = [34, 211, 238]; // #22D3EE
const BLANCO = [255, 255, 255];

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

// Distancia al cuadrado de un punto a un segmento [x1,y1,x2,y2]
// (al cuadrado: la raiz se saca una sola vez, al final)
const distSegmento2 = (px, py, s) => {
  const dx = s[2] - s[0];
  const dy = s[3] - s[1];
  const largo2 = dx * dx + dy * dy;
  const t = largo2 === 0 ? 0 : clamp01(((px - s[0]) * dx + (py - s[1]) * dy) / largo2);
  const ex = px - (s[0] + dx * t);
  const ey = py - (s[1] + dy * t);
  return ex * ex + ey * ey;
};

// Polilinea (lista de puntos) -> segmentos
const segmentos = (puntos) => {
  const segs = [];
  for (let i = 0; i + 1 < puntos.length; i += 1) {
    segs.push([puntos[i][0], puntos[i][1], puntos[i + 1][0], puntos[i + 1][1]]);
  }
  return segs;
};

// Arco eliptico muestreado como polilinea; angulos en grados, y hacia abajo
const arco = (cx, cy, rx, ry, desde, hasta, pasos = 44) => {
  const puntos = [];
  for (let i = 0; i <= pasos; i += 1) {
    const a = ((desde + ((hasta - desde) * i) / pasos) * Math.PI) / 180;
    puntos.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]);
  }
  return puntos;
};

// Eje de la S en unidades de diseno (centrada en 0,0; alto total ~1.68 con
// el grosor): arco superior, diagonal central y arco inferior, simetricos
// por rotacion de 180 grados.
const ejeS = () => [
  ...arco(0, -0.32, 0.5, 0.36, -50, -225),
  ...arco(0, 0.32, 0.5, 0.36, -45, 130),
];

// Triangulo play en unidades de diseno, centrado opticamente en la S
const TRIANGULO = [
  [-0.14, -0.24],
  [-0.14, 0.24],
  [0.32, 0],
];

// Distancia con signo a un triangulo (negativa dentro)
const distTriangulo = (px, py, [a, b, c]) => {
  const aristas = [
    [a, b],
    [b, c],
    [c, a],
  ];
  let d = Infinity;
  // Dentro si el punto queda del mismo lado de las tres aristas que el
  // vertice opuesto (signo de la orientacion del triangulo)
  const orientacion =
    (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  let dentro = true;
  for (const [p, q] of aristas) {
    d = Math.min(d, distSegmento2(px, py, [p[0], p[1], q[0], q[1]]));
    const cruz = (q[0] - p[0]) * (py - p[1]) - (q[1] - p[1]) * (px - p[0]);
    if (cruz * orientacion < 0) dentro = false;
  }
  return dentro ? -Math.sqrt(d) : Math.sqrt(d);
};

// Un elemento dibujable: caja envolvente + sdf en pixeles + color.
// borrar=true recorta lo ya pintado (hueco sobre fondo transparente).
const elemento = (segs, radio, color, borrar = false) => {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const s of segs) {
    minX = Math.min(minX, s[0], s[2]);
    minY = Math.min(minY, s[1], s[3]);
    maxX = Math.max(maxX, s[0], s[2]);
    maxY = Math.max(maxY, s[1], s[3]);
  }
  const m = radio + 2;
  return {
    caja: [minX - m, minY - m, maxX + m, maxY + m],
    color,
    borrar,
    sdf: (x, y) => {
      let d = Infinity;
      for (const s of segs) d = Math.min(d, distSegmento2(x, y, s));
      return Math.sqrt(d) - radio;
    },
  };
};

// Marca S+play centrada en (cx, cy); escala = pixeles por unidad de diseno.
// transparente=true: el hueco alrededor del play recorta en vez de pintar
// el fondo (icono adaptativo, donde el fondo lo pone Android).
const marca = (cx, cy, escala, transparente) => {
  const aPx = ([x, y]) => [cx + x * escala, cy + y * escala];
  const s = elemento(segmentos(ejeS().map(aPx)), 0.15 * escala, MAGENTA);
  const tri = TRIANGULO.map(aPx);
  const cajaTri = (extra) => [
    Math.min(...tri.map((p) => p[0])) - extra,
    Math.min(...tri.map((p) => p[1])) - extra,
    Math.max(...tri.map((p) => p[0])) + extra,
    Math.max(...tri.map((p) => p[1])) + extra,
  ];
  // Contorno: triangulo redondeado apenas mas grande, en color fondo
  // (o recorte si el fondo es transparente)
  const hueco = {
    caja: cajaTri(0.12 * escala + 2),
    color: FONDO,
    borrar: transparente,
    sdf: (x, y) => distTriangulo(x, y, tri) - 0.062 * escala,
  };
  const play = {
    caja: cajaTri(0.06 * escala + 2),
    color: CIAN,
    borrar: false,
    sdf: (x, y) => distTriangulo(x, y, tri) - 0.04 * escala,
  };
  return [s, hueco, play];
};

// ---------- Wordmark S!PLAY por trazos ----------
// Letras en caja de alto 1 (y de -0.5 a 0.5), x desde 0. Cada letra es una
// lista de polilineas; el grosor lo pone el llamador.
const LETRAS = {
  S: {
    ancho: 0.66,
    trazos: () => [ejeS().map(([x, y]) => [0.33 + x * 0.52, y * 0.74])],
  },
  "!": {
    ancho: 0.3,
    trazos: () => [[[0.15, -0.5], [0.15, 0.14]]],
    punto: [0.15, 0.42],
  },
  P: {
    ancho: 0.62,
    trazos: () => [
      [[0.02, 0.5], [0.02, -0.5], [0.34, -0.5]],
      arco(0.34, -0.24, 0.26, 0.26, -90, 90, 24),
      [[0.34, 0.02], [0.02, 0.02]],
    ],
  },
  L: {
    ancho: 0.54,
    trazos: () => [[[0.02, -0.5], [0.02, 0.5], [0.52, 0.5]]],
  },
  A: {
    ancho: 0.64,
    trazos: () => [
      [[0.02, 0.5], [0.32, -0.5], [0.62, 0.5]],
      [[0.15, 0.16], [0.49, 0.16]],
    ],
  },
  Y: {
    ancho: 0.64,
    trazos: () => [
      [[0.02, -0.5], [0.32, -0.04], [0.62, -0.5]],
      [[0.32, -0.04], [0.32, 0.5]],
    ],
  },
};

const anchoWordmark = (alto) => {
  const texto = "S!PLAY";
  const unidades =
    [...texto].reduce((suma, ch) => suma + LETRAS[ch].ancho, 0) +
    0.16 * (texto.length - 1);
  return unidades * alto;
};

// x = borde izquierdo, cy = centro vertical, alto = altura de letra en px
const wordmark = (x, cy, alto) => {
  const grosor = alto * 0.068; // radio del trazo
  const colores = { S: MAGENTA, "!": CIAN };
  const elementos = [];
  let cursor = x;
  for (const ch of "S!PLAY") {
    const letra = LETRAS[ch];
    const color = colores[ch] ?? BLANCO;
    const aPx = ([lx, ly]) => [cursor + lx * alto, cy + ly * alto];
    for (const trazo of letra.trazos()) {
      elementos.push(elemento(segmentos(trazo.map(aPx)), grosor, color));
    }
    if (letra.punto) {
      const [px, py] = aPx(letra.punto);
      elementos.push(elemento([[px, py, px, py]], grosor * 1.05, color));
    }
    cursor += (letra.ancho + 0.16) * alto;
  }
  return elementos;
};

// ---------- Composicion ----------
const pintar = (width, height, elementos, fondo) => (x, y) => {
  // [r, g, b, a] premultiplicado
  let r = fondo ? fondo[0] : 0;
  let g = fondo ? fondo[1] : 0;
  let b = fondo ? fondo[2] : 0;
  let a = fondo ? 255 : 0;
  const px = x + 0.5;
  const py = y + 0.5;
  for (const el of elementos) {
    const [minX, minY, maxX, maxY] = el.caja;
    if (px < minX || px > maxX || py < minY || py > maxY) continue;
    const cobertura = clamp01(0.5 - el.sdf(px, py));
    if (cobertura <= 0) continue;
    if (el.borrar) {
      const queda = 1 - cobertura;
      r *= queda;
      g *= queda;
      b *= queda;
      a *= queda;
    } else {
      const alfa = cobertura * 255;
      const queda = 1 - cobertura;
      r = el.color[0] * cobertura + r * queda;
      g = el.color[1] * cobertura + g * queda;
      b = el.color[2] * cobertura + b * queda;
      a = alfa + a * queda;
    }
  }
  return [r, g, b, a];
};

const salida = join(dirname(fileURLToPath(import.meta.url)), "..", "assets", "images");
mkdirSync(salida, { recursive: true });

const generar = (nombre, width, height, elementos, fondo) => {
  writeFileSync(join(salida, nombre), encodePng(width, height, pintar(width, height, elementos, fondo)));
  console.log(`generado assets/images/${nombre} (${width}x${height})`);
};

// Icono principal: marca grande sobre el fondo de la app
generar("icon.png", 1024, 1024, marca(512, 512, 452, false), FONDO);

// Adaptativo: solo la marca, transparente y dentro de la zona segura
// (el fondo #100B10 lo declara app.json); Android recorta en circulo.
generar("adaptive-icon.png", 1024, 1024, marca(512, 512, 380, true), null);

// Splash: marca centrada y wordmark debajo
generar(
  "splash.png",
  1280,
  720,
  [
    ...marca(640, 282, 238, false),
    ...wordmark(640 - anchoWordmark(94) / 2, 562, 94),
  ],
  FONDO,
);

// Banner TV: marca a la izquierda, wordmark a la derecha
generar(
  "tv-banner.png",
  400,
  240,
  [...marca(84, 120, 108, false), ...wordmark(196, 122, 46)],
  FONDO,
);
