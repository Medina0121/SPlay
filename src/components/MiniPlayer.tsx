// Mini-reproductor siempre visible sobre la barra de pestañas.

import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, isTV, pct, sizes } from '../theme';
import { useApp, useProgress } from '../state/AppProvider';
import { Cover, FocusPressable } from './ui';

export const MiniPlayer = ({
  onOpen,
}: {
  onOpen: () => void;
}): React.JSX.Element | null => {
  const { current, togglePlay, next, isFavorite, toggleFavorite } = useApp();
  const { playing, currentTime, duration } = useProgress();
  if (!current) return null;
  const progress = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  return (
    <View style={styles.wrap}>
      <FocusPressable style={styles.bar} onPress={onOpen}>
        <Cover track={current} size={isTV ? 56 : 46} />
        <View style={styles.meta}>
          <Text style={styles.title} numberOfLines={1}>
            {current.title}
          </Text>
          <Text style={styles.artist} numberOfLines={1}>
            {current.artist}
            {current.lyricsUri ? ' · Con letra' : ''}
          </Text>
        </View>
      </FocusPressable>
      <FocusPressable
        style={styles.iconBtn}
        onPress={() => toggleFavorite(current.id)}
        accessibilityLabel={isFavorite(current.id) ? 'Quitar de favoritos' : 'Agregar a favoritos'}
      >
        <Ionicons
          name={isFavorite(current.id) ? 'heart' : 'heart-outline'}
          size={isTV ? 28 : 23}
          color={isFavorite(current.id) ? colors.accent : colors.muted}
        />
      </FocusPressable>
      <FocusPressable
        style={styles.iconBtn}
        onPress={togglePlay}
        accessibilityLabel={playing ? 'Pausar' : 'Reproducir'}
      >
        <Ionicons name={playing ? 'pause' : 'play'} size={isTV ? 32 : 26} color={colors.text} />
      </FocusPressable>
      <FocusPressable style={styles.iconBtn} onPress={() => next()} accessibilityLabel="Siguiente">
        <Ionicons name="play-skip-forward" size={isTV ? 28 : 22} color={colors.text} />
      </FocusPressable>
      <View style={styles.progressTrack}>
        <View style={[styles.progressFill, { width: pct(progress) }]} />
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  wrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surfaceHigh,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: sizes.cardRadius,
    marginHorizontal: 12,
    padding: 8,
    gap: 6,
    overflow: 'hidden',
  },
  bar: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 10 },
  meta: { flex: 1 },
  title: { color: colors.text, fontSize: sizes.bodyFont, fontWeight: '700' },
  artist: { color: colors.muted, fontSize: sizes.smallFont, marginTop: 2 },
  iconBtn: {
    width: sizes.touchMin,
    height: sizes.touchMin,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 22,
  },
  progressTrack: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 3,
    backgroundColor: colors.border,
  },
  progressFill: { height: 3, backgroundColor: colors.cyan },
});
