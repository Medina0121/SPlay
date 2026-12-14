// Ajustes: biblioteca, reproducción, TV, letra/karaoke y acerca
// de. La conexión con TV tiene sección propia y visible: en el
// celular muestra la IP para capturarla en la TV; en la TV se
// captura la IP del celular. Sin descubrimiento automático: la
// red local no ofrece una ruta sin permisos invasivos.

import React, { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import * as Network from 'expo-network';
import { colors, isTV, sizes } from '../theme';
import { useApp } from '../state/AppProvider';
import { pickMusicDirectory } from '../services/library';
import { FocusPressable } from '../components/ui';
import { SleepTimerControl } from '../components/SleepTimer';

export const SettingsScreen = (): React.JSX.Element => {
  const app = useApp();
  const [host, setHost] = useState(app.settings.serverHost);
  const [port, setPort] = useState(app.settings.serverPort);
  const [libraryMessage, setLibraryMessage] = useState<string | null>(null);
  const [serverMessage, setServerMessage] = useState<string | null>(null);
  const [deviceIp, setDeviceIp] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  // Los ajustes cargan async: si llegan despues del primer render,
  // los campos se sincronizan una vez (patron de ajuste en render).
  const [syncedFrom, setSyncedFrom] = useState('');
  const settingsKey = `${app.settings.serverHost}:${app.settings.serverPort}`;
  if (syncedFrom !== settingsKey) {
    setSyncedFrom(settingsKey);
    setHost(app.settings.serverHost);
    setPort(app.settings.serverPort);
  }

  const saveServer = (): void => {
    app.updateSettings({ serverHost: host.trim() || '127.0.0.1', serverPort: port.trim() || '3000' });
    setServerMessage('Dirección guardada. Comprobando la conexión…');
    setTimeout(() => {
      app.refreshServer().catch(() => undefined);
    }, 150);
  };

  useEffect(() => {
    let alive = true;
    Network.getIpAddressAsync()
      .then((ip) => {
        if (alive) setDeviceIp(ip && ip !== '0.0.0.0' ? ip : null);
      })
      .catch(() => {
        if (alive) setDeviceIp(null);
      });
    return () => {
      alive = false;
    };
  }, []);

  const copyIp = async (): Promise<void> => {
    if (!deviceIp) return;
    await Clipboard.setStringAsync(deviceIp).catch(() => undefined);
    setCopied(true);
  };

  const chooseFolder = async (): Promise<void> => {
    const uri = await pickMusicDirectory().catch(() => null);
    if (uri) {
      app.updateSettings({ musicDirUri: uri });
      setLibraryMessage('Carpeta guardada. Escaneo en curso…');
    } else {
      setLibraryMessage(
        isTV
          ? 'El selector de carpeta no está disponible en esta TV. La conexión con el celular se configura en la sección TV.'
          : 'Sin cambios: no se seleccionó carpeta.',
      );
    }
  };

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content}>
      <Text style={styles.title} accessibilityRole="header">
        Ajustes
      </Text>

      <Text style={styles.section} accessibilityRole="header">
        Biblioteca
      </Text>
      <Text style={styles.help}>
        {app.settings.musicDirUri
          ? `${app.totalTracks} ${app.totalTracks === 1 ? 'canción' : 'canciones'}, ${app.withLyrics} con letra sincronizada.`
          : 'Sin carpeta seleccionada. Carpeta habitual de spo: Music › Spotify.'}
      </Text>
      {app.folderError ? <Text style={styles.error}>{app.folderError}</Text> : null}
      <View style={styles.row}>
        <FocusPressable
          style={styles.secondaryBtn}
          onPress={chooseFolder}
          accessibilityRole="button"
          accessibilityLabel={
            app.settings.musicDirUri ? 'Cambiar carpeta de música' : 'Elegir carpeta de música'
          }
        >
          <Ionicons name="folder-open-outline" size={18} color={colors.cyan} />
          <Text style={styles.secondaryBtnText}>
            {app.settings.musicDirUri ? 'Cambiar carpeta' : 'Elegir carpeta'}
          </Text>
        </FocusPressable>
        <FocusPressable
          style={styles.secondaryBtn}
          onPress={() => app.rescan(true)}
          accessibilityRole="button"
          accessibilityLabel="Volver a escanear la biblioteca"
        >
          <Ionicons name="refresh" size={18} color={colors.cyan} />
          <Text style={styles.secondaryBtnText}>Volver a escanear</Text>
        </FocusPressable>
      </View>
      {libraryMessage ? <Text style={styles.message}>{libraryMessage}</Text> : null}

      <Text style={styles.section} accessibilityRole="header">
        Reproducción
      </Text>
      <Text style={styles.help}>
        Pausa automática tras el tiempo elegido o al terminar la canción actual.
        El mismo control está en el reproductor.
      </Text>
      <View style={styles.sleepWrap}>
        <SleepTimerControl />
      </View>

      <Text style={styles.section} accessibilityRole="header">
        TV
      </Text>
      <View style={styles.tvCard}>
        <View style={styles.statusRow}>
          <Ionicons name="tv-outline" size={22} color={colors.cyan} />
          <Text style={styles.tvTitle}>
            {isTV ? 'Conexión con el celular' : 'Ver en la TV'}
          </Text>
          <View
            style={[
              styles.dot,
              {
                backgroundColor:
                  app.serverOnline === null
                    ? colors.warn
                    : app.serverOnline
                      ? colors.ok
                      : colors.danger,
              },
            ]}
          />
          <Text style={styles.statusText}>
            {app.serverOnline === null
              ? 'Comprobando…'
              : app.serverOnline
                ? 'Conectado'
                : 'Sin conexión'}
          </Text>
        </View>
        <Text style={styles.help}>
          {isTV
            ? 'La TV usa las descargas del celular por la red WiFi. Se captura la IP que muestra S!Play en el celular, en Ajustes › TV, y se prueba la conexión. El modo fiesta de Karaoke se activa solo en TV.'
            : 'La TV corre S!Play y se conecta a este celular por la misma red WiFi. En la TV se abre Ajustes › TV y se captura esta IP. El servidor se inicia en Termux con pnpm start:web.'}
        </Text>
        {!isTV ? (
          <View style={styles.row}>
            <View style={styles.ipBox}>
              <Text style={styles.fieldLabel}>IP de este celular</Text>
              <Text style={styles.ipText} selectable>
                {deviceIp ?? 'Sin red WiFi detectada'}
              </Text>
            </View>
            <FocusPressable
              style={styles.secondaryBtn}
              onPress={copyIp}
              accessibilityRole="button"
              accessibilityLabel="Copiar la IP del celular"
              accessibilityState={{ disabled: !deviceIp }}
            >
              <Ionicons name="copy-outline" size={18} color={colors.cyan} />
              <Text style={styles.secondaryBtnText}>{copied ? 'Copiada' : 'Copiar IP'}</Text>
            </FocusPressable>
          </View>
        ) : null}
        <View style={styles.row}>
          <View style={styles.hostField}>
            <Text style={styles.fieldLabel}>
              {isTV ? 'IP del celular' : 'Dirección del servidor'}
            </Text>
            <TextInput
              value={host}
              onChangeText={setHost}
              placeholder={isTV ? '192.168.1.50' : '127.0.0.1'}
              placeholderTextColor={colors.muted}
              style={styles.input}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="numbers-and-punctuation"
              accessibilityLabel={isTV ? 'IP del celular' : 'Dirección del servidor'}
            />
          </View>
          <View style={styles.portField}>
            <Text style={styles.fieldLabel}>Puerto</Text>
            <TextInput
              value={port}
              onChangeText={setPort}
              placeholder="3000"
              placeholderTextColor={colors.muted}
              style={styles.input}
              keyboardType="number-pad"
              accessibilityLabel="Puerto del servidor"
            />
          </View>
        </View>
        <View style={styles.row}>
          <FocusPressable
            style={styles.primaryBtn}
            onPress={saveServer}
            accessibilityRole="button"
            accessibilityLabel="Guardar y probar la conexión"
          >
            <Text style={styles.primaryBtnText}>Guardar y probar conexión</Text>
          </FocusPressable>
          <Text style={styles.statusText}>{app.baseUrl}</Text>
        </View>
        {serverMessage ? <Text style={styles.message}>{serverMessage}</Text> : null}
        <Text style={styles.help}>
          Sin contraseña: la conexión debe quedarse en la red local de casa.
        </Text>
      </View>

      <Text style={styles.section} accessibilityRole="header">
        Letra y karaoke
      </Text>
      <Text style={styles.help}>
        La sincronía de la letra se revisa automáticamente al reproducir. El
        ajuste manual está en la letra expandida del reproductor y en karaoke;
        tiene prioridad sobre el automático.
      </Text>

      <Text style={styles.section} accessibilityRole="header">
        Acerca de
      </Text>
      <Text style={styles.help}>
        S!Play reproduce la biblioteca local con letra sincronizada y karaoke.
        Las descargas usan spo-server en la red local.
      </Text>

    </ScrollView>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  content: { padding: 18, paddingTop: isTV ? 28 : 14, paddingBottom: 40 },
  title: { color: colors.text, fontSize: isTV ? 38 : 30, fontWeight: '900' },
  section: { color: colors.text, fontSize: sizes.bodyFont, fontWeight: '900', marginTop: 26, marginBottom: 6 },
  help: { color: colors.muted, fontSize: sizes.bodyFont, lineHeight: sizes.bodyFont * 1.45 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 12, flexWrap: 'wrap' },
  hostField: { flex: 1, minWidth: 180, gap: 6 },
  portField: { width: 100, gap: 6 },
  fieldLabel: { color: colors.muted, fontSize: sizes.smallFont, fontWeight: '700' },
  input: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: sizes.cardRadius,
    color: colors.text,
    fontSize: sizes.bodyFont,
    paddingHorizontal: 14,
    paddingVertical: isTV ? 14 : 11,
  },
  primaryBtn: {
    backgroundColor: colors.accent,
    borderRadius: 999,
    minHeight: sizes.touchMin,
    justifyContent: 'center',
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  // Negro sobre el acento: blanco ahí no llega a contraste 4.5:1.
  primaryBtnText: { color: colors.black, fontWeight: '900', fontSize: sizes.bodyFont },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: sizes.touchMin,
    gap: 7,
    backgroundColor: colors.surface,
    borderRadius: 999,
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  secondaryBtnText: { color: colors.text, fontWeight: '800', fontSize: sizes.bodyFont },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  statusText: { color: colors.muted, fontSize: sizes.bodyFont },
  error: { color: colors.danger, marginTop: 8, fontSize: sizes.bodyFont },
  message: { color: colors.cyan, marginTop: 16, fontSize: sizes.bodyFont },
  sleepWrap: { marginTop: 12 },
  tvCard: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: sizes.cardRadius,
    padding: 16,
    gap: 10,
    marginTop: 4,
  },
  tvTitle: { color: colors.text, fontSize: sizes.bodyFont, fontWeight: '900', flex: 1 },
  ipBox: { flex: 1, minWidth: 160, gap: 4 },
  ipText: { color: colors.text, fontSize: 20, fontWeight: '900', fontVariant: ['tabular-nums'] },
});
