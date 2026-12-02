import { useEffect, useMemo, useRef, useState } from 'react';
import { connectBroker } from './mqttClient.js';
import ThemeToggle from './ThemeToggle.jsx';
import { createSim, ANOMALY_TYPES, SIM_KEYS, SIM_TOPIC_PREFIX } from './simulator.js';
import './Admin.css';

/*
 * Detector admin page (/admin) for the anomaly-detection team.
 * Implements the reading side of "Bioreactor fault detection: dashboard
 * interface spec v1": telemetry/#, faults/#, detector/features.
 */

const TOPICS = ['bioreactor/telemetry/#', 'bioreactor/faults/#', 'bioreactor/detector/#', `${SIM_TOPIC_PREFIX}#`];
// Retained set points from the main dashboard; the simulator follows them.
const CONTROL_TOPIC = 'bioreactor/control/#';
const SIM_DEFAULT_SP = { temp: 30, ph: 5, rpm: 1000 };
const SIM_MAX_CATCHUP = 600; // seconds back-filled after the tab was throttled

const SUBSYSTEMS = {
  temp: { label: 'Temperature', fields: ['temp', 'sp_temp', 'heater_pwm'] },
  ph: { label: 'pH', fields: ['ph', 'sp_ph', 'acid_pwm', 'base_pwm'] },
  rpm: { label: 'Stirring', fields: ['rpm', 'sp_rpm', 'motor_pwm'] },
};

const FEATURES = [
  { key: 'temp_resid', label: 'Temperature residual', unit: '°C', color: '#22a06b' },
  { key: 'heater', label: 'Heater power', unit: '0–1', color: '#22a06b' },
  { key: 'ph_resid', label: 'pH residual', unit: 'pH', color: '#2f6fed' },
  { key: 'rpm_resid', label: 'Stirring residual', unit: 'rpm', color: '#8b3fe0' },
];

const CSV_COLUMNS = [
  'ts_end', 'temp_mean', 'ph_mean', 'rpm_mean', 'sp_temp', 'sp_ph', 'sp_rpm',
  'heater_pwm', 'motor_pwm', 'acid_pwm', 'base_pwm', 'alarm', 'flags', 'source',
];

const SIM_CSV_COLUMNS = [
  'ts_end', 'temp_mean', 'ph_mean', 'rpm_mean', 'sp_temp', 'sp_ph', 'sp_rpm',
  'heater_pwm', 'motor_pwm', 'acid_pwm', 'base_pwm', 'anomaly_temp', 'anomaly_ph', 'anomaly_rpm', 'source',
];

const WINDOW_S = 300; // feature charts show the last 5 minutes
const MAX_ROWS = 86400; // one day of 1 Hz telemetry
const MAX_LOG = 300;
const LABELS = { temp: 'temperature', ph: 'pH', rpm: 'stirring' };

const nowS = () => Math.floor(Date.now() / 1000);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const num = (v, d = 2) => (isNum(v) ? v.toFixed(d) : '--');
const clock = (s) =>
  new Date(s * 1000).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

// Merge one telemetry-style message into the per-second CSV row map.
function mergeRow(rows, sub, data, at) {
  const ts = isNum(data.ts) ? Math.floor(data.ts) : at;
  const row = rows.get(ts) ?? { ts_end: ts };
  const mean = { temp: 'temp_mean', ph: 'ph_mean', rpm: 'rpm_mean' }[sub];
  if (mean && sub in data) row[mean] = data[sub];
  for (const f of ['sp_temp', 'sp_ph', 'sp_rpm', 'heater_pwm', 'motor_pwm', 'acid_pwm', 'base_pwm']) {
    if (f in data) row[f] = data[f];
  }
  if (typeof data.anomaly === 'string') row[`anomaly_${sub}`] = data.anomaly;
  row.source = data.source ?? row.source ?? 'live';
  rows.set(ts, row);
  if (rows.size > MAX_ROWS) rows.delete(rows.keys().next().value);
  return rows.size;
}

function saveCsv(name, columns, rows) {
  const lines = [columns.join(','), ...rows.map((r) => columns.map((c) => (r[c] ?? '')).join(','))];
  const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${name}-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/* ------------------------------------------------------------------ */
/* Feature chart: one feature's z-score over the last 5 minutes        */
/* ------------------------------------------------------------------ */

const ZC = { w: 560, h: 150, left: 40, right: 12, top: 10, bottom: 22 };

function FeatureChart({ feature, points, k, end }) {
  const [hover, setHover] = useState(null);
  const svgRef = useRef(null);
  const start = end - WINDOW_S;
  const plotW = ZC.w - ZC.left - ZC.right;
  const plotH = ZC.h - ZC.top - ZC.bottom;
  const visible = points.filter((p) => p.t >= start);

  const kk = isNum(k) ? k : null;
  const peak = visible.reduce((m, p) => Math.max(m, Math.abs(p.z)), 0);
  const lim = Math.max(1, (kk ?? 0) * 1.4, peak * 1.1);
  const x = (t) => ZC.left + ((t - start) / WINDOW_S) * plotW;
  const y = (z) => ZC.top + (1 - (z + lim) / (2 * lim)) * plotH;

  const d = visible.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.z).toFixed(1)}`).join(' ');
  const latest = visible[visible.length - 1];
  const flagged = latest && kk !== null && Math.abs(latest.z) > kk;

  const onMove = (e) => {
    if (!visible.length) return;
    const box = svgRef.current.getBoundingClientRect();
    const t = start + ((((e.clientX - box.left) / box.width) * ZC.w - ZC.left) / plotW) * WINDOW_S;
    let best = visible[0];
    for (const p of visible) if (Math.abs(p.t - t) < Math.abs(best.t - t)) best = p;
    setHover(best);
  };

  return (
    <div className="adm-feature">
      <div className="adm-feature-head">
        <div>
          <div className="adm-feature-label">
            <i style={{ background: feature.color }} /> {feature.label}
          </div>
          <div className="adm-feature-sub">
            value {latest ? num(latest.value, 3) : '--'} {feature.unit} · k = {kk ?? '?'}
          </div>
        </div>
        <div className="adm-feature-now">
          <span className="adm-z">{latest ? `z ${num(latest.z, 1)}` : 'z --'}</span>
          {latest && (
            <span className={`adm-badge ${flagged ? 'bad' : 'ok'}`}>
              {flagged ? '▲ Flagged' : '✓ Normal'}
            </span>
          )}
        </div>
      </div>
      <div className="adm-chart-wrap">
        <svg
          ref={svgRef}
          className="adm-chart"
          viewBox={`0 0 ${ZC.w} ${ZC.h}`}
          role="img"
          aria-label={`${feature.label} z-score, last 5 minutes`}
          onPointerMove={onMove}
          onPointerLeave={() => setHover(null)}
        >
          {kk !== null && (
            <rect x={ZC.left} width={plotW} y={y(kk)} height={y(-kk) - y(kk)} className="adm-band" />
          )}
          {kk !== null && [kk, -kk].map((v) => (
            <g key={v}>
              <line x1={ZC.left} x2={ZC.w - ZC.right} y1={y(v)} y2={y(v)} className="adm-k" />
              <text x={ZC.left - 6} y={y(v) + 4} textAnchor="end" className="adm-tick">{v > 0 ? `+${v}` : v}</text>
            </g>
          ))}
          <line x1={ZC.left} x2={ZC.w - ZC.right} y1={y(0)} y2={y(0)} className="adm-zero" />
          <text x={ZC.left - 6} y={y(0) + 4} textAnchor="end" className="adm-tick">0</text>
          {[0, 1, 2, 3, 4, 5].map((m) => (
            <text key={m} x={x(start + m * 60)} y={ZC.h - 6} textAnchor="middle" className="adm-tick">
              {m === 5 ? 'now' : `-${5 - m}m`}
            </text>
          ))}
          {d && <path d={d} fill="none" stroke={feature.color} strokeWidth="2" strokeLinejoin="round" />}
          {kk !== null &&
            visible
              .filter((p) => Math.abs(p.z) > kk)
              .map((p) => <circle key={p.t} cx={x(p.t)} cy={y(p.z)} r="3.5" className="adm-flag" />)}
          {hover && (
            <g>
              <line x1={x(hover.t)} x2={x(hover.t)} y1={ZC.top} y2={ZC.top + plotH} className="adm-cross" />
              <circle cx={x(hover.t)} cy={y(hover.z)} r="4" fill={feature.color} className="adm-dot" />
            </g>
          )}
          {!visible.length && (
            <text x={ZC.left + plotW / 2} y={ZC.top + plotH / 2} textAnchor="middle" className="adm-empty">
              Waiting for detector/features…
            </text>
          )}
        </svg>
        {hover && (
          <div className="adm-tip" style={{ left: `${(x(hover.t) / ZC.w) * 100}%` }}>
            <strong>z {num(hover.z, 2)}</strong>
            <span>{num(hover.value, 3)} {feature.unit}</span>
            <span className="adm-tip-time">{clock(hover.t)}</span>
          </div>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

export default function Admin() {
  const [status, setStatus] = useState('Disconnected');
  const [detector, setDetector] = useState(null); // faults/status
  const [active, setActive] = useState([]); // faults/active
  const [faults, setFaults] = useState({}); // id -> latest fault object
  const [telemetry, setTelemetry] = useState({}); // subsystem -> { msg, at }
  const [features, setFeatures] = useState({}); // feature -> [{t, z, value}]
  const [log, setLog] = useState([]);
  const [paused, setPaused] = useState(false);
  const [filter, setFilter] = useState('');
  const [hideReplay, setHideReplay] = useState(false);
  const [hideSim, setHideSim] = useState(false);
  const clientRef = useRef(null);
  // Simulator: per-subsystem on/off, with optional random anomalies.
  const [simOn, setSimOn] = useState({ temp: false, ph: false, rpm: false });
  const [simAnomalies, setSimAnomalies] = useState(true);
  const [simLatest, setSimLatest] = useState({}); // subsystem -> last message received back
  const simRowsRef = useRef(new Map());
  const [simRowCount, setSimRowCount] = useState(0);
  const simRef = useRef({}); // subsystem -> { sim, lastTs }
  const setpointsRef = useRef({ ...SIM_DEFAULT_SP });
  const [tick, setTick] = useState(nowS);
  const rowsRef = useRef(new Map()); // ts -> merged CSV row
  const [rowCount, setRowCount] = useState(0);
  const pausedRef = useRef(false);
  const bootRef = useRef(null);

  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);

  useEffect(() => {
    const id = setInterval(() => setTick(nowS()), 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    const client = connectBroker(setStatus, 'web_admin');
    if (!client) return undefined;
    clientRef.current = client;

    client.on('connect', () => {
      client.subscribe(TOPICS, { qos: 1 });
      client.subscribe(CONTROL_TOPIC, { qos: 1 });
    });

    client.on('message', (topic, message, packet) => {
      const text = message.toString();
      const data = parseJson(text);
      const at = nowS();

      if (topic.startsWith('bioreactor/control/')) {
        const sub = topic.split('/')[2];
        const v = Number(text);
        if (sub in setpointsRef.current && Number.isFinite(v)) setpointsRef.current[sub] = v;
        return;
      }

      if (!pausedRef.current) {
        setLog((l) => [{
          at, topic, text, retained: packet?.retain,
          replay: data?.source === 'replay', sim: topic.startsWith(SIM_TOPIC_PREFIX),
        }, ...l].slice(0, MAX_LOG));
      }

      if (topic.startsWith(SIM_TOPIC_PREFIX) && data && typeof data === 'object') {
        const sub = topic.split('/')[2];
        setSimLatest((t) => ({ ...t, [sub]: data }));
        setSimRowCount(mergeRow(simRowsRef.current, sub, data, at));
      } else if (topic.startsWith('bioreactor/telemetry/') && data && typeof data === 'object') {
        const sub = topic.split('/')[2];
        setTelemetry((t) => ({ ...t, [sub]: { msg: data, at } }));
        setRowCount(mergeRow(rowsRef.current, sub, data, at));
      } else if (topic === 'bioreactor/faults/status') {
        const next = data && typeof data === 'object' ? data : { state: text };
        const prevBoot = bootRef.current;
        if (next.boot_id !== undefined && next.boot_id !== null) {
          if (prevBoot !== null && next.boot_id !== prevBoot) {
            // New boot_id = the detector rebooted: close faults it can no longer report on.
            setFaults((all) => Object.fromEntries(Object.entries(all).map(([id, f]) => [
              id,
              f.state === 'cleared' ? f : { ...f, state: 'cleared', end: nowS(), end_reason: 'detector_restart' },
            ])));
          }
          bootRef.current = next.boot_id;
        }
        // The Last Will is only {"state":"offline"}: keep k, N, M etc. from the last online status.
        setDetector((prev) => (next.state === 'offline' && prev ? { ...prev, state: 'offline' } : next));
      } else if (topic === 'bioreactor/faults/active') {
        const list = Array.isArray(data) ? data.filter((f) => f && f.id) : [];
        setActive(list);
        setFaults((all) => ({ ...all, ...Object.fromEntries(list.map((f) => [f.id, f])) }));
      } else if (topic === 'bioreactor/faults/event' && data?.id) {
        setFaults((all) => ({ ...all, [data.id]: data }));
      } else if (topic === 'bioreactor/detector/features' && data?.z) {
        const t = isNum(data.ts) ? data.ts : at;
        if (Array.isArray(data.flags)) {
          const rows = rowsRef.current;
          const row = rows.get(Math.floor(t)) ?? { ts_end: Math.floor(t) };
          row.flags = data.flags.join(';');
          rows.set(Math.floor(t), row);
        }
        setFeatures((prev) => {
          const next = { ...prev };
          for (const f of FEATURES) {
            const z = data.z[f.key];
            if (!isNum(z)) continue;
            const value = data.values?.[f.key];
            // Drop any earlier sample for the same second (QoS 1 can redeliver).
            next[f.key] = [...(prev[f.key] ?? []).filter((p) => p.t !== t && p.t > t - WINDOW_S - 5), { t, z, value }]
              .sort((a, b) => a.t - b.t);
          }
          return next;
        });
      }
    });

    return () => client.end();
  }, []);

  // Simulator loop: one sample per subsystem per second of wall-clock time.
  // Browsers throttle timers in background tabs, so each tick back-fills any
  // missed seconds (up to SIM_MAX_CATCHUP) to keep the series gap-free.
  useEffect(() => {
    const running = SIM_KEYS.filter((k) => simOn[k]);
    if (running.length === 0) return undefined;

    const tickSim = () => {
      const client = clientRef.current;
      if (!client?.connected) return;
      const now = nowS();
      for (const key of running) {
        const sp = setpointsRef.current[key];
        let entry = simRef.current[key];
        if (!entry) entry = simRef.current[key] = { sim: createSim(key, sp), lastTs: now - 1 };
        entry.lastTs = Math.max(entry.lastTs, now - SIM_MAX_CATCHUP);
        while (entry.lastTs < now) {
          entry.lastTs += 1;
          const msg = entry.sim.step(entry.lastTs, setpointsRef.current[key], simAnomalies);
          client.publish(`${SIM_TOPIC_PREFIX}${key}`, JSON.stringify(msg), { qos: 0 });
        }
      }
    };

    tickSim();
    const id = setInterval(tickSim, 1000);
    return () => clearInterval(id);
  }, [simOn, simAnomalies]);

  const toggleSim = (key) => {
    // Turning a subsystem off drops its state, so turning it on again starts fresh at the set point.
    if (simOn[key]) delete simRef.current[key];
    setSimOn((s) => ({ ...s, [key]: !s[key] }));
  };

  const injectAnomaly = (key, type) => simRef.current[key]?.sim.inject(type);

  const connected = status === 'Connected';
  const detectorOnline = detector?.state === 'online';
  const stale = Array.isArray(detector?.stale) ? detector.stale : [];
  const faultList = useMemo(
    () => Object.values(faults).sort((a, b) => (b.start ?? 0) - (a.start ?? 0)),
    [faults],
  );

  const shownLog = log.filter(
    (m) => (!hideReplay || !m.replay) && (!hideSim || !m.sim) && (!filter || m.topic.includes(filter) || m.text.includes(filter)),
  );

  const downloadCsv = () => {
    const intervals = faultList
      .filter((f) => isNum(f.start))
      .map((f) => [f.start, isNum(f.end) ? f.end : Infinity]);
    const rows = [...rowsRef.current.values()].sort((a, b) => a.ts_end - b.ts_end);
    const rowsHaveFlags = rows.some((r) => r.flags !== undefined);
    for (const r of rows) {
      r.alarm = intervals.some(([s, e]) => r.ts_end >= s && r.ts_end <= e) ? 1 : 0;
      if (rowsHaveFlags && r.flags === undefined) r.flags = '';
    }
    saveCsv('bioreactor-telemetry', CSV_COLUMNS, rows);
  };

  const downloadSimCsv = () => {
    const rows = [...simRowsRef.current.values()].sort((a, b) => a.ts_end - b.ts_end);
    saveCsv('bioreactor-simulation', SIM_CSV_COLUMNS, rows);
  };

  return (
    <div className="adm">
      <header className="adm-top">
        <div>
          <a className="adm-back" href="/">← Dashboard</a>
          <h1>Detector admin</h1>
          <p>Anomaly-detection tools: telemetry, features, faults and raw MQTT traffic.</p>
        </div>
        <div className="adm-pills">
          <ThemeToggle />
          <span className={`adm-pill ${connected ? 'ok' : 'bad'}`}>
            {connected ? '● ' : '○ '}Broker: {status}
          </span>
          <span className={`adm-pill ${detectorOnline ? 'ok' : 'bad'}`}>
            {detectorOnline ? '● ' : '○ '}Detector: {detector?.state ?? 'no status yet'}
          </span>
        </div>
      </header>

      <section className="adm-grid">
        <div className="adm-card">
          <h2>Detector status</h2>
          {detector ? (
            <dl className="adm-dl">
              <dt>State</dt><dd>{detector.state ?? '--'}</dd>
              <dt>Boot id</dt><dd>{detector.boot_id ?? '--'}</dd>
              <dt>Stale</dt><dd>{stale.length ? stale.join(', ') : 'none'}</dd>
              <dt>Online since</dt><dd>{isNum(detector.since) ? clock(detector.since) : '--'}</dd>
              <dt>N (start)</dt><dd>{detector.n ?? '--'} s</dd>
              <dt>M (clear)</dt><dd>{detector.m ?? '--'} s</dd>
              {FEATURES.map((f) => (
                <FragmentRow key={f.key} label={`k ${f.key}`} value={detector.k?.[f.key]} />
              ))}
            </dl>
          ) : (
            <p className="adm-muted">No message on bioreactor/faults/status yet.</p>
          )}
        </div>

        <div className="adm-card">
          <h2>Active faults ({active.length}{detector?.truncated ? '+, truncated to 5' : ''})</h2>
          {detector && !detectorOnline && active.length > 0 && (
            <p className="adm-muted">Detector offline: faults shown greyed until it reconnects or reboots.</p>
          )}
          {active.length === 0 ? (
            <p className="adm-muted">{detectorOnline ? 'None. faults/active is empty.' : 'None received.'}</p>
          ) : (
            active.map((f) => <FaultRow key={f.id} fault={faults[f.id] ?? f} dim={!detectorOnline} />)
          )}
        </div>

        <div className="adm-card">
          <h2>Latest telemetry</h2>
          <table className="adm-table">
            <thead>
              <tr><th>Subsystem</th><th>Values</th><th>Age</th></tr>
            </thead>
            <tbody>
              {Object.entries(SUBSYSTEMS).map(([key, s]) => {
                const t = telemetry[key];
                return (
                  <tr key={key}>
                    <td>{s.label}</td>
                    <td className="adm-mono">
                      {stale.includes(key) && <span className="adm-tag adm-stale">No data from {LABELS[key]}</span>}
                      {t ? s.fields.map((f) => `${f} ${isNum(t.msg[f]) ? +t.msg[f].toFixed(3) : 'null'}`).join(' · ') : 'no data'}
                      {t?.msg.source === 'replay' && <span className="adm-tag">replay</span>}
                    </td>
                    <td>{t ? `${Math.max(0, tick - t.at)} s` : '--'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <button className="adm-btn" onClick={downloadCsv} disabled={rowCount === 0}>
            Download CSV ({rowCount} rows)
          </button>
        </div>
      </section>

      <section className="adm-card">
        <h2>Fake data generator</h2>
        <p className="adm-muted">
          Publishes simulated readings once per second to {SIM_TOPIC_PREFIX}&lt;temp|ph|rpm&gt; (never to
          the real sensor or telemetry topics). Follows the set points from the main dashboard. Every
          message has an <code>anomaly</code> label ("none" or the injected fault) for scoring a detector.
          Runs only while this page is open and connected.
        </p>
        <div className="adm-sim-controls">
          <label className="adm-check">
            <input type="checkbox" checked={simAnomalies} onChange={(e) => setSimAnomalies(e.target.checked)} />
            Random anomalies (~1 every 3 min per subsystem)
          </label>
          <button className="adm-btn" onClick={downloadSimCsv} disabled={simRowCount === 0}>
            Download simulation CSV ({simRowCount} rows)
          </button>
        </div>
        <table className="adm-table">
          <thead>
            <tr><th>Subsystem</th><th>Generate</th><th>Latest</th><th>Inject now</th></tr>
          </thead>
          <tbody>
            {SIM_KEYS.map((key) => {
              const s = SUBSYSTEMS[key];
              const m = simLatest[key];
              const on = simOn[key];
              return (
                <tr key={key}>
                  <td>{s.label}</td>
                  <td>
                    <button
                      role="switch"
                      aria-checked={on}
                      className={`adm-switch ${on ? 'on' : ''}`}
                      onClick={() => toggleSim(key)}
                      disabled={!connected}
                    >
                      <span />
                    </button>
                  </td>
                  <td className="adm-mono">
                    {m ? s.fields.map((f) => `${f} ${isNum(m[f]) ? +m[f].toFixed(3) : 'null'}`).join(' · ') : '--'}
                    {m && m.anomaly !== 'none' && <span className="adm-tag adm-stale">{m.anomaly}</span>}
                  </td>
                  <td>
                    <select
                      className="adm-input"
                      value=""
                      disabled={!on}
                      onChange={(e) => injectAnomaly(key, e.target.value)}
                    >
                      <option value="" disabled>Anomaly…</option>
                      {ANOMALY_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                    </select>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      <section className="adm-card">
        <h2>Features (z-scores, last 5 minutes)</h2>
        <p className="adm-muted">
          Grey band = normal range (|z| ≤ k). Red dots = seconds over the limit. Needs the detector to
          publish bioreactor/detector/features.
        </p>
        <div className="adm-features">
          {FEATURES.map((f) => (
            <FeatureChart key={f.key} feature={f} points={features[f.key] ?? []} k={detector?.k?.[f.key]} end={tick} />
          ))}
        </div>
      </section>

      <section className="adm-card">
        <h2>Fault history ({faultList.length})</h2>
        {faultList.length === 0 ? (
          <p className="adm-muted">No faults since this page opened.</p>
        ) : (
          faultList.map((f) => <FaultRow key={f.id} fault={f} />)
        )}
      </section>

      <section className="adm-card">
        <div className="adm-log-head">
          <h2>Raw messages</h2>
          <input
            className="adm-input"
            placeholder="Filter by topic or text"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          <label className="adm-check">
            <input type="checkbox" checked={hideReplay} onChange={(e) => setHideReplay(e.target.checked)} />
            Hide replay
          </label>
          <label className="adm-check">
            <input type="checkbox" checked={hideSim} onChange={(e) => setHideSim(e.target.checked)} />
            Hide simulation
          </label>
          <button className="adm-btn" onClick={() => setPaused((p) => !p)}>{paused ? 'Resume' : 'Pause'}</button>
          <button className="adm-btn" onClick={() => setLog([])}>Clear</button>
        </div>
        <div className="adm-log">
          {shownLog.length === 0 ? (
            <div className="adm-log-empty">Waiting for messages on {TOPICS.join(', ')}…</div>
          ) : (
            shownLog.map((m, i) => (
              <div key={`${m.at}-${i}`} className="adm-log-line">
                <span className="adm-log-time">{clock(m.at)}</span>
                <span className="adm-log-topic">{m.topic}{m.retained ? ' (retained)' : ''}</span>
                <span className="adm-log-text">{m.text}</span>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
}

function FragmentRow({ label, value }) {
  return (
    <>
      <dt>{label}</dt>
      <dd>{value ?? '--'}</dd>
    </>
  );
}

function FaultRow({ fault, dim = false }) {
  const state = fault.state ?? (fault.end ? 'cleared' : 'active');
  return (
    <div className={`adm-fault ${state} ${dim ? 'dim' : ''}`}>
      <div className="adm-fault-top">
        <span className={`adm-badge ${state === 'cleared' ? 'ok' : state === 'recovering' ? 'warn' : 'bad'}`}>
          {state}
        </span>
        <strong>{fault.subsystem ?? '?'}</strong>
        <span className="adm-muted">{fault.severity ?? ''}</span>
        <span className="adm-fault-time">
          {isNum(fault.start) ? clock(fault.start) : '--'} → {isNum(fault.end) ? clock(fault.end) : 'now'}
          {fault.end_reason === 'detector_restart' && ' (detector restarted)'}
        </span>
      </div>
      {fault.message && <div className="adm-fault-msg">{fault.message}</div>}
      {Array.isArray(fault.signals) && fault.signals.length > 0 && (
        <div className="adm-mono adm-fault-signals">
          {fault.signals.map((s) => (
            <div key={s.feature}>
              {s.feature} {s.direction} · value {s.value} (normal {s.low} to {s.high}) · max z {s.max_z}
            </div>
          ))}
        </div>
      )}
      <div className="adm-mono adm-fault-id">{fault.id}</div>
    </div>
  );
}
