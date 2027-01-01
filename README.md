# S!Play

App nativa de música construida sobre [spo](https://github.com/Medina0121/spo),
el motor que descarga la pista correcta con metadatos y letra sincronizada
(`.lrc`). S!Play es la cara de ese motor en el celular: biblioteca local,
buscar y descargar canciones, karaoke con la letra en pantalla y playlists
que se cuidan solas. React Native + Expo SDK 58.

El foco es el celular, que es donde se usa. La TV queda para después y con
un papel concreto: recibir las letras para cantar, no ser otro reproductor
completo. Todo gratis y sin cuentas premium: la música vive en el teléfono
y las descargas corren en el servidor de casa.

## Estado

- APK v1.1.0 publicado (celular y TV, firmado, con actualización dentro de
  la app).
- La v1.2.0 está en código en `main` y probada en celular con Expo Go:
  playlists vinculadas, Buscar, diseño actual. Falta publicar el APK.
- Pendiente la prueba con una segunda usuaria real: instalar el APK, pegar
  la invitación de emparejamiento y usarla sin tocar nada técnico. Esa
  prueba decide si la app se entiende sola.

## Cómo funciona

La barra inferior tiene cinco pestañas: Inicio, Buscar, Actividad, Karaoke
y Ajustes.

- **Inicio**: la biblioteca local. La app lee la carpeta de música del
  teléfono con el selector de Android (SAF) y no copia ni duplica nada:
  título y artista salen del nombre de archivo y la portada real se extrae
  de la imagen embebida en el audio, con caché local. Al abrir pinta al
  instante la última biblioteca conocida y refresca el escaneo detrás, sin
  quedarse en cero. Hay seguir escuchando, favoritos, más escuchadas por
  conteo real de reproducciones, recientes y las playlists como mosaicos
  de portadas.
- **Buscar**: catálogo de Deezer a través del servidor spo. Al entrar no
  abre vacío: muestra «Lo más escuchado» (chart global), búsquedas
  recientes y sugerencias por género. Se puede buscar por canción, álbum o
  artista. Tocar una canción expande sus acciones debajo de la misma fila,
  sin perder el lugar en la lista: vista previa de 30 segundos en el
  reproductor de la app y descarga eligiendo destino (una playlist, una
  carpeta nueva o Descargas). Si la canción ya está en la biblioteca lo
  dice y ofrece reproducirla en vez de bajarla otra vez. No hay streaming
  completo: la vista previa es la pública de 30 s y la canción completa se
  escucha ya descargada, con su letra sincronizada.
- **Actividad**: descargar desde un link de Spotify (playlist, álbum o
  canción) pegándolo tal cual. El trabajo corre en el servidor de casa con
  progreso en vivo por pista; al terminar, audio y `.lrc` se importan al
  teléfono y aparecen en la biblioteca. La operación activa se guarda: si
  la app se cierra a mitad, al reabrir sigue donde iba. El historial dice
  qué pasó con cada operación en lenguaje claro, incluido el motivo real
  cuando algo falla.
- **Playlists vinculadas y Cuidado**: pegar el link de una playlist la
  guarda vinculada a su origen, con un índice local (manifiesto) que sabe
  qué canción corresponde a qué archivo. El detalle tiene pestañas de
  Canciones y Cuidado. Cuidado lista lo que falta, letras ausentes o sin
  sincronizar, versión incorrecta, calidad baja, duplicados y canciones
  quitadas del origen (esas se conservan, nunca se borran solas). Reparar
  descarga solo lo pedido y respalda lo que reemplaza. También se puede
  vincular una carpeta vieja contra su origen sin descargar ni mover nada:
  emparejamiento automático cuando es único, conflictos a elegir y resumen
  antes de confirmar.
- **Karaoke**: letra grande sincronizada con el `.lrc`, línea actual
  destacada y avance automático. La sincronía es automática; el ajuste
  manual por canción existe pero vive escondido en la letra expandida, no
  en la fila principal de controles. Compartir la línea actual como texto
  desde karaoke o desde la letra expandida.
- **Reproductor**: portada grande, letra sincronizada, cola editable
  (siguientes, subir/bajar, quitar, reproducir a continuación), favoritos,
  aleatorio, repetir y temporizador de sueño. Se minimiza arrastrando
  hacia abajo siguiendo el dedo y el mini-reproductor queda como su forma
  chica, sin duplicados ni huecos. El diseño es fondo tinta casi negro con
  un solo acento magenta; el color lo ponen las portadas: el fondo del
  reproductor, el mini y la fila que suena se tiñen con el color dominante
  real de la portada, atenuado para que el texto se lea.

## Servidor de casa y emparejamiento

Las descargas no corren en el teléfono: corren en spo-server, el servidor
de [spo](https://github.com/Medina0121/spo) en una computadora de casa,
expuesto con HTTPS y protegido con código de acceso en todas las rutas.
La dirección del servidor no vive en el código ni se escribe a mano: un
dispositivo ya emparejado genera una invitación en Ajustes › Descargas y
el nuevo la pega; dirección y código quedan en la custodia segura del
dispositivo. Nada de IPs ni hosts a la vista en la experiencia principal.

Cosas que la app muestra sin tecnicismos:

- Si el servidor tarda, lo dice («El servidor de casa tarda en
  responder») y reintenta; no lo disfraza de «sin conexión». Buscar y las
  comprobaciones de estado esperan hasta 20 s antes de rendirse.
- Si la sesión de rescate del servidor está por vencer, avisa con días de
  anticipación en Actividad y Ajustes para renovarla en casa.
- El servidor tiene cupo de descargas activas por dispositivo y en total;
  si se llena, la app lo explica en vez de fallar en silencio.
- Si el servidor se reinicia a mitad de una operación, el trabajo queda en
  cola y sigue solo.

También existe un modo local opcional con spo-server corriendo en el mismo
celular vía Termux (puerto 3000, sin código), pensado para desarrollo. El
modo principal es el servidor de casa emparejado.

## Probar en desarrollo

Requisitos: Node, pnpm y la app Expo Go (SDK 58) en el celular.

```bash
# En Termux, el proyecto en ~, nunca en ~/storage: el almacenamiento
# compartido no permite symlinks y pnpm falla ahí
cd ~/SPlay
pnpm install
node scripts/generar-iconos.mjs
pnpm exec expo start --localhost --port 8081
```

En Expo Go se abre `exp://127.0.0.1:8081`. En el primer arranque se elige
la carpeta de música y se pega la invitación de emparejamiento en
Ajustes › Descargas. Actualizar es `git pull` en la misma carpeta.

En Expo Go hay límites que no son de la app: reproducción en segundo plano
y controles de pantalla de bloqueo se confirman en el APK instalado, no en
Expo Go.

## Verificación

```bash
pnpm test          # núcleo puro con node --test, sin emulador
npx tsc --noEmit
npx expo lint
```

La lógica delicada vive en módulos puros con pruebas: manifiesto y
Cuidado, caché de biblioteca, traducción de errores del servidor, Buscar
(ya-en-biblioteca, recientes, destinos), paleta de portada y gestos del
reproductor.

## Estructura

- `App.tsx`: navegación por pestañas, mini-reproductor y hojas de
  reproductor/karaoke con su animación y arrastre.
- `src/screens/`: Inicio, Buscar, Actividad, Karaoke, Ajustes, detalle de
  playlist y reproductor.
- `src/services/`: biblioteca SAF y su caché, manifiesto local, cliente del
  servidor spo, catálogo de Buscar, paleta de portada y ajustes.
- `src/state/`: estado de la app, reproductor y operaciones de descarga.
- `tests/`: pruebas del núcleo puro.

## Relación con spo

spo es el motor (CLI y servidor): metadata, descarga de la pista correcta,
letra sincronizada, auditoría y reparación. S!Play no reimplementa nada de
eso: le pide operaciones al servidor (descargar, revisar, buscar nuevas,
reparar) y se queda con la biblioteca, la reproducción y la experiencia.
El contrato entre ambos y el detalle del motor están en el README de
[spo](https://github.com/Medina0121/spo).
