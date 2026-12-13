// Weights from research/landings.py (synthetic training). No network needed.
const MODEL = {"version":2,"cooldownMs":240,"maxGapMs":320,"slowIntervalMs":70,"fast":{"inputs":["descent","braking","excursion","above_floor","knee_speed","now_speed"],"weights":[-0.3644185356138531,0.5003962655834944,14.607589033806503,-42.61977966910347,5.346633858898934,-0.8087339987062757],"bias":-4.945425661914328,"threshold":0.44},"slow":{"inputs":["return_speed","excursion","above_floor","previous_above_floor","knee_speed","knee_from_stance"],"weights":[-1.3866305552364577,14.95753023860674,-36.11818123514514,11.197539514893105,3.7741974630068893,32.29446491553692],"bias":-4.0332487757606845,"threshold":0.47000000000000003}};

// All distances are normalized by a stable torso length. Positive y points down.
function fastCandidate(history, current) {
  const previous = history.at(-1);
  const past = history.slice(0, -1).findLast(point => previous.time - point.time >= 35);
  if (!past) return null;
  const descent = (previous.ankle - past.ankle) * 1000 / (previous.time - past.time);
  const speed = (current.ankle - previous.ankle) * 1000 / (current.time - previous.time);
  const braking = descent - speed;
  const recent = history.filter(point => previous.time - point.time <= 320);
  const excursion = previous.ankle - Math.min(...recent.map(point => point.ankle));
  if (descent <= .15 || braking <= .12 || excursion <= .032) return null;
  const aboveFloor = Math.max(0, Math.max(...history.map(point => point.ankle)) - current.ankle);
  const kneeSpeed = (current.knee - past.knee) * 1000 / (current.time - past.time);
  return [descent, braking, excursion, aboveFloor, kneeSpeed, speed];
}

function slowCandidate(history, current) {
  const previous = history.at(-1);
  const floor = history.reduce((lowest, point) => point.ankle > lowest.ankle ? point : lowest);
  const recent = history.filter(point => current.time - point.time <= 450);
  const excursion = current.ankle - Math.min(...recent.map(point => point.ankle));
  const aboveFloor = Math.max(0, floor.ankle - current.ankle);
  const elapsed = current.time - previous.time;
  const speed = (current.ankle - previous.ankle) * 1000 / elapsed;
  if (speed <= .13 || excursion <= .028 || aboveFloor > .12) return null;
  const kneeSpeed = (current.knee - previous.knee) * 1000 / elapsed;
  return [speed, excursion, aboveFloor, floor.ankle - previous.ankle, kneeSpeed, current.knee - floor.knee];
}

function resetHistory(state) {
  state.history.length = 0;
  state.interval = null;
}

export function createLandingDetector() {
  const sides = Array.from({ length: 2 }, () => ({ history: [], last: -Infinity, interval: null }));
  return {
    update(timestampMs, feet) {
      if (!Number.isFinite(timestampMs)) return [];
      const events = [];
      for (const [side, state] of sides.entries()) {
        const foot = feet[side];
        if (!foot || !Number.isFinite(foot.ankle) || !Number.isFinite(foot.knee)) {
          resetHistory(state);
          continue;
        }

        const previous = state.history.at(-1);
        if (previous) {
          const elapsed = timestampMs - previous.time;
          if (elapsed <= 0) continue;
          if (elapsed > MODEL.maxGapMs) {
            resetHistory(state);
          } else {
            state.interval = state.interval === null ? elapsed : .7 * state.interval + .3 * elapsed;
          }
        }

        state.history = state.history.filter(point => timestampMs - point.time <= 750);
        const sample = {time: timestampMs, ankle: foot.ankle, knee: foot.knee};
        const slow = state.interval > MODEL.slowIntervalMs;
        const candidate = slow ? slowCandidate : fastCandidate;
        const features = state.history.length >= 2 ? candidate(state.history, sample) : null;
        state.history.push(sample);
        if (!features || timestampMs - state.last < MODEL.cooldownMs) continue;

        const model = slow ? MODEL.slow : MODEL.fast;
        const logit = features.reduce((sum, value, index) => sum + value * model.weights[index], model.bias);
        const score = 1 / (1 + Math.exp(-logit));
        if (score < model.threshold) continue;
        state.last = timestampMs;
        events.push({side, strength: Math.min(1, .24 + features[0] / 4), score});
      }
      return events;
    },
  };
}
