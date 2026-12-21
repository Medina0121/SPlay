// Carga y parsea el .lrc de la pista actual, y la letra plana
// (.lyrics.txt) cuando no hay sincronizada.

import { useEffect, useState } from 'react';
import type { LyricLine, Track } from '../types';
import { readLyrics, readPlainLyrics } from '../services/library';
import { parseLrc } from '../services/lrc';

export const useLyrics = (track: Track | null): LyricLine[] => {
  const [loaded, setLoaded] = useState<{ id: string; lines: LyricLine[] }>({
    id: '',
    lines: [],
  });

  useEffect(() => {
    let alive = true;
    if (!track?.lyricsUri) return undefined;
    readLyrics(track).then((content) => {
      if (alive) setLoaded({ id: track.id, lines: content ? parseLrc(content) : [] });
    }).catch(() => {
      if (alive) setLoaded({ id: track.id, lines: [] });
    });
    return () => {
      alive = false;
    };
  }, [track]);

  return track && loaded.id === track.id ? loaded.lines : [];
};

// Letra sin sincronizar para mostrar como texto cuando no hay .lrc:
// mejor letra plana que pantalla vacía, marcada como sin sincronizar.
export const usePlainLyrics = (track: Track | null): string | null => {
  const [loaded, setLoaded] = useState<{ id: string; text: string | null }>({
    id: '',
    text: null,
  });
  useEffect(() => {
    let alive = true;
    if (!track?.plainLyricsUri || track.lyricsUri) return undefined;
    readPlainLyrics(track)
      .then((content) => {
        if (alive) setLoaded({ id: track.id, text: content });
      })
      .catch(() => {
        if (alive) setLoaded({ id: track.id, text: null });
      });
    return () => {
      alive = false;
    };
  }, [track]);
  return track && loaded.id === track.id ? loaded.text : null;
};
