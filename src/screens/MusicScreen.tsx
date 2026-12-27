// Música: inicio en dos niveles claros. Arriba, una fila
// horizontal pequeña con las colecciones del sistema (Favoritos,
// Más escuchadas, Recientes, Todas, Con letra); abajo, la
// rejilla mayor de playlists del usuario con su encabezado.
// Más escuchadas ordena por conteo acumulado y Recientes por
// última reproducción significativa: no se mezclan (stats.ts).

import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FlatList,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, isTV, sizes, spacing } from '../theme';
import type { Track } from '../types';
import { useApp, useProgress } from '../state/AppProvider';
import { useBackHandler } from '../state/backHandler';
import { pickMusicDirectory } from '../services/library';
import { sortByMostPlayed, sortByRecent } from '../services/stats';
import { findPlaylist } from '../services/manifestCore';
import { Cover, FadeIn, FocusPressable } from '../components/ui';
import { PlaylistDetail, PlaylistMosaic } from '../components/PlaylistDetail';

const normalize = (s: string): string =>
  s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

const MONTHS = [
  'ene', 'feb', 'mar', 'abr', 'may', 'jun',
  'jul', 'ago', 'sep', 'oct', 'nov', 'dic',
] as const;

const formatLastPlayed = (at: number): string => {
  const date = new Date(at);
  const today = new Date();
  const sameDay =
    date.getFullYear() === today.getFullYear() &&
    date.getMonth() === today.getMonth() &&
    date.getDate() === today.getDate();
  if (sameDay) return 'hoy';
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  if (
    date.getFullYear() === yesterday.getFullYear() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getDate() === yesterday.getDate()
  ) {
    return 'ayer';
  }
  const base = `${date.getDate()} ${MONTHS[date.getMonth()]}`;
  return date.getFullYear() === today.getFullYear()
    ? base
    : `${base} ${date.getFullYear()}`;
};

type ViewKey =
  | 'inicio'
  | 'todas'
  | 'favoritos'
  | 'con-letra'
  | 'mas-escuchadas'
  | 'recientes'
  | string;

type SystemCard = {
  key: ViewKey;
  name: string;
  detail: string;
  icon: keyof typeof Ionicons.glyphMap;
};

type PlaylistCard = {
  key: ViewKey;
  name: string;
  detail: string;
  tracks: Track[];
  linked: boolean;
};

// Solo este indicador escucha el progreso: la lista no se
// re-renderiza con el tick del reproductor. El estado actual se
// dice con icono y texto, no solo con color.
const CurrentState = (): React.JSX.Element => {
  const { playing } = useProgress();
  return (
    <View style={styles.currentState}>
      <Ionicons
        name={playing ? 'volume-high' : 'pause'}
        size={16}
        color={colors.accent}
      />
      <Text style={styles.currentStateText}>{playing ? 'Sonando' : 'Pausada'}</Text>
    </View>
  );
};

type TrackRowProps = {
  track: Track;
  index: number;
  isCurrent: boolean;
  plays: number;
  lastAt: number;
  showLastAt: boolean;
  favorite: boolean;
  onPlay: (index: number) => void;
  onToggleFavorite: (trackId: string) => void;
  onPlayNext: (track: Track) => void;
  onEnqueue: (track: Track) => void;
};

// Fila memoizada: con props estables, el scroll y el tick del
// reproductor no re-renderizan las filas ya pintadas. La zona
// principal y las acciones son botones hermanos (nada de
// pressables anidados), todos de al menos 44 dp.
const TrackRow = memo(
  ({
    track: item,
    index,
    isCurrent,
    plays,
    lastAt,
    showLastAt,
    favorite,
    onPlay,
    onToggleFavorite,
    onPlayNext,
    onEnqueue,
  }: TrackRowProps): React.JSX.Element => {
    const metaParts = [
      plays > 0 ? `${plays} ${plays === 1 ? 'vez' : 'veces'}` : null,
      showLastAt && lastAt > 0 ? `Última: ${formatLastPlayed(lastAt)}` : null,
    ].filter((part): part is string => part !== null);
    return (
      <View style={[styles.row, isCurrent && styles.rowCurrent]}>
        <FocusPressable
          style={styles.rowMain}
          onPress={() => onPlay(index)}
          accessibilityRole="button"
          accessibilityState={{ selected: isCurrent }}
          accessibilityLabel={`${item.title}, ${item.artist}${isCurrent ? ', canción actual' : ''}`}
          accessibilityHint="Reproducir esta canción"
        >
          <Cover track={item} size={isTV ? 60 : 48} />
          <View style={styles.rowMeta}>
            <Text
              style={[styles.rowTitle, isCurrent && styles.rowTitleCurrent]}
              numberOfLines={1}
            >
              {item.title}
            </Text>
            <Text style={styles.rowArtist} numberOfLines={1}>
              {item.artist} · {item.collection}
            </Text>
            {metaParts.length > 0 ? (
              <Text style={styles.rowDetail} numberOfLines={1}>
                {metaParts.join(' · ')}
              </Text>
            ) : null}
          </View>
          {isCurrent ? <CurrentState /> : null}
        </FocusPressable>
        <FocusPressable
          style={styles.rowAction}
          onPress={() => onToggleFavorite(item.id)}
          accessibilityRole="button"
          accessibilityState={{ selected: favorite }}
          accessibilityLabel={
            favorite
              ? `Quitar ${item.title} de favoritos`
              : `Agregar ${item.title} a favoritos`
          }
        >
          <Ionicons
            name={favorite ? 'heart' : 'heart-outline'}
            size={21}
            color={favorite ? colors.accent : colors.muted}
          />
        </FocusPressable>
        <FocusPressable
          style={styles.rowAction}
          onPress={() => onPlayNext(item)}
          accessibilityRole="button"
          accessibilityLabel={`Reproducir ${item.title} a continuación`}
        >
          <Ionicons name="play-forward-outline" size={20} color={colors.muted} />
        </FocusPressable>
        <FocusPressable
          style={styles.rowAction}
          onPress={() => onEnqueue(item)}
          accessibilityRole="button"
          accessibilityLabel={`Agregar ${item.title} a la cola`}
        >
          <Ionicons name="add-circle-outline" size={21} color={colors.muted} />
        </FocusPressable>
      </View>
    );
  },
);
TrackRow.displayName = 'TrackRow';

// Colección del sistema: tarjeta pequeña y plana, sin portada.
// Se distingue de una playlist por tamaño, posición y texto.
const SystemCollectionCard = memo(
  ({
    item,
    onOpen,
  }: {
    item: SystemCard;
    onOpen: (key: ViewKey) => void;
  }): React.JSX.Element => (
    <FocusPressable
      style={styles.systemCard}
      onPress={() => onOpen(item.key)}
      accessibilityRole="button"
      accessibilityLabel={`${item.name}. ${item.detail}`}
      accessibilityHint="Abrir esta colección"
    >
      <Ionicons name={item.icon} size={isTV ? 24 : 20} color={colors.muted} />
      <View>
        <Text style={styles.systemCardName} numberOfLines={1}>
          {item.name}
        </Text>
        <Text style={styles.systemCardDetail} numberOfLines={1}>
          {item.detail}
        </Text>
      </View>
    </FocusPressable>
  ),
);
SystemCollectionCard.displayName = 'SystemCollectionCard';

// Playlist del usuario: mosaico 2x2 de portadas, nombre editorial
// y estado de vínculo. Sin portadas, bloques de cartel.
const PlaylistCollectionCard = memo(
  ({
    item,
    width,
    onOpen,
  }: {
    item: PlaylistCard;
    width: number;
    onOpen: (key: ViewKey) => void;
  }): React.JSX.Element => (
    <FocusPressable
      style={[styles.playlistCard, { width }]}
      onPress={() => onOpen(item.key)}
      accessibilityRole="button"
      accessibilityLabel={`${item.name}. ${item.detail}${item.linked ? '. Vinculada' : ''}`}
      accessibilityHint="Abrir esta playlist"
    >
      <PlaylistMosaic tracks={item.tracks} size={width} />
      <Text style={styles.playlistName} numberOfLines={1}>
        {item.name}
      </Text>
      <Text style={styles.playlistDetail} numberOfLines={1}>
        {item.detail}
      </Text>
    </FocusPressable>
  ),
);
PlaylistCollectionCard.displayName = 'PlaylistCollectionCard';

export const MusicScreen = ({
  onOpenPlayer,
}: {
  onOpenPlayer: () => void;
}): React.JSX.Element => {
  const {
    collections,
    manifest,
    totalTracks,
    withLyrics,
    folderError,
    scanning,
    rescan,
    settings,
    updateSettings,
    playTrack,
    current,
    playStats,
    favorites,
    isFavorite,
    toggleFavorite,
    enqueue,
    playNextInQueue,
  } = useApp();
  const { width: windowWidth } = useWindowDimensions();
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [view, setView] = useState<ViewKey>('inicio');
  // Atrás: colección/búsqueda -> inicio, sin salir de la app.
  useBackHandler(() => {
    if (view !== 'inicio') { setView('inicio'); return true; }
    if (query) { setQuery(''); return true; }
    return false;
  });
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(query), 180);
    return () => clearTimeout(timer);
  }, [query]);

  const allTracks = useMemo(() => collections.flatMap((c) => c.tracks), [collections]);
  // Texto de búsqueda normalizado una sola vez por biblioteca, no
  // en cada tecla sobre 324 canciones.
  const searchIndex = useMemo(
    () =>
      new Map(
        allTracks.map((track) => [
          track.id,
          normalize(`${track.artist} ${track.title} ${track.collection}`),
        ]),
      ),
    [allTracks],
  );

  const systemCards: SystemCard[] = useMemo(() => {
    const favoriteCount = allTracks.filter((t) => favorites.includes(t.id)).length;
    const mostPlayed = sortByMostPlayed(allTracks, playStats);
    const recent = sortByRecent(allTracks, playStats);
    const totalPlays = mostPlayed.reduce(
      (sum, t) => sum + (playStats[t.id]?.count ?? 0),
      0,
    );
    return [
      {
        key: 'favoritos',
        name: 'Favoritos',
        detail:
          favoriteCount > 0
            ? `${favoriteCount} ${favoriteCount === 1 ? 'canción' : 'canciones'}`
            : 'Sin favoritos',
        icon: 'heart-outline',
      },
      {
        key: 'mas-escuchadas',
        name: 'Más escuchadas',
        detail:
          totalPlays > 0
            ? `${totalPlays} ${totalPlays === 1 ? 'vez' : 'veces'}`
            : 'Sin reproducciones',
        icon: 'flame-outline',
      },
      {
        key: 'recientes',
        name: 'Recientes',
        detail:
          recent.length > 0
            ? `Última: ${formatLastPlayed(playStats[recent[0].id]?.lastAt ?? 0)}`
            : 'Sin reproducciones',
        icon: 'time-outline',
      },
      {
        key: 'todas',
        name: 'Todas',
        detail: `${totalTracks} ${totalTracks === 1 ? 'canción' : 'canciones'}`,
        icon: 'library-outline',
      },
      {
        key: 'con-letra',
        name: 'Con letra',
        detail: `${withLyrics} canciones`,
        icon: 'text-outline',
      },
    ];
  }, [allTracks, playStats, totalTracks, withLyrics, favorites]);

  const playlistCards: PlaylistCard[] = useMemo(
    () =>
      collections.map((c) => ({
        key: c.name,
        name: c.name,
        detail: `${c.tracks.length} ${c.tracks.length === 1 ? 'canción' : 'canciones'}`,
        tracks: c.tracks,
        linked: c.playlistLocalId
          ? (findPlaylist(manifest, c.playlistLocalId)?.linked ?? false)
          : false,
      })),
    [collections, manifest],
  );

  const visible: Track[] = useMemo(() => {
    const q = normalize(debouncedQuery.trim());
    let base: Track[];
    if (q) {
      base = allTracks;
    } else if (view === 'todas') {
      base = allTracks;
    } else if (view === 'favoritos') {
      const order = new Map(favorites.map((id, i) => [id, i]));
      base = allTracks
        .filter((t) => order.has(t.id))
        .sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
    } else if (view === 'con-letra') {
      base = allTracks.filter((t) => t.lyricsUri);
    } else if (view === 'mas-escuchadas') {
      base = sortByMostPlayed(allTracks, playStats);
    } else if (view === 'recientes') {
      base = sortByRecent(allTracks, playStats);
    } else {
      base = collections.find((c) => c.name === view)?.tracks ?? [];
    }
    if (!q) return base;
    return base.filter((t) => (searchIndex.get(t.id) ?? '').includes(q));
  }, [debouncedQuery, view, collections, allTracks, playStats, favorites, searchIndex]);

  const searching = debouncedQuery.trim().length > 0;
  const showGrid = view === 'inicio' && !searching;
  const detailCollection =
    !searching &&
    !['inicio', 'todas', 'favoritos', 'con-letra', 'mas-escuchadas', 'recientes'].includes(view)
      ? (collections.find((c) => c.name === view) ?? null)
      : null;
  const viewTitle =
    view === 'todas'
      ? 'Todas'
      : view === 'favoritos'
        ? 'Favoritos'
        : view === 'con-letra'
          ? 'Con letra'
          : view === 'mas-escuchadas'
            ? 'Más escuchadas'
            : view === 'recientes'
              ? 'Recientes'
              : view;
  const viewSubtitle = searching
    ? 'En toda la biblioteca'
    : view === 'mas-escuchadas'
      ? 'Ordenadas por veces escuchadas'
      : view === 'recientes'
        ? 'Ordenadas por última reproducción'
        : view === 'favoritos'
          ? 'En orden de marcado'
          : view === 'con-letra'
            ? 'Canciones con letra sincronizada'
            : view === 'todas'
              ? 'Todas las canciones'
              : 'Playlist';

  const visibleRef = useRef<Track[]>(visible);
  useEffect(() => {
    visibleRef.current = visible;
  }, [visible]);
  const onPlayRow = useCallback(
    (index: number): void => {
      playTrack(visibleRef.current, index);
      onOpenPlayer();
    },
    [playTrack, onOpenPlayer],
  );
  const onOpenCard = useCallback((key: ViewKey): void => setView(key), []);

  const chooseFolder = async (): Promise<void> => {
    const uri = await pickMusicDirectory().catch(() => null);
    if (uri) updateSettings({ musicDirUri: uri });
  };

  const columns = isTV ? 4 : 2;
  const playlistCardWidth = Math.floor(
    (windowWidth - spacing.lg * 2 - spacing.md * (columns - 1)) / columns,
  );
  const rowHeight = isTV ? 92 : 78;

  const homeHeader = (
    <View>
      {current ? (
        <FocusPressable
          style={styles.continueRow}
          onPress={onOpenPlayer}
          accessibilityRole="button"
          accessibilityLabel={`Seguir escuchando ${current.title}, ${current.artist}`}
        >
          <Cover track={current} size={isTV ? 96 : 72} />
          <View style={styles.continueMeta}>
            <Text style={styles.continueLabel}>Seguir escuchando</Text>
            <Text style={styles.continueTitle} numberOfLines={1}>
              {current.title}
            </Text>
            <Text style={styles.continueArtist} numberOfLines={1}>
              {current.artist}
            </Text>
          </View>
          <CurrentState />
        </FocusPressable>
      ) : null}
      <FlatList
        data={systemCards}
        horizontal
        keyExtractor={(item) => item.key}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.systemRow}
        renderItem={({ item }) => (
          <SystemCollectionCard item={item} onOpen={onOpenCard} />
        )}
      />
      <View style={styles.sectionHead}>
        <Text style={styles.sectionTitle} accessibilityRole="header">
          Playlists
        </Text>
        <Text style={styles.sectionDetail}>
          {collections.length} {collections.length === 1 ? 'playlist' : 'playlists'}
        </Text>
      </View>
    </View>
  );

  return (
    <View style={styles.root}>
      <View style={styles.header}>
        <Text style={styles.logo} accessibilityRole="header">
          S<Text style={styles.logoAccent}>!</Text>Play
        </Text>
        <Text style={styles.subtitle}>
          {totalTracks} {totalTracks === 1 ? 'canción' : 'canciones'} · {withLyrics} con letra
          {scanning ? ' · escaneando…' : ''}
        </Text>
      </View>

      {!settings.musicDirUri && totalTracks === 0 && !scanning ? (
        <View style={styles.empty}>
          <Ionicons name="albums-outline" size={44} color={colors.accent} />
          <Text style={styles.emptyTitle} accessibilityRole="header">
            Biblioteca vacía todavía
          </Text>
          <Text style={styles.emptyText}>
            En Actividad se pega el link de una playlist para descargarla.
          </Text>
          <FocusPressable
            style={styles.primaryBtn}
            onPress={chooseFolder}
            accessibilityRole="button"
            accessibilityLabel="Elegir carpeta externa de música"
          >
            <Text style={styles.primaryBtnText}>Carpeta externa (opcional)</Text>
          </FocusPressable>
        </View>
      ) : null}

      {folderError ? <Text style={styles.error}>{folderError}</Text> : null}

      <View style={styles.searchRow}>
        <Ionicons name="search" size={18} color={colors.muted} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Buscar en la biblioteca"
          placeholderTextColor={colors.muted}
          style={styles.search}
          returnKeyType="search"
          accessibilityRole="search"
          accessibilityLabel="Buscar en la biblioteca"
        />
        {searching ? (
          <FocusPressable
            style={styles.searchBtn}
            onPress={() => setQuery('')}
            accessibilityRole="button"
            accessibilityLabel="Limpiar búsqueda"
          >
            <Ionicons name="close-circle" size={18} color={colors.muted} />
          </FocusPressable>
        ) : null}
        <FocusPressable
          style={styles.searchBtn}
          onPress={() => rescan(true)}
          accessibilityRole="button"
          accessibilityLabel="Volver a escanear la biblioteca"
        >
          <Ionicons name="refresh" size={18} color={colors.cyan} />
        </FocusPressable>
      </View>

      {showGrid ? (
        <FlatList
          key="grid"
          data={playlistCards}
          numColumns={columns}
          keyExtractor={(item) => item.key}
          contentContainerStyle={styles.grid}
          columnWrapperStyle={styles.gridRow}
          ListHeaderComponent={homeHeader}
          ListEmptyComponent={
            settings.musicDirUri ? (
              <Text style={styles.emptyText}>
                {scanning
                  ? 'Escaneando la carpeta…'
                  : 'Sin playlists en esta carpeta.'}
              </Text>
            ) : undefined
          }
          initialNumToRender={8}
          maxToRenderPerBatch={6}
          windowSize={5}
          removeClippedSubviews
          renderItem={({ item, index }) => (
            <FadeIn index={index}>
              <PlaylistCollectionCard
                item={item}
                width={playlistCardWidth}
                onOpen={onOpenCard}
              />
            </FadeIn>
          )}
        />
      ) : detailCollection ? (
        <>
          <View style={styles.listHead}>
            <FocusPressable
              style={styles.backBtn}
              onPress={() => {
                setView('inicio');
                setQuery('');
              }}
              accessibilityRole="button"
              accessibilityLabel="Volver a Inicio"
            >
              <Ionicons name="chevron-back" size={20} color={colors.cyan} />
              <Text style={styles.backText}>Inicio</Text>
            </FocusPressable>
          </View>
          <PlaylistDetail
            collection={detailCollection}
            onPlayTrack={playTrack}
            onOpenPlayer={onOpenPlayer}
          />
        </>
      ) : (
        <>
          <View style={styles.listHead}>
            <FocusPressable
              style={styles.backBtn}
              onPress={() => {
                setView('inicio');
                setQuery('');
              }}
              accessibilityRole="button"
              accessibilityLabel="Volver a colecciones"
            >
              <Ionicons name="chevron-back" size={20} color={colors.cyan} />
              <Text style={styles.backText}>Colecciones</Text>
            </FocusPressable>
            <View style={styles.listTitleBlock}>
              <Text style={styles.listTitle} numberOfLines={1} accessibilityRole="header">
                {searching ? `Resultados (${visible.length})` : `${viewTitle} · ${visible.length}`}
              </Text>
              <Text style={styles.listSubtitle} numberOfLines={1}>
                {viewSubtitle}
              </Text>
            </View>
          </View>
          <FlatList
            key="list"
            data={visible}
            keyExtractor={(item) => item.id}
            contentContainerStyle={styles.list}
            initialNumToRender={12}
            maxToRenderPerBatch={8}
            updateCellsBatchingPeriod={50}
            windowSize={7}
            removeClippedSubviews
            getItemLayout={(_, index) => ({
              length: rowHeight,
              offset: (rowHeight + spacing.xs + 2) * index,
              index,
            })}
            ListEmptyComponent={
              settings.musicDirUri ? (
                <Text style={styles.emptyText}>
                  {scanning
                    ? 'Escaneando la carpeta…'
                    : searching
                      ? `Sin resultados para “${debouncedQuery.trim()}”.`
                      : view === 'favoritos'
                        ? 'Sin favoritos todavía.'
                        : view === 'mas-escuchadas'
                          ? 'Sin reproducciones registradas.'
                          : view === 'recientes'
                            ? 'Sin reproducciones recientes.'
                            : 'Sin canciones en esta colección.'}
                </Text>
              ) : undefined
            }
            renderItem={({ item, index }) => (
              <TrackRow
                track={item}
                index={index}
                isCurrent={current?.id === item.id}
                plays={playStats[item.id]?.count ?? 0}
                lastAt={playStats[item.id]?.lastAt ?? 0}
                showLastAt={view === 'recientes' && !searching}
                favorite={isFavorite(item.id)}
                onPlay={onPlayRow}
                onToggleFavorite={toggleFavorite}
                onPlayNext={playNextInQueue}
                onEnqueue={enqueue}
              />
            )}
          />
        </>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg, paddingTop: isTV ? 28 : 14, paddingHorizontal: isTV ? sizes.tvOverscan : 0 },
  header: { paddingHorizontal: spacing.lg, marginBottom: spacing.sm },
  logo: { color: colors.text, fontSize: isTV ? 34 : 26, fontWeight: '900', letterSpacing: -0.5 },
  logoAccent: { color: colors.accent },
  subtitle: { color: colors.muted, fontSize: sizes.smallFont, marginTop: 2 },
  empty: { alignItems: 'center', padding: spacing.xl, gap: spacing.sm },
  emptyTitle: { color: colors.text, fontSize: sizes.titleFont, fontWeight: '800' },
  emptyText: {
    color: colors.muted,
    fontSize: sizes.bodyFont,
    textAlign: 'center',
    padding: spacing.lg,
  },
  primaryBtn: {
    backgroundColor: colors.accent,
    borderRadius: 999,
    minHeight: 48,
    justifyContent: 'center',
    paddingHorizontal: 22,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  // Negro sobre magenta: blanco ahí no llega a contraste 4.5:1.
  primaryBtnText: { color: colors.black, fontWeight: '800', fontSize: sizes.bodyFont },
  error: {
    color: colors.danger,
    paddingHorizontal: spacing.lg,
    marginBottom: spacing.sm,
    fontSize: sizes.smallFont,
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginHorizontal: spacing.lg,
    backgroundColor: colors.surface,
    borderRadius: 999,
    paddingLeft: 14,
    paddingRight: spacing.xs,
  },
  search: {
    flex: 1,
    color: colors.text,
    fontSize: sizes.bodyFont,
    minHeight: sizes.touchMin,
    paddingVertical: isTV ? 14 : 10,
  },
  searchBtn: {
    width: sizes.touchMin,
    height: sizes.touchMin,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: sizes.touchMin / 2,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  sectionHead: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: spacing.md,
    marginTop: spacing.xl,
    marginBottom: spacing.md,
  },
  sectionTitle: {
    color: colors.text,
    fontSize: isTV ? 24 : 18,
    fontWeight: '800',
  },
  sectionDetail: { color: colors.muted, fontSize: sizes.smallFont },
  systemRow: {
    gap: spacing.sm,
    paddingTop: spacing.md,
    paddingRight: spacing.lg,
    paddingBottom: spacing.xs,
  },
  systemCard: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: sizes.touchMin,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    gap: spacing.sm,
    borderRadius: 999,
    backgroundColor: colors.surface,
  },
  systemCardName: {
    color: colors.text,
    fontSize: isTV ? 17 : 14,
    fontWeight: '800',
  },
  systemCardDetail: { color: colors.muted, fontSize: sizes.smallFont },
  grid: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    paddingBottom: spacing.xl,
  },
  gridRow: { gap: spacing.md, marginBottom: spacing.lg },
  // Sin tarjeta: la portada manda y el nombre va debajo, como en
  // cualquier biblioteca de música seria.
  playlistCard: {
    gap: 2,
  },
  playlistIcon: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceHigh,
    borderRadius: 18,
  },
  playlistName: {
    color: colors.text,
    fontSize: isTV ? 19 : 16,
    fontWeight: '800',
    marginTop: spacing.sm,
  },
  playlistDetail: { color: colors.muted, fontSize: sizes.smallFont },
  listHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.md,
    paddingBottom: spacing.xs,
  },
  backBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    minHeight: sizes.touchMin,
    paddingHorizontal: spacing.sm,
    borderRadius: 999,
    backgroundColor: colors.surface,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  backText: { color: colors.text, fontWeight: '700', fontSize: sizes.smallFont },
  listTitleBlock: { flex: 1 },
  listTitle: { color: colors.text, fontWeight: '800', fontSize: isTV ? 22 : 17 },
  listSubtitle: { color: colors.muted, fontSize: sizes.smallFont, marginTop: 2 },
  list: { paddingHorizontal: spacing.md, paddingBottom: spacing.xl, gap: spacing.xs + 2 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    height: isTV ? 92 : 78,
    paddingHorizontal: spacing.xs,
    borderRadius: sizes.cardRadius,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  rowCurrent: { backgroundColor: colors.surface, borderColor: colors.accent },
  rowMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: sizes.touchMin,
    borderRadius: sizes.cardRadius,
    borderWidth: 2,
    borderColor: 'transparent',
    paddingHorizontal: spacing.xs,
  },
  rowMeta: { flex: 1 },
  rowTitle: { color: colors.text, fontSize: sizes.bodyFont, fontWeight: '700' },
  rowTitleCurrent: { color: colors.accent },
  rowArtist: { color: colors.muted, fontSize: sizes.smallFont, marginTop: 2 },
  rowDetail: { color: colors.muted, fontSize: sizes.smallFont, marginTop: 2 },
  currentState: { alignItems: 'center', gap: 2 },
  currentStateText: { color: colors.accent, fontSize: 11, fontWeight: '700' },
  rowAction: {
    width: sizes.touchMin,
    height: sizes.touchMin,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: sizes.touchMin / 2,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  continueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.md,
    borderBottomColor: colors.border,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  continueMeta: { flex: 1, gap: 2 },
  continueLabel: {
    color: colors.accent,
    fontSize: sizes.smallFont,
    fontWeight: '800',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  continueTitle: { color: colors.text, fontSize: isTV ? 24 : 19, fontWeight: '900' },
  continueArtist: { color: colors.muted, fontSize: sizes.bodyFont },
});
