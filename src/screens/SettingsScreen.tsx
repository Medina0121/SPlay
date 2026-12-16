// Ajustes: biblioteca, reproducción, TV, letra/karaoke y acerca
// de. Transmitir a TV se hace con el botón de TV: escanea la red
// de casa y se elige el dispositivo, sin direcciones ni ajustes.

import React, { useState } from 'react';
import { ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, isTV, sizes } from '../theme';
import { useApp } from '../state/AppProvider';
import { pickMusicDirectory } from '../services/library';
import { FocusPressable } from '../components/ui';
import { SleepTimerControl } from '../components/SleepTimer';
import { CastButton } from '../components/CastSheet';
import { requestUpdateCheck } from '../services/updates';
import { LOCAL_SERVER_URL, REMOTE_SERVER_URL } from '../services/settings';

export const SettingsScreen = (): React.JSX.Element => {
  const app = useApp();
  const [libraryMessage, setLibraryMessage] = useState<string | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [codeDraft, setCodeDraft] = useState<string | null>(null);
  const chooseFolder = async (): Promise<void> => {
    const uri = await pickMusicDirectory().catch(() => null);
    if (uri) {
      app.updateSettings({ musicDirUri: uri });
      setLibraryMessage('Carpeta guardada. Escaneo en curso…');
    } else {
      setLibraryMessage(
        isTV
          ? 'El selector de carpeta no está disponible en esta TV.'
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
          <Text style={styles.tvTitle}>Transmitir a TV</Text>
        </View>
        <Text style={styles.help}>
          {isTV
            ? 'El modo fiesta de Karaoke se activa solo en TV.'
            : 'Se toca el botón, se elige la TV de la red de casa y la música con karaoke suena en la TV. No se instala nada en la TV.'}
        </Text>
        {isTV ? null : <CastButton />}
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
        Descargas
      </Text>
      <Text style={styles.help}>
        Las descargas llegan desde el servidor de casa. Si se pide un código
        de acceso, se escribe una vez aquí y queda guardado.
      </Text>
      <View style={styles.row}>
        <FocusPressable
          style={styles.secondaryBtn}
          onPress={() => setAdvancedOpen((v) => !v)}
          accessibilityRole="button"
          accessibilityLabel={advancedOpen ? 'Ocultar opciones avanzadas de descargas' : 'Mostrar opciones avanzadas de descargas'}
        >
          <Ionicons name={advancedOpen ? 'chevron-up' : 'chevron-down'} size={18} color={colors.cyan} />
          <Text style={styles.secondaryBtnText}>Avanzado</Text>
        </FocusPressable>
      </View>
      {advancedOpen ? (
        <View style={styles.tvCard}>
          <Text style={styles.fieldLabel}>Código de acceso</Text>
          <TextInput
            style={styles.input}
            value={codeDraft ?? app.settings.accessCode}
            onChangeText={setCodeDraft}
            onEndEditing={() => {
              if (codeDraft !== null) app.updateSettings({ accessCode: codeDraft.trim() });
              setCodeDraft(null);
              app.refreshServer().catch(() => undefined);
            }}
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="Código que te compartieron"
            placeholderTextColor={colors.muted}
            accessibilityLabel="Código de acceso para descargas"
          />
          <Text style={styles.help}>
            {app.settings.serverUrl === LOCAL_SERVER_URL
              ? 'Ahora las descargas usan este celular (Termux), sin código.'
              : 'Ahora las descargas usan el servidor de casa.'}
          </Text>
          <View style={styles.row}>
            <FocusPressable
              style={styles.secondaryBtn}
              onPress={() => app.updateSettings({ serverUrl: REMOTE_SERVER_URL })}
              accessibilityRole="button"
              accessibilityLabel="Usar el servidor de casa para descargas"
            >
              <Text style={styles.secondaryBtnText}>Servidor de casa</Text>
            </FocusPressable>
            <FocusPressable
              style={styles.secondaryBtn}
              onPress={() => app.updateSettings({ serverUrl: LOCAL_SERVER_URL })}
              accessibilityRole="button"
              accessibilityLabel="Usar este celular con Termux para descargas"
            >
              <Text style={styles.secondaryBtnText}>Este celular (Termux)</Text>
            </FocusPressable>
          </View>
        </View>
      ) : null}

      <Text style={styles.section} accessibilityRole="header">
        Acerca de
      </Text>
      <Text style={styles.help}>
        S!Play reproduce la biblioteca local con letra sincronizada y karaoke.
        Las descargas y la transmisión a TV usan la red local de casa.
        Versión 1.0.0.
      </Text>
      <View style={styles.row}>
        <FocusPressable style={styles.primaryBtn} onPress={requestUpdateCheck}>
          <Text style={styles.primaryLabel}>Buscar actualización</Text>
        </FocusPressable>
      </View>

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
  primaryLabel: { color: colors.text, fontSize: sizes.bodyFont, fontWeight: '800' },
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
