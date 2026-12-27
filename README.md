# S!Play

App nativa de música de [spo](https://github.com/Medina0121/spo): tu biblioteca
local con letra sincronizada, descargas desde Spotify vía spo-server y karaoke
sing-along. React Native + Expo SDK 58 + react-native-tvos, para celular y TV.
Todo gratis, todo local, sin cuentas.

## Cómo funciona

- **Música**: lee la carpeta que ya usa spo en Termux
  (`~/storage/music/Spotify/<Playlist>/`, .opus + .lrc) con el selector de
  carpeta de Android (SAF). No copia ni duplica tu música. Título y artista
  salen del nombre de archivo; la portada real se extrae de la imagen
  embebida que spo incrusta en el audio, con caché local.
- **Descargas**: pega un link de playlist o canción de Spotify. El job corre
  en spo-server (Termux, `pnpm start:web`, puerto 3000) con progreso en vivo;
  al terminar, los archivos se importan a la carpeta de descargas de la app y
  aparecen en la biblioteca. Máximo 10 jobs por hora.
- **Karaoke**: letra enorme sincronizada con el .lrc, barrido magenta por
  línea y modo fiesta (portada, siguiente canción y letra gigante; en TV
  entra solo). Sin separación de voz (eso iría en el servidor, fase posterior).
- **Cola editable**: ver siguientes, subir/bajar, quitar, saltar, agregar a
  la cola o reproducir a continuación desde la biblioteca.
- **Favoritos**: corazón en filas, mini-reproductor y reproductor, con
  colección automática en el inicio.
- **Temporizador de sueño**: pausa en 5-60 minutos o al terminar la canción,
  con cuenta regresiva visible.
- **Compartir letra**: la línea actual como texto desde karaoke o la letra
  expandida (mantén presionada cualquier línea para compartir esa).

## Probar en desarrollo

Requisitos: Node, la app Expo Go (SDK 58) en el celular y, para descargas,
spo-server corriendo en Termux en el mismo celular:

```bash
# En Termux, una sesión para el servidor de descargas
cd ~/spo && pnpm start:web

# En otra sesión de Termux, la app (proyecto en ~, nunca en ~/storage:
# el almacenamiento compartido no permite symlinks y pnpm falla ahí)
cd ~/splay-app
pnpm install
node scripts/generar-iconos.mjs
pnpm exec expo start --localhost --port 8081
```

En Expo Go escribe la URL `exp://127.0.0.1:8081`. En el primer arranque elige la carpeta
`Music › Spotify`. El servidor por defecto es `127.0.0.1:3000`; desde la TV
pon la IP del celular en Ajustes.

## Notas honestas

- El fondo del reproductor y el karaoke usan los colores reales de la
  portada: miniatura PNG de 24x24 con expo-image-manipulator y píxeles
  decodificados en JS (`src/services/paletteCore.ts`), atenuados para que
  el texto blanco se lea. Se calcula una vez por canción y se cachea.
- La sincronía de letra se puede ajustar por canción (botón Sincronía en
  reproductor y karaoke, con calibración por toque); el ajuste vive en
  el cliente y nunca modifica el .lrc.
- En Expo Go, el selector de carpeta SAF y la reproducción de URIs
  `content://` dependen del dispositivo; la forma final es APK como H!Play.
- En algunos TV boxes el selector SAF no abre: ahí la biblioteca local puede
  no estar disponible y queda Descargas con el servidor por IP.
- spo-server no lleva contraseña en esta versión: solo red local, no lo
  expongas a internet.

## Verificación

```bash
npx tsc --noEmit
npx expo lint
npx expo-doctor
```

## Playlists vinculadas y emparejamiento (rama mejoras/splay-valy-playlists)

- **Inicio / Actividad / Karaoke / Ajustes.** Pegar el link de una
  playlist en Actividad la guarda en una subcarpeta interna de la
  app, sin elegir carpetas. La carpeta externa (SAF) es opcional y
  solo se lee.
- **Detalle de playlist**: mosaico 2x2, estado de vínculo, última
  revisión, Reproducir / Aleatorio / Buscar nuevas, pestañas
  Canciones y Cuidado. Cuidado lista faltantes, letras ausentes o
  sin sincronizar, versión incorrecta, calidad baja, canciones
  quitadas del origen (se conservan), duplicados y solo locales;
  reparar descarga solo lo pedido y respalda lo que reemplaza.
- **Vincular una carpeta vieja** compara contra el origen sin
  descargar ni mover nada: emparejamiento único automático,
  conflictos a elegir, resumen y confirmación.
- **Operaciones** (descarga/revisión/buscar nuevas/reparación)
  contra el contrato spo v2 (`/api/capabilities`); con servidor
  viejo cae a descarga clásica y lo dice. La operación activa se
  persiste y se recupera al reabrir la app; Actividad guarda el
  historial.
- **Emparejamiento**: la dirección del servidor de casa ya no vive
  en el código. Un dispositivo emparejado genera una invitación en
  Ajustes › Descargas y el nuevo la pega; dirección y código se
  guardan en la custodia segura del dispositivo. Las instalaciones
  anteriores migran solas desde sus ajustes guardados.
- **Índice local** versionado con escritura atómica y respaldo: si
  se daña, se pierde el vínculo, nunca la música.
- Pruebas del núcleo: `pnpm test` (node --test, sin emulador).
