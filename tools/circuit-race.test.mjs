import test from 'node:test';
import assert from 'node:assert/strict';
import { createRaceSession, raceControl, formatLapTime,findClearRacePose } from '../src/world/circuit/raceLogic.js';

const LENGTH = 400;
const contestants = [{ id: 'player', name: 'Player' }, { id: 'rival', name: 'Rival' }];
const near = (actual, expected, tolerance = 1e-7) => assert.ok(Math.abs(actual - expected) < tolerance,
  `expected ${actual} to be within ${tolerance} of ${expected}`);
const row = (session, id = 'player') => session.standings.find(entry => entry.id === id);
const sample = (s, id = 'player', speed = 25) => ({ id, s, speed });
const wrap = (s, length = LENGTH) => ((s % length) + length) % length;

function racing(options = {}) {
  const session = createRaceSession({ length: LENGTH, contestants, ...options });
  session.update(0, contestants.map(({ id }) => sample(LENGTH - 25, id, 0)));
  session.start();
  session.update(3, contestants.map(({ id }) => sample(LENGTH - 25, id, 0)));
  return session;
}

function drive(session, from, to, { id = 'player', speed = 25, step = 25 } = {}) {
  const direction = Math.sign(to - from);
  for (let s = from; Math.abs(to - s) > 1e-7;) {
    const delta = direction * Math.min(step, Math.abs(to - s));
    s += delta;
    session.update(Math.abs(delta) / speed, [sample(wrap(s, session.length), id, speed)]);
  }
}

test('grid, idempotent start, exact three-second countdown, and reset keep stable state', () => {
  const session = createRaceSession({ length: LENGTH, contestants });
  const state = session.state, standings = session.standings;
  assert.equal(session.phase, 'grid');
  assert.equal(session.countdown, 3);
  assert.equal(row(session).lap, 0);
  assert.equal(row(session).progress, -25);
  session.update(5, [sample(390)]);
  assert.equal(session.elapsed, 0);
  session.start();
  session.update(1, [sample(390)]);
  session.start();
  assert.equal(session.countdown, 2);
  session.update(1.5, [sample(390)]);
  assert.equal(session.phase, 'countdown');
  session.update(0.5, [sample(390)]);
  assert.equal(session.phase, 'racing');
  assert.equal(session.elapsed, 0);
  session.update(1, [sample(15)]);
  assert.equal(row(session).lap, 1);
  session.reset();
  assert.equal(session.state, state);
  assert.equal(session.standings, standings);
  assert.equal(session.phase, 'grid');
  assert.equal(session.countdown, 3);
  assert.equal(session.elapsed, 0);
  assert.equal(row(session).lap, 0);
  assert.equal(row(session).completedLaps, 0);
  assert.equal(row(session).bestLap, null);
});

test('countdown overshoot credits only time and movement after green', () => {
  const session = createRaceSession({ length: LENGTH, contestants });
  session.update(0, [sample(375, 'player', 10)]);
  session.start();
  // Cross at t=2.5, before green at t=3, inside this update.
  session.update(4, [sample(15, 'player', 10)]);
  assert.equal(session.phase, 'racing');
  near(session.elapsed, 1);
  assert.equal(row(session).lap, 0);
  assert.equal(row(session).bestLap, null);

  const later = createRaceSession({ length: LENGTH, contestants });
  later.update(0, [sample(365, 'player', 10)]);
  later.start();
  later.update(4, [sample(5, 'player', 10)]); // Cross at 3.5, after green.
  assert.equal(row(later).lap, 1);
  near(row(later).currentLapTime, 0.5);
  near(row(later).progress, 5);
});

test('first forward crossing starts lap 1; three full forward laps finish the player', () => {
  const session = racing();
  drive(session, 375, 400);
  assert.equal(row(session).lap, 1);
  assert.equal(row(session).completedLaps, 0);
  assert.equal(row(session).bestLap, null);
  near(row(session).currentLapTime, 0);
  drive(session, 400, 800);
  assert.equal(row(session).lap, 2);
  assert.equal(row(session).completedLaps, 1);
  near(row(session).bestLap, 16);
  assert.equal(session.phase, 'racing');
  drive(session, 800, 1200, { speed: 40 });
  assert.equal(row(session).lap, 3);
  near(row(session).bestLap, 10);
  drive(session, 1200, 1600);
  assert.equal(session.phase, 'finished');
  assert.equal(row(session).finished, true);
  assert.equal(row(session).lap, 3);
  assert.equal(row(session).completedLaps, 3);
  near(row(session).currentLapTime, 16);
  near(row(session).totalTime, 43);
  assert.equal(row(session).progress, 1200);
  const frozen = structuredClone(session.state);
  session.update(100, [sample(200)]);
  session.start();
  assert.deepEqual(session.state, frozen);
});

test('line times interpolate between samples, including the final race cutoff', () => {
  const session = racing({ laps: 1 });
  session.update(2, [sample(25), sample(25, 'rival')]);
  assert.equal(row(session).lap, 1);
  near(row(session).currentLapTime, 1);
  drive(session, 425, 775);
  // Rival is missing for a long interval, then reacquires rather than guessing a lap.
  session.update(2, [sample(25), sample(390, 'rival')]);
  assert.equal(session.phase, 'finished');
  near(session.elapsed, 17);
  near(row(session).totalTime, 17);
  near(row(session).bestLap, 16);
  near(row(session, 'rival').totalTime, 17);
});

test('ordered sectors reject a teleport even if the finish line is crossed afterwards', () => {
  const session = racing();
  drive(session, 375, 500); // Start and sector 1.
  session.update(0.1, [sample(325, 'player', 25)]); // Skip sector 2 at impossible speed.
  drive(session, 725, 800);
  assert.equal(row(session).completedLaps, 0);
  assert.equal(row(session).lap, 1);
  assert.equal(row(session).bestLap, null);
  // The following clean lap is recoverable, with a fresh timer.
  drive(session, 800, 1200);
  assert.equal(row(session).completedLaps, 1);
  near(row(session).bestLap, 16);
});

test('even a long update cannot skip several sectors or infer whole missing laps', () => {
  const session = racing();
  drive(session, 375, 400);
  session.update(20, [sample(190, 'player', 25)]);
  drive(session, 590, 800);
  assert.equal(row(session).completedLaps, 0);
  const progress = row(session).progress;
  session.update(100, [sample(1200, 'player', 25)]); // Same wrapped point, not three laps.
  assert.equal(row(session).completedLaps, 0);
  assert.equal(row(session).progress, progress);
});

test('wrong-way circuits, reverse line crossings, and line bouncing earn no laps', () => {
  const session = racing();
  drive(session, 375, -425);
  assert.equal(row(session).lap, 0);
  assert.equal(row(session).completedLaps, 0);
  drive(session, 375, 410);
  assert.equal(row(session).lap, 1);
  for (let i = 0; i < 5; i++) {
    drive(session, 410, 390);
    drive(session, 390, 410);
  }
  assert.equal(row(session).completedLaps, 0);
  assert.equal(row(session).bestLap, null);
  drive(session, 410, 10);
  assert.equal(row(session).completedLaps, 0);
});

test('visiting sectors then reversing to the line cannot complete a shortened lap', () => {
  const session = racing();
  drive(session, 375, 725);
  drive(session, 725, 410);
  drive(session, 410, 390);
  drive(session, 390, 425);
  assert.equal(row(session).completedLaps, 0);
  assert.equal(row(session).bestLap, null);
});

test('ranking uses verified race distance, stable ties, and finish order', () => {
  const session = racing({ laps: 1 });
  session.update(1, [sample(0), sample(0, 'rival')]);
  assert.deepEqual(session.standings.map(entry => entry.id), ['player', 'rival']);
  session.update(1, [sample(20), sample(30, 'rival', 30)]);
  assert.equal(session.standings[0].id, 'rival');
  assert.equal(row(session, 'rival').rank, 1);
  session.update(1, [sample(10), sample(40, 'rival', 10)]); // Backtracking reduces progress.
  near(row(session).progress, 10);
  drive(session, 440, 800, { id: 'rival' });
  assert.equal(row(session, 'rival').finished, true);
  assert.equal(session.phase, 'racing');
  const rivalFinish = row(session, 'rival').totalTime;
  drive(session, 410, 800);
  assert.equal(session.phase, 'finished');
  assert.equal(session.standings[0].id, 'rival');
  assert.equal(row(session).rank, 2);
  near(row(session, 'rival').totalTime, rivalFinish);
  assert.ok(row(session).totalTime > rivalFinish);
});

test('same-update finishes are ranked by crossing time, independent of contestant/sample order', () => {
  const session = racing({ laps: 1, contestants: [...contestants].reverse() });
  session.update(1, [sample(0), sample(0, 'rival')]);
  for (let s = 25; s <= 375; s += 25) {
    session.update(1, [sample(s), sample(wrap(s + 10), 'rival')]);
  }
  session.update(2, [sample(25), sample(35, 'rival')]);
  assert.equal(session.phase, 'finished');
  near(row(session).totalTime, 17);
  near(row(session, 'rival').totalTime, 16.6);
  assert.equal(row(session, 'rival').rank, 1);
  assert.equal(row(session).rank, 2);
});

test('a rival crossing after the player in a coarse update stays unfinished at the cutoff', () => {
  const session = racing({ laps: 1 });
  session.update(1, [sample(0), sample(0, 'rival')]);
  for (let s = 25; s <= 375; s += 25) session.update(1, [sample(s), sample(s - 10, 'rival')]);
  session.update(2, [sample(25), sample(15, 'rival')]);
  assert.equal(row(session).finished, true);
  assert.equal(row(session, 'rival').finished, false);
  near(row(session, 'rival').progress, 390);
  near(row(session, 'rival').totalTime, 17);
});

test('missing, unknown, duplicate and invalid samples cannot manufacture laps', () => {
  const session = racing();
  session.update(1, [sample(0), sample(200, 'unknown'), { id: 'rival', s: NaN }]);
  session.update(2, []);
  near(row(session).currentLapTime, 2);
  assert.equal(row(session, 'rival').lap, 0);
  session.update(1, [sample(25), sample(50)]); // A sample is consumed once per id.
  near(row(session).progress, 50);
  assert.equal(session.standings.length, 2);
  assert.throws(() => session.update(-1), RangeError);
  assert.throws(() => session.update(NaN), RangeError);
  assert.throws(() => createRaceSession({ length: 0 }), RangeError);
  assert.throws(() => createRaceSession({ length: LENGTH, laps: 1.5 }), RangeError);
  assert.throws(() => createRaceSession({ length: LENGTH, contestants: [contestants[0], contestants[0]] }), TypeError);
});

test('explicit respawn resync preserves completed laps and best time without awarding progress', () => {
  const session = racing();
  drive(session, 375, 825);
  assert.equal(row(session).completedLaps, 1);
  near(row(session).progress, 425);
  const best = row(session).bestLap;
  assert.equal(session.resync('player', 390), session.state);
  near(row(session).progress, 400);
  session.update(1, [sample(15)]);
  assert.equal(row(session).completedLaps, 1, 'respawn beside the line cannot complete a lap');
  near(row(session).bestLap, best);
  drive(session, 415, 800);
  assert.equal(row(session).completedLaps, 2, 'a subsequent clean lap still counts');
  session.resync('unknown', 0);
  session.resync('player', NaN);
  assert.equal(row(session).completedLaps, 2);
  session.reset(); session.start(); session.update(3);
  const progress = row(session).progress;
  session.resync('player', 395);
  assert.ok(row(session).progress <= progress);
  session.update(1, [sample(20)]);
  assert.equal(row(session).completedLaps, 0);
  assert.equal(row(session).lap, 1);
});

test('lap formatting pads milliseconds and handles minute carry and unset times', () => {
  assert.equal(formatLapTime(83.456), '1:23.456');
  assert.equal(formatLapTime(0), '0:00.000');
  assert.equal(formatLapTime(9.002), '0:09.002');
  assert.equal(formatLapTime(59.9996), '1:00.000');
  assert.equal(formatLapTime(6000), '100:00.000');
  for (const value of [null, undefined, NaN, Infinity, -1]) assert.equal(formatLapTime(value), '--:--.---');
});

function straightTrack({ yaw = 0, curvature = () => 0, offsetSign = 1 } = {}) {
  return { length: 2600, width: 14.5, frame(s, offset = 0) {
    return { x: Math.sin(yaw) * s + Math.cos(yaw) * offset * offsetSign, y: 0,
      z: Math.cos(yaw) * s - Math.sin(yaw) * offset * offsetSign,
      dx: Math.sin(yaw), dz: Math.cos(yaw), yaw, curvature: curvature(s) };
  } };
}

function circleTrack(radius = 60, turn = 1) {
  const length = Math.PI * 2 * radius;
  return { length, width: 14.5, frame(s, offset = 0) {
    const angle = s / radius;
    return { x: turn * radius * (1 - Math.cos(angle)) + offset * Math.cos(angle), y: 0,
      z: radius * Math.sin(angle) - turn * offset * Math.sin(angle),
      dx: turn * Math.sin(angle), dz: Math.cos(angle), yaw: turn * angle, curvature: turn / radius };
  } };
}

function control(track = straightTrack(), options = {}) {
  const s = options.s ?? 100;
  return raceControl({ position: track.frame(s), yaw: track.frame(s).yaw, speed: 20, s, track, ...options });
}

function assertInputs(inputs) {
  for (const name of ['throttle', 'brake', 'steer', 'targetSpeed']) assert.ok(Number.isFinite(inputs[name]), name);
  assert.ok(inputs.throttle >= 0 && inputs.throttle <= 1);
  assert.ok(inputs.brake >= 0 && inputs.brake <= 1);
  assert.ok(Math.abs(inputs.steer) <= 1);
  assert.equal(inputs.handbrake, 0);
  assert.ok(inputs.targetSpeed >= 0 && inputs.targetSpeed <= 43);
  assert.ok(!(inputs.throttle > 0 && inputs.brake > 0), 'pedals must not fight each other');
}

test('AI accelerates on straights, respects skill and brakes above the speed target', () => {
  const fast = control(), slow = control(straightTrack(), { skill: 0.7 });
  near(fast.steer, 0);
  near(fast.targetSpeed, 43);
  assert.ok(fast.throttle > 0);
  assert.equal(fast.brake, 0);
  assert.ok(slow.targetSpeed < fast.targetSpeed);
  assert.ok(slow.targetSpeed >= 14);
  const overspeed = control(straightTrack(), { speed: 50 });
  assert.equal(overspeed.throttle, 0);
  assert.ok(overspeed.brake > 0);
  for (const input of [fast, slow, overspeed]) assertInputs(input);
});

test('pure pursuit uses +z forward, correct yaw rotations and speed-dependent steering lock', () => {
  for (const yaw of [0, Math.PI / 2, Math.PI - 0.01, -Math.PI / 2]) {
    const track = straightTrack({ yaw });
    const input = control(track, { yaw, lane: 3, speed: 20 });
    const lookahead = 7 + 20 * 0.62;
    const angle = Math.atan2(2 * 2.65 * 3, lookahead ** 2 + 9);
    near(input.steer, angle / (0.48 / (1 + 20 / 14)));
    assert.ok(input.steer > 0);
    assertInputs(input);
  }
  assert.ok(control(straightTrack(), { lane: -3 }).steer < 0);
  assert.ok(control(straightTrack(), { position: { x: 4, y: 0, z: 100 } }).steer < 0);
  const mirrored = straightTrack({ offsetSign: -1 });
  assert.ok(control(mirrored, { lane: 3 }).steer < 0);
});

test('AI steers both bend directions and anticipates curvature beyond its pursuit point', () => {
  assert.ok(control(circleTrack(60, 1)).steer > 0);
  assert.ok(control(circleTrack(60, -1)).steer < 0);
  const upcoming = straightTrack({ curvature: s => s >= 145 && s < 210 ? 1 / 28 : 0 });
  const input = control(upcoming, { speed: 40 });
  assert.ok(input.targetSpeed < 35, 'brake for a bend 45 m ahead');
  assert.ok(input.brake > 0);
  assert.equal(input.throttle, 0);
  const tight = control(straightTrack({ curvature: () => 1 }), { speed: 30 });
  near(tight.targetSpeed, 14);
  assertInputs(input);
  assertInputs(tight);
});

test('pursuit remains finite across the start line and angles near ±pi', () => {
  const track = circleTrack();
  for (const s of [0, track.length - 0.1, track.length + 0.1, -0.1]) {
    const result = control(track, { s, yaw: track.frame(s).yaw + Math.PI * 2 });
    assert.ok(result.steer > 0);
    assertInputs(result);
  }
});

test('AI avoids and brakes for a stopped rival and does not reverse when stopped', () => {
  const rivals = [{ s: 112, speed: 0, lateral: 0 }];
  const input = control(straightTrack(), { rivals });
  assert.ok(Math.abs(input.steer) > 0.05);
  assert.ok(input.targetSpeed < 14);
  assert.ok(input.brake > 0);
  assert.equal(input.throttle, 0);
  for (const speed of [0, 0.5, 1]) {
    const stopped = control(straightTrack(), { speed, rivals: [{ s: 105, speed: 0, lateral: 0 }] });
    assert.equal(stopped.brake, 0, 'brake would engage reverse at this speed');
    assert.equal(stopped.throttle, 0);
    assertInputs(stopped);
  }
  assertInputs(input);
});

test('AI leaves room for cars alongside and ignores separated/behind rivals', () => {
  const track = straightTrack();
  const blockedRight = control(track, { rivals: [
    { s: 120, speed: 5, lateral: 0 }, { s: 100, speed: 20, lateral: 3.5 },
  ] });
  assert.ok(blockedRight.steer < 0, 'pass on the free side');
  const clear = control(track);
  for (const rival of [
    { s: 80, speed: 0, lateral: 0 },
    { s: 120, speed: 20, lateral: 5 },
    { s: 110, speed: 0, position: { x: 0, y: 10, z: 110 } },
  ]) {
    const input = control(track, { rivals: [rival] });
    near(input.targetSpeed, clear.targetSpeed);
    near(input.steer, clear.steer);
  }
  const fromPosition = control(track, { rivals: [{ s: 112, speed: 0, position: { x: 0, y: 0, z: 112 } }] });
  assert.ok(fromPosition.brake > 0);
});

test('AI recognises a rival just across the line and keeps passing targets inside the track', () => {
  const track = circleTrack(100);
  const s = track.length - 12;
  const result = control(track, { s, position: track.frame(s, 5.5), speed: 30, lane: 5.5,
    rivals: [{ s: 4, speed: 0, lateral: 5.5 }] });
  assert.ok(result.brake > 0);
  assert.ok(result.targetSpeed < 14);
  const offsets = [];
  const originalFrame = track.frame;
  track.frame = (distance, offset = 0) => { offsets.push(offset); return originalFrame(distance, offset); };
  control(track, { s, lane: 100, rivals: [{ s: 4, speed: 0, lateral: 5 }] });
  assert.ok(offsets.every(offset => Math.abs(offset) <= track.width / 2 - 1.5));
  assertInputs(result);
});

test('AI keeps driving beside a parallel car instead of braking as though it is a stopped leader',()=>{
  const result=control(straightTrack(),{speed:25,rivals:[{s:100,speed:25,lateral:2.6,yaw:0}]});
  assert(result.targetSpeed>=25,`unnecessary side-by-side braking: ${result.targetSpeed}`);assert.equal(result.brake,0);assert(result.steer<=0);
});

test('AI anticipates a car cutting into its lane before its current position overlaps',()=>{
  const result=control(straightTrack(),{speed:30,rivals:[{s:108,speed:20,lateral:4,yaw:-.32,velocity:{x:-6.3,y:0,z:19}}]});
  assert(result.brake>.5,'brake for the projected crossing path');assert.equal(result.throttle,0);
});

test('AI commits to an overtaking side despite small alternating leader movements',()=>{
  const state={},steering=[];
  for(let i=0;i<60;i++)steering.push(control(straightTrack(),{state,dt:1/60,speed:25,rivals:[{s:120,speed:8,lateral:i%2?.04:-.04}]}).steer);
  const side=Math.sign(steering[0]);assert(side!==0);assert(steering.every(v=>Math.sign(v)===side),'passing side oscillated');
});

test('an occupied passing corridor cancels the commitment and triggers braking',()=>{
  const state={targetLane:3.6,passLane:3.6,hold:1};
  const result=control(straightTrack(),{state,position:{x:3,y:0,z:100},speed:25,rivals:[{s:102,speed:5,lateral:3.6,yaw:0}]});
  assert(result.targetLane<3.6);assert(result.brake>.5);assert.equal(result.throttle,0);
});

test('recovery leaves space around occupied cars and searches behind the incident',()=>{
  const track=straightTrack(),others=[-4.5,0,4.5].map(lateral=>({position:track.frame(100,lateral),yaw:0}));
  const pose=findClearRacePose({track,s:100,preferredLane:0,others});assert(pose);assert(pose.s<95);assert(Math.abs(pose.offset)<track.width/2-1);
  for(const other of others)assert(Math.hypot(pose.x-other.position.x,pose.z-other.position.z)>6);
});

test('recovery waits when the whole nearby track is occupied',()=>{
  const track=straightTrack(),others=[];for(let s=0;s<=100;s+=3)for(let lateral=-6;lateral<=6;lateral+=2)others.push({position:track.frame(s,lateral),yaw:0});
  assert.equal(findClearRacePose({track,s:100,preferredLane:0,others}),null);
});

test('closed-loop bicycle motion follows both bends using physical steering limits', () => {
  for (const turn of [-1, 1]) {
    const track = circleTrack(70, turn);
    let s = 0, x = 0, z = 0, yaw = 0, speed = 0, maxError = 0, distance = 0;
    const dt = 1 / 60;
    for (let i = 0; i < 60 * 40; i++) {
      const angle = Math.atan2(z, 70 - turn * x);
      const nextS = wrap(angle * 70, track.length);
      distance += wrap(nextS - s + track.length / 2, track.length) - track.length / 2;
      s = nextS;
      const input = raceControl({ position: { x, y: 0, z }, yaw, speed, s, track });
      assertInputs(input);
      speed = Math.max(0, speed + (input.throttle * 7 - input.brake * 10 - 0.08 * speed) * dt);
      const steering = input.steer * 0.48 / (1 + speed / 14);
      yaw += speed / 2.65 * Math.tan(steering) * dt;
      x += Math.sin(yaw) * speed * dt;
      z += Math.cos(yaw) * speed * dt;
      maxError = Math.max(maxError, Math.abs(Math.hypot(x - turn * 70, z) - 70));
    }
    assert.ok(distance > track.length, 'car must complete a forward circuit');
    assert.ok(maxError < 1.5, `maximum lateral error ${maxError}`);
    assert.ok(speed > 14 && speed < 27);
  }
});
