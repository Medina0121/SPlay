// Descargas: pegar link de Spotify -> job en spo-server (Termux)
// con progreso en vivo por SSE y polling de respaldo.
//
// Destino (bloque C): track suelto elige colección existente (chips
// dinámicos desde collections del contexto: carpetas reales SAF +
// Descargas; las pseudo-colecciones Favoritos/Más escuchadas viven
// solo en MusicScreen, no en el contexto) o Descargas/suelta.
// Playlist/álbum va a subcarpeta con su nombre original dentro de la
// carpeta de música SAF (o Descargas si no hay carpeta elegida).
// Al terminar importa audio + .lrc sin sobrescribir nada.
//
// Progreso (bloque D): lista tipo Play Store con portada o inicial,
// estado por pista (esperando/descargando/lista/error), % cuando el
// servidor lo conoce (0/100; descargando es indeterminado, sin %
// inventado) y resumen n/total. Al terminar el job se cierran SSE y
// polling; el job corre en spo-server, así que salir de la pantalla
// no lo cancela (sin wake locks: si Android duerme Termux, el job
// espera a que el proceso despierte).

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Image, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { colors, isTV, pct, sizes } from '../theme';
import type { JobDetail, JobTrack } from '../types';
import { useApp } from '../state/AppProvider';
import {
  SpoApiError,
  createJob,
  getJob,
  importJobFiles,
  parseSpotifyKind,
  safParentDirUri,
  subscribeJobEvents,
  type ImportDestination,
  type ImportResult,
} from '../services/spoApi';
import { DOWNLOADS_COLLECTION, ROOT_COLLECTION } from '../services/library';
import { FocusPressable } from '../components/ui';

const TERMINAL = new Set(['done', 'failed', 'error']);

const statusLabel = (track: JobTrack): { text: string; color: string } => {
  switch (track.status) {
    case 'ok':
      return { text: 'Lista', color: colors.ok };
    case 'failed':
      return { text: 'Error', color: colors.danger };
    case 'downloading':
      return { text: 'Descargando…', color: colors.warn };
    case 'skipped':
      return { text: 'Omitida', color: colors.muted };
    default:
      return { text: 'En espera', color: colors.muted };
  }
};

type DestOption = { key: string; label: string; destination: ImportDestination };

export const DownloadsScreen = (): React.JSX.Element => {
  const { baseUrl, serverOnline, refreshServer, rescan, collections, settings } = useApp();
  const [url, setUrl] = useState('');
  const [job, setJob] = useState<JobDetail | null>(null);
  const [position, setPosition] = useState<number | null>(null);
  const [lines, setLines] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [imported, setImported] = useState<ImportResult | null>(null);
  const [destKey, setDestKey] = useState('descargas');
  const cleanupRef = useRef<(() => void) | null>(null);
  const pendingLinesRef = useRef<string[]>([]);
  const linesTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const finishingRef = useRef<string | null>(null);
  // Destino capturado al crear el job: cambiar los chips a mitad de
  // descarga no mueve el destino de lo que ya está bajando.
  const destinationRef = useRef<ImportDestination>({
    kind: 'descargas',
    label: DOWNLOADS_COLLECTION,
  });

  useEffect(() => () => {
    cleanupRef.current?.();
    cleanupRef.current = null;
    if (linesTimerRef.current) clearTimeout(linesTimerRef.current);
  }, []);

  const kind = parseSpotifyKind(url);

  // Opciones dinámicas: Descargas/suelta + cada colección existente.
  // La carpeta SAF de una colección se deriva de la URI de una de sus
  // pistas (o de settings.musicDirUri para la raíz "Música"): el
  // contexto no expone URIs de carpeta y no hace falta tocarlo.
  const destOptions = useMemo<DestOption[]>(() => {
    const options: DestOption[] = [
      {
        key: 'descargas',
        label: `${DOWNLOADS_COLLECTION} (suelta)`,
        destination: { kind: 'descargas', label: DOWNLOADS_COLLECTION },
      },
    ];
    for (const collection of collections) {
      if (collection.name === DOWNLOADS_COLLECTION) continue;
      const safTrack = collection.tracks.find((t) => t.source === 'carpeta');
      const dirUri =
        collection.name === ROOT_COLLECTION
          ? settings.musicDirUri
          : safTrack
            ? safParentDirUri(safTrack.uri)
            : null;
      if (!dirUri) continue;
      options.push({
        key: `col:${collection.name}`,
        label: collection.name === ROOT_COLLECTION ? `${ROOT_COLLECTION} (raíz)` : collection.name,
        destination: { kind: 'saf', label: collection.name, dirUri },
      });
    }
    return options;
  }, [collections, settings.musicDirUri]);

  const selectedDest =
    destOptions.find((o) => o.key === destKey) ?? destOptions[0];

  const stopWatching = (): void => {
    cleanupRef.current?.();
    cleanupRef.current = null;
    if (linesTimerRef.current) {
      clearTimeout(linesTimerRef.current);
      linesTimerRef.current = null;
    }
    pendingLinesRef.current = [];
  };

  const finishJob = async (detail: JobDetail): Promise<void> => {
    // SSE done + polling pueden llegar a la vez: importar una vez.
    if (finishingRef.current === detail.id) return;
    finishingRef.current = detail.id;
    // Job terminal: se cierran SSE y polling ya, no quedan timers
    // vivos consumiendo batería en segundo plano.
    stopWatching();
    setJob(detail);
    setBusy(false);
    if (detail.summary && detail.summary.ok > 0) {
      try {
        const result = await importJobFiles(baseUrl, detail, destinationRef.current);
        setImported(result);
        await rescan(true);
      } catch {
        setError('El job terminó, pero no se pudieron importar los archivos a la biblioteca.');
      }
    }
  };

  const watchJob = (id: string): void => {
    stopWatching();
    let fastPolling: ReturnType<typeof setInterval> | null = null;
    let stopped = false;

    const pollOnce = async (): Promise<void> => {
      try {
        const detail = await getJob(baseUrl, id);
        if (stopped) return;
        setJob(detail);
        if (TERMINAL.has(detail.status)) {
          stopped = true;
          await finishJob(detail);
        }
      } catch {
        // Polling tolerante: el siguiente intento cubre.
      }
    };

    const startFastPolling = (): void => {
      if (fastPolling || stopped) return;
      fastPolling = setInterval(() => {
        pollOnce().catch(() => undefined);
      }, 2500);
    };

    const unsubscribe = subscribeJobEvents(
      baseUrl,
      id,
      (event) => {
        if (event.type === 'line') {
          // Agrupadas: el servidor puede mandar muchas lineas por
          // segundo y cada setState re-renderiza la pantalla.
          pendingLinesRef.current.push(event.text);
          if (!linesTimerRef.current) {
            linesTimerRef.current = setTimeout(() => {
              linesTimerRef.current = null;
              const batch = pendingLinesRef.current;
              pendingLinesRef.current = [];
              setLines((prev) => [...prev, ...batch].slice(-60));
            }, 500);
          }
        } else if (event.type === 'track') {
          setJob((prev) => {
            if (!prev) return prev;
            const key = `${event.track.artists.join(',')}::${event.track.title}`.toLowerCase();
            const exists = prev.tracks.some(
              (t) => `${t.artists.join(',')}::${t.title}`.toLowerCase() === key,
            );
            return {
              ...prev,
              tracks: exists
                ? prev.tracks.map((t) =>
                    `${t.artists.join(',')}::${t.title}`.toLowerCase() === key
                      ? { ...t, ...event.track }
                      : t,
                  )
                : [...prev.tracks, event.track],
            };
          });
        } else if (event.type === 'tracks') {
          setJob((prev) => (prev ? { ...prev, tracks: event.tracks } : prev));
        } else if (event.type === 'collection') {
          setJob((prev) =>
            prev ? { ...prev, collection: event.collection } : prev,
          );
        } else if (event.type === 'done') {
          pollOnce().catch(() => undefined);
        }
      },
      startFastPolling,
    );

    // Aunque SSE funcione, un polling lento mantiene el detalle
    // (summary/posición) al día sin depender solo de eventos. Se
    // limpia junto con todo al terminar el job (stopWatching).
    const slowPoll = setInterval(() => {
      pollOnce().catch(() => undefined);
    }, 6000);

    cleanupRef.current = () => {
      stopped = true;
      unsubscribe();
      if (fastPolling) clearInterval(fastPolling);
      clearInterval(slowPoll);
    };
  };

  const start = async (): Promise<void> => {
    const trimmed = url.trim();
    if (!trimmed || busy) return;
    setError(null);
    setImported(null);
    finishingRef.current = null;
    setLines([]);
    setJob(null);
    setBusy(true);
    // Destino según tipo de link, capturado ahora.
    destinationRef.current =
      kind === 'track'
        ? selectedDest.destination
        : settings.musicDirUri
          ? {
              kind: 'saf-collection',
              label: 'carpeta con el nombre original',
              musicDirUri: settings.musicDirUri,
            }
          : { kind: 'descargas', label: DOWNLOADS_COLLECTION };
    try {
      const created = await createJob(baseUrl, trimmed);
      setPosition(created.position);
      setJob({
        id: created.id,
        url: trimmed,
        status: created.status,
        createdAt: new Date().toISOString(),
        tracks: [],
        summary: null,
        error: null,
        collection: null,
      });
      watchJob(created.id);
    } catch (err) {
      setBusy(false);
      if (err instanceof SpoApiError && err.status === 429) {
        setError(
          `Límite alcanzado: máximo 10 descargas por hora.${err.retryAfter ? ` Reintenta en ${err.retryAfter} s.` : ''}`,
        );
      } else if (err instanceof SpoApiError && err.status === 400) {
        setError(`${err.message} Solo se aceptan playlists, álbumes y canciones de Spotify.`);
      } else {
        setError(err instanceof Error ? err.message : 'No se pudo crear la descarga.');
      }
      refreshServer().catch(() => undefined);
    }
  };

  const paste = async (): Promise<void> => {
    const text = await Clipboard.getStringAsync().catch(() => '');
    if (text) setUrl(text.trim());
  };

  const tracks = job?.tracks ?? [];
  const doneCount = tracks.filter(
    (t) => t.status === 'ok' || t.status === 'failed' || t.status === 'skipped',
  ).length;
  const okCount = tracks.filter((t) => t.status === 'ok').length;
  const total = job?.summary?.total || tracks.length;
  const percent = total > 0 ? Math.round((doneCount / total) * 100) : 0;

  return (
    <View style={styles.root}>
      <Text style={styles.title}>Descargas</Text>
      <View style={styles.serverRow}>
        <View
          style={[
            styles.dot,
            { backgroundColor: serverOnline === null ? colors.warn : serverOnline ? colors.ok : colors.danger },
          ]}
        />
        <Text style={styles.serverText}>
          {serverOnline === null
            ? 'Buscando spo-server…'
            : serverOnline
              ? `spo-server listo en ${baseUrl}`
              : `Sin conexión con spo-server (${baseUrl}). Levántalo en Termux con pnpm start:web.`}
        </Text>
        <FocusPressable style={styles.refreshBtn} onPress={() => refreshServer()} accessibilityLabel="Reintentar conexión">
          <Ionicons name="refresh" size={16} color={colors.cyan} />
        </FocusPressable>
      </View>

      <View style={styles.inputRow}>
        <TextInput
          value={url}
          onChangeText={setUrl}
          placeholder="Pega un link de playlist, álbum o canción de Spotify"
          placeholderTextColor={colors.muted}
          style={styles.input}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="go"
          onSubmitEditing={start}
        />
        <FocusPressable style={styles.pasteBtn} onPress={paste}>
          <Text style={styles.pasteText}>Pegar</Text>
        </FocusPressable>
      </View>

      {kind === 'track' ? (
        <View style={styles.destBox}>
          <Text style={styles.destLabel}>Guardar en:</Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.chipsRow}
          >
            {destOptions.map((option) => {
              const selected = option.key === selectedDest.key;
              return (
                <FocusPressable
                  key={option.key}
                  style={[styles.chip, selected && styles.chipSelected]}
                  onPress={() => setDestKey(option.key)}
                  accessibilityLabel={`Guardar en ${option.label}`}
                  accessibilityState={{ selected }}
                >
                  <Text style={[styles.chipText, selected && styles.chipTextSelected]}>
                    {option.label}
                  </Text>
                </FocusPressable>
              );
            })}
          </ScrollView>
        </View>
      ) : kind === 'playlist' || kind === 'album' ? (
        <Text style={styles.destHint}>
          {settings.musicDirUri
            ? `Se guardará en una carpeta con el nombre original ${kind === 'album' ? 'del álbum' : 'de la playlist'} dentro de tu carpeta de música.`
            : `Sin carpeta de música elegida (Ajustes): se guardará en ${DOWNLOADS_COLLECTION}.`}
        </Text>
      ) : null}

      <FocusPressable
        style={[styles.primaryBtn, busy && styles.btnDisabled]}
        onPress={start}
        disabled={busy}
      >
        <Ionicons name="download" size={18} color={colors.text} />
        <Text style={styles.primaryBtnText}>{busy ? 'Descargando…' : 'Descargar'}</Text>
      </FocusPressable>

      {error ? <Text style={styles.error}>{error}</Text> : null}

      {job ? (
        <View style={styles.jobBox}>
          <Text style={styles.jobStatus}>
            {job.collection
              ? `${job.collection.name} · `
              : ''}
            {total > 0
              ? `${okCount}/${total} listas`
              : job.status === 'queued' && position !== null && position > 0
                ? `En cola · posición ${position}`
                : 'Preparando…'}
            {job.summary ? ` · ${job.summary.withLyrics} con letra` : ''}
            {total > 0 ? ` · ${percent}%` : ''}
          </Text>
          <View style={styles.progressTrack}>
            <View style={[styles.progressFill, { width: pct(percent) }]} />
          </View>
          {busy ? (
            <Text style={styles.hintText}>
              La descarga corre en spo-server: puedes salir de esta pantalla y sigue.
            </Text>
          ) : null}
          {imported !== null ? (
            <Text style={styles.okText}>
              {imported.imported} canción(es) guardadas en {imported.destinationLabel}
              {imported.skipped > 0
                ? ` · ${imported.skipped} omitida(s) porque ya existían`
                : ''}
              {imported.failed > 0 ? ` · ${imported.failed} no se pudieron importar` : ''}
              .
            </Text>
          ) : null}
        </View>
      ) : null}

      <FlatList
        data={tracks}
        initialNumToRender={16}
        maxToRenderPerBatch={10}
        windowSize={7}
        removeClippedSubviews
        keyExtractor={(item, index) => `${item.artists.join(',')}-${item.title}-${index}`}
        contentContainerStyle={styles.list}
        renderItem={({ item }) => {
          const label = statusLabel(item);
          const trackPercent =
            typeof item.progress === 'number'
              ? item.progress
              : item.status === 'ok'
                ? 100
                : null;
          return (
            <View style={styles.row}>
              {item.coverUrl ? (
                <Image source={{ uri: item.coverUrl }} style={styles.cover} />
              ) : (
                <View style={[styles.cover, styles.coverFallback]}>
                  <Text style={styles.coverInitial}>
                    {(item.title.trim().charAt(0) || '?').toUpperCase()}
                  </Text>
                </View>
              )}
              <View style={styles.rowMeta}>
                <Text style={styles.rowTitle} numberOfLines={1}>
                  {item.title}
                </Text>
                <Text style={styles.rowArtist} numberOfLines={1}>
                  {item.artists.join(', ')}
                  {item.reason ? ` · ${item.reason}` : ''}
                </Text>
                <View style={styles.rowProgressTrack}>
                  {item.status === 'downloading' ? (
                    // Indeterminado: el servidor no conoce un % real
                    // por pista mientras baja; no se inventa uno.
                    <View style={[styles.rowProgressFill, styles.rowProgressIndeterminate]} />
                  ) : (
                    <View
                      style={[
                        styles.rowProgressFill,
                        {
                          width: pct(trackPercent ?? 0),
                          backgroundColor: label.color,
                        },
                      ]}
                    />
                  )}
                </View>
              </View>
              {item.lyrics ? (
                <View style={styles.lyricsBadge}>
                  <Text style={styles.lyricsBadgeText}>Con letra</Text>
                </View>
              ) : null}
              <Text style={[styles.statusText, { color: label.color }]}>
                {label.text}
                {trackPercent !== null && item.status !== 'ok'
                  ? ` ${trackPercent}%`
                  : ''}
              </Text>
            </View>
          );
        }}
        ListFooterComponent={
          lines.length > 0 ? (
            <View style={styles.logBox}>
              {lines.slice(-8).map((line, i) => (
                <Text key={`${i}-${line}`} style={styles.logLine} numberOfLines={1}>
                  {line}
                </Text>
              ))}
            </View>
          ) : undefined
        }
      />
    </View>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg, paddingTop: isTV ? 28 : 14, paddingHorizontal: 18 },
  title: { color: colors.text, fontSize: isTV ? 38 : 30, fontWeight: '900' },
  serverRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  serverText: { color: colors.muted, fontSize: sizes.smallFont, flex: 1 },
  refreshBtn: { padding: 8, borderRadius: 20, borderWidth: 2, borderColor: 'transparent' },
  inputRow: { flexDirection: 'row', gap: 8, marginTop: 16 },
  input: {
    flex: 1,
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: sizes.cardRadius,
    color: colors.text,
    fontSize: sizes.bodyFont,
    paddingHorizontal: 14,
    paddingVertical: isTV ? 14 : 11,
  },
  pasteBtn: {
    justifyContent: 'center',
    paddingHorizontal: 16,
    borderRadius: sizes.cardRadius,
    backgroundColor: colors.surfaceHigh,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  pasteText: { color: colors.cyan, fontWeight: '800' },
  destBox: { marginTop: 12, gap: 8 },
  destLabel: { color: colors.muted, fontSize: sizes.smallFont, fontWeight: '800' },
  chipsRow: { flexDirection: 'row', gap: 8, paddingRight: 8 },
  chip: {
    minHeight: sizes.touchMin,
    justifyContent: 'center',
    paddingHorizontal: 14,
    borderRadius: 999,
    backgroundColor: colors.surface,
    borderWidth: 2,
    borderColor: colors.border,
  },
  chipSelected: { backgroundColor: colors.accent, borderColor: colors.accent },
  chipText: { color: colors.text, fontSize: sizes.bodyFont, fontWeight: '700' },
  chipTextSelected: { color: colors.text, fontWeight: '900' },
  destHint: { color: colors.muted, fontSize: sizes.smallFont, marginTop: 12 },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: colors.accent,
    borderRadius: 999,
    paddingVertical: 13,
    marginTop: 12,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  btnDisabled: { opacity: 0.55 },
  primaryBtnText: { color: colors.text, fontWeight: '900', fontSize: sizes.bodyFont },
  error: { color: colors.danger, marginTop: 12, fontSize: sizes.bodyFont },
  jobBox: { marginTop: 16, gap: 8 },
  jobStatus: { color: colors.text, fontSize: sizes.bodyFont, fontWeight: '700' },
  progressTrack: { height: 6, borderRadius: 3, backgroundColor: colors.surfaceHigh, overflow: 'hidden' },
  progressFill: { height: 6, backgroundColor: colors.cyan },
  hintText: { color: colors.muted, fontSize: sizes.smallFont },
  okText: { color: colors.ok, fontSize: sizes.bodyFont },
  list: { paddingTop: 14, paddingBottom: 24, gap: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 7 },
  cover: { width: 48, height: 48, borderRadius: 8, backgroundColor: colors.surfaceHigh },
  coverFallback: { alignItems: 'center', justifyContent: 'center' },
  coverInitial: { color: colors.cyan, fontSize: 20, fontWeight: '900' },
  rowMeta: { flex: 1, gap: 3 },
  rowTitle: { color: colors.text, fontSize: sizes.bodyFont, fontWeight: '700' },
  rowArtist: { color: colors.muted, fontSize: sizes.smallFont },
  rowProgressTrack: {
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.surfaceHigh,
    overflow: 'hidden',
    marginTop: 3,
  },
  rowProgressFill: { height: 4, borderRadius: 2 },
  rowProgressIndeterminate: { width: '40%', backgroundColor: colors.warn, opacity: 0.7 },
  lyricsBadge: {
    borderColor: colors.cyan,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  lyricsBadgeText: { color: colors.cyan, fontSize: 11, fontWeight: '700' },
  statusText: { fontSize: sizes.smallFont, fontWeight: '800', minWidth: 84, textAlign: 'right' },
  logBox: {
    marginTop: 16,
    backgroundColor: colors.surface,
    borderRadius: sizes.cardRadius,
    padding: 12,
    gap: 3,
  },
  logLine: { color: colors.muted, fontSize: 12, fontFamily: 'monospace' },
});
