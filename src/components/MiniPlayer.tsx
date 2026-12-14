// Mini-reproductor siempre visible sobre la barra de pestañas.
// El tick de progreso vive en subcomponentes (barra y botón play):
// portada y textos no se re-renderizan 2 veces por segundo.

import React, { memo, useCallback } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, isTV, pct, sizes } from '../theme';
import { useApp, useProgress } from '../state/AppProvider';
import { Cover, FocusPressable, PlayerErrorBanner } from './ui';

const ProgressFill = memo((): React.JSX.Element => {
  const { currentTime, duration } = useProgress();
  const progress = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  return (
    <View style={styles.progressTrack}>
      <View style={[styles.progressFill, { width: pct(progress) }]} />
    </View>
  );
});
ProgressFill.displayName = 'ProgressFill';

const PlayPauseButton = memo(({
  onToggle,
}: {
  onToggle: () => void;
}): React.JSX.Element => {
  const { playing } = useProgress();
  return (
    <FocusPressable
      style={styles.iconBtn}
      onPress={onToggle}
      accessibilityLabel={playing ? 'Pausar' : 'Reproducir'}
      accessibilityState={{ selected: playing }}
    >
      <Ionicons name={playing ? 'pause' : 'play'} size={isTV ? 32 : 26} color={colors.text} />
    </FocusPressable>
  );
});
PlayPauseButton.displayName = 'PlayPauseButton';

export const MiniPlayer = ({
  onOpen,
  preferredFocus = false,
  onPreferredFocus,
}: {
  onOpen: () => void;
  // Restauración de foco TV al cerrar el reproductor abierto desde aquí.
  preferredFocus?: boolean;
  onPreferredFocus?: () => void;
}): React.JSX.Element | null => {
  const app = useApp();
  const { current } = app;
  const currentId = current?.id;
  const { toggleFavorite } = app;
  const onToggleFavorite = useCallback((): void => {
    if (currentId) toggleFavorite(currentId);
  }, [currentId, toggleFavorite]);
  const onNext = useCallback((): void => app.next(), [app]);
  if (!current) return null;
  const favorite = app.isFavorite(current.id);

  return (
    <View>
      {app.playerError ? (
        <PlayerErrorBanner
          compact
          error={app.playerError}
          onRetry={app.retryCurrent}
          onNext={onNext}
          onDismiss={app.dismissPlayerError}
        />
      ) : null}
      <View style={styles.wrap}>
        <FocusPressable
          style={styles.bar}
          onPress={onOpen}
          onFocus={onPreferredFocus}
          hasTVPreferredFocus={isTV && preferredFocus}
          accessibilityLabel={`Abrir reproductor: ${current.title}, ${current.artist}`}
        >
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
          onPress={onToggleFavorite}
          accessibilityLabel={favorite ? 'Quitar de favoritos' : 'Agregar a favoritos'}
          accessibilityState={{ selected: favorite }}
        >
          <Ionicons
            name={favorite ? 'heart' : 'heart-outline'}
            size={isTV ? 28 : 23}
            color={favorite ? colors.accent : colors.muted}
          />
        </FocusPressable>
        <PlayPauseButton onToggle={app.togglePlay} />
        <FocusPressable style={styles.iconBtn} onPress={onNext} accessibilityLabel="Siguiente">
          <Ionicons name="play-skip-forward" size={isTV ? 28 : 22} color={colors.text} />
        </FocusPressable>
        <ProgressFill />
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
    marginTop: 8,
    padding: 8,
    gap: 6,
    overflow: 'hidden',
  },
  bar: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: 10,
    minHeight: sizes.touchMin,
  },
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
