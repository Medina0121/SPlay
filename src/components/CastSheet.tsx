// Botón «Transmitir a TV» y hoja de elección: escanea TVs de la
// misma red (Chromecast integrado y DLNA), se elige una y la
// música con karaoke va a la TV sin instalar nada en ella. Desde
// el celular queda el control simple: pausa, anterior, siguiente
// y elección pequeña de la cola. Sin direcciones ni ajustes.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Modal, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, isTV, sizes } from '../theme';
import type { Track } from '../types';
import { useApp, useProgress } from '../state/AppProvider';
import { Cover, FocusPressable } from './ui';
import {
  castUrls, discoverDlna, dlnaControl, dlnaPlay, loadGoogleCast,
  tvTransmitAvailable, type TvDevice,
} from '../services/cast';

// Solo existe si el nativo Cast está presente de verdad; en Expo Go
// es null y ningún hook Cast se monta.
const googleCast = loadGoogleCast();

type SheetCoreProps = {
  onClose: () => void;
  castDevices: any[];
  client: any;
  sessionManager: any;
};

const SheetBody = ({ onClose, castDevices, client, sessionManager }: SheetCoreProps): React.JSX.Element => {
  const app = useApp();
  const { playing } = useProgress();
  const [dlna, setDlna] = useState<TvDevice[]>([]);
  const [scanning, setScanning] = useState(tvTransmitAvailable);
  const [selected, setSelected] = useState<TvDevice | null>(null);
  const [castIndex, setCastIndex] = useState(Math.max(0, app.currentIndex));
  const [remotePlaying, setRemotePlaying] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const scanRef = useRef(0);

  const choices: Track[] = app.queue.length > 0
    ? app.queue
    : app.collections.find((c) => c.name === app.current?.collection)?.tracks
      ?? (app.current ? [app.current] : []);

  const castList: TvDevice[] = castDevices.map((d: any) => ({
    id: `cast:${d.deviceId}`,
    name: d.friendlyName || d.modelName || 'TV',
    kind: 'cast',
    detail: 'Karaoke con letra en la TV',
  }));
  const castNames = new Set(castList.map((d) => d.name.toLowerCase()));
  const devices = [...castList, ...dlna.filter((d) => !castNames.has(d.name.toLowerCase()))];

  const scan = useCallback(async (): Promise<void> => {
    const id = ++scanRef.current;
    setScanning(true);
    setMessage(null);
    const found = await discoverDlna().catch(() => []);
    if (scanRef.current !== id) return;
    setDlna(found);
    // Chromecast se descubre solo; se da un respiro para que aparezca.
    setTimeout(() => { if (scanRef.current === id) setScanning(false); }, 1200);
  }, []);

  useEffect(() => {
    if (!tvTransmitAvailable) return;
    const id = ++scanRef.current;
    discoverDlna().then((found) => {
      if (scanRef.current !== id) return;
      setDlna(found);
      setTimeout(() => { if (scanRef.current === id) setScanning(false); }, 1200);
    }).catch(() => setScanning(false));
  }, []);

  const loadOnTv = useCallback(async (device: TvDevice, track: Track): Promise<void> => {
    const urls = await castUrls(app.castBaseUrl, track);
    if (device.kind === 'dlna') {
      await dlnaPlay(device, track, urls);
    } else {
      const deviceId = device.id.replace('cast:', '');
      const started = await sessionManager?.startSession(deviceId);
      if (!started && !client) throw new Error('No se pudo conectar con la TV.');
      // La sesión puede tardar: se espera el cliente remoto.
      let remote = client;
      for (let i = 0; i < 20 && !remote; i += 1) {
        await new Promise((r) => setTimeout(r, 500));
        remote = sessionManager
          ?.getCurrentCastSession?.()?.getRemoteMediaClient?.() ?? null;
      }
      if (!remote) throw new Error('La TV tardó en responder. Inténtalo otra vez.');
      await remote.loadMedia({
        autoplay: true,
        mediaInfo: {
          contentUrl: urls.media,
          contentType: track.fileName.endsWith('.mp3') ? 'audio/mpeg' : 'audio/ogg',
          streamType: 'buffered',
          metadata: {
            type: 'musicTrack',
            title: track.title,
            artist: track.artist,
            albumName: track.collection,
            images: [{ url: urls.cover }],
          },
          mediaTracks: track.lyricsUri ? [{
            id: 1, type: 'text', subtype: 'subtitles', name: 'Letra',
            language: 'es', contentId: urls.lyrics, contentType: 'text/vtt',
          }] : [],
          textTrackStyle: {
            fontScale: 1.4, foregroundColor: '#FFFFFFFF',
            backgroundColor: '#00000099', edgeType: 'dropShadow',
          },
        },
      });
      if (track.lyricsUri) await remote.setActiveTrackIds([1]).catch(() => undefined);
    }
    if (playing) app.togglePlay();
    setRemotePlaying(true);
  }, [app, client, playing, sessionManager]);

  const choose = async (device: TvDevice): Promise<void> => {
    const track = choices[castIndex] ?? app.current;
    if (!track) { setMessage('Primero se elige una canción.'); return; }
    setSelected(device);
    setMessage(`Conectando con ${device.name}…`);
    try {
      await loadOnTv(device, track);
      setMessage(`Sonando en ${device.name}.`);
    } catch {
      setSelected(null);
      setMessage('No se pudo conectar. La TV y el celular deben estar en la misma red WiFi.');
    }
  };

  const playChoice = async (index: number): Promise<void> => {
    setCastIndex(index);
    if (!selected || !choices[index]) return;
    try {
      await loadOnTv(selected, choices[index]);
      setMessage(`Sonando en ${selected.name}.`);
    } catch {
      setMessage('La TV no aceptó esa canción.');
    }
  };

  const toggleRemote = useCallback(async (): Promise<void> => {
    if (!selected) return;
    try {
      if (selected.kind === 'dlna') await dlnaControl(selected, remotePlaying ? 'Pause' : 'Play');
      else if (remotePlaying) await client?.pause();
      else await client?.play();
      setRemotePlaying(!remotePlaying);
    } catch { setMessage('La TV no respondió al control.'); }
  }, [client, remotePlaying, selected]);

  const stop = useCallback(async (): Promise<void> => {
    try {
      if (selected?.kind === 'dlna') await dlnaControl(selected, 'Stop');
      else await sessionManager?.endCurrentSession(true);
    } catch { /* cerrar igual */ }
    setSelected(null);
    setRemotePlaying(false);
    setMessage('Transmisión terminada.');
  }, [selected, sessionManager]);

  return (
    <View style={styles.sheet}>
      <View style={styles.header}>
        <Ionicons name="tv-outline" size={24} color={colors.cyan} />
        <Text style={styles.title} accessibilityRole="header">Transmitir a TV</Text>
        <FocusPressable style={styles.iconBtn} onPress={onClose} accessibilityLabel="Cerrar">
          <Ionicons name="close" size={22} color={colors.text} />
        </FocusPressable>
      </View>

      {!tvTransmitAvailable ? (
        <Text style={styles.help}>
          La transmisión a TV funciona en la app instalada. En esta vista previa
          solo se muestra cómo se verá.
        </Text>
      ) : null}

      {!tvTransmitAvailable ? null : scanning ? (
        <View style={styles.scanRow} accessibilityLiveRegion="polite">
          <ActivityIndicator color={colors.cyan} />
          <Text style={styles.help}>Buscando TVs en la red de casa…</Text>
        </View>
      ) : devices.length === 0 ? (
        <Text style={styles.help}>
          No se encontró ninguna TV. La TV debe estar encendida y en la misma
          red WiFi que el celular.
        </Text>
      ) : null}

      {devices.map((device) => (
        <FocusPressable
          key={device.id}
          style={[styles.device, selected?.id === device.id && styles.deviceActive]}
          onPress={() => choose(device)}
          accessibilityRole="button"
          accessibilityLabel={`Transmitir a ${device.name}`}
          accessibilityState={{ selected: selected?.id === device.id }}
        >
          <Ionicons name="tv-outline" size={24} color={colors.cyan} />
          <View style={styles.deviceMeta}>
            <Text style={styles.deviceName}>{device.name}</Text>
            <Text style={styles.help}>{device.detail}</Text>
          </View>
          {selected?.id === device.id ? (
            <Ionicons name="checkmark-circle" size={22} color={colors.ok} />
          ) : null}
        </FocusPressable>
      ))}

      {tvTransmitAvailable ? (
        <FocusPressable style={styles.secondary} onPress={scan} accessibilityLabel="Buscar otra vez">
          <Ionicons name="refresh" size={18} color={colors.cyan} />
          <Text style={styles.secondaryText}>Buscar otra vez</Text>
        </FocusPressable>
      ) : null}

      {message ? <Text style={styles.message} accessibilityLiveRegion="polite">{message}</Text> : null}

      {selected ? (
        <>
          <View style={styles.controls}>
            <FocusPressable style={styles.iconBtn} onPress={() => playChoice(Math.max(0, castIndex - 1))} accessibilityLabel="Anterior en la TV">
              <Ionicons name="play-skip-back" size={24} color={colors.text} />
            </FocusPressable>
            <FocusPressable style={styles.playBtn} onPress={toggleRemote} accessibilityLabel={remotePlaying ? 'Pausar en la TV' : 'Reproducir en la TV'}>
              <Ionicons name={remotePlaying ? 'pause' : 'play'} size={28} color={colors.text} />
            </FocusPressable>
            <FocusPressable style={styles.iconBtn} onPress={() => playChoice(Math.min(choices.length - 1, castIndex + 1))} accessibilityLabel="Siguiente en la TV">
              <Ionicons name="play-skip-forward" size={24} color={colors.text} />
            </FocusPressable>
            <FocusPressable style={styles.secondary} onPress={stop} accessibilityLabel="Terminar transmisión">
              <Text style={styles.secondaryText}>Terminar</Text>
            </FocusPressable>
          </View>
          <Text style={styles.section}>Elegir música</Text>
          <FlatList
            data={choices}
            keyExtractor={(item) => item.id}
            style={styles.list}
            renderItem={({ item, index }) => (
              <FocusPressable
                style={[styles.track, index === castIndex && styles.deviceActive]}
                onPress={() => playChoice(index)}
                accessibilityLabel={`Poner ${item.title} en la TV`}
                accessibilityState={{ selected: index === castIndex }}
              >
                <Cover track={item} size={42} />
                <View style={styles.deviceMeta}>
                  <Text style={styles.deviceName} numberOfLines={1}>{item.title}</Text>
                  <Text style={styles.help} numberOfLines={1}>{item.artist}</Text>
                </View>
              </FocusPressable>
            )}
          />
        </>
      ) : null}
    </View>
  );
};

// Hooks Cast incondicionales: este componente SOLO se monta si el
// nativo está presente (googleCast no null). En Expo Go nunca entra.
const NativeCastSheetBody = ({ onClose }: { onClose: () => void }): React.JSX.Element => {
  const castDevices: any[] = googleCast.useDevices();
  const client = googleCast.useRemoteMediaClient();
  const sessionManager = googleCast.CastContext.getSessionManager();
  return (
    <SheetBody
      onClose={onClose}
      castDevices={castDevices}
      client={client}
      sessionManager={sessionManager}
    />
  );
};

const CastSheetContent = ({ onClose }: { onClose: () => void }): React.JSX.Element =>
  googleCast ? (
    <NativeCastSheetBody onClose={onClose} />
  ) : (
    <SheetBody onClose={onClose} castDevices={[]} client={null} sessionManager={null} />
  );

// Boundary local: si algo de Cast/DLNA truena, la hoja muestra un
// mensaje humano y la app sigue viva.
class CastSheetBoundary extends React.Component<
  { onClose: () => void; children: React.ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError = (): { failed: boolean } => ({ failed: true });

  render = (): React.ReactNode => {
    if (!this.state.failed) return this.props.children;
    return (
      <View style={styles.sheet}>
        <View style={styles.header}>
          <Ionicons name="tv-outline" size={24} color={colors.cyan} />
          <Text style={styles.title} accessibilityRole="header">Transmitir a TV</Text>
          <FocusPressable style={styles.iconBtn} onPress={this.props.onClose} accessibilityLabel="Cerrar">
            <Ionicons name="close" size={22} color={colors.text} />
          </FocusPressable>
        </View>
        <Text style={styles.help}>
          No se pudo abrir la transmisión en este momento. La música sigue
          sonando en el celular.
        </Text>
      </View>
    );
  };
}

export const CastButton = ({ compact = false }: { compact?: boolean }): React.JSX.Element | null => {
  const [open, setOpen] = useState(false);
  if (isTV) return null;
  return (
    <>
      <FocusPressable
        style={compact ? styles.iconBtn : styles.secondary}
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        accessibilityLabel="Transmitir a TV"
      >
        <Ionicons name="tv-outline" size={compact ? 23 : 19} color={colors.cyan} />
        {compact ? null : <Text style={styles.secondaryText}>Transmitir a TV</Text>}
      </FocusPressable>
      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
        <View style={styles.backdrop}>
          <CastSheetBoundary onClose={() => setOpen(false)}>
            <CastSheetContent onClose={() => setOpen(false)} />
          </CastSheetBoundary>
        </View>
      </Modal>
    </>
  );
};

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: '#000000AA', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: colors.surface, borderTopLeftRadius: 22, borderTopRightRadius: 22,
    padding: 18, gap: 10, maxHeight: '88%',
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  title: { color: colors.text, fontSize: 21, fontWeight: '900', flex: 1 },
  help: { color: colors.muted, fontSize: sizes.bodyFont },
  scanRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  device: {
    flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56,
    backgroundColor: colors.surfaceHigh, borderRadius: sizes.cardRadius,
    paddingHorizontal: 14, borderWidth: 2, borderColor: 'transparent',
  },
  deviceActive: { borderColor: colors.cyan },
  deviceMeta: { flex: 1 },
  deviceName: { color: colors.text, fontWeight: '800', fontSize: sizes.bodyFont },
  secondary: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7,
    minHeight: sizes.touchMin, borderRadius: 999, paddingHorizontal: 16,
    backgroundColor: colors.surfaceHigh, borderWidth: 2, borderColor: 'transparent',
  },
  secondaryText: { color: colors.text, fontWeight: '800', fontSize: sizes.bodyFont },
  message: { color: colors.cyan, fontSize: sizes.bodyFont },
  controls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12 },
  iconBtn: {
    width: sizes.touchMin, height: sizes.touchMin, alignItems: 'center',
    justifyContent: 'center', borderRadius: 22,
  },
  playBtn: {
    width: 58, height: 58, borderRadius: 29, alignItems: 'center', justifyContent: 'center',
    backgroundColor: colors.accent,
  },
  section: { color: colors.text, fontWeight: '900', fontSize: sizes.bodyFont, marginTop: 4 },
  list: { maxHeight: 260 },
  track: {
    flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 52,
    paddingHorizontal: 8, borderRadius: 10, borderWidth: 2, borderColor: 'transparent',
  },
});
