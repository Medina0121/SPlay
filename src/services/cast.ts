// Transmitir a TV sin configuración visible: descubrimiento
// Chromecast (Google Cast, receptor por defecto de la TV) y DLNA
// MediaRenderer (SSDP) en la misma red. Ninguna ruta instala nada
// en la TV. El audio, la portada y la letra sincronizada los sirve
// spo-server en la red de casa; la letra viaja como subtítulo
// WebVTT para que el karaoke se vea en la TV con Cast.
import * as Network from 'expo-network';
import Constants, { AppOwnership, ExecutionEnvironment } from 'expo-constants';
import { NativeModules, TurboModuleRegistry } from 'react-native';
import type { Track } from '../types';

export type TvDevice = {
  id: string;
  name: string;
  kind: 'cast' | 'dlna';
  detail: string;
  controlUrl?: string;
};

export const isExpoGo =
  Constants.executionEnvironment === ExecutionEnvironment.StoreClient ||
  Constants.appOwnership === AppOwnership.Expo;

// Disponibilidad nativa REAL, no solo Expo Go: el JS de
// react-native-google-cast carga aunque su nativo sea null (Expo Go
// y builds sin el módulo), y useDevices() truena con
// «Cannot read property 'getDevices' of null». Por eso se exige el
// módulo nativo presente, con sus métodos, antes de cualquier
// hook o llamada Cast/UDP.
const nativeModule = (name: string): any | null => {
  try {
    return NativeModules[name] ?? TurboModuleRegistry.get(name) ?? null;
  } catch {
    return null;
  }
};

const hasMethods = (mod: any, methods: string[]): boolean =>
  !!mod && methods.every((m) => typeof mod[m] === 'function');

export const castNativeAvailable =
  !isExpoGo &&
  hasMethods(nativeModule('RNGCDiscoveryManager'), ['getDevices', 'startDiscovery']) &&
  hasMethods(nativeModule('RNGCCastContext'), ['getCastState']);

export const udpNativeAvailable =
  !isExpoGo && hasMethods(nativeModule('UdpSockets'), ['createSocket']);

export const tvTransmitAvailable = castNativeAvailable || udpNativeAvailable;

// Módulos nativos solo en build propio con el nativo presente. En
// Expo Go se degrada con mensaje humano, sin tronar ni jerga.
export const loadGoogleCast = (): any | null => {
  if (!castNativeAvailable) return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('react-native-google-cast');
    if (
      typeof mod?.useDevices !== 'function' ||
      typeof mod?.useRemoteMediaClient !== 'function' ||
      typeof mod?.CastContext?.getSessionManager !== 'function'
    ) return null;
    return mod;
  } catch {
    return null;
  }
};

const loadUdp = (): any | null => {
  if (!udpNativeAvailable) return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const dgram = require('react-native-udp').default;
    return typeof dgram?.createSocket === 'function' ? dgram : null;
  } catch {
    return null;
  }
};

const xmlText = (xml: string, tag: string): string | null => {
  const match = xml.match(new RegExp(`<${tag}[^>]*>([^<]+)</${tag}>`, 'i'));
  return match ? match[1].trim() : null;
};

const escapeXml = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Escaneo DLNA: M-SEARCH a multicast y broadcast, descripción del
// dispositivo y control AVTransport. Repetido porque UDP pierde
// paquetes; deduplica por ubicación.
export const discoverDlna = (timeoutMs = 3500): Promise<TvDevice[]> =>
  new Promise((resolve) => {
    const dgram = loadUdp();
    if (!dgram) return resolve([]);
    const found = new Map<string, TvDevice>();
    const locations = new Set<string>();
    let socket: any;
    try {
      socket = dgram.createSocket({ type: 'udp4', reusePort: true });
    } catch {
      return resolve([]);
    }
    const finish = (): void => {
      try { socket.close(); } catch { /* ya cerrado */ }
      resolve([...found.values()]);
    };
    const timer = setTimeout(finish, timeoutMs);
    socket.on('error', () => { clearTimeout(timer); finish(); });
    socket.on('message', async (msg: any) => {
      const text = msg.toString();
      const location = text.match(/LOCATION:\s*(\S+)/i)?.[1];
      if (!location || locations.has(location)) return;
      locations.add(location);
      try {
        const xml = await (await fetch(location)).text();
        if (!/MediaRenderer/i.test(xml)) return;
        const service = xml.match(/<service>[\s\S]*?AVTransport[\s\S]*?<controlURL>([^<]+)<\/controlURL>[\s\S]*?<\/service>/i);
        if (!service) return;
        const controlUrl = new URL(service[1], location).toString();
        found.set(location, {
          id: `dlna:${location}`,
          name: xmlText(xml, 'friendlyName') ?? 'TV de la red',
          kind: 'dlna',
          detail: 'Audio y portada en la TV',
          controlUrl,
        });
      } catch { /* dispositivo que no responde descripción */ }
    });
    socket.bind(0, () => {
      try { socket.setBroadcast(true); } catch { /* sin broadcast */ }
      const body = [
        'M-SEARCH * HTTP/1.1', 'HOST: 239.255.255.250:1900',
        'MAN: "ssdp:discover"', 'MX: 2',
        'ST: urn:schemas-upnp-org:device:MediaRenderer:1', '', '',
      ].join('\r\n');
      for (const host of ['239.255.255.250', '255.255.255.255']) {
        socket.send(body, undefined, undefined, 1900, host, () => undefined);
        setTimeout(() => socket.send(body, undefined, undefined, 1900, host, () => undefined), 700);
      }
    });
  });

const soap = async (controlUrl: string, action: string, inner: string): Promise<void> => {
  const body = `<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:${action} xmlns:u="urn:schemas-upnp-org:service:AVTransport:1"><InstanceID>0</InstanceID>${inner}</u:${action}></s:Body></s:Envelope>`;
  const res = await fetch(controlUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'text/xml; charset="utf-8"',
      SOAPAction: `"urn:schemas-upnp-org:service:AVTransport:1#${action}"`,
    },
    body,
  });
  if (!res.ok) throw new Error('La TV no aceptó la transmisión.');
};

export type CastUrls = { media: string; cover: string; lyrics: string };

// URL alcanzable desde la TV: si el servidor local es 127.0.0.1,
// se usa la dirección WiFi del celular sin mostrarla al usuario.
export const castUrls = async (baseUrl: string, track: Track): Promise<CastUrls> => {
  let base = baseUrl;
  if (/127\.0\.0\.1|localhost/.test(base)) {
    const ip = await Network.getIpAddressAsync().catch(() => null);
    if (ip && ip !== '0.0.0.0') base = base.replace(/127\.0\.0\.1|localhost/, ip);
  }
  const q = `collection=${encodeURIComponent(track.collection === 'Música' ? '' : track.collection)}&file=${encodeURIComponent(track.fileName)}`;
  return {
    media: `${base}/api/cast/media?${q}`,
    cover: `${base}/api/cast/cover.jpg?${q}`,
    lyrics: `${base}/api/cast/lyrics.vtt?${q}`,
  };
};

export const dlnaPlay = async (device: TvDevice, track: Track, urls: CastUrls): Promise<void> => {
  if (!device.controlUrl) throw new Error('TV no disponible.');
  const didl = `<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/"><item id="1" parentID="0" restricted="1"><dc:title>${escapeXml(track.title)}</dc:title><upnp:artist>${escapeXml(track.artist)}</upnp:artist><upnp:class>object.item.audioItem.musicTrack</upnp:class><upnp:albumArtURI>${escapeXml(urls.cover)}</upnp:albumArtURI><res protocolInfo="http-get:*:audio/ogg:*">${escapeXml(urls.media)}</res></item></DIDL-Lite>`;
  await soap(device.controlUrl, 'SetAVTransportURI',
    `<CurrentURI>${escapeXml(urls.media)}</CurrentURI><CurrentURIMetaData>${escapeXml(didl)}</CurrentURIMetaData>`);
  await soap(device.controlUrl, 'Play', '<Speed>1</Speed>');
};

export const dlnaControl = async (
  device: TvDevice,
  action: 'Play' | 'Pause' | 'Stop',
): Promise<void> => {
  if (!device.controlUrl) return;
  await soap(device.controlUrl, action, action === 'Play' ? '<Speed>1</Speed>' : '');
};
