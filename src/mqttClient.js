import mqtt from 'mqtt';

/**
 * Connects to the broker in VITE_MQTT_URL. Returns the client, or null when
 * the URL is missing or unusable (onStatus then says why).
 *
 * Without a URL, mqtt.js falls back to ws://<this host>, which browsers block
 * on HTTPS pages (e.g. Vercel) and which throws, blanking the page.
 */
export function connectBroker(onStatus, idPrefix = 'web_ui') {
  const url = import.meta.env.VITE_MQTT_URL;
  if (!url) {
    onStatus('No broker URL (set VITE_MQTT_URL)');
    return null;
  }
  if (window.location.protocol === 'https:' && url.startsWith('ws://')) {
    onStatus('Broker URL must use wss:// on HTTPS');
    return null;
  }

  try {
    const client = mqtt.connect(url, {
      username: import.meta.env.VITE_MQTT_USERNAME,
      password: import.meta.env.VITE_MQTT_PASSWORD,
      clientId: `${idPrefix}_${Math.random().toString(16).slice(2, 10)}`,
      clean: true,
      reconnectPeriod: 2000,
    });
    client.on('connect', () => onStatus('Connected'));
    client.on('close', () => onStatus('Disconnected'));
    client.on('error', () => onStatus('Error'));
    return client;
  } catch (err) {
    console.error('MQTT connect failed:', err);
    onStatus('Error');
    return null;
  }
}
