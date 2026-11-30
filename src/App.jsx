import { useEffect, useMemo, useRef, useState } from 'react';
import mqtt from 'mqtt';
import './App.css';

/* ------------------------------------------------------------------ */
/* Configuration                                                       */
/* ------------------------------------------------------------------ */

const DEFAULT_SETPOINTS = { temp: '30.0', ph: '5.0', rpm: '800' };

const SUBSYSTEMS = [
  {
    key: 'temp',
    label: 'Temperature',
    shortLabel: 'Temperature',
    unit: '°C',
    min: 25,
    max: 35,
    step: 0.5,
    decimals: 1,
    tolerance: 0.5,
    color: '#22a06b',
    tint: 'green',
    controlTopic: 'bioreactor/control/temp',
    sensorTopic: 'bioreactor/sensors/temp',
    ackTopic: 'bioreactor/ack/temp',
  },
  {
    key: 'ph',
    label: 'pH',
    shortLabel: 'pH',
    unit: '',
    min: 3,
    max: 7,
    step: 0.1,
    decimals: 1,
    tolerance: 0.2,
    color: '#2f6fed',
    tint: 'blue',
    controlTopic: 'bioreactor/control/ph',
    sensorTopic: 'bioreactor/sensors/ph',
    ackTopic: 'bioreactor/ack/ph',
  },
  {
    key: 'rpm',
    label: 'Stirring Speed',
    shortLabel: 'Stirring',
    unit: 'RPM',
    min: 500,
    max: 1500,
    step: 10,
    decimals: 0,
    tolerance: 50,
    color: '#8b3fe0',
    tint: 'purple',
    controlTopic: 'bioreactor/control/rpm',
    sensorTopic: 'bioreactor/sensors/rpm',
    ackTopic: 'bioreactor/ack/rpm',
  },
];

const BY_KEY = Object.fromEntries(SUBSYSTEMS.map((s) => [s.key, s]));
const RANGES = { '1h': 1, '6h': 6, '12h': 12, '24h': 24 };
const MAX_POINTS = 20000;
const CHANGES_STORAGE_KEY = 'bioreactor-previous-changes';

const fmt = (key, value) => {
  const n = Number(value);
  if (value === null || value === undefined || value === '' || Number.isNaN(n)) return '--';
  return n.toFixed(BY_KEY[key].decimals);
};

const withUnit = (key, value) => {
  const unit = BY_KEY[key].unit;
  return unit ? `${fmt(key, value)} ${unit}` : fmt(key, value);
};

const hhmm = (date) =>
  date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

const hhmmss = (date) =>
  date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

/* ------------------------------------------------------------------ */
/* Icons                                                               */
/* ------------------------------------------------------------------ */

const Icon = {
  Reactor: (p) => (
    <svg viewBox="0 0 32 40" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...p}>
      <rect x="12" y="2" width="8" height="5" rx="1" />
      <path d="M16 7v3" />
      <rect x="5" y="10" width="22" height="27" rx="5" />
      <path d="M5 18h22" />
      <path d="M16 18v13" />
      <path d="M12 26l4 5 4-5" />
      <path d="M9 31h0M23 24h0" />
    </svg>
  ),
  Home: (p) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...p}>
      <path d="M3 11l9-7 9 7" />
      <path d="M5 10v10h5v-6h4v6h5V10" />
    </svg>
  ),
  History: (p) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...p}>
      <path d="M3 12a9 9 0 1 0 3-6.7" />
      <path d="M3 4v5h5" />
      <path d="M12 7v5l3 2" />
    </svg>
  ),
  Wifi: (p) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" {...p}>
      <path d="M2.5 8.5a14 14 0 0 1 19 0" />
      <path d="M5.5 12a9.5 9.5 0 0 1 13 0" />
      <path d="M8.5 15.5a5 5 0 0 1 7 0" />
      <circle cx="12" cy="19" r="1.2" fill="currentColor" />
    </svg>
  ),
  User: (p) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...p}>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1" />
    </svg>
  ),
  Thermometer: (p) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...p}>
      <path d="M10 14.5V4a2 2 0 0 1 4 0v10.5a4 4 0 1 1-4 0z" />
      <path d="M12 9v8" />
      <circle cx="12" cy="17.5" r="1.4" fill="currentColor" />
      <path d="M16 5h2M16 8h2M16 11h2" />
    </svg>
  ),
  Flask: (p) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...p}>
      <path d="M9 3h6" />
      <path d="M10 3v6L4.5 19a1.5 1.5 0 0 0 1.3 2h12.4a1.5 1.5 0 0 0 1.3-2L14 9V3" />
      <path d="M7 15h10" fill="currentColor" />
      <path d="M6.2 16h11.6l1.4 3H4.8z" fill="currentColor" stroke="none" />
    </svg>
  ),
  Fan: (p) => (
    <svg viewBox="0 0 24 24" fill="currentColor" {...p}>
      <circle cx="12" cy="6.5" r="4" />
      <circle cx="6.5" cy="16" r="4" />
      <circle cx="17.5" cy="16" r="4" />
      <circle cx="12" cy="13" r="2" fill="#fff" />
    </svg>
  ),
  Trend: (p) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...p}>
      <path d="M3 17l6-6 4 4 7-7" />
      <path d="M15 8h5v5" />
      <path d="M3 21h18" />
    </svg>
  ),
  Gear: (p) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...p}>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
    </svg>
  ),
  Send: (p) => (
    <svg viewBox="0 0 24 24" fill="currentColor" {...p}>
      <path d="M21.7 2.3a1 1 0 0 0-1.1-.2l-18 7.5a1 1 0 0 0 .1 1.9l7.2 2.1 2.1 7.2a1 1 0 0 0 1.9.1l7.5-18a1 1 0 0 0-.2-1.1zM11 13l-4.6-1.4L18 6.5 11 13z" />
    </svg>
  ),
  Info: (p) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...p}>
      <circle cx="12" cy="12" r="9.5" />
      <path d="M12 11v6" />
      <circle cx="12" cy="7.5" r="0.6" fill="currentColor" />
    </svg>
  ),
  Close: (p) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" {...p}>
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  ),
  ChevronUp: (p) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" {...p}>
      <path d="M6 15l6-6 6 6" />
    </svg>
  ),
  ChevronDown: (p) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" {...p}>
      <path d="M6 9l6 6 6-6" />
    </svg>
  ),
  ChevronRight: (p) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" {...p}>
      <path d="M9 6l6 6-6 6" />
    </svg>
  ),
};

const SUB_ICON = { temp: Icon.Thermometer, ph: Icon.Flask, rpm: Icon.Fan };

/* ------------------------------------------------------------------ */
/* Process trends chart                                                */
/* ------------------------------------------------------------------ */

const CHART = { w: 900, h: 420, left: 44, right: 40, top: 14, bottom: 40 };

function downsample(points, max = 300) {
  if (points.length <= max) return points;
  const stride = points.length / max;
  const out = [];
  for (let i = 0; i < max; i += 1) out.push(points[Math.floor(i * stride)]);
  out.push(points[points.length - 1]);
  return out;
}

function TrendsChart({ history, rangeHours, now }) {
  const start = now - rangeHours * 3600 * 1000;
  const plotW = CHART.w - CHART.left - CHART.right;
  const plotH = CHART.h - CHART.top - CHART.bottom;

  const x = (t) => CHART.left + ((t - start) / (now - start)) * plotW;
  // Left axis: temperature 20–40 °C. Right axis: pH 3–7.
  // Stirring speed (0–1500 RPM) is scaled onto the full plot height.
  const scales = {
    temp: (v) => CHART.top + (1 - (v - 20) / 20) * plotH,
    ph: (v) => CHART.top + (1 - (v - 3) / 4) * plotH,
    rpm: (v) => CHART.top + (1 - v / 1500) * plotH,
  };

  const leftTicks = [40, 35, 30, 25, 20];
  const rightTicks = [7, 6, 5, 4, 3];
  const xTicks = Array.from({ length: 7 }, (_, i) => start + (i * (now - start)) / 6);

  const paths = SUBSYSTEMS.map((s) => {
    const pts = downsample(history[s.key].filter((p) => p.t >= start));
    if (pts.length === 0) return null;
    const clampY = (v) => Math.min(CHART.top + plotH, Math.max(CHART.top, scales[s.key](v)));
    const d = pts
      .map((p, i) => `${i === 0 ? 'M' : 'L'}${x(p.t).toFixed(1)},${clampY(p.v).toFixed(1)}`)
      .join(' ');
    return <path key={s.key} d={d} fill="none" stroke={s.color} strokeWidth="2" strokeLinejoin="round" />;
  });

  const hasData = paths.some(Boolean);

  return (
    <svg className="chart" viewBox={`0 0 ${CHART.w} ${CHART.h}`} role="img" aria-label="Process trends chart">
      {leftTicks.map((v) => {
        const y = scales.temp(v);
        return (
          <g key={`l${v}`}>
            <line x1={CHART.left} x2={CHART.w - CHART.right} y1={y} y2={y} className="grid" />
            <text x={CHART.left - 12} y={y + 4} textAnchor="end" className="tick">{v}</text>
          </g>
        );
      })}
      {rightTicks.map((v) => (
        <text key={`r${v}`} x={CHART.w - CHART.right + 12} y={scales.ph(v) + 4} className="tick">{v}</text>
      ))}
      {xTicks.map((t) => (
        <g key={t}>
          <line x1={x(t)} x2={x(t)} y1={CHART.top} y2={CHART.top + plotH} className="grid" />
          <text x={x(t)} y={CHART.h - 12} textAnchor="middle" className="tick">{hhmm(new Date(t))}</text>
        </g>
      ))}
      <line x1={CHART.left} x2={CHART.left} y1={CHART.top} y2={CHART.top + plotH} className="axis" />
      <line x1={CHART.w - CHART.right} x2={CHART.w - CHART.right} y1={CHART.top} y2={CHART.top + plotH} className="axis" />
      <line x1={CHART.left} x2={CHART.w - CHART.right} y1={CHART.top + plotH} y2={CHART.top + plotH} className="axis" />
      {paths}
      {!hasData && (
        <text x={CHART.left + plotW / 2} y={CHART.top + plotH / 2} textAnchor="middle" className="chart-empty">
          Waiting for sensor data…
        </text>
      )}
    </svg>
  );
}

/* ------------------------------------------------------------------ */
/* Pieces                                                              */
/* ------------------------------------------------------------------ */

function StatCard({ sub, reading, setpoint }) {
  const SubIcon = SUB_ICON[sub.key];
  const r = Number(reading);
  const sp = Number(setpoint);
  let status = { text: 'No data', cls: 'muted' };
  if (reading !== '--' && !Number.isNaN(r) && !Number.isNaN(sp)) {
    status = Math.abs(r - sp) <= sub.tolerance
      ? { text: 'On target', cls: 'ok' }
      : { text: 'Off target', cls: 'warn' };
  }

  return (
    <div className={`stat-card tint-${sub.tint}`}>
      <div className={`icon-bubble bubble-${sub.tint}`}>
        <SubIcon />
      </div>
      <div className="stat-body">
        <div className="stat-label">{sub.label}</div>
        <div className="stat-value">
          {fmt(sub.key, reading)}
          {reading !== '--' && sub.unit && <span className="stat-unit"> {sub.unit}</span>}
        </div>
        <div className="stat-setpoint">Set point: {withUnit(sub.key, setpoint)}</div>
        <span className={`badge badge-${status.cls}`}>{status.text}</span>
      </div>
    </div>
  );
}

function SetPointField({ sub, value, onChange }) {
  const SubIcon = SUB_ICON[sub.key];
  const n = Number(value);
  const invalid = value === '' || Number.isNaN(n) || n < sub.min || n > sub.max;

  const nudge = (dir) => {
    const base = Number.isNaN(n) ? sub.min : n;
    const next = Math.min(sub.max, Math.max(sub.min, base + dir * sub.step));
    onChange(next.toFixed(sub.decimals));
  };

  const rangeLabel = sub.unit === '°C'
    ? `${sub.min} – ${sub.max} °C`
    : sub.unit
      ? `${sub.min} – ${sub.max} ${sub.unit}`
      : `${sub.min} – ${sub.max}`;

  return (
    <div className="sp-field">
      <div className={`icon-bubble small bubble-${sub.tint}`}>
        <SubIcon />
      </div>
      <div className="sp-main">
        <label className="sp-label" htmlFor={`sp-${sub.key}`}>
          {sub.shortLabel} ({rangeLabel})
        </label>
        <div className="sp-input-row">
          <div className={`sp-input ${invalid ? 'invalid' : ''}`}>
            <input
              id={`sp-${sub.key}`}
              type="number"
              inputMode="decimal"
              step={sub.step}
              min={sub.min}
              max={sub.max}
              value={value}
              onChange={(e) => onChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowUp') { e.preventDefault(); nudge(1); }
                if (e.key === 'ArrowDown') { e.preventDefault(); nudge(-1); }
              }}
            />
            <div className="spinner">
              <button type="button" aria-label={`Increase ${sub.shortLabel}`} onClick={() => nudge(1)}><Icon.ChevronUp /></button>
              <button type="button" aria-label={`Decrease ${sub.shortLabel}`} onClick={() => nudge(-1)}><Icon.ChevronDown /></button>
            </div>
          </div>
          <span className="sp-unit">{sub.unit}</span>
        </div>
      </div>
    </div>
  );
}

function ConfirmDialog({ values, connected, onCancel, onConfirm }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onCancel();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

  return (
    <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="confirm-title">
      <button className="dialog-close" aria-label="Close" onClick={onCancel}><Icon.Close /></button>
      <div className="dialog-head">
        <Icon.Info className="dialog-info" />
        <div>
          <div id="confirm-title" className="dialog-title">Confirm changes</div>
          <p className="dialog-text">Are you sure you want to apply the following set points?</p>
        </div>
      </div>
      <dl className="dialog-summary">
        <dt>Temperature:</dt><dd>{withUnit('temp', values.temp)}</dd>
        <dt>pH:</dt><dd>{fmt('ph', values.ph)}</dd>
        <dt>Stirring Speed:</dt><dd>{withUnit('rpm', values.rpm)}</dd>
      </dl>
      {!connected && <p className="dialog-warning">Not connected to the MQTT broker.</p>}
      <div className="dialog-actions">
        <button className="btn btn-secondary" onClick={onCancel}>Cancel</button>
        <button className="btn btn-primary" onClick={onConfirm} disabled={!connected} autoFocus>Confirm</button>
      </div>
    </div>
  );
}

function ChangeLine({ change }) {
  const sub = BY_KEY[change.key];
  return (
    <div className="change-line">
      <span className="change-time">{hhmm(new Date(change.time))}</span>
      <span className="change-text">
        {sub.label}:{fmt(change.key, change.from)} → {withUnit(change.key, change.to)}
      </span>
      <span className="change-sep">|</span>
      <span className="change-source">{change.source}</span>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* App                                                                 */
/* ------------------------------------------------------------------ */

export default function App() {
  const clientRef = useRef(null);
  const [status, setStatus] = useState('Disconnected');
  const [lastUpdate, setLastUpdate] = useState(null);
  const [readings, setReadings] = useState({ temp: '--', ph: '--', rpm: '--' });
  const [acked, setAcked] = useState({ temp: null, ph: null, rpm: null });
  const [applied, setApplied] = useState(DEFAULT_SETPOINTS);
  const [form, setForm] = useState(DEFAULT_SETPOINTS);
  const [history, setHistory] = useState({ temp: [], ph: [], rpm: [] });
  const [range, setRange] = useState('1h');
  const [now, setNow] = useState(() => Date.now());
  const [view, setView] = useState('overview');
  const [confirming, setConfirming] = useState(false);
  const [logs, setLogs] = useState([]);
  const [changes, setChanges] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(CHANGES_STORAGE_KEY));
      // Drop anything malformed so one bad entry can't crash the page.
      return Array.isArray(saved)
        ? saved.filter((c) => c && BY_KEY[c.key] && !Number.isNaN(new Date(c.time).getTime()))
        : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    localStorage.setItem(CHANGES_STORAGE_KEY, JSON.stringify(changes.slice(0, 200)));
  }, [changes]);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    const url = import.meta.env.VITE_MQTT_URL;
    // Without a URL, mqtt.js falls back to ws://<this host>, which browsers
    // block on HTTPS pages (e.g. Vercel) and which throws, blanking the page.
    if (!url) {
      setStatus('No broker URL (set VITE_MQTT_URL)');
      return undefined;
    }
    if (window.location.protocol === 'https:' && url.startsWith('ws://')) {
      setStatus('Broker URL must use wss:// on HTTPS');
      return undefined;
    }

    let client;
    try {
      client = mqtt.connect(url, {
        username: import.meta.env.VITE_MQTT_USERNAME,
        password: import.meta.env.VITE_MQTT_PASSWORD,
        clientId: `web_ui_${Math.random().toString(16).slice(2, 10)}`,
        clean: true,
        reconnectPeriod: 2000,
      });
    } catch (err) {
      console.error('MQTT connect failed:', err);
      setStatus('Error');
      return undefined;
    }

    clientRef.current = client;

    client.on('connect', () => {
      setStatus('Connected');
      client.subscribe(['bioreactor/sensors/#', 'bioreactor/ack/#', 'bioreactor/debug']);
    });

    client.on('message', (topic, message) => {
      const value = message.toString().trim();
      const sensor = SUBSYSTEMS.find((s) => s.sensorTopic === topic);
      const ack = SUBSYSTEMS.find((s) => s.ackTopic === topic);

      if (sensor) {
        const t = Date.now();
        setReadings((p) => ({ ...p, [sensor.key]: value }));
        setLastUpdate(new Date(t));
        const v = Number(value);
        if (!Number.isNaN(v)) {
          setHistory((h) => ({ ...h, [sensor.key]: [...h[sensor.key], { t, v }].slice(-MAX_POINTS) }));
        }
      } else if (ack) {
        setAcked((p) => ({ ...p, [ack.key]: value }));
      } else if (topic === 'bioreactor/debug') {
        const line = `[${new Date().toLocaleTimeString('en-GB')}] ${value}`;
        setLogs((prev) => [line, ...prev].slice(0, 50));
      }
    });

    client.on('close', () => setStatus('Disconnected'));
    client.on('error', () => setStatus('Error'));

    return () => {
      if (client) client.end();
    };
  }, []);

  const connected = status === 'Connected';

  // The ESP32's retained acknowledgement is the source of truth for the
  // active set point; until one arrives we show the dashboard's defaults.
  const activeSetpoints = useMemo(
    () => Object.fromEntries(SUBSYSTEMS.map((s) => [s.key, acked[s.key] ?? applied[s.key]])),
    [acked, applied],
  );

  const formValid = SUBSYSTEMS.every((s) => {
    const n = Number(form[s.key]);
    return form[s.key] !== '' && !Number.isNaN(n) && n >= s.min && n <= s.max;
  });

  const applyChanges = () => {
    const client = clientRef.current;
    if (!client || !client.connected) return;

    const time = Date.now();
    const newChanges = [];
    SUBSYSTEMS.forEach((s) => {
      const value = Number(form[s.key]).toFixed(s.decimals);
      client.publish(s.controlTopic, value);
      if (Number(value) !== Number(activeSetpoints[s.key])) {
        newChanges.push({ time, key: s.key, from: activeSetpoints[s.key], to: value, source: 'User' });
      }
    });

    setApplied(Object.fromEntries(SUBSYSTEMS.map((s) => [s.key, Number(form[s.key]).toFixed(s.decimals)])));
    if (newChanges.length) setChanges((prev) => [...newChanges.reverse(), ...prev]);
    setConfirming(false);
  };

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          <Icon.Reactor className="brand-icon" />
          <div className="brand-text">Bioreactor<br />Control System</div>
        </div>
        <nav className="nav">
          <button className={`nav-item ${view === 'overview' ? 'active' : ''}`} onClick={() => setView('overview')}>
            <Icon.Home /> Overview
          </button>
          <button className={`nav-item ${view === 'changes' ? 'active' : ''}`} onClick={() => setView('changes')}>
            <Icon.History /> Previous Changes
          </button>
        </nav>
      </aside>

      <main className="main">
        <header className="topbar">
          <div>
            <h1 className="title">Bioreactor Monitor</h1>
            <p className="subtitle">Real-time monitoring and control</p>
          </div>
          <div className="topbar-right">
            <div className="conn">
              <div className="conn-status">
                <span className={`dot ${connected ? 'dot-ok' : 'dot-bad'}`} />
                {status}
              </div>
              <div className="conn-update">
                Last update: {lastUpdate ? hhmmss(lastUpdate) : '--:--:--'}
              </div>
            </div>
            <Icon.Wifi className={`wifi ${connected ? '' : 'wifi-off'}`} />
            <div className="avatar"><Icon.User /></div>
          </div>
        </header>

        {view === 'overview' ? (
          <>
            <section className="stats">
              {SUBSYSTEMS.map((s) => (
                <StatCard key={s.key} sub={s} reading={readings[s.key]} setpoint={activeSetpoints[s.key]} />
              ))}
            </section>

            <section className="middle">
              <div className="card trends">
                <div className="card-head">
                  <div className="card-title"><Icon.Trend /> Process Trends</div>
                  <div className="range-tabs">
                    {Object.keys(RANGES).map((r) => (
                      <button key={r} className={`range-tab ${range === r ? 'active' : ''}`} onClick={() => setRange(r)}>
                        {r}
                      </button>
                    ))}
                  </div>
                </div>
                <TrendsChart history={history} rangeHours={RANGES[range]} now={now} />
                <div className="legend">
                  <span><i style={{ background: BY_KEY.temp.color }} /> Temperature (°C)</span>
                  <span><i style={{ background: BY_KEY.ph.color }} /> pH</span>
                  <span><i style={{ background: BY_KEY.rpm.color }} /> Stirring (RPM)</span>
                </div>

                {confirming && (
                  <ConfirmDialog
                    values={form}
                    connected={connected}
                    onCancel={() => setConfirming(false)}
                    onConfirm={applyChanges}
                  />
                )}
              </div>

              <div className="card setpoints">
                <div className="card-head">
                  <div className="card-title"><Icon.Gear /> Set Points</div>
                </div>
                <div className="sp-list">
                  {SUBSYSTEMS.map((s) => (
                    <SetPointField
                      key={s.key}
                      sub={s}
                      value={form[s.key]}
                      onChange={(v) => setForm((f) => ({ ...f, [s.key]: v }))}
                    />
                  ))}
                </div>
                <button className="btn btn-primary btn-apply" disabled={!formValid} onClick={() => setConfirming(true)}>
                  <Icon.Send /> Apply Changes
                </button>
              </div>
            </section>

            <button className="card changes-strip" onClick={() => setView('changes')}>
              <div className="changes-strip-body">
                <div className="card-title small"><Icon.History /> Previous Changes</div>
                {changes.length ? (
                  <ChangeLine change={changes[0]} />
                ) : (
                  <div className="change-line"><span className="change-text muted">No changes yet</span></div>
                )}
              </div>
              <Icon.ChevronRight className="strip-chevron" />
            </button>
          </>
        ) : (
          <section className="changes-page">
            <div className="card">
              <div className="card-head">
                <div className="card-title"><Icon.History /> Previous Changes</div>
                {changes.length > 0 && (
                  <button className="link-btn" onClick={() => setChanges([])}>Clear</button>
                )}
              </div>
              {changes.length ? (
                <div className="changes-list">
                  {changes.map((c, i) => <ChangeLine key={`${c.time}-${c.key}-${i}`} change={c} />)}
                </div>
              ) : (
                <p className="muted">No set point changes have been made from this dashboard yet.</p>
              )}
            </div>

            <div className="card console">
              <div className="console-title">Live ESP32 MQTT Console (bioreactor/debug)</div>
              {logs.length === 0 ? (
                <div className="console-empty">Waiting for ESP32 messages...</div>
              ) : (
                logs.map((entry, idx) => <div key={idx} className="console-line">{entry}</div>)
              )}
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
