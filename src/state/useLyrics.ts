// Carga y parsea el .lrc de la pista actual.

import { useEffect, useState } from 'react';
import type { LyricLine, Track } from '../types';
import { readLyrics } from '../services/library';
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
