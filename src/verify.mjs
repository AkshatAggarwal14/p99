// Import the same classic scripts loaded by the browser. Client-supplied
// measurements, level parameters, simulator state and scores are never used.
import '../public/engine.js';
import '../public/levels.js';
import '../public/rules.js';

const {P99Engine: engine, P99Levels: levels, P99Rules: rules} = globalThis;
const tier = {gateway:0, lb:1, app:2, cache:3, queue:3, db:4, replica:4};

function check(ok, message) {
  if (!ok) throw new Error(message);
}

function challenge(key, today) {
  if (typeof key === 'string' && /^campaign-([1-9]|1[0-5])$/.test(key)) {
    return levels[Number(key.slice(9)) - 1];
  }
  if (typeof today === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(today) &&
      key === 'daily-' + today) {
    const date = Date.parse(today);
    if (date >= 0 && Number.isFinite(date) && new Date(date).toISOString().slice(0, 10) === today) {
      return rules.daily(levels, today);
    }
  }
  throw new Error('Select a campaign mission or today’s daily challenge.');
}

function record(value) {
  return value !== null && typeof value === 'object' &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

function network(input, budget) {
  // Four tiers of five plus a single gateway. Even a fully connected legal
  // topology has at most 10 + 25 + 50 + 25 distinct directed edges.
  check(record(input) && Array.isArray(input.nodes) && input.nodes.length > 0 &&
    input.nodes.length <= 21 && Array.isArray(input.edges) && input.edges.length <= 110,
    'Invalid network size.');

  const net = {nodes:[], edges:[]};
  const ids = new Set();
  const counts = [0, 0, 0, 0, 0];
  for (const item of input.nodes) {
    check(record(item), 'Invalid component.');
    const {id, type, x, y} = item;
    check(typeof type === 'string' && Object.hasOwn(tier, type) &&
      typeof id === 'string' && id.startsWith(type + '-') &&
      /^[a-z]+-[1-9]\d{0,8}$/.test(id) && !ids.has(id), 'Invalid component ID.');
    check(Number.isFinite(x) && x >= 0 && x <= 1000 &&
      Number.isFinite(y) && y >= 0 && y <= 480, 'Invalid component coordinates.');
    check(++counts[tier[type]] <= 5, 'A tier cannot exceed five components.');
    ids.add(id);
    net.nodes.push({id, type, x, y});
  }
  check(counts[0] === 1 && ids.has('gateway-1'), 'The original gateway is required.');
  check(engine.cost(net) <= budget, 'The network is over budget.');
  for (const item of input.edges) {
    check(record(item), 'Invalid route.');
    const {from, to} = item;
    check(ids.has(from) && ids.has(to) && engine.canLink(net, from, to), 'Invalid or duplicate route.');
    net.edges.push({from, to});
  }
  return net;
}

// A frame at t describes the topology AFTER second t has completed. It is
// charged and applied starting at t + 1, just like game.js's watchBest().
export function verifyRun(key, frames, today) {
  const level = challenge(key, today);
  const {duration, budget, goal} = level;
  check(Array.isArray(frames) && frames.length > 0 && frames.length <= duration,
    'Supply a replay starting at second zero.');

  const clean = [];
  let previous = -1;
  for (const frame of frames) {
    check(Array.isArray(frame) && frame.length === 2, 'Invalid replay frame.');
    const [t, input] = frame;
    check(Number.isInteger(t) && t > previous && t < duration &&
      (previous !== -1 || t === 0), 'Invalid replay timeline.');
    clean.push([t, network(input, budget)]);
    previous = t;
  }

  let net = clean[0][1];
  const sim = engine.create(level, net);
  let peakCost = engine.cost(net), next = 1;
  while (sim.t < duration) {
    engine.step(sim, level, net);
    if (next < clean.length && clean[next][0] === sim.t) {
      net = clean[next++][1];
      // Use committed, unrounded queue state, never the visual preview after
      // an edit. Tolerate only floating point residue when a queue drains.
      for (const [id, pending] of Object.entries(sim.backlog)) {
        check(pending <= 1e-7 || net.nodes.some(n => n.id === id && n.type === 'queue'),
          'Drain queued writes before removing a queue.');
      }
      peakCost = Math.max(peakCost, engine.cost(net));
    }
  }
  return {
    score:rules.score(sim, level, peakCost), good:sim.good, duration,
    win:sim.good >= goal, peakCost, worst:sim.worst, failed:sim.failed, frames:clean
  };
}
