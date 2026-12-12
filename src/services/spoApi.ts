// Cliente de spo-server (verificado en spo-motor-fase0/server):
//   POST /api/jobs {url}        -> 201 {id,status:'queued',position}
//                                  400 URL no Spotify / álbum no aceptado
//                                  429 límite 10 jobs/hora/IP (Retry-After)
//   GET  /api/jobs              -> lista (sirve de chequeo de salud)
//   GET  /api/jobs/:id          -> detalle tracks[] + summary
//   GET  /api/jobs/:id/events   -> SSE line/track/status/done, replay
//   GET  /api/jobs/:id/files/:name -> audio/.lrc (409 si no terminó)
// Los jobs escriben en server/data/jobs/<id>, NO en la carpeta de
// música: al terminar, la app importa los archivos a su carpeta de
// descargas y la biblioteca los muestra sin duplicar lo demás.

import { File } from 'expo-file-system';
import type { JobDetail, JobTrack } from '../types';
import { downloadsDirectory } from './library';

export class SpoApiError extends Error {
  status: number;
  retryAfter: string | null;

  constructor(message: string, status: number, retryAfter: string | null = null) {
    super(message);
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

const TIMEOUT_MS = 8000;

const fetchJson = async (url: string, init?: RequestInit): Promise<unknown> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    if (!res.ok) {
      throw new SpoApiError(
        body?.error ?? `El servidor respondió ${res.status}.`,
        res.status,
        res.headers.get('Retry-After'),
      );
    }
    return body;
  } catch (err) {
    if (err instanceof SpoApiError) throw err;
    throw new SpoApiError(
      'No se pudo conectar con spo-server. Revisa que Termux esté corriendo con pnpm start:web y que la IP/puerto en Ajustes sean correctos.',
      0,
    );
  } finally {
    clearTimeout(timer);
  }
};

export const checkServer = async (baseUrl: string): Promise<boolean> => {
  try {
    await fetchJson(`${baseUrl}/api/jobs`);
    return true;
  } catch {
    return false;
  }
};

export type CreatedJob = { id: string; status: string; position: number };

export const createJob = async (baseUrl: string, url: string): Promise<CreatedJob> => {
  const body = (await fetchJson(`${baseUrl}/api/jobs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
  })) as CreatedJob;
  return body;
};

export const getJob = async (baseUrl: string, id: string): Promise<JobDetail> =>
  (await fetchJson(`${baseUrl}/api/jobs/${id}`)) as JobDetail;

export type JobEvent =
  | { type: 'line'; text: string }
  | { type: 'track'; track: JobTrack }
  | { type: 'status'; status: string }
  | { type: 'done'; status: string }
  | { type: 'error'; message: string };

// SSE con XMLHttpRequest (fetch en RN no expone stream de forma
// fiable). Si la conexión en vivo falla, el llamador cae a polling.
export const subscribeJobEvents = (
  baseUrl: string,
  id: string,
  onEvent: (event: JobEvent) => void,
  onFailure: () => void,
): (() => void) => {
  const xhr = new XMLHttpRequest();
  let seen = 0;
  let buffer = '';
  let closed = false;
  let failed = false;
  const failOnce = (): void => {
    if (!closed && !failed) { failed = true; onFailure(); }
  };

  const parseChunk = (chunk: string): void => {
    buffer += chunk;
    let sep = buffer.indexOf('\n\n');
    while (sep >= 0) {
      const block = buffer.slice(0, sep);
      buffer = buffer.slice(sep + 2);
      sep = buffer.indexOf('\n\n');
      let eventType = 'message';
      let data = '';
      for (const line of block.split('\n')) {
        if (line.startsWith('event:')) eventType = line.slice(6).trim();
        else if (line.startsWith('data:')) data += line.slice(5).trim();
        // ':' = heartbeat, se ignora.
      }
      if (!data) continue;
      try {
        const parsed = JSON.parse(data) as Record<string, unknown>;
        if (eventType === 'line') {
          const text =
            typeof parsed === 'string'
              ? parsed
              : typeof parsed.text === 'string'
                ? parsed.text
                : typeof parsed.msg === 'string'
                  ? parsed.msg
                  : '';
          if (text) onEvent({ type: 'line', text });
        } else if (eventType === 'track') {
          const track = (parsed.track ?? parsed) as JobTrack;
          if (track?.title) onEvent({ type: 'track', track });
        } else if (eventType === 'status') {
          onEvent({ type: 'status', status: String(parsed.status ?? '') });
        } else if (eventType === 'done') {
          onEvent({ type: 'done', status: String(parsed.status ?? 'done') });
        } else if (eventType === 'error') {
          onEvent({ type: 'error', message: String(parsed.error ?? 'Error del job.') });
        }
      } catch {
        // Bloque incompleto o no-JSON: se ignora, el polling cubre.
      }
    }
  };

  xhr.open('GET', `${baseUrl}/api/jobs/${id}/events`);
  xhr.setRequestHeader('Accept', 'text/event-stream');
  xhr.onreadystatechange = () => {
    if (closed) return;
    if (xhr.readyState === 3 || xhr.readyState === 4) {
      const text = xhr.responseText ?? '';
      if (text.length > seen) {
        parseChunk(text.slice(seen));
        seen = text.length;
      }
    }
    // Cierre del stream (con o sin error): polling de respaldo.
    if (xhr.readyState === 4) failOnce();
  };
  xhr.onerror = () => failOnce();
  xhr.ontimeout = () => failOnce();
  xhr.send();

  return () => {
    closed = true;
    xhr.abort();
  };
};

// Importa los archivos terminados del job a la carpeta de descargas
// de la app (audio + .lrc hermano). Devuelve cuántos audios entraron.
export const importJobFiles = async (
  baseUrl: string,
  job: JobDetail,
): Promise<number> => {
  const dir = downloadsDirectory();
  if (!dir.exists) dir.create({ intermediates: true });
  let imported = 0;
  for (const track of job.tracks) {
    if (track.status !== 'ok' || !track.file) continue;
    const fileName = track.file.split('/').pop() ?? track.file;
    const dest = new File(dir, fileName);
    try {
      await File.downloadFileAsync(
        `${baseUrl}/api/jobs/${job.id}/files/${encodeURIComponent(fileName)}`,
        dest,
        { idempotent: true },
      );
    } catch {
      // Una pista que no baja no debe tumbar la importación entera.
      continue;
    }
    imported += 1;
    if (track.lyrics) {
      const lrcName = fileName.replace(/\.[^.]+$/, '.lrc');
      try {
        await File.downloadFileAsync(
          `${baseUrl}/api/jobs/${job.id}/files/${encodeURIComponent(lrcName)}`,
          new File(dir, lrcName),
          { idempotent: true },
        );
      } catch {
        // Sin .lrc en el servidor: la pista queda sin letra, honesto.
      }
    }
  }
  return imported;
};
