// Ajustes: biblioteca, reproducción, letra/karaoke y acerca de.
// La configuración del servidor de descargas queda en «Avanzado»,
// plegada: solo hace falta en TV u otro equipo de la red local.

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
  const [libraryMessage, setLibraryMessage] = useState<string | null>(null);
  const [serverMessage, setServerMessage] = useState<string | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);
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

  const chooseFolder = async (): Promise<void> => {
    const uri = await pickMusicDirectory().catch(() => null);
    if (uri) {
      app.updateSettings({ musicDirUri: uri });
      setLibraryMessage('Carpeta guardada. Escaneo en curso…');
    } else {
      setLibraryMessage(
        isTV
          ? 'El selector de carpeta no está disponible en esta TV. En TV, Descargas puede usar el servidor de la red local (Avanzado).'
          : 'Sin cambios: no se seleccionó carpeta.',
      );
    }
  };

  const serverStatus =
    app.serverOnline === null
      ? 'comprobando…'
      : app.serverOnline
        ? 'conectado'
        : 'sin conexión';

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

      <View style={styles.divider} />
      <FocusPressable
        style={styles.advancedHead}
        onPress={() => setAdvancedOpen((open) => !open)}
        accessibilityRole="button"
        accessibilityLabel="Avanzado"
        accessibilityHint="Mostrar la configuración del servidor de descargas"
        accessibilityState={{ expanded: advancedOpen }}
      >
        <View style={styles.advancedMeta}>
          <Text style={styles.advancedTitle}>Avanzado</Text>
          <Text style={styles.advancedStatus}>Servidor de descargas: {serverStatus}</Text>
        </View>
        <Ionicons
          name={advancedOpen ? 'chevron-up' : 'chevron-down'}
          size={20}
          color={colors.muted}
        />
      </FocusPressable>

      {advancedOpen ? (
        <View>
          <Text style={styles.help}>
            Servidor de descargas (spo-server), necesario en TV u otro equipo.
            En el mismo equipo: 127.0.0.1. Desde otro equipo: la IP del equipo
            con Termux en la red local. Inicio en Termux: pnpm start:web. Sin
            contraseña: el acceso debe limitarse a la red local.
          </Text>
          <View style={styles.row}>
            <View style={styles.hostField}>
              <Text style={styles.fieldLabel}>Dirección IP</Text>
              <TextInput
                value={host}
                onChangeText={setHost}
                placeholder="127.0.0.1"
                placeholderTextColor={colors.muted}
                style={styles.input}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="numbers-and-punctuation"
                accessibilityLabel="Dirección IP del servidor"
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
              accessibilityLabel="Guardar la dirección y probar la conexión"
            >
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
          {serverMessage ? <Text style={styles.message}>{serverMessage}</Text> : null}
        </View>
      ) : null}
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
  divider: { height: 1, backgroundColor: colors.border, marginTop: 30 },
  advancedHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: sizes.touchMin,
    marginTop: 8,
    paddingHorizontal: 4,
    paddingVertical: 6,
    borderRadius: sizes.cardRadius,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  advancedMeta: { flex: 1, gap: 2 },
  advancedTitle: { color: colors.muted, fontSize: sizes.bodyFont, fontWeight: '800' },
  advancedStatus: { color: colors.muted, fontSize: sizes.smallFont },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  statusText: { color: colors.muted, fontSize: sizes.bodyFont },
  error: { color: colors.danger, marginTop: 8, fontSize: sizes.bodyFont },
  message: { color: colors.cyan, marginTop: 16, fontSize: sizes.bodyFont },
  sleepWrap: { marginTop: 12 },
});
