// Ajustes: biblioteca, reproducción, TV, letra/karaoke, descargas
// con emparejamiento por invitación, y acerca de. La dirección del
// servidor no se muestra ni vive en la app: llega en la invitación
// y se guarda en custodia segura del dispositivo.

import React, { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { colors, isTV, sizes, spacing } from '../theme';
import { useApp } from '../state/AppProvider';
import { useOperations } from '../state/OperationsProvider';
import { pickMusicDirectory } from '../services/library';
import {
  LOCAL_SERVER_URL,
  isPaired,
  loadPairing,
  secureStoreAvailable,
  usesLocalServer,
} from '../services/settings';
import { decodeInvite, encodeInvite } from '../services/manifestCore';
import { FocusPressable } from '../components/ui';
import { SleepTimerControl } from '../components/SleepTimer';
import { CastButton } from '../components/CastSheet';
import { EgressHealthList } from '../components/EgressHealth';
import { requestUpdateCheck } from '../services/updates';

export const SettingsScreen = (): React.JSX.Element => {
  const app = useApp();
  const ops = useOperations();
  const [libraryMessage, setLibraryMessage] = useState<string | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [codeDraft, setCodeDraft] = useState<string | null>(null);
  const [inviteDraft, setInviteDraft] = useState('');
  const [pairingMessage, setPairingMessage] = useState<string | null>(null);
  const [secureOk, setSecureOk] = useState<boolean | null>(null);
  const paired = isPaired(app.settings);
  const localMode = usesLocalServer(app.settings);

  useEffect(() => {
    secureStoreAvailable().then(setSecureOk).catch(() => setSecureOk(false));
    // Salud de salidas fresca al abrir Ajustes.
    ops.refreshCapabilities().catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const chooseFolder = async (): Promise<void> => {
    const uri = await pickMusicDirectory().catch(() => null);
    if (uri) {
      app.updateSettings({ musicDirUri: uri });
      setLibraryMessage('Carpeta guardada. Escaneo en curso…');
    } else {
      setLibraryMessage(
        isTV
          ? 'El selector de carpeta no está disponible en esta TV. Las descargas internas funcionan sin carpeta.'
          : 'Sin cambios: no se seleccionó carpeta.',
      );
    }
  };

  const pasteInvite = async (): Promise<void> => {
    const text = await Clipboard.getStringAsync().catch(() => '');
    if (text) setInviteDraft(text.trim());
  };

  const applyInvite = async (): Promise<void> => {
    const invite = decodeInvite(inviteDraft);
    if (!invite) {
      setPairingMessage(
        'Esa invitación no es válida. Se pega completa, tal como se compartió.',
      );
      return;
    }
    app.updateSettings({ serverUrl: invite.serverUrl, accessCode: invite.accessCode });
    setInviteDraft('');
    setPairingMessage('Dispositivo emparejado. Se comprueba la conexión…');
    await ops.refreshCapabilities();
    app.refreshServer().catch(() => undefined);
  };

  const copyInvite = async (): Promise<void> => {
    const pairing = await loadPairing().catch(() => null);
    const serverUrl = pairing?.serverUrl ?? app.settings.serverUrl;
    const accessCode = pairing?.accessCode ?? app.settings.accessCode;
    if (!serverUrl || serverUrl === LOCAL_SERVER_URL) {
      setPairingMessage('Primero se empareja este dispositivo para poder invitar a otro.');
      return;
    }
    const invite = encodeInvite({ serverUrl, accessCode });
    await Clipboard.setStringAsync(invite).catch(() => undefined);
    setPairingMessage(
      'Invitación copiada. Se comparte en persona con quien va a usar la app; lleva el acceso al servidor de casa, no se publica.',
    );
  };

  const healthText =
    ops.serverMode === 'v2'
      ? 'Servidor de casa listo, con revisión y reparación de playlists.'
      : ops.serverMode === 'legacy'
        ? 'Servidor de casa en modo clásico: descarga sí; revisión y reparación, con su actualización.'
        : ops.serverMode === 'unauthorized'
          ? 'El servidor respondió, pero falta el código de acceso o no es correcto. Se escribe abajo.'
          : ops.serverMode === 'offline'
            ? 'Sin conexión con el servidor. Se revisa la conexión y se reintenta.'
            : ops.serverMode === 'error'
              ? 'El servidor de casa respondió con un error. Se espera un rato y se reintenta.'
              : ops.serverMode === 'unpaired'
                ? 'Sin emparejar todavía.'
                : 'Comprobando el servidor…';

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content}>
      <Text style={styles.kicker}>CABINA</Text>
      <Text style={styles.title} accessibilityRole="header">
        Ajustes
      </Text>

      <Text style={styles.section} accessibilityRole="header">
        Biblioteca
      </Text>
      <Text style={styles.help}>
        {app.totalTracks} {app.totalTracks === 1 ? 'canción' : 'canciones'},{' '}
        {app.withLyrics} con letra sincronizada.{' '}
        {app.settings.musicDirUri
          ? 'Las descargas nuevas se guardan en la carpeta elegida, en su playlist, y se ven en el gestor de archivos. Además se lee la carpeta elegida, sin copiar archivos.'
          : 'Las descargas se guardan dentro de la app, en su playlist, sin elegir carpetas. La carpeta externa es opcional, para música que ya existe fuera de la app.'}
      </Text>
      {app.folderError ? <Text style={styles.error}>{app.folderError}</Text> : null}
      <View style={styles.row}>
        <FocusPressable
          style={styles.secondaryBtn}
          onPress={chooseFolder}
          accessibilityLabel={
            app.settings.musicDirUri
              ? 'Cambiar carpeta externa de música'
              : 'Elegir carpeta externa de música'
          }
        >
          <Ionicons name="folder-open-outline" size={18} color={colors.cyan} />
          <Text style={styles.secondaryBtnText}>
            {app.settings.musicDirUri ? 'Cambiar carpeta' : 'Carpeta externa (opcional)'}
          </Text>
        </FocusPressable>
        <FocusPressable
          style={styles.secondaryBtn}
          onPress={() => app.rescan(true)}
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
      <View style={styles.card}>
        <View style={styles.statusRow}>
          <Ionicons name="tv-outline" size={22} color={colors.cyan} />
          <Text style={styles.cardTitle}>Transmitir a TV</Text>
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
      <View style={styles.card}>
        <View style={styles.statusRow}>
          <View
            style={[
              styles.dot,
              {
                backgroundColor:
                  ops.serverMode === 'v2' || ops.serverMode === 'legacy'
                    ? colors.ok
                    : ops.serverMode === 'unknown'
                      ? colors.warn
                      : colors.danger,
              },
            ]}
          />
          <Text style={styles.cardTitle}>
            {paired
              ? 'Dispositivo emparejado'
              : localMode
                ? 'Descargas en este dispositivo'
                : 'Sin emparejar'}
          </Text>
          <FocusPressable
            style={styles.iconBtn}
            onPress={() => ops.refreshCapabilities()}
            accessibilityLabel="Comprobar el servidor de descargas"
          >
            <Ionicons name="refresh" size={18} color={colors.cyan} />
          </FocusPressable>
        </View>
        <Text style={styles.help}>{healthText}</Text>
        <EgressHealthList egresses={ops.capabilities?.youtubeEgresses} />
        <Text style={styles.help}>
          {secureOk === false
            ? 'Este dispositivo no ofrece custodia segura: el emparejamiento se guarda en el almacenamiento de la app.'
            : 'El emparejamiento y el código se guardan en la custodia segura del dispositivo.'}
        </Text>

        <Text style={styles.fieldLabel}>Invitación de emparejamiento</Text>
        <Text style={styles.help}>
          Quien ya usa la app genera la invitación desde aquí y la comparte en
          persona. Se pega completa y el dispositivo queda listo, sin escribir
          direcciones.
        </Text>
        <TextInput
          style={styles.input}
          value={inviteDraft}
          onChangeText={setInviteDraft}
          placeholder="Pegar invitación"
          placeholderTextColor={colors.muted}
          autoCapitalize="none"
          autoCorrect={false}
          accessibilityLabel="Invitación de emparejamiento"
        />
        <View style={styles.row}>
          <FocusPressable
            style={styles.secondaryBtn}
            onPress={pasteInvite}
            accessibilityLabel="Pegar la invitación desde el portapapeles"
          >
            <Text style={styles.secondaryBtnText}>Pegar</Text>
          </FocusPressable>
          <FocusPressable
            style={[styles.primaryBtn, !inviteDraft.trim() && styles.btnDisabled]}
            onPress={applyInvite}
            disabled={!inviteDraft.trim()}
            accessibilityLabel="Emparejar este dispositivo con la invitación"
          >
            <Text style={styles.primaryBtnText}>Emparejar</Text>
          </FocusPressable>
          {paired ? (
            <FocusPressable
              style={styles.secondaryBtn}
              onPress={copyInvite}
              accessibilityLabel="Copiar invitación para otro dispositivo"
            >
              <Ionicons name="share-outline" size={18} color={colors.cyan} />
              <Text style={styles.secondaryBtnText}>Invitar a otro dispositivo</Text>
            </FocusPressable>
          ) : null}
        </View>
        {pairingMessage ? <Text style={styles.message}>{pairingMessage}</Text> : null}

        <Text style={styles.fieldLabel}>Código de acceso</Text>
        <Text style={styles.help}>
          {paired && !app.settings.accessCode
            ? 'Este dispositivo conoce el servidor, pero todavía no tiene el código. Pasa al probar en Expo Go: su almacenamiento es distinto al de la app instalada. Se escribe el mismo código y queda guardado aquí.'
            : 'El mismo código compartido para usar el servidor de casa. La invitación ya lo trae; este campo sirve para corregirlo.'}
        </Text>
        <TextInput
          style={styles.input}
          value={codeDraft ?? app.settings.accessCode}
          onChangeText={setCodeDraft}
          onEndEditing={() => {
            if (codeDraft !== null) {
              app.updateSettings({ accessCode: codeDraft.trim() });
            }
            setCodeDraft(null);
          }}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          placeholder="Código compartido"
          placeholderTextColor={colors.muted}
          accessibilityLabel="Código de acceso para descargas"
        />

        <View style={styles.row}>
          <FocusPressable
            style={styles.secondaryBtn}
            onPress={() => setAdvancedOpen((v) => !v)}
            accessibilityLabel={
              advancedOpen
                ? 'Ocultar opciones avanzadas de descargas'
                : 'Mostrar opciones avanzadas de descargas'
            }
            accessibilityState={{ expanded: advancedOpen }}
          >
            <Ionicons
              name={advancedOpen ? 'chevron-up' : 'chevron-down'}
              size={18}
              color={colors.cyan}
            />
            <Text style={styles.secondaryBtnText}>Avanzado</Text>
          </FocusPressable>
        </View>
        {advancedOpen ? (
          <View style={styles.advanced}>
            <Text style={styles.help}>
              {localMode
                ? 'Ahora las descargas usan este dispositivo (Termux), sin código. El emparejamiento de casa se conserva.'
                : paired
                  ? 'Ahora las descargas usan el servidor de casa.'
                  : 'Sin emparejar: se pega una invitación arriba o se usa este dispositivo.'}
            </Text>
            <View style={styles.row}>
              {paired || localMode ? (
                <FocusPressable
                  style={styles.secondaryBtn}
                  onPress={async () => {
                    const pairing = await loadPairing().catch(() => null);
                    if (pairing) {
                      app.updateSettings({
                        serverUrl: pairing.serverUrl,
                        accessCode: pairing.accessCode,
                      });
                      ops.refreshCapabilities().catch(() => undefined);
                    } else {
                      setPairingMessage(
                        'No hay emparejamiento guardado: se pega una invitación para usar el servidor de casa.',
                      );
                    }
                  }}
                  accessibilityLabel="Usar el servidor de casa para descargas"
                >
                  <Text style={styles.secondaryBtnText}>Servidor de casa</Text>
                </FocusPressable>
              ) : null}
              <FocusPressable
                style={styles.secondaryBtn}
                onPress={() => {
                  app.updateSettings({ serverUrl: LOCAL_SERVER_URL });
                  ops.refreshCapabilities().catch(() => undefined);
                }}
                accessibilityLabel="Usar este dispositivo con Termux para descargas"
              >
                <Text style={styles.secondaryBtnText}>Este dispositivo (Termux)</Text>
              </FocusPressable>
            </View>
          </View>
        ) : null}
      </View>

      <Text style={styles.section} accessibilityRole="header">
        Acerca de
      </Text>
      <Text style={styles.help}>
        S!Play reproduce la biblioteca local con letra sincronizada y karaoke.
        Las playlists vinculadas se revisan y reparan desde su detalle, en
        Cuidado.
      </Text>
      <View style={styles.row}>
        <FocusPressable
          style={styles.primaryBtn}
          onPress={requestUpdateCheck}
          accessibilityLabel="Buscar actualización de la app"
        >
          <Text style={styles.primaryBtnText}>Buscar actualización</Text>
        </FocusPressable>
      </View>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  content: {
    padding: isTV ? sizes.tvOverscan : spacing.lg,
    paddingTop: isTV ? 28 : 14,
    paddingBottom: 40,
  },
  kicker: { color: colors.cyan, fontSize: sizes.smallFont, fontWeight: '900', letterSpacing: 1 },
  title: { color: colors.text, fontSize: isTV ? 38 : 30, fontWeight: '900' },
  section: {
    color: colors.text,
    fontSize: isTV ? 24 : 18,
    fontWeight: '900',
    marginTop: 26,
    marginBottom: 6,
  },
  help: { color: colors.muted, fontSize: sizes.bodyFont, lineHeight: sizes.bodyFont * 1.45 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 12, flexWrap: 'wrap' },
  fieldLabel: { color: colors.muted, fontSize: sizes.smallFont, fontWeight: '700' },
  input: {
    backgroundColor: colors.bg,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: sizes.cardRadius,
    color: colors.text,
    fontSize: sizes.bodyFont,
    paddingHorizontal: 14,
    minHeight: sizes.touchMin,
  },
  primaryBtn: {
    backgroundColor: colors.accent,
    borderRadius: 999,
    minHeight: sizes.touchMin,
    justifyContent: 'center',
    paddingHorizontal: 20,
    borderWidth: 3,
    borderColor: 'transparent',
  },
  primaryBtnText: { color: colors.black, fontWeight: '900', fontSize: sizes.bodyFont },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: sizes.touchMin,
    gap: 7,
    backgroundColor: colors.surface,
    borderRadius: 999,
    paddingHorizontal: 16,
    borderWidth: 3,
    borderColor: 'transparent',
  },
  secondaryBtnText: { color: colors.text, fontWeight: '800', fontSize: sizes.bodyFont },
  btnDisabled: { opacity: 0.45 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dot: { width: 12, height: 12, borderRadius: 6 },
  error: { color: colors.danger, marginTop: 8, fontSize: sizes.bodyFont },
  message: { color: colors.cyan, marginTop: 12, fontSize: sizes.bodyFont },
  sleepWrap: { marginTop: 12 },
  card: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: sizes.cardRadius,
    padding: spacing.lg,
    gap: spacing.sm,
    marginTop: 4,
  },
  cardTitle: { color: colors.text, fontSize: sizes.bodyFont, fontWeight: '900', flex: 1 },
  advanced: { gap: spacing.sm, marginTop: spacing.sm },
  iconBtn: {
    width: sizes.touchMin,
    height: sizes.touchMin,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: sizes.touchMin / 2,
    borderWidth: 3,
    borderColor: 'transparent',
  },
});
