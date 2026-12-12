// Ajustes: servidor spo, carpeta de música y estado.

import React, { useState } from 'react';
import { ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, isTV, sizes } from '../theme';
import { useApp } from '../state/AppProvider';
import { pickMusicDirectory } from '../services/library';
import { FocusPressable } from '../components/ui';
import { SleepTimerControl } from '../components/SleepTimer';

export const SettingsScreen = (): React.JSX.Element => {
  const app = useApp();
  const [host, setHost] = useState(app.settings.serverHost);
  const [port, setPort] = useState(app.settings.serverPort);
  const [message, setMessage] = useState<string | null>(null);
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
    setMessage('Servidor guardado. Probando conexión…');
    setTimeout(() => {
      app.refreshServer().catch(() => undefined);
    }, 150);
  };

  const chooseFolder = async (): Promise<void> => {
    const uri = await pickMusicDirectory().catch(() => null);
    if (uri) {
      app.updateSettings({ musicDirUri: uri });
      setMessage('Carpeta de música guardada. Re-escaneando…');
    } else {
      setMessage(
        isTV
          ? 'El selector de carpeta no abrió en esta TV. En el celular sí funciona; en TV usa Descargas con el servidor por IP.'
          : 'No se eligió carpeta.',
      );
    }
  };

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content}>
      <Text style={styles.title}>Ajustes</Text>

      <Text style={styles.section}>Servidor spo (Termux)</Text>
      <Text style={styles.help}>
        En el mismo celular usa 127.0.0.1. Desde la TV u otro equipo, la IP del
        celular en tu WiFi. El servidor se levanta en Termux con pnpm start:web.
      </Text>
      <View style={styles.row}>
        <TextInput
          value={host}
          onChangeText={setHost}
          placeholder="127.0.0.1"
          placeholderTextColor={colors.muted}
          style={[styles.input, styles.hostInput]}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="numbers-and-punctuation"
        />
        <TextInput
          value={port}
          onChangeText={setPort}
          placeholder="3000"
          placeholderTextColor={colors.muted}
          style={[styles.input, styles.portInput]}
          keyboardType="number-pad"
        />
      </View>
      <View style={styles.row}>
        <FocusPressable style={styles.primaryBtn} onPress={saveServer}>
          <Text style={styles.primaryBtnText}>Guardar y probar</Text>
        </FocusPressable>
        <View style={styles.statusRow}>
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
                ? `Conectado a ${app.baseUrl}`
                : 'Sin conexión'}
          </Text>
        </View>
      </View>

      <Text style={styles.section}>Carpeta de música</Text>
      <Text style={styles.help}>
        {app.settings.musicDirUri
          ? `Biblioteca: ${app.totalTracks} canciones, ${app.withLyrics} con letra.`
          : 'Todavía no eliges carpeta. Elige Music › Spotify, la que ya usa spo.'}
      </Text>
      {app.folderError ? <Text style={styles.error}>{app.folderError}</Text> : null}
      <View style={styles.row}>
        <FocusPressable style={styles.secondaryBtn} onPress={chooseFolder}>
          <Ionicons name="folder-open-outline" size={18} color={colors.cyan} />
          <Text style={styles.secondaryBtnText}>Elegir carpeta</Text>
        </FocusPressable>
        <FocusPressable style={styles.secondaryBtn} onPress={() => app.rescan(true)}>
          <Ionicons name="refresh" size={18} color={colors.cyan} />
          <Text style={styles.secondaryBtnText}>Re-escanear</Text>
        </FocusPressable>
      </View>

      {message ? <Text style={styles.message}>{message}</Text> : null}

      <Text style={styles.section}>Dormir con música</Text>
      <Text style={styles.help}>
        Pausa automática en unos minutos o al terminar la canción actual.
        También está en el reproductor, botón Sueño.
      </Text>
      <View style={styles.sleepWrap}>
        <SleepTimerControl />
      </View>

      <Text style={styles.section}>Acerca de</Text>
      <Text style={styles.help}>
        S!Play Fase 1: tu biblioteca local con letra sincronizada, descargas vía
        spo-server y karaoke sing-along. Todo gratis y en tu red local; el
        servidor no lleva contraseña en esta versión, no lo expongas a internet.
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
  hostInput: { flex: 1, minWidth: 180 },
  portInput: { width: 100 },
  primaryBtn: {
    backgroundColor: colors.accent,
    borderRadius: 999,
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  primaryBtnText: { color: colors.text, fontWeight: '900', fontSize: sizes.bodyFont },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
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
});
