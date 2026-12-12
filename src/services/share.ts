// Compartir una línea de letra como texto (Share de RN, funciona
// en Expo Go y en APK). Imagen de la línea pediría capturar la
// vista con una librería nativa extra; queda para el APK si Arturo
// la quiere, el texto ya viaja a WhatsApp y donde sea.

import { Share } from 'react-native';
import type { Track } from '../types';

export const shareLyricLine = async (line: string, track: Track): Promise<void> => {
  const clean = line.trim();
  if (!clean) return;
  await Share.share({
    message: `“${clean}”\n— ${track.title} · ${track.artist}\n♪ S!Play`,
    title: `${track.title} — ${track.artist}`,
  }).catch(() => undefined);
};
