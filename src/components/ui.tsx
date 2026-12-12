// Piezas visuales compartidas: portada real embebida, botón con
// foco visible para TV, letra sincronizada y karaoke con barrido.

import React, { memo, useCallback, useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type PressableProps,
  type ScrollViewInstance,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { colors, isTV, sizes } from '../theme';
import type { LyricLine, Track } from '../types';
import { activeLineIndex } from '../services/lrc';
import { Image } from 'expo-image';
import { peekCoverUri, requestCover } from '../services/cover';

const GRADIENTS: readonly (readonly [string, string])[] = [
  ['#FF2E88', '#7C3AED'],
  ['#22D3EE', '#2563EB'],
  ['#FF2E88', '#F59E0B'],
  ['#34D399', '#0EA5E9'],
  ['#A855F7', '#FF2E88'],
];

// Portada real extraída del audio; el degradado con inicial solo
// aparece mientras carga o si la pista de verdad no trae portada.
export const Cover = memo(({
  track,
  size,
}: {
  track: Track;
  size: number;
}): React.JSX.Element => {
  const [loaded, setLoaded] = useState<{ id: string; uri: string | null }>(() => ({
    id: track.id,
    uri: peekCoverUri(track) ?? null,
  }));
  const uri = loaded.id === track.id ? loaded.uri : (peekCoverUri(track) ?? null);
  useEffect(() => {
    if (peekCoverUri(track) !== undefined) return;
    let alive = true;
    const request = requestCover(track);
    request.promise.then((found) => {
      if (alive) setLoaded({ id: track.id, uri: found });
    });
    return () => {
      alive = false;
      request.release();
    };
    // Solo el id: el objeto track puede recrearse sin cambiar pista.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [track.id]);

  const radius = size * 0.14;
  if (uri) {
    return (
      <Image
        source={{ uri }}
        style={{ width: size, height: size, borderRadius: radius }}
        contentFit="cover"
        cachePolicy="memory-disk"
        recyclingKey={track.id}
        transition={120}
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
});
Cover.displayName = 'Cover';

type FocusPressableProps = PressableProps & {
  style?: StyleProp<ViewStyle>;
  children: React.ReactNode;
};

// Pressable con anillo cian al enfocar (control remoto en TV) y
// escala 0.96 al presionar, como el diseño aprobado.
export const FocusPressable = memo(({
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
});
FocusPressable.displayName = 'FocusPressable';

// Línea de karaoke con barrido: el color magenta avanza de izquierda
// a derecha según el tiempo hasta la siguiente línea, con una
// transición suave de escala/opacidad al activarse.
const KaraokeLine = memo(({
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
        useNativeDriver: true,
      }).start();
      return;
    }
    Animated.timing(pop, {
      toValue: 1,
      duration: 320,
      easing: Easing.out(Easing.back(1.4)),
      useNativeDriver: true,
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
});
KaraokeLine.displayName = 'KaraokeLine';

type LyricRowProps = {
  line: LyricLine;
  nextTime: number | null;
  isActive: boolean;
  isNext: boolean;
  karaoke: boolean;
  // Solo la linea activa recibe el tiempo en vivo; las demas no se
  // re-renderizan con el tick del reproductor.
  activeTime: number | null;
  duration: number;
  playing: boolean;
  onSeekLine?: (seconds: number) => void;
  onShareLine?: (text: string) => void;
  onLayoutY: (time: number, y: number) => void;
};

const LyricRow = memo(({
  line,
  nextTime,
  isActive,
  isNext,
  karaoke,
  activeTime,
  duration,
  playing,
  onSeekLine,
  onShareLine,
  onLayoutY,
}: LyricRowProps): React.JSX.Element => (
  <Pressable
    onPress={onSeekLine ? () => onSeekLine(line.time) : undefined}
    onLongPress={onShareLine ? () => onShareLine(line.text) : undefined}
    onLayout={(e) => onLayoutY(line.time, e.nativeEvent.layout.y)}
    style={styles.lyricRow}
    accessibilityLabel={`Ir a: ${line.text}. Mantén presionado para compartir esta línea`}
  >
    {karaoke ? (
      <KaraokeLine
        text={line.text}
        isActive={isActive}
        isNext={isNext}
        lineStart={line.time}
        lineEnd={nextTime ?? (duration > 0 ? duration : line.time + 4)}
        currentTime={activeTime ?? line.time}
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
          {line.text}
        </Text>
        {isActive && onShareLine ? (
          <Pressable
            onPress={() => onShareLine(line.text)}
            style={styles.shareBtn}
            accessibilityLabel="Compartir esta línea de letra"
          >
            <Ionicons name="share-outline" size={18} color={colors.cyan} />
          </Pressable>
        ) : null}
      </View>
    )}
  </Pressable>
));
LyricRow.displayName = 'LyricRow';

// Letra completa con ScrollView y filas mapeadas (~50-100 lineas):
// sin VirtualizedList anidada dentro del ScrollView del reproductor
// (era el Console Error de la captura) y con scroll programatico
// por offsets medidos en onLayout.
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
  const scrollRef = useRef<ScrollViewInstance>(null);
  const offsetsRef = useRef(new Map<number, number>());
  const viewportRef = useRef(0);
  const active = activeLineIndex(lines, currentTime);
  const activeTime = lines[active]?.time;

  const onLayoutY = useCallback((time: number, y: number): void => {
    offsetsRef.current.set(time, y);
  }, []);

  useEffect(() => {
    if (activeTime === undefined) return;
    const y = offsetsRef.current.get(activeTime);
    if (y === undefined) return;
    scrollRef.current?.scrollTo({
      y: Math.max(0, y - viewportRef.current * 0.42),
      animated: true,
    });
  }, [activeTime]);

  if (lines.length === 0) {
    return (
      <View style={styles.noLyrics}>
        <Text style={styles.noLyricsText}>Sin letra sincronizada</Text>
      </View>
    );
  }

  return (
    <ScrollView
      ref={scrollRef}
      showsVerticalScrollIndicator={false}
      nestedScrollEnabled
      onLayout={(e) => { viewportRef.current = e.nativeEvent.layout.height; }}
      contentContainerStyle={styles.lyricsContent}
    >
      {lines.map((line, index) => (
        <LyricRow
          key={`${line.time}-${index}`}
          line={line}
          nextTime={lines[index + 1]?.time ?? null}
          isActive={index === active}
          isNext={index === active + 1}
          karaoke={karaoke}
          activeTime={index === active ? currentTime : null}
          duration={duration}
          playing={playing}
          onSeekLine={onSeekLine}
          onShareLine={onShareLine}
          onLayoutY={onLayoutY}
        />
      ))}
    </ScrollView>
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
