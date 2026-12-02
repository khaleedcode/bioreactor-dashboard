/*
 * Fake bioreactor data for the anomaly-detection team.
 *
 * Each subsystem is a small plant + controller stepped once per simulated
 * second, so the actuator outputs (heater_pwm, motor_pwm, acid/base_pwm) stay
 * physically consistent with the readings. Anomalies are injected on top and
 * labelled in every message ("anomaly": "none" | "spike" | ...), giving the
 * detector ground truth to score against.
 *
 * Published to bioreactor/simulation/<temp|ph|rpm> — never to the real
 * sensors/ or telemetry/ topics.
 */

export const SIM_TOPIC_PREFIX = 'bioreactor/simulation/';
export const SIM_KEYS = ['temp', 'ph', 'rpm'];
export const ANOMALY_TYPES = ['spike', 'drift', 'stuck', 'actuator', 'noise'];

const ANOMALY_RATE = 1 / 180; // chance per second of a new anomaly (~1 every 3 min)

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const rand = (lo, hi) => lo + Math.random() * (hi - lo);
const randInt = (lo, hi) => Math.floor(rand(lo, hi + 1));
const gauss = () => {
  const u = 1 - Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * Math.random());
};
const round = (v, d) => Number(v.toFixed(d));

/* Per-subsystem physics, controller and anomaly sizes. */
const MODELS = {
  temp: {
    decimals: 2,
    noise: 0.05,
    spike: 3,
    driftRate: 0.03, // °C per second
    init(sp) {
      // Steady heater duty for this set point: 0.01*(sp-20)/0.25
      const h = clamp((0.01 * (sp - 20)) / 0.25, 0, 1);
      return { x: sp, i: h, u: h };
    },
    step(s, sp, measured, eff) {
      const e = sp - measured;
      s.i = clamp(s.i + 0.002 * e, 0, 1);
      s.u = clamp(0.5 * e + s.i, 0, 1);
      // Heater warms, losses to 20 °C ambient.
      s.x += 0.25 * s.u * eff - 0.01 * (s.x - 20);
      return { heater_pwm: round(s.u, 3) };
    },
    fields: (sp) => ({ sp_temp: sp }),
  },
  ph: {
    decimals: 3,
    noise: 0.02,
    spike: 0.5,
    driftRate: 0.004,
    init(sp) {
      return { x: sp, i: 0.2, u: 0.2, acid: 0 };
    },
    step(s, sp, measured, eff) {
      const e = sp - measured;
      s.i = clamp(s.i + 0.01 * e, 0, 1);
      s.u = clamp(1.5 * e + s.i, 0, 1); // base pump
      s.acid = e < -0.1 ? clamp(-1.5 * e, 0, 1) : 0;
      // Cell metabolism slowly acidifies; base pushes up, acid pulls down.
      s.x += -0.002 + 0.01 * s.u * eff - 0.01 * s.acid;
      return { base_pwm: round(s.u, 3), acid_pwm: round(s.acid, 3) };
    },
    fields: (sp) => ({ sp_ph: sp }),
  },
  rpm: {
    decimals: 0,
    noise: 5,
    spike: 200,
    driftRate: 3,
    init(sp) {
      const m = clamp(sp / 1500, 0, 1);
      return { x: sp, i: m, u: m };
    },
    step(s, sp, measured, eff) {
      const e = sp - measured;
      s.i = clamp(s.i + 0.0002 * e, 0, 1);
      s.u = clamp(0.0005 * e + s.i, 0, 1);
      // Motor: first-order lag, 2 s time constant, 1500 rpm at full duty.
      s.x += (1500 * s.u * eff - s.x) / 2;
      return { motor_pwm: round(s.u, 3) };
    },
    fields: (sp) => ({ sp_rpm: sp }),
  },
};

function newAnomaly(model, type = ANOMALY_TYPES[randInt(0, ANOMALY_TYPES.length - 1)]) {
  switch (type) {
    case 'spike':
      return { type, left: randInt(1, 3), offset: model.spike * (Math.random() < 0.5 ? -1 : 1) };
    case 'drift':
      return { type, left: randInt(60, 120), rate: model.driftRate * (Math.random() < 0.5 ? -1 : 1), offset: 0 };
    case 'stuck':
      return { type, left: randInt(30, 90), value: null };
    case 'actuator':
      return { type, left: randInt(60, 120) };
    default:
      return { type: 'noise', left: randInt(20, 60) };
  }
}

/** One simulated subsystem. step(ts, sp, withAnomalies) returns the message payload. */
export function createSim(key, sp) {
  const model = MODELS[key];
  const s = model.init(sp);
  let anomaly = null;
  let lastMeasured = sp;

  return {
    inject(type) {
      anomaly = newAnomaly(model, type);
    },
    step(ts, setpoint, withAnomalies) {
      if (!anomaly && withAnomalies && Math.random() < ANOMALY_RATE) anomaly = newAnomaly(model);

      let measured = s.x + gauss() * model.noise;
      let eff = 1;
      if (anomaly) {
        if (anomaly.type === 'spike') measured += anomaly.offset;
        if (anomaly.type === 'drift') measured += (anomaly.offset += anomaly.rate);
        if (anomaly.type === 'stuck') measured = anomaly.value ??= lastMeasured;
        if (anomaly.type === 'actuator') eff = 0.2;
        if (anomaly.type === 'noise') measured += gauss() * model.noise * 5;
      }

      const label = anomaly?.type ?? 'none';
      const outputs = model.step(s, setpoint, measured, eff);
      if (anomaly && --anomaly.left <= 0) anomaly = null;
      lastMeasured = measured;

      return {
        ts,
        [key]: round(measured, model.decimals),
        ...model.fields(setpoint),
        ...outputs,
        anomaly: label,
        source: 'sim',
      };
    },
  };
}
