// Descargas: pegar link de Spotify -> job en spo-server (Termux)
// con progreso en vivo por SSE y polling de respaldo. Al terminar,
// importa audio + .lrc a la carpeta de descargas de la app.

import React, { useEffect, useRef, useState } from 'react';
import { FlatList, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { colors, isTV, sizes } from '../theme';
import type { JobDetail, JobTrack } from '../types';
import { useApp } from '../state/AppProvider';
import {
  SpoApiError,
  createJob,
  getJob,
  importJobFiles,
  subscribeJobEvents,
} from '../services/spoApi';
import { FocusPressable } from '../components/ui';

const TERMINAL = new Set(['done', 'failed', 'error']);

const statusLabel = (track: JobTrack): { text: string; color: string } => {
  switch (track.status) {
    case 'ok':
      return { text: 'Lista', color: colors.ok };
    case 'failed':
      return { text: 'Falló', color: colors.danger };
    case 'downloading':
      return { text: 'Bajando…', color: colors.warn };
    case 'skipped':
      return { text: 'Omitida', color: colors.muted };
    default:
      return { text: 'En espera', color: colors.muted };
  }
};

export const DownloadsScreen = (): React.JSX.Element => {
  const { baseUrl, serverOnline, refreshServer, rescan } = useApp();
  const [url, setUrl] = useState('');
  const [job, setJob] = useState<JobDetail | null>(null);
  const [position, setPosition] = useState<number | null>(null);
  const [lines, setLines] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [imported, setImported] = useState<number | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);
  const pendingLinesRef = useRef<string[]>([]);
  const linesTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const finishingRef = useRef<string | null>(null);

  useEffect(() => () => {
    cleanupRef.current?.();
    if (linesTimerRef.current) clearTimeout(linesTimerRef.current);
  }, []);

  const finishJob = async (detail: JobDetail): Promise<void> => {
    // SSE done + polling pueden llegar a la vez: importar una vez.
    if (finishingRef.current === detail.id) return;
    finishingRef.current = detail.id;
    setJob(detail);
    setBusy(false);
    if (detail.summary && detail.summary.ok > 0) {
      try {
        const count = await importJobFiles(baseUrl, detail);
        setImported(count);
        await rescan(true);
      } catch {
        setError('El job terminó, pero no se pudieron importar los archivos a la biblioteca.');
      }
    }
  };

  const watchJob = (id: string): void => {
    cleanupRef.current?.();
    let polling: ReturnType<typeof setInterval> | null = null;
    let stopped = false;

    const pollOnce = async (): Promise<void> => {
      try {
        const detail = await getJob(baseUrl, id);
        if (stopped) return;
        setJob(detail);
        if (TERMINAL.has(detail.status)) {
          stopped = true;
          if (polling) clearInterval(polling);
          await finishJob(detail);
        }
      } catch {
        // Polling tolerante: el siguiente intento cubre.
      }
    };

    const startPolling = (): void => {
      if (polling || stopped) return;
      polling = setInterval(() => {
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
        } else if (event.type === 'done') {
          pollOnce().catch(() => undefined);
        }
      },
      startPolling,
    );

    // Aunque SSE funcione, un polling lento mantiene el detalle
    // (summary/posición) al día sin depender solo de eventos.
    const slowPoll = setInterval(() => {
      pollOnce().catch(() => undefined);
    }, 6000);

    cleanupRef.current = () => {
      stopped = true;
      unsubscribe();
      if (polling) clearInterval(polling);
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
      });
      watchJob(created.id);
    } catch (err) {
      setBusy(false);
      if (err instanceof SpoApiError && err.status === 429) {
        setError(
          `Límite alcanzado: máximo 10 descargas por hora.${err.retryAfter ? ` Reintenta en ${err.retryAfter} s.` : ''}`,
        );
      } else if (err instanceof SpoApiError && err.status === 400) {
        setError(`${err.message} Solo se aceptan playlists y canciones de Spotify.`);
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

  const summary = job?.summary;
  const percent =
    summary && summary.total > 0
      ? Math.round(((summary.ok + summary.failed) / summary.total) * 100)
      : job && job.tracks.length > 0
        ? Math.round(
            (job.tracks.filter((t) => t.status === 'ok' || t.status === 'failed').length /
              job.tracks.length) *
              100,
          )
        : 0;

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
          placeholder="Pega un link de playlist o canción de Spotify"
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
            Estado: {job.status}
            {job.status === 'queued' && position !== null && position > 0
              ? ` · posición en cola: ${position}`
              : ''}
            {summary ? ` · ${summary.ok}/${summary.total} listas · ${summary.withLyrics} con letra` : ''}
          </Text>
          <View style={styles.progressTrack}>
            <View style={[styles.progressFill, { width: `${percent}%` }]} />
          </View>
          {imported !== null ? (
            <Text style={styles.okText}>
              {imported} canción(es) guardadas en tu biblioteca (carpeta Descargas).
            </Text>
          ) : null}
        </View>
      ) : null}

      <FlatList
        data={job?.tracks ?? []}
        initialNumToRender={16}
        maxToRenderPerBatch={10}
        windowSize={7}
        removeClippedSubviews
        keyExtractor={(item, index) => `${item.title}-${index}`}
        contentContainerStyle={styles.list}
        renderItem={({ item }) => {
          const label = statusLabel(item);
          return (
            <View style={styles.row}>
              <View style={[styles.dot, { backgroundColor: label.color }]} />
              <View style={styles.rowMeta}>
                <Text style={styles.rowTitle} numberOfLines={1}>
                  {item.title}
                </Text>
                <Text style={styles.rowArtist} numberOfLines={1}>
                  {item.artists.join(', ')}
                  {item.reason ? ` · ${item.reason}` : ''}
                </Text>
              </View>
              {item.lyrics ? (
                <View style={styles.lyricsBadge}>
                  <Text style={styles.lyricsBadgeText}>Con letra</Text>
                </View>
              ) : null}
              <Text style={[styles.statusText, { color: label.color }]}>{label.text}</Text>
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
  okText: { color: colors.ok, fontSize: sizes.bodyFont },
  list: { paddingTop: 14, paddingBottom: 24, gap: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 7 },
  rowMeta: { flex: 1 },
  rowTitle: { color: colors.text, fontSize: sizes.bodyFont, fontWeight: '700' },
  rowArtist: { color: colors.muted, fontSize: sizes.smallFont, marginTop: 2 },
  lyricsBadge: {
    borderColor: colors.cyan,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  lyricsBadgeText: { color: colors.cyan, fontSize: 11, fontWeight: '700' },
  statusText: { fontSize: sizes.smallFont, fontWeight: '800', minWidth: 64, textAlign: 'right' },
  logBox: {
    marginTop: 16,
    backgroundColor: colors.surface,
    borderRadius: sizes.cardRadius,
    padding: 12,
    gap: 3,
  },
  logLine: { color: colors.muted, fontSize: 12, fontFamily: 'monospace' },
});
