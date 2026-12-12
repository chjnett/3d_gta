// Pure race rules and inputs for a +z-forward physical car. Distances are metres,
// speeds m/s, angles radians, and lane/lateral values are track.frame offsets.
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const wrap = (value, length) => ((value % length) + length) % length;
const signedDistance = (from, to, length) => wrap(to - from + length / 2, length) - length / 2;
const finite = (value, fallback = 0) => Number.isFinite(value) ? value : fallback;

/** Rivals: {s, speed, lateral?, position?, yaw?}; omit the controlled car. */
export function raceControl({ position, yaw, speed, s, track, skill = 1, lane = 0, rivals = [] }) {
  const v = Math.abs(finite(speed));
  const ability = clamp(finite(skill, 1), 0.5, 1.2);
  const distance = wrap(s, track.length);
  const center = track.frame(distance);
  const offset = track.frame(distance, 1);
  const nx = offset.x - center.x, nz = offset.z - center.z;
  const normalLength = Math.hypot(nx, nz) || 1;
  const lateral = ((position.x - center.x) * nx + (position.z - center.z) * nz) / normalLength;
  const edge = Math.max(0, finite(track.width, 14) / 2 - 1.5);
  const desiredLane = clamp(finite(lane), -edge, edge);
  const lookahead = clamp(7 + v * 0.62, 8, 34);
  const horizon = Math.min(track.length * 0.45, Math.max(35, v * 1.5 + v * v / 14));
  const nearby = [];

  for (const rival of rivals) {
    if (!rival || !Number.isFinite(rival.s)) continue;
    const gap = signedDistance(distance, wrap(rival.s, track.length), track.length);
    if (gap < -7 || gap > Math.max(35, v * 2.1)) continue;
    if (rival.position) {
      const expectedRise = finite(track.frame(wrap(rival.s, track.length)).y) - finite(center.y);
      if (Math.abs(finite(rival.position.y) - finite(position.y) - expectedRise) > 3) continue;
    }
    let rivalLane = finite(rival.lateral, finite(rival.lane));
    if (!Number.isFinite(rival.lateral) && !Number.isFinite(rival.lane) && rival.position) {
      const frame = track.frame(wrap(rival.s, track.length));
      const side = track.frame(wrap(rival.s, track.length), 1);
      const rx = side.x - frame.x, rz = side.z - frame.z;
      rivalLane = ((rival.position.x - frame.x) * rx + (rival.position.z - frame.z) * rz) / (Math.hypot(rx, rz) || 1);
    }
    const alongSpeed = finite(rival.speed) * (Number.isFinite(rival.yaw)
      ? Math.cos(rival.yaw - track.frame(wrap(rival.s, track.length)).yaw) : 1);
    nearby.push({ gap, lateral: rivalLane, speed: alongSpeed });
  }

  // Pick a reachable passing lane, penalising any sweep through a car alongside.
  const laneScore = candidate => {
    let score = Math.abs(candidate - desiredLane) * 0.4 + Math.abs(candidate - lateral) * 0.15;
    for (const rival of nearby) {
      if (rival.gap >= 0) {
        score += Math.max(0, 3.2 - Math.abs(candidate - rival.lateral)) * 12
          * clamp(1 - rival.gap / Math.max(35, v * 2.1), 0, 1);
      }
      if (rival.gap > -7 && rival.gap < 8
        && Math.min(lateral, candidate) < rival.lateral + 2.6
        && Math.max(lateral, candidate) > rival.lateral - 2.6) score += 500;
    }
    return score;
  };
  let targetLane = desiredLane, bestScore = laneScore(desiredLane);
  for (const rival of nearby) {
    if (rival.gap < 0) continue;
    for (const candidate of [rival.lateral + 3.6, rival.lateral - 3.6]) {
      const safeLane = clamp(candidate, -edge, edge);
      const score = laneScore(safeLane);
      if (score < bestScore) { targetLane = safeLane; bestScore = score; }
    }
  }

  const target = track.frame(wrap(distance + lookahead, track.length), targetLane);
  const gx = target.x - position.x, gz = target.z - position.z;
  const localX = gx * Math.cos(yaw) - gz * Math.sin(yaw);
  const wheelAngle = Math.atan2(2 * 2.65 * localX, Math.max(9, gx * gx + gz * gz));
  const steer = clamp(wheelAngle / (0.48 / (1 + v / 14)), -1, 1);
  const cruise = clamp(43 * ability, 14, 43);
  let targetSpeed = cruise;
  const steps = Math.max(1, Math.ceil(horizon / 5));
  for (let i = 0; i <= steps; i++) {
    const ahead = horizon * i / steps;
    const curvature = Math.abs(finite(track.frame(wrap(distance + ahead, track.length)).curvature));
    const cornerSpeed = clamp(Math.sqrt(7.5 * ability / Math.max(curvature, 1e-6)), 14, cruise);
    // Leave reaction distance before using the remaining distance to brake.
    const brakingDistance = Math.max(0, ahead - 10 - v * 0.25);
    targetSpeed = Math.min(targetSpeed, Math.sqrt(cornerSpeed ** 2 + 2 * 7 * brakingDistance));
  }
  const headingError = Math.atan2(Math.sin(center.yaw - yaw), Math.cos(center.yaw - yaw));
  targetSpeed = Math.min(targetSpeed, Math.max(14, cruise * Math.max(0.2, Math.cos(headingError))));
  if (Math.abs(lateral) > edge) targetSpeed = Math.min(targetSpeed, 14);

  for (const rival of nearby) {
    if (rival.gap < -1) continue;
    const pathLane = lateral + (targetLane - lateral) * clamp(rival.gap / lookahead, 0, 1);
    if (Math.min(Math.abs(rival.lateral - lateral), Math.abs(rival.lateral - pathLane)) > 2.8) continue;
    const clearance = Math.max(0, rival.gap - 5);
    const leaderSpeed = Math.max(0, rival.speed);
    const safeSpeed = Math.sqrt(leaderSpeed ** 2 + 2 * 7 * Math.max(0, clearance - v * 0.6));
    const followingSpeed = Math.max(0, rival.speed + (clearance - 3 - v * 0.7) * 0.8);
    targetSpeed = Math.min(targetSpeed, safeSpeed, followingSpeed);
  }

  const error = targetSpeed - finite(speed);
  let brake = error < -0.5 ? clamp(-error * 0.24, 0, 1) : 0;
  let throttle = brake ? 0 : error > 0 ? clamp(error * 0.3, 0, 1) : 0;
  // The physical car's brake pedal becomes reverse below 1 m/s. Coast at rest.
  if (speed <= 1) brake = 0;
  if (targetSpeed < 0.1 && speed >= 0 && speed <= 1) throttle = 0;
  // Avoid the vehicle's hard-throttle power-slide trigger during cornering.
  if (v > 6 && v < 30 && Math.abs(steer) > 0.35) throttle = Math.min(throttle, 0.78);
  return { throttle, brake, steer, handbrake: 0, targetSpeed };
}

/** A stable .state plus direct state getters, and start/update/reset methods.
 * lap=0 before the first forward line crossing; progress is verified metres
 * from that line. Sample regularly: jumps over a quarter lap are invalidated.
 * After a respawn, resync(id, s) rebases without granting any race progress.
 */
export function createRaceSession({ length, laps = 3, contestants = [] }) {
  if (!Number.isFinite(length) || length <= 0) throw new RangeError('length must be positive');
  if (!Number.isInteger(laps) || laps < 1) throw new RangeError('laps must be a positive integer');
  const entries = contestants.map(({ id, name }, index) => ({ id, name: name ?? id, index }));
  if (entries.some(entry => typeof entry.id !== 'string' || !entry.id)
    || new Set(entries.map(entry => entry.id)).size !== entries.length) {
    throw new TypeError('contestants must have unique nonempty string ids');
  }
  const state = { phase: 'grid', elapsed: 0, countdown: 3, length, laps, standings: [] };
  const trackers = new Map();
  const epsilon = length * 1e-9;
  const validSample = sample => sample && Number.isFinite(sample.s);
  const plausible = (delta, dt, previousSpeed, speed) => Math.abs(delta) <= Math.min(
    length / 4, 2 + Math.min(110, Math.max(Math.abs(previousSpeed), Math.abs(speed)) + 10) * dt,
  ) + epsilon;

  function refresh() {
    for (const tracker of trackers.values()) {
      const row = tracker.row;
      if (!row.finished) {
        row.totalTime = state.elapsed;
        row.currentLapTime = tracker.lapStart === null ? 0 : Math.max(0, state.elapsed - tracker.lapStart);
      }
    }
    state.standings.sort((a, b) => Number(b.finished) - Number(a.finished)
      || (a.finished ? a.totalTime - b.totalTime : b.progress - a.progress)
      || trackers.get(a.id).index - trackers.get(b.id).index);
    state.standings.forEach((row, index) => { row.rank = index + 1; });
    return state;
  }

  function reset() {
    state.phase = 'grid'; state.elapsed = 0; state.countdown = 3;
    trackers.clear(); state.standings.length = 0;
    for (const entry of entries) {
      const gridS = Math.max(0, length - 25);
      const row = { id: entry.id, name: entry.name, rank: entry.index + 1, lap: 0,
        completedLaps: 0, currentLapTime: 0, bestLap: null, totalTime: 0,
        finished: false, progress: gridS - length };
      trackers.set(entry.id, { row, index: entry.index, lastS: gridS, lastSpeed: 0,
        lastTime: 0, lapStart: null, lapDistance: 0, nextSector: 1, validLap: false });
      state.standings.push(row);
    }
    return state;
  }

  function seed(tracker, s, speed) {
    tracker.lastS = wrap(s, length); tracker.lastSpeed = finite(speed); tracker.lastTime = 0;
    tracker.row.progress = tracker.lastS - length;
  }

  function advance(tracker, sample, sampleTime, cutoff = sampleTime) {
    if (tracker.row.finished || !validSample(sample)) return;
    const endS = wrap(sample.s, length), speed = finite(sample.speed);
    const dt = sampleTime - tracker.lastTime;
    if (dt <= 0) return;
    let delta = signedDistance(tracker.lastS, endS, length);
    if (!plausible(delta, dt, tracker.lastSpeed, speed)) {
      // Reacquire location, but require a new clean lap from the next line.
      tracker.validLap = false; tracker.nextSector = 1; tracker.lapDistance = 0;
      tracker.lastS = endS; tracker.lastSpeed = speed; tracker.lastTime = cutoff;
      tracker.row.progress = tracker.row.completedLaps * length + (tracker.lapStart === null ? endS - length : 0);
      return;
    }
    const fraction = clamp((cutoff - tracker.lastTime) / dt, 0, 1);
    delta *= fraction;
    const previousS = tracker.lastS, end = previousS + delta;
    const previousTime = tracker.lastTime, duration = cutoff - previousTime;
    tracker.lastS = wrap(end, length); tracker.lastTime = cutoff;
    tracker.lastSpeed += (speed - tracker.lastSpeed) * fraction;
    const row = tracker.row;
    if (delta <= 0) {
      if (tracker.lapStart !== null) tracker.lapDistance += delta;
      if (end < -epsilon) tracker.validLap = false; // A reverse line crossing never starts a lap.
    } else {
      let cursor = previousS;
      const sectorLength = length / 4;
      const firstGate = Math.floor((previousS + epsilon) / sectorLength) + 1;
      for (let gate = firstGate; gate * sectorLength <= end + epsilon; gate++) {
        const boundary = gate * sectorLength;
        if (tracker.lapStart !== null) tracker.lapDistance += boundary - cursor;
        cursor = boundary;
        const sector = gate % 4;
        if (sector !== 0) {
          if (tracker.validLap && sector === tracker.nextSector) tracker.nextSector++;
          else if (tracker.validLap && sector > tracker.nextSector) tracker.validLap = false;
          continue;
        }
        const crossingTime = previousTime + duration * (boundary - previousS) / delta;
        if (tracker.validLap && tracker.nextSector === 4 && tracker.lapDistance >= length - epsilon) {
          const lapTime = crossingTime - tracker.lapStart;
          row.completedLaps++;
          row.bestLap = row.bestLap === null ? lapTime : Math.min(row.bestLap, lapTime);
          if (row.completedLaps === laps) {
            row.finished = true; row.totalTime = crossingTime; row.currentLapTime = lapTime;
            row.progress = laps * length;
            return;
          }
        }
        tracker.lapStart = crossingTime; tracker.lapDistance = 0;
        tracker.nextSector = 1; tracker.validLap = true;
        row.lap = Math.min(laps, row.completedLaps + 1);
      }
      if (tracker.lapStart !== null) tracker.lapDistance += end - cursor;
    }
    row.progress = row.completedLaps * length + (tracker.lapStart === null
      ? tracker.lastS - length : clamp(tracker.lapDistance, 0, length));
  }

  function start() {
    if (state.phase === 'grid') { state.phase = 'countdown'; state.countdown = 3; }
    return state;
  }

  function resync(id, s) {
    const tracker = trackers.get(id);
    if (!tracker || !Number.isFinite(s) || tracker.row.finished || state.phase === 'finished') return state;
    tracker.lastS = wrap(s, length); tracker.lastTime = state.elapsed; tracker.lastSpeed = 0;
    tracker.validLap = false; tracker.nextSector = 1; tracker.lapDistance = 0;
    const base = tracker.row.completedLaps * length;
    tracker.row.progress = Math.min(tracker.row.progress, base
      + (tracker.lapStart === null ? tracker.lastS - length : 0));
    return refresh();
  }

  function update(dt, samples = []) {
    if (!Number.isFinite(dt) || dt < 0) throw new RangeError('dt must be finite and nonnegative');
    if (state.phase === 'finished') return state;
    const byId = new Map(samples.filter(validSample).map(sample => [sample.id, sample]));
    if (state.phase === 'grid') {
      for (const [id, tracker] of trackers) {
        const sample = byId.get(id);
        if (sample) seed(tracker, sample.s, sample.speed);
      }
      return refresh();
    }
    if (state.phase === 'countdown') {
      const remaining = state.countdown;
      state.countdown = Math.max(0, remaining - dt);
      for (const [id, tracker] of trackers) {
        const sample = byId.get(id);
        if (!sample) continue;
        const delta = signedDistance(tracker.lastS, wrap(sample.s, length), length);
        const greenS = dt > remaining && plausible(delta, dt, tracker.lastSpeed, finite(sample.speed))
          ? tracker.lastS + delta * remaining / dt : sample.s;
        seed(tracker, greenS, sample.speed);
      }
      if (state.countdown > 0) return refresh();
      state.phase = 'racing';
      dt = Math.max(0, dt - remaining);
    }
    if (dt === 0) return refresh();
    const sampleTime = state.elapsed + dt;
    const player = trackers.get('player');
    if (player) advance(player, byId.get('player'), sampleTime);
    state.elapsed = player?.row.finished ? player.row.totalTime : sampleTime;
    for (const [id, tracker] of trackers) {
      if (id !== 'player') advance(tracker, byId.get(id), sampleTime, state.elapsed);
    }
    if (player?.row.finished) state.phase = 'finished';
    return refresh();
  }

  reset();
  return { state, start, update, reset, resync,
    get phase() { return state.phase; }, get elapsed() { return state.elapsed; },
    get countdown() { return state.countdown; }, get standings() { return state.standings; },
    get length() { return state.length; }, get laps() { return state.laps; } };
}

/** Null, negative, or nonfinite values display as an unset lap time. */
export function formatLapTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '--:--.---';
  const milliseconds = Math.round(seconds * 1000);
  return `${Math.floor(milliseconds / 60000)}:${String(Math.floor(milliseconds / 1000) % 60).padStart(2, '0')}.${String(milliseconds % 1000).padStart(3, '0')}`;
}
