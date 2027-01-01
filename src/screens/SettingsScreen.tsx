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
import { decodeInvite, encodeInvite, rescueSessionNotice } from '../services/manifestCore';
import { Disclosure, FocusPressable } from '../components/ui';
import { egressSummary, nextExpanded } from '../services/disclosureCore';
import { SleepTimerControl } from '../components/SleepTimer';
import { CastButton } from '../components/CastSheet';
import { EgressHealthList } from '../components/EgressHealth';
import { requestUpdateCheck } from '../services/updates';

export const SettingsScreen = (): React.JSX.Element => {
  const app = useApp();
  const ops = useOperations();
  const [libraryMessage, setLibraryMessage] = useState<string | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const toggle = (id: string): void =>
    setExpanded((cur) => nextExpanded(cur, id));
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
    // Contra la invitación recién pegada, no contra el estado
    // anterior que aún no se propagó.
    const target = { baseUrl: invite.serverUrl, accessCode: invite.accessCode };
    await ops.refreshCapabilities(target);
    app.refreshServer(target).catch(() => undefined);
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
      ? 'Servidor de casa listo'
      : ops.serverMode === 'legacy'
        ? 'Servidor de casa · modo clásico'
        : ops.serverMode === 'unauthorized'
          ? 'Falta el código de acceso o no es correcto'
          : ops.serverMode === 'timeout'
            ? 'El servidor de casa tarda en responder'
            : ops.serverMode === 'offline'
              ? 'Sin conexión con el servidor'
            : ops.serverMode === 'error'
              ? 'El servidor respondió con un error'
              : ops.serverMode === 'unpaired'
                ? 'Sin emparejar todavía'
                : 'Comprobando el servidor…';

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content}>
      <Text style={styles.title} accessibilityRole="header">
        Ajustes
      </Text>

      <Text style={styles.section} accessibilityRole="header">
        Biblioteca
      </Text>
      <View style={styles.valueRow}>
        <Text style={styles.valueLabel}>Canciones</Text>
        <Text style={styles.valueText}>
          {app.totalTracks} · {app.withLyrics} con letra
        </Text>
      </View>
      <Disclosure
        label="Dónde se guarda la música"
        value={app.settings.musicDirUri ? 'Carpeta elegida' : 'En la app'}
        expanded={expanded === 'biblioteca'}
        onToggle={() => toggle('biblioteca')}
      >
        <Text style={styles.help}>
          {app.settings.musicDirUri
            ? 'Las descargas nuevas se guardan en la carpeta elegida, en su playlist, y se ven en el gestor de archivos. Además se lee la carpeta elegida, sin copiar archivos.'
            : 'Las descargas se guardan dentro de la app, en su playlist, sin elegir carpetas. La carpeta externa es opcional, para música que ya existe fuera de la app.'}
        </Text>
      </Disclosure>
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
      <View style={styles.sleepWrap}>
        <SleepTimerControl />
      </View>
      <Disclosure
        label="Temporizador de sueño"
        expanded={expanded === 'sueno'}
        onToggle={() => toggle('sueno')}
      >
        <Text style={styles.help}>
          Pausa automática tras el tiempo elegido o al terminar la canción
          actual. El mismo control está en el reproductor.
        </Text>
      </Disclosure>

      <Text style={styles.section} accessibilityRole="header">
        TV
      </Text>
      {isTV ? (
        <Text style={styles.help}>
          El modo fiesta de Karaoke se activa solo en TV.
        </Text>
      ) : (
        <>
          <CastButton />
          <Disclosure
            label="Cómo funciona"
            expanded={expanded === 'tv'}
            onToggle={() => toggle('tv')}
          >
            <Text style={styles.help}>
              Se toca el botón, se elige la TV de la red de casa y la música
              con karaoke suena en la TV. No se instala nada en la TV.
            </Text>
          </Disclosure>
        </>
      )}

      <Text style={styles.section} accessibilityRole="header">
        Letra y karaoke
      </Text>
      <Disclosure
        label="Sincronía de la letra"
        value="Automática"
        expanded={expanded === 'letra'}
        onToggle={() => toggle('letra')}
      >
        <Text style={styles.help}>
          La sincronía de la letra se revisa automáticamente al reproducir. El
          ajuste manual está en la letra expandida del reproductor y en
          karaoke; tiene prioridad sobre el automático.
        </Text>
      </Disclosure>

      <Text style={styles.section} accessibilityRole="header">
        Descargas
      </Text>
      <View style={styles.downloadBlock}>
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
        {rescueSessionNotice(ops.capabilities?.rescueSession) ? (
          <Text style={styles.help} accessibilityLiveRegion="polite">
            {rescueSessionNotice(ops.capabilities?.rescueSession)}
          </Text>
        ) : null}
        {ops.capabilities?.youtubeEgresses &&
        ops.capabilities.youtubeEgresses.length > 0 ? (
          <Disclosure
            label="Salidas de descarga"
            value={egressSummary(
              ops.capabilities.youtubeEgresses.map((e) => e.state ?? ''),
            )}
            expanded={expanded === 'salidas'}
            onToggle={() => toggle('salidas')}
          >
            <EgressHealthList egresses={ops.capabilities.youtubeEgresses} />
          </Disclosure>
        ) : null}
        <Disclosure
          label="Custodia del emparejamiento"
          value={secureOk === false ? 'En la app' : 'Segura'}
          expanded={expanded === 'custodia'}
          onToggle={() => toggle('custodia')}
        >
          <Text style={styles.help}>
            {secureOk === false
              ? 'Este dispositivo no ofrece custodia segura: el emparejamiento se guarda en el almacenamiento de la app.'
              : 'El emparejamiento y el código se guardan en la custodia segura del dispositivo.'}
          </Text>
        </Disclosure>

        <Disclosure
          label="Invitación de emparejamiento"
          expanded={expanded === 'invitacion'}
          onToggle={() => toggle('invitacion')}
        >
          <Text style={styles.help}>
            Quien ya usa la app genera la invitación desde aquí y la comparte
            en persona. Se pega completa y el dispositivo queda listo, sin
            escribir direcciones.
          </Text>
        </Disclosure>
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
        {paired && !app.settings.accessCode ? (
          <Text style={styles.help}>
            Este dispositivo conoce el servidor, pero todavía no tiene el
            código. Pasa al probar en Expo Go: su almacenamiento es distinto
            al de la app instalada. Se escribe el mismo código y queda
            guardado aquí.
          </Text>
        ) : (
          <Disclosure
            label="Para qué sirve"
            expanded={expanded === 'codigo'}
            onToggle={() => toggle('codigo')}
          >
            <Text style={styles.help}>
              El mismo código compartido para usar el servidor de casa. La
              invitación ya lo trae; este campo sirve para corregirlo.
            </Text>
          </Disclosure>
        )}
        <TextInput
          style={styles.input}
          value={codeDraft ?? app.settings.accessCode}
          onChangeText={setCodeDraft}
          onEndEditing={() => {
            if (codeDraft !== null) {
              const accessCode = codeDraft.trim();
              app.updateSettings({ accessCode });
              // Mismo defecto que la invitación: comprobar ya con
              // el código nuevo, no con el anterior.
              const target = { baseUrl: app.baseUrl, accessCode };
              ops.refreshCapabilities(target).catch(() => undefined);
              app.refreshServer(target).catch(() => undefined);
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
                      ops
                        .refreshCapabilities({
                          baseUrl: pairing.serverUrl.replace(/\/$/, ''),
                          accessCode: pairing.accessCode,
                        })
                        .catch(() => undefined);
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
                  ops
                    .refreshCapabilities({
                      baseUrl: LOCAL_SERVER_URL,
                      accessCode: app.settings.accessCode,
                    })
                    .catch(() => undefined);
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
      <Disclosure
        label="Qué hace S!Play"
        expanded={expanded === 'acerca'}
        onToggle={() => toggle('acerca')}
      >
        <Text style={styles.help}>
          S!Play reproduce la biblioteca local con letra sincronizada y
          karaoke. Las playlists vinculadas se revisan y reparan desde su
          detalle, en Cuidado.
        </Text>
      </Disclosure>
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
  title: { color: colors.text, fontSize: isTV ? 34 : 26, fontWeight: '900', letterSpacing: -0.5 },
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
    backgroundColor: colors.surface,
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
  message: { color: colors.text, marginTop: 12, fontSize: sizes.bodyFont, fontWeight: '700' },
  sleepWrap: { marginTop: 12 },
  downloadBlock: { gap: spacing.sm, marginTop: 4 },
  valueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    minHeight: sizes.touchMin,
    borderBottomColor: colors.border,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  valueLabel: { color: colors.text, fontSize: sizes.bodyFont, fontWeight: '700' },
  valueText: { color: colors.muted, fontSize: sizes.bodyFont },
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
