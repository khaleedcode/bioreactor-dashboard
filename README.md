# Bioreactor Dashboard

Web dashboard for the ENGF0001 Bioreactor Challenge. It talks to the ESP32
controller over MQTT (WebSockets) so you can watch the reactor live and change
set points from a browser.

Built with React + Vite, using [mqtt.js](https://github.com/mqttjs/MQTT.js).

## Pages

### `/` — Bioreactor Monitor

- Live readings for the three subsystems: **temperature**, **pH** and
  **stirring speed (RPM)**.
- A trends chart of recent history for each subsystem.
- Set-point controls with a confirmation dialog before anything is sent. The
  board acknowledges each change on its `ack` topic.
- A live console showing messages from the ESP32 on `bioreactor/debug`.
- Light/dark theme toggle.

### `/admin` — Detector admin

Tools for the anomaly-detection team:

- Detector status, active faults and the fault event log
  (`bioreactor/faults/*`).
- Residual / z-score plots from the detector (`bioreactor/detector/features`).
- Raw telemetry view (`bioreactor/telemetry/#`) with a filterable message log.
- A **simulator** (`src/simulator.js`) that publishes realistic fake data with
  labelled anomalies (`spike`, `drift`, `stuck`, `actuator`, `noise`) so the
  detector can be tested without the hardware. Simulated data only goes to
  `bioreactor/simulation/<temp|ph|rpm>`, never to the real sensor topics.

## MQTT topics

| Topic | Direction | Purpose |
| --- | --- | --- |
| `bioreactor/sensors/<temp\|ph\|rpm>` | ESP32 → UI | Live readings |
| `bioreactor/control/<temp\|ph\|rpm>` | UI → ESP32 | Set points (QoS 1, retained) |
| `bioreactor/ack/<temp\|ph\|rpm>` | ESP32 → UI | Set-point acknowledgements |
| `bioreactor/debug` | ESP32 → UI | Debug console output |
| `bioreactor/telemetry/#` | ESP32 → UI | Full telemetry incl. actuator PWM |
| `bioreactor/faults/{event,active,status}` | Detector → UI | Fault reporting |
| `bioreactor/detector/features` | Detector → UI | Detector features / z-scores |
| `bioreactor/simulation/<temp\|ph\|rpm>` | UI → Detector | Simulated data |

See `fault-logging-design.txt` for the planned fault-logging protocol.

## Setup

Requires Node.js. The broker details live in the `.env` file in this folder,
which is committed to the repo:

```
VITE_MQTT_URL=wss://your-broker:port/mqtt
VITE_MQTT_USERNAME=...
VITE_MQTT_PASSWORD=...
```

The URL must use `wss://` when the site is served over HTTPS (e.g. on Vercel).

```sh
npm install
npm run dev       # local dev server
npm run build     # production build into dist/
npm run preview   # serve the production build
npm run lint      # oxlint
```

## Deployment

Deployed on Vercel. `vercel.json` rewrites `/admin` to `index.html` so the
admin page loads directly. Set the `VITE_MQTT_*` variables in the Vercel
project's environment settings if you don't want Vercel to use the committed
`.env`.
