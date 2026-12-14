// Aviso de actualización dentro de la app: al arrancar consulta el
// último release de GitHub y, si hay una versión mayor, abre un
// modal para actualizar sin salir a GitHub ni desinstalar. La
// descarga va con progreso y la instalación abre el instalador del
// sistema con el APK descargado.
//
// En Expo Go (__DEV__) no hace nada: la versión instalada sería la
// de Expo Go y el instalador no existe ahí. Los módulos nativos
// (expo-application, expo-intent-launcher) se importan dinámicos con
// try/catch para que su ausencia no tumbe la app.

import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import { colors, pct, spacing } from '../theme';
import {
  checkForUpdate,
  onUpdateCheckRequested,
  type UpdateInfo,
} from '../services/updates';

type ModalMode = 'update' | 'up-to-date' | 'error' | null;

export const UpdateChecker = (): React.JSX.Element | null => {
  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  const [mode, setMode] = useState<ModalMode>(null);
  const [downloading, setDownloading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState('');

  const runCheck = useCallback(async (manual: boolean): Promise<void> => {
    const result = await checkForUpdate();
    if (result.status === 'available') {
      setUpdate(result.info);
      setError('');
      setMode('update');
      return;
    }
    // Automática: sin red o ya al día, silencio total. Manual: se
    // le dice al usuario qué pasó.
    if (manual) {
      setMode(result.status === 'up-to-date' ? 'up-to-date' : 'error');
    }
  }, []);

  useEffect(() => {
    if (__DEV__ || Platform.OS !== 'android') {
      return undefined;
    }
    // Revisión automática al arrancar: definida dentro del efecto
    // para no disparar el lint de setState en efectos (el trabajo
    // asíncrono vive aquí, no en un callback del componente).
    const autoCheck = async (): Promise<void> => {
      const result = await checkForUpdate();
      if (result.status === 'available') {
        setUpdate(result.info);
        setError('');
        setMode('update');
      }
    };
    autoCheck();
    return onUpdateCheckRequested(() => runCheck(true));
  }, [runCheck]);

  const close = useCallback((): void => {
    if (downloading) {
      return;
    }
    setMode(null);
    setError('');
    setProgress(0);
  }, [downloading]);

  const downloadAndInstall = useCallback(async (): Promise<void> => {
    if (!update || downloading) {
      return;
    }
    setDownloading(true);
    setProgress(0);
    setError('');
    try {
      const dir = FileSystem.documentDirectory;
      if (!dir) {
        throw new Error('Sin carpeta para descargar el APK.');
      }
      const fileUri = dir + update.apkName;
      const task = FileSystem.createDownloadResumable(update.apkUrl, fileUri, {}, (p) => {
        if (p.totalBytesExpectedToWrite > 0) {
          setProgress(p.totalBytesWritten / p.totalBytesExpectedToWrite);
        }
      });
      const result = await task.downloadAsync();
      if (!result || result.status !== 200) {
        throw new Error('La descarga falló (HTTP ' + (result?.status || '?') + ').');
      }
      const contentUri = await FileSystem.getContentUriAsync(result.uri);
      const IntentLauncher = await import('expo-intent-launcher');
      await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
        data: contentUri,
        flags: 1,
        type: 'application/vnd.android.package-archive',
      });
      // El instalador del sistema toma el control: se cierra el modal
      // y la app queda esperando la instalación.
      setDownloading(false);
      setMode(null);
    } catch (e: any) {
      setDownloading(false);
      setError(e?.message || 'No se pudo instalar la actualización.');
    }
  }, [update, downloading]);

  if (mode === null) {
    return null;
  }

  const percent = Math.round(progress * 100);

  return (
    <Modal visible transparent animationType="fade" onRequestClose={close}>
      <View style={styles.overlay}>
        <View style={styles.card}>
          {mode === 'update' && update ? (
            <>
              <Text style={styles.title}>Hay una actualización</Text>
              <Text style={styles.text}>
                Versión {update.version} disponible. Se descarga e instala sin desinstalar la app.
              </Text>
              {downloading ? (
                <View style={styles.progressWrap}>
                  <View style={styles.progressBar}>
                    <View style={[styles.progressFill, { width: pct(percent) }]} />
                  </View>
                  <Text style={styles.progressText}>Descargando… {percent}%</Text>
                </View>
              ) : null}
              {error ? <Text style={styles.error}>{error}</Text> : null}
              <View style={styles.actions}>
                <Pressable
                  style={[styles.primaryBtn, downloading && styles.disabledBtn]}
                  onPress={downloadAndInstall}
                  disabled={downloading}>
                  {downloading ? (
                    <ActivityIndicator color={colors.text} />
                  ) : (
                    <Text style={styles.primaryLabel}>
                      {error ? 'Reintentar' : 'Actualizar'}
                    </Text>
                  )}
                </Pressable>
                <Pressable style={styles.ghostBtn} onPress={close} disabled={downloading}>
                  <Text style={styles.ghostLabel}>Más tarde</Text>
                </Pressable>
              </View>
            </>
          ) : null}
          {mode === 'up-to-date' ? (
            <>
              <Text style={styles.title}>La versión instalada es la más reciente</Text>
              <Text style={styles.text}>No hay actualizaciones por ahora.</Text>
              <View style={styles.actions}>
                <Pressable style={styles.primaryBtn} onPress={close}>
                  <Text style={styles.primaryLabel}>Cerrar</Text>
                </Pressable>
              </View>
            </>
          ) : null}
          {mode === 'error' ? (
            <>
              <Text style={styles.title}>No se pudo consultar</Text>
              <Text style={styles.text}>
                La conexión no respondió. Se puede reintentar más tarde.
              </Text>
              <View style={styles.actions}>
                <Pressable style={styles.primaryBtn} onPress={close}>
                  <Text style={styles.primaryLabel}>Cerrar</Text>
                </Pressable>
              </View>
            </>
          ) : null}
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.7)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.lg,
  },
  card: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    padding: spacing.lg,
    width: '100%',
    maxWidth: 420,
  },
  title: {
    color: colors.text,
    fontSize: 20,
    fontWeight: '800',
  },
  text: {
    color: colors.muted,
    marginTop: 8,
    lineHeight: 20,
  },
  progressWrap: {
    marginTop: spacing.lg,
  },
  progressBar: {
    height: 6,
    backgroundColor: colors.border,
    borderRadius: 3,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    backgroundColor: colors.accent,
  },
  progressText: {
    color: colors.muted,
    fontSize: 13,
    marginTop: 6,
  },
  error: {
    color: colors.accent,
    marginTop: 12,
    lineHeight: 20,
  },
  actions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: spacing.lg,
  },
  primaryBtn: {
    backgroundColor: colors.accent,
    borderRadius: 8,
    paddingHorizontal: 20,
    minHeight: 48,
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabledBtn: {
    opacity: 0.6,
  },
  primaryLabel: {
    color: colors.text,
    fontWeight: '800',
  },
  ghostBtn: {
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    paddingHorizontal: 20,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ghostLabel: {
    color: colors.text,
    fontWeight: '700',
  },
});
