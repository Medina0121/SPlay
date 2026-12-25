// Notificación local de progreso de descarga (Android).
//
// Qué es: una sola notificación "pegajosa" (sticky/ongoing, no se
// puede descartar deslizando) que se actualiza en el mismo sitio
// —mismo identifier— mientras baja un job, y al terminar se libera
// y se reemplaza por una final breve y descartable. Sin sonido ni
// vibración: canal de importancia baja, pensado para mirarse en la
// cortina, no para interrumpir. Sin wake locks ni servicio en
// primer plano: la descarga real corre en spo-server (Termux), esto
// solo la hace visible fuera de la pantalla de Descargas.
//
// Límites honestos:
// - Solo se actualiza mientras el proceso de S!Play sigue vivo y su
//   JS corre (app en primer plano o en segundo plano sin matar). Si
//   Android mata la app, la notificación queda con el último estado
//   conocido y no llega la final; la descarga en spo-server sigue
//   igual y al reabrir la app el resultado se ve en Descargas.
// - Expo Go: las notificaciones LOCALES sí funcionan (lo que no
//   funciona desde SDK 53 es el push remoto, que aquí no se usa),
//   pero el permiso y el canal pertenecen a Expo Go, no a S!Play:
//   el icono/nombre serán los de Expo Go y la configuración del
//   plugin en app.json no se aplica. En el APK todo es de S!Play.
// - En TV no se pide permiso ni se muestra nada: en la Mirati una
//   notificación no aporta y el diálogo de permiso estorba.
// - Si el usuario niega el permiso (Android 13+), todo degrada a
//   no-op en silencio: la descarga funciona igual, solo sin aviso.

import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';

const CHANNEL_ID = 'descargas';
const PROGRESS_ID = 'splay-descarga-progreso';
const FINAL_ID = 'splay-descarga-final';
// Acotado: como mucho una actualización cada 4 s y solo si el texto
// cambió. Actualizar la misma notificación no genera avisos nuevos,
// pero reprogramarla en cada evento SSE sería spam de sistema.
const MIN_UPDATE_MS = 4000;

export type DownloadProgress = {
  // Nombre de la playlist/álbum si ya se conoce.
  collectionName?: string | null;
  done: number;
  total: number;
  // Pista que está bajando ahora, si se conoce.
  currentTitle?: string | null;
  // Espera del servidor (en cola/esperando ventana/salida
  // limitada): manda sobre el conteo, que estaría detenido.
  statusText?: string | null;
};

let setupDone = false;
let lastText = '';
let lastAt = 0;

const enabled = (): boolean => Platform.OS === 'android' && !Platform.isTV;

// Canal + handler + permiso, una vez por sesión. Devuelve si se
// puede notificar; cualquier fallo (Expo Go sin permiso, módulo no
// disponible) degrada a false sin romper la descarga.
const ensureSetup = async (): Promise<boolean> => {
  if (!enabled()) return false;
  try {
    if (!setupDone) {
      // Handler global de la app: hoy solo existen estas
      // notificaciones. En primer plano no se muestra banner (el
      // progreso ya se ve en pantalla); sí queda en la lista.
      Notifications.setNotificationHandler({
        handleNotification: async () => ({
          shouldShowBanner: false,
          shouldShowList: true,
          shouldPlaySound: false,
          shouldSetBadge: false,
          priority: Notifications.AndroidNotificationPriority.LOW,
        }),
      });
      // El canal debe existir antes de pedir el permiso para que
      // Android 13+ muestre el diálogo.
      await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
        name: 'Descargas',
        description: 'Progreso de las canciones que estás descargando',
        importance: AndroidImportance.LOW,
        sound: null,
        vibrationPattern: [0],
        enableVibrate: false,
        showBadge: false,
      });
      setupDone = true;
    }
    const current = await Notifications.getPermissionsAsync();
    if (current.granted) return true;
    if (!current.canAskAgain) return false;
    const asked = await Notifications.requestPermissionsAsync();
    return asked.granted;
  } catch {
    return false;
  }
};

const progressText = (progress: DownloadProgress): { title: string; body: string } => {
  const title = progress.collectionName
    ? `Descargando ${progress.collectionName}`
    : 'Descargando canciones';
  const count =
    progress.total > 0
      ? `${progress.done} de ${progress.total} listas`
      : 'Preparando la descarga…';
  if (progress.statusText) {
    return {
      title: progress.collectionName ?? 'Descargas',
      body: progress.statusText,
    };
  }
  const body = progress.currentTitle ? `${count} · ${progress.currentTitle}` : count;
  return { title, body };
};

const presentProgress = async (progress: DownloadProgress, force: boolean): Promise<void> => {
  const { title, body } = progressText(progress);
  const text = `${title}|${body}`;
  const now = Date.now();
  if (!force && (text === lastText || now - lastAt < MIN_UPDATE_MS)) return;
  if (!(await ensureSetup())) return;
  lastText = text;
  lastAt = now;
  try {
    await Notifications.scheduleNotificationAsync({
      identifier: PROGRESS_ID,
      content: {
        title,
        body,
        sound: false,
        priority: Notifications.AndroidNotificationPriority.LOW,
        // Ongoing: no se descarta deslizando mientras baja; se
        // libera en finishDownloadNotification/clearDownloadNotification.
        sticky: true,
        autoDismiss: false,
      },
      trigger: { channelId: CHANNEL_ID },
    });
  } catch {
    // Sin notificación la descarga sigue; no hay nada que reintentar.
  }
};

// Al crear el job: limpia restos de la descarga anterior y muestra
// la de progreso ya (aquí sí se pide el permiso, con contexto).
export const startDownloadNotification = (progress: DownloadProgress): void => {
  lastText = '';
  lastAt = 0;
  if (!enabled()) return;
  Notifications.dismissNotificationAsync(FINAL_ID).catch(() => undefined);
  presentProgress(progress, true).catch(() => undefined);
};

// Actualización acotada durante el job (ver MIN_UPDATE_MS).
export const showDownloadProgress = (progress: DownloadProgress): void => {
  presentProgress(progress, false).catch(() => undefined);
};

// Libera la notificación de progreso sin dejar aviso final (p. ej.
// si el job ni siquiera arrancó).
export const clearDownloadNotification = (): void => {
  lastText = '';
  lastAt = 0;
  if (!enabled()) return;
  Notifications.dismissNotificationAsync(PROGRESS_ID).catch(() => undefined);
};

// Fin del job: se libera la pegajosa y queda una final breve,
// descartable, con el resumen en lenguaje humano.
export const finishDownloadNotification = (result: {
  ok: boolean;
  title: string;
  body: string;
}): void => {
  lastText = '';
  lastAt = 0;
  if (!enabled()) return;
  const present = async (): Promise<void> => {
    await Notifications.dismissNotificationAsync(PROGRESS_ID).catch(() => undefined);
    if (!(await ensureSetup())) return;
    await Notifications.scheduleNotificationAsync({
      identifier: FINAL_ID,
      content: {
        title: result.title,
        body: result.body,
        sound: false,
        priority: result.ok
          ? Notifications.AndroidNotificationPriority.LOW
          : Notifications.AndroidNotificationPriority.DEFAULT,
        sticky: false,
        autoDismiss: true,
      },
      trigger: { channelId: CHANNEL_ID },
    });
  };
  present().catch(() => undefined);
};
