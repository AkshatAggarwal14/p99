// P99 • Deterministic aggregate flow simulator. One tick is one simulated second.
// State is plain data. A saved tick and the same graph always have the same future.
(function (root) {
  'use strict';

  const catalog = {
    gateway: {name:'Gateway', capacity:100000, cost:0, description:'Entry point for incoming traffic. Direct routes split evenly, even when an app fails.'},
    lb: {name:'Load balancer', capacity:6500, cost:50, description:'Splits traffic across healthy app servers and skips failed ones.'},
    app: {name:'App server', capacity:1250, cost:80, description:'Runs application logic. Add parallel servers to share the load.'},
    cache: {name:'Cache', capacity:3000, cost:65, description:'Serves up to 85% of reads after five seconds of warmup. Misses go to storage.'},
    db: {name:'Database', capacity:1000, cost:180, description:'Stores writes and serves reads. Parallel databases share requests.'},
    replica: {name:'Read replica', capacity:1150, cost:90, description:'Offloads reads from the primary. Excess reads fall back to the database.'},
    queue: {name:'Queue', capacity:1800, cost:75, description:'Buffers up to 27,000 writes. Connect a database to drain it as capacity frees up.'}
  };
  const routes = {
    gateway:['lb','app'], lb:['app'], app:['cache','queue','replica','db'],
    cache:['db','replica'], queue:['db'], db:[], replica:[]
  };
  // Base service time in ms and pressure coefficient for the queueing delay.
  const timing = {gateway:[12,1],lb:[4,3],app:[21,8],cache:[3,2],db:[26,14],replica:[17,6],queue:[5,3]};
  const clamp = (x, min, max) => Math.max(min, Math.min(max, x));
  const sum = packets => packets.reduce((total,p) => total + p.n, 0);
  const levelsOf = (level, t) => (level.events || []).filter(event =>
    t >= event.at && t < (event.end ?? event.at + 1));

  function cost(net) {
    return net.nodes.reduce((n,node) => n + (catalog[node.type]?.cost || 0), 0);
  }

  function canLink(net, fromId, toId) {
    const a = net.nodes.find(n => n.id === fromId);
    const b = net.nodes.find(n => n.id === toId);
    return !!(a && b && a !== b && routes[a.type]?.includes(b.type) &&
      !net.edges.some(e => e.from === fromId && e.to === toId));
  }

  function traffic(level, sec) {
    const points = level.traffic;
    if (!points?.length) return 0;
    let rate = points[0][1];
    for (let i = 1; i < points.length; i++) {
      const [b, end] = points[i];
      if (sec < b) {
        const [a, start] = points[i-1];
        rate = start + (end - start) * clamp((sec - a) / (b - a), 0, 1);
        break;
      }
      rate = end;
    }
    return Math.max(0, Math.round(rate));
  }

  // A packet represents a cohort of requests that took the same path. Fractional
  // counts keep splits fair. Round only when exposing whole requests to the UI.
  function simulate(state, level, net, commit) {
    const t = state.t + (commit ? 1 : 0);
    const rps = traffic(level, t);
    const events = levelsOf(level, t);
    const stats = Object.create(null), flows = Object.create(null);
    const nodes = new Map(), outgoing = new Map(), inbox = new Map();
    const tiers = Object.fromEntries(Object.keys(catalog).map(type => [type, []]));
    const warm = Object.create(null), backlog = Object.create(null);
    const outcomes = [];
    let writes = clamp(level.writes ?? 0.2, 0, 1);
    let retryRate = 0.20;
    // Keep just the inputs of the current tick for idempotent paused previews.
    // Reconnecting a wire cannot advance the timer, age a cache or drain writes.
    const input = !commit && state.input ? state.input :
      {warm:state.warm, backlog:state.backlog, retries:state.nextRetries};
    const retries = rps ? Math.min(input.retries || 0, rps) : 0;
    const demand = rps + retries;

    for (const node of net.nodes) {
      if (!tiers[node.type] || nodes.has(node.id)) continue;
      nodes.set(node.id, node);
      tiers[node.type].push(node);
      outgoing.set(node.id, []);
      inbox.set(node.id, []);
      stats[node.id] = {rps:0, down:false, util:0, queue:0, dropped:0, hits:0, capacity:catalog[node.type].capacity};
    }
    for (const edge of net.edges) {
      const a = nodes.get(edge.from), b = nodes.get(edge.to);
      if (a && b && routes[a.type].includes(b.type) && !outgoing.get(a.id).includes(b)) {
        outgoing.get(a.id).push(b);
        flows[a.id + '>' + b.id] = 0;
      }
    }
    for (const event of events) {
      const matches = tiers[event.target] || [nodes.get(event.target)].filter(Boolean);
      if (event.type === 'outage') {
        const node = matches[event.index ?? 0];
        if (node) stats[node.id].down = true;
      } else if (event.type === 'degrade') {
        for (const node of matches) stats[node.id].capacity *= clamp(event.factor ?? 0.5, 0, 1);
      } else if (event.type === 'flush') {
        for (const node of tiers.cache) stats[node.id].down = true;
      } else if (event.type === 'writes') {
        writes = clamp(event.value ?? 0.9, 0, 1);
      } else if (event.type === 'retry') {
        retryRate = clamp(event.value ?? 0.85, 0, 1);
      }
    }
    for (const node of nodes.values()) {
      const s = stats[node.id];
      s.capacity = s.down ? 0 : Math.round(s.capacity);
      if (s.capacity === 0) s.down = true;
    }

    function links(node, type) {
      return outgoing.get(node.id).filter(n => n.type === type && !stats[n.id].down);
    }
    function emit(from, to, n) {
      flows[from.id + '>' + to.id] += n;
    }
    function send(from, targets, p) {
      if (p.n <= 0) return;
      if (targets.length === 0) {
        stats[from.id].dropped += p.n;
        return;
      }
      const n = p.n / targets.length;
      for (const target of targets) {
        emit(from, target, n);
        inbox.get(target.id).push({...p, n});
      }
    }
    function succeed(p) {
      if (p.n > 0) outcomes.push(p);
    }
    // Finite capacity and a convex latency curve give advance warning before
    // overload. A saturated resource sheds excess traffic after its deadline.
    function process(node, onPass, onOverflow) {
      const s = stats[node.id], packets = inbox.get(node.id);
      const offered = sum(packets);
      s.rps = offered;
      if (!offered) return;
      const accepted = Math.min(s.capacity, offered);
      const ratio = accepted / offered;
      const u = s.util = s.capacity ? accepted / s.capacity : 0;
      const [base, slope] = timing[node.type];
      const delay = base + slope * u ** 3 / (1.06 - u);
      for (const p of packets) {
        if (ratio > 0) onPass({...p, n:p.n * ratio, ms:p.ms + delay});
        if (ratio < 1) {
          const excess = p.n * (1 - ratio);
          if (onOverflow) onOverflow({...p, n:excess});
          else s.dropped += excess;
        }
      }
    }
    const entry = tiers.gateway;
    for (const node of entry) {
      inbox.get(node.id).push({n:demand / entry.length, ms:0});
      // Only a load balancer checks app health. A static route can still hit a failed app.
      const targets = outgoing.get(node.id).filter(n => n.type === 'app' || !stats[n.id].down);
      process(node, p => send(node, targets, p));
    }
    for (const node of tiers.lb) {
      process(node, p => send(node, links(node, 'app'), p));
    }

    // Storage may be connected inline after a cache or directly to the app.
    // In a side-cache configuration misses return through the app's DB links.
    function storage(app, cache, p) {
      const dbSource = cache && links(cache,'db').length ? cache : app;
      const readSource = cache && links(cache,'replica').length ? cache : app;
      const replicas = links(readSource, 'replica');
      if (!p.write && replicas.length) {
        send(readSource, replicas, {...p, dbSource});
      } else {
        send(dbSource, links(dbSource, 'db'), p);
      }
    }
    for (const node of tiers.app) {
      const caches = links(node,'cache'), queues = links(node,'queue');
      process(node, p => {
        const read = {...p, n:p.n * (1 - writes), app:node, write:false};
        if (caches.length) send(node, caches, read);
        else storage(node, null, read);

        const write = {...p, n:p.n * writes, app:node, write:true};
        if (queues.length) send(node, queues, write);
        else if (links(node, 'db').length) storage(node, null, write);
        else send(node, caches.filter(cache => links(cache,'db').length), write);
      });
    }

    for (const node of tiers.cache) {
      const s = stats[node.id];
      const wantsRead = inbox.get(node.id).some(p => !p.write);
      const heat = warm[node.id] = s.down ? 0 : clamp((input.warm[node.id] || 0) + (wantsRead && t > 0 ? 0.2 : 0), 0, 1);
      process(node, p => {
        const hasStorage = [node,p.app].some(source => outgoing.get(source.id).some(n => n.type === 'replica' || n.type === 'db'));
        const hits = p.write || !hasStorage ? 0 : p.n * heat * 0.85;
        s.hits += hits;
        succeed({...p, n:hits});
        storage(p.app, node, {...p, n:p.n - hits});
      });
    }
    for (const node of tiers.replica) {
      process(node, succeed, p => send(p.dbSource, links(p.dbSource,'db'), p));
    }

    // Queue ACKs are durable. Drain them separately, using idle DB capacity
    // after synchronous traffic. A disconnected queue cannot accept writes.
    const pending = new Map(tiers.db.map(node => [node.id, []]));
    for (const node of tiers.queue) {
      const s = stats[node.id];
      const limit = catalog.queue.capacity * 15;
      const old = input.backlog[node.id] || 0;
      const hasSink = outgoing.get(node.id).some(n => n.type === 'db');
      const offered = sum(inbox.get(node.id));
      const space = hasSink && offered ? clamp((limit - old) / Math.min(s.capacity || 1, offered), 0, 1) : 0;
      let stored = old;
      process(node, p => {
        stored += p.n * space;
        succeed({...p, n:p.n * space});
        s.dropped += p.n * (1 - space);
      });
      backlog[node.id] = stored;
      const targets = links(node,'db');
      if (!s.down && stored > 0) {
        for (const db of targets) {
          pending.get(db.id).push({source:node, n:Math.min(stored, s.capacity) / targets.length});
        }
      }
    }
    for (const node of tiers.db) {
      process(node, succeed);
      const packets = pending.get(node.id);
      if (!packets.length) continue;
      const s = stats[node.id];
      const spare = Math.max(0, s.capacity * 0.92 - s.rps);
      const ratio = Math.min(1, spare / sum(packets));
      for (const p of packets) {
        const n = p.n * ratio;
        emit(p.source, node, n);
        backlog[p.source.id] = Math.max(0, backlog[p.source.id] - n);
        s.rps += n;
      }
      s.util = s.capacity ? clamp(s.rps / s.capacity, 0, 1) : 0;
    }
    for (const node of tiers.queue) stats[node.id].queue = Math.round(backlog[node.id]);

    // p99 is the 99th percentile of the successful cohorts, weighted by volume.
    // Failed requests have a separate SLO. Retries compete for next tick's slots
    // but are not double-counted as fresh user requests in run totals.
    const handled = Math.min(demand, sum(outcomes));
    const lost = Math.max(0, demand - handled);
    const failures = demand ? Math.round(rps * lost / demand) : 0;
    const errors = rps ? failures * 100 / rps : 0;
    let p99 = demand ? 1000 : 0, count = 0;
    for (const p of outcomes.sort((a,b) => a.ms - b.ms)) {
      count += p.n;
      if (count >= 0.99 * handled) { p99 = Math.round(p.ms); break; }
    }
    for (const s of Object.values(stats)) {
      for (const key of ['rps','dropped','hits']) s[key] = Math.round(s[key]);
    }
    for (const key of Object.keys(flows)) flows[key] = Math.round(flows[key]);
    Object.assign(state, {t, rps, p99, errors, stats, flows, retries, writes});
    if (commit) {
      state.input = input;
      state.total += rps;
      state.failed += failures;
      state.good += Number(errors <= level.errors && p99 <= level.latency);
      state.worst = Math.max(state.worst, p99);
      state.nextRetries = Math.round(lost * retryRate);
      state.backlog = backlog;
      state.warm = warm;
    }
    return state;
  }

  function preview(state, level, net = level.start) {
    return simulate(state, level, net, false);
  }
  function create(level, net = level.start) {
    return preview({t:0, total:0, failed:0, good:0, worst:0, nextRetries:0, warm:{}, backlog:{}}, level, net);
  }
  function step(state, level, net = level.start) {
    return simulate(state, level, net, true);
  }

  root.P99Engine = {catalog, create, step, preview, traffic, canLink, cost};
})(globalThis);
