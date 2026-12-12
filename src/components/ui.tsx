// Piezas visuales compartidas: portada real embebida, botón con
// foco visible para TV, letra sincronizada y karaoke con barrido.

import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  FlatList,
  Image,
  Pressable,
  StyleSheet,
  Text,
  View,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { colors, isTV, sizes } from '../theme';
import type { LyricLine, Track } from '../types';
import { activeLineIndex } from '../services/lrc';
import { getCoverUri } from '../services/cover';

const GRADIENTS: readonly (readonly [string, string])[] = [
  ['#FF2E88', '#7C3AED'],
  ['#22D3EE', '#2563EB'],
  ['#FF2E88', '#F59E0B'],
  ['#34D399', '#0EA5E9'],
  ['#A855F7', '#FF2E88'],
];

// Portada real extraída del audio; el degradado con inicial solo
// aparece mientras carga o si la pista de verdad no trae portada.
export const Cover = ({
  track,
  size,
}: {
  track: Track;
  size: number;
}): React.JSX.Element => {
  const [loaded, setLoaded] = useState<{ id: string; uri: string | null }>({ id: '', uri: null });
  const uri = loaded.id === track.id ? loaded.uri : null;
  useEffect(() => {
    let alive = true;
    getCoverUri(track).then((found) => {
      if (alive) setLoaded({ id: track.id, uri: found });
    });
    return () => {
      alive = false;
    };
  }, [track]);

  const radius = size * 0.14;
  if (uri) {
    return (
      <Image
        source={{ uri }}
        style={{ width: size, height: size, borderRadius: radius }}
        resizeMode="cover"
        accessibilityLabel={`Portada de ${track.title}`}
      />
    );
  }
  const seed = [...track.artist].reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
  const gradient = GRADIENTS[seed % GRADIENTS.length];
  return (
    <LinearGradient
      colors={[gradient[0], gradient[1]]}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={[styles.cover, { width: size, height: size, borderRadius: radius }]}
    >
      <Ionicons name="musical-note" size={size * 0.42} color="rgba(255,255,255,0.92)" />
    </LinearGradient>
  );
};

type FocusPressableProps = PressableProps & {
  style?: StyleProp<ViewStyle>;
  children: React.ReactNode;
};

// Pressable con anillo cian al enfocar (control remoto en TV) y
// escala 0.96 al presionar, como el diseño aprobado.
export const FocusPressable = ({
  style,
  children,
  onFocus,
  onBlur,
  ...rest
}: FocusPressableProps): React.JSX.Element => {
  const [focused, setFocused] = useState(false);
  return (
    <Pressable
      {...rest}
      onFocus={(e) => {
        setFocused(true);
        onFocus?.(e);
      }}
      onBlur={(e) => {
        setFocused(false);
        onBlur?.(e);
      }}
      style={({ pressed }) => [
        style,
        focused && styles.focused,
        pressed && styles.pressed,
      ]}
    >
      {children}
    </Pressable>
  );
};

// Línea de karaoke con barrido: el color magenta avanza de izquierda
// a derecha según el tiempo hasta la siguiente línea, con una
// transición suave de escala/opacidad al activarse.
const KaraokeLine = ({
  text,
  isActive,
  isNext,
  lineStart,
  lineEnd,
  currentTime,
  playing,
}: {
  text: string;
  isActive: boolean;
  isNext: boolean;
  lineStart: number;
  lineEnd: number;
  currentTime: number;
  playing: boolean;
}): React.JSX.Element => {
  const [sweep] = useState(() => new Animated.Value(0));
  const [pop] = useState(() => new Animated.Value(0));
  const [textWidth, setTextWidth] = useState(0);

  useEffect(() => {
    if (!isActive) {
      sweep.stopAnimation();
      Animated.timing(pop, {
        toValue: 0,
        duration: 260,
        easing: Easing.out(Easing.quad),
        useNativeDriver: false,
      }).start();
      return;
    }
    Animated.timing(pop, {
      toValue: 1,
      duration: 320,
      easing: Easing.out(Easing.back(1.4)),
      useNativeDriver: false,
    }).start();
    const span = Math.max(0.6, lineEnd - lineStart);
    const elapsed = Math.min(span, Math.max(0, currentTime - lineStart));
    sweep.setValue(elapsed / span);
    if (playing) {
      Animated.timing(sweep, {
        toValue: 1,
        duration: Math.max(120, (span - elapsed) * 1000),
        easing: Easing.linear,
        useNativeDriver: false,
      }).start();
    }
    // Solo al activarse o al pausar/reanudar: el barrido corre solo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isActive, playing]);

  const scale = pop.interpolate({ inputRange: [0, 1], outputRange: [0.96, 1.04] });
  const sweepWidth = sweep.interpolate({
    inputRange: [0, 1],
    outputRange: [0, Math.max(1, textWidth)],
  });

  return (
    <Animated.View style={{ transform: [{ scale }], opacity: isActive ? 1 : 0.82 }}>
      <View style={styles.karaokeWrap}>
        <Text
          style={[styles.karaokeLine, isNext && styles.lyricNext]}
          onLayout={(e) => setTextWidth(e.nativeEvent.layout.width)}
        >
          {text}
        </Text>
        {isActive ? (
          <Animated.View style={[styles.karaokeSweepClip, { width: sweepWidth }]}>
            <Text
              style={[styles.karaokeLine, styles.karaokeActive, { width: textWidth || undefined }]}
              numberOfLines={undefined}
            >
              {text}
            </Text>
          </Animated.View>
        ) : null}
      </View>
    </Animated.View>
  );
};

export const LyricsView = ({
  lines,
  currentTime,
  duration = 0,
  playing = true,
  karaoke = false,
  onSeekLine,
  onShareLine,
}: {
  lines: LyricLine[];
  currentTime: number;
  duration?: number;
  playing?: boolean;
  karaoke?: boolean;
  onSeekLine?: (seconds: number) => void;
  onShareLine?: (text: string) => void;
}): React.JSX.Element => {
  const listRef = useRef<FlatList<LyricLine>>(null);
  const active = activeLineIndex(lines, currentTime);
  const rowEstimate = karaoke ? sizes.karaokeFont * 1.9 : isTV ? 64 : 52;

  useEffect(() => {
    if (active < 0) return;
    listRef.current?.scrollToIndex({
      index: active,
      viewPosition: 0.42,
      animated: true,
    });
  }, [active]);

  if (lines.length === 0) {
    return (
      <View style={styles.noLyrics}>
        <Text style={styles.noLyricsText}>Sin letra sincronizada</Text>
      </View>
    );
  }

  return (
    <FlatList
      ref={listRef}
      data={lines}
      // Sin extraData, FlatList no re-renderiza las filas cuando solo
      // cambia la línea activa: la letra se veía congelada.
      extraData={`${active}-${playing}`}
      keyExtractor={(item, index) => `${item.time}-${index}`}
      showsVerticalScrollIndicator={false}
      contentContainerStyle={styles.lyricsContent}
      initialNumToRender={24}
      windowSize={9}
      onScrollToIndexFailed={(info) => {
        // Filas de alto variable: sin getItemLayout el salto puede
        // fallar; se acerca por offset estimado y se reintenta.
        listRef.current?.scrollToOffset({
          offset: Math.max(0, info.index * rowEstimate - rowEstimate * 2),
          animated: true,
        });
        setTimeout(() => {
          listRef.current?.scrollToIndex({
            index: info.index,
            viewPosition: 0.42,
            animated: true,
          });
        }, 350);
      }}
      renderItem={({ item, index }) => {
        const isActive = index === active;
        const isNext = index === active + 1;
        return (
          <Pressable
            onPress={onSeekLine ? () => onSeekLine(item.time) : undefined}
            onLongPress={onShareLine ? () => onShareLine(item.text) : undefined}
            style={styles.lyricRow}
            accessibilityLabel={`Ir a: ${item.text}. Mantén presionado para compartir esta línea`}
          >
            {karaoke ? (
              <KaraokeLine
                text={item.text}
                isActive={isActive}
                isNext={isNext}
                lineStart={item.time}
                lineEnd={lines[index + 1]?.time ?? (duration > 0 ? duration : item.time + 4)}
                currentTime={currentTime}
                playing={playing}
              />
            ) : (
              <View style={styles.lyricLineWrap}>
                <Text
                  style={[
                    styles.lyricLine,
                    styles.lyricLineFlex,
                    isActive && styles.lyricActive,
                    isNext && styles.lyricNext,
                  ]}
                >
                  {item.text}
                </Text>
                {isActive && onShareLine ? (
                  <Pressable
                    onPress={() => onShareLine(item.text)}
                    style={styles.shareBtn}
                    accessibilityLabel="Compartir esta línea de letra"
                  >
                    <Ionicons name="share-outline" size={18} color={colors.cyan} />
                  </Pressable>
                ) : null}
              </View>
            )}
          </Pressable>
        );
      }}
    />
  );
};

// Tarjeta de letra estilo Spotify: tres líneas chicas en vivo,
// tocarla expande a la letra completa.
export const LyricsPreview = ({
  lines,
  currentTime,
  onExpand,
}: {
  lines: LyricLine[];
  currentTime: number;
  onExpand: () => void;
}): React.JSX.Element => {
  const active = activeLineIndex(lines, currentTime);
  const shown = [active - 1, active, active + 1]
    .map((i) => ({ i, line: lines[i] as LyricLine | undefined }))
    .filter((x) => x.line);
  return (
    <FocusPressable
      style={styles.previewCard}
      onPress={onExpand}
      accessibilityLabel="Ver letra completa"
    >
      <View style={styles.previewHead}>
        <Ionicons name="text" size={15} color={colors.cyan} />
        <Text style={styles.previewTitle}>Letra</Text>
        <Ionicons name="expand-outline" size={15} color={colors.muted} />
      </View>
      {lines.length === 0 ? (
        <Text style={styles.previewEmpty}>Sin letra sincronizada para esta canción.</Text>
      ) : active < 0 ? (
        <Text style={styles.previewNext} numberOfLines={2}>
          {lines[0]?.text}
        </Text>
      ) : (
        shown.map(({ i, line }) => (
          <Text
            key={`${line?.time}-${i}`}
            numberOfLines={2}
            style={i === active ? styles.previewActive : styles.previewSide}
          >
            {line?.text}
          </Text>
        ))
      )}
    </FocusPressable>
  );
};

const styles = StyleSheet.create({
  cover: { alignItems: 'center', justifyContent: 'center' },
  focused: {
    borderColor: colors.cyan,
    borderWidth: 2,
  },
  pressed: { transform: [{ scale: 0.96 }], opacity: 0.9 },
  noLyrics: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  noLyricsText: { color: colors.muted, fontSize: sizes.bodyFont },
  lyricsContent: { paddingVertical: isTV ? 120 : 80, paddingHorizontal: 20 },
  lyricRow: { paddingVertical: isTV ? 10 : 7 },
  lyricLineWrap: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  lyricLineFlex: { flexShrink: 1 },
  shareBtn: { padding: 8, borderRadius: 18 },
  lyricLine: {
    color: colors.muted,
    fontSize: isTV ? 24 : 18,
    fontWeight: '600',
    textAlign: 'center',
  },
  karaokeWrap: { alignSelf: 'center', position: 'relative' },
  karaokeSweepClip: {
    position: 'absolute',
    left: 0,
    top: 0,
    overflow: 'hidden',
  },
  karaokeLine: {
    color: colors.muted,
    fontSize: sizes.karaokeFont,
    fontWeight: '800',
    textAlign: 'center',
    lineHeight: sizes.karaokeFont * 1.25,
  },
  lyricActive: { color: colors.accent, fontSize: isTV ? 30 : 22 },
  karaokeActive: {
    color: colors.accent,
    textShadowColor: colors.accent,
    textShadowRadius: 18,
    textShadowOffset: { width: 0, height: 0 },
  },
  lyricNext: { color: '#D1D5DB' },
  previewCard: {
    backgroundColor: 'rgba(20,20,31,0.72)',
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: sizes.cardRadius,
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 3,
  },
  previewHead: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 4 },
  previewTitle: { color: colors.text, fontWeight: '800', fontSize: sizes.smallFont, flex: 1 },
  previewActive: { color: colors.accent, fontSize: isTV ? 21 : 17, fontWeight: '800' },
  previewSide: { color: colors.muted, fontSize: isTV ? 18 : 15, fontWeight: '600' },
  previewNext: { color: '#D1D5DB', fontSize: isTV ? 18 : 15, fontWeight: '600' },
  previewEmpty: { color: colors.muted, fontSize: sizes.bodyFont },
});
