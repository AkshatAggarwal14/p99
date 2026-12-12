const test = require('node:test');
const assert = require('node:assert/strict');
require('../public/engine.js');
require('../public/levels.js');
const E = global.P99Engine;
const levels = global.P99Levels;
const clone = value => JSON.parse(JSON.stringify(value));

function net(...paths) {
  const ids = new Set();
  const edges = [];
  for (const path of paths) {
    const route = path.split(' ');
    for (let i = 0; i < route.length; i++) {
      ids.add(route[i]);
      if (i) edges.push({from:route[i - 1], to:route[i]});
    }
  }
  return {nodes:Array.from(ids, id=>({id, type:id.replace(/\d+$/,'')})), edges};
}
const base = net('gateway lb app db','lb app2 db');
const level = (rate, extras={}) => ({
  traffic:[[0,rate]], writes:0.2, errors:2, latency:300, duration:60,
  events:[], start:base, ...extras
});
function advance(l, n, graph=l.start, s=E.create(l,graph)) {
  for (let i = 0; i < n; i++) E.step(s,l,graph);
  return s;
}

test('inventory and directed acyclic links', () => {
  assert.equal(E.cost(base),390);
  assert.equal(E.canLink(base,'app','db'),false);
  assert.equal(E.canLink(base,'db','app'),false);
  assert.equal(E.canLink(base,'app','app'),false);
  assert.equal(E.canLink(base,'app','missing'),false);
  assert.equal(E.canLink(base,'gateway','app'),true);
  assert.equal(E.canLink(base,'gateway','db'),false);
  assert.equal(E.cost(net('gateway')),0);
});

test('traffic interpolates to integral rates and holds endpoints', () => {
  const l = {traffic:[[0,225],[10,350],[15,200]]};
  assert.deepEqual([-10,1,5,10,12,15,20].map(t=>E.traffic(l,t)), [225,238,288,350,290,200,200]);
});

test('overload generates retries and user requests are counted once', () => {
  const l = level(2000);
  const s = advance(l,1);
  assert.equal(s.failed,1000);
  assert.equal(s.errors,50);
  assert.equal(s.stats.db.dropped,1000);
  E.step(s,l);
  assert.equal(s.total,4000);
  assert.equal(s.stats.gateway.rps,2200);
  assert.equal(s.retries,200);
  assert.equal(s.flows['lb>app'],1100);
  assert.equal(s.good,0);
  assert.ok(s.p99 > 300);
  const disconnected = advance(l, 1, net('gateway','app db'));
  assert.equal(disconnected.errors,100);
  assert.equal(disconnected.p99,1000);
});

test('cache warmup, fallback paths, writes and invalidation', () => {
  const l = level(1000);
  const caches = [
    net('gateway app db','app cache'),
    net('gateway app cache db'),
    net('gateway app db','app cache db')
  ];
  for (const graph of caches) {
    const s = E.create(l,graph);
    for (let t=1; t<=5; t++) {
      E.step(s,l,graph);
      assert.equal(s.stats.cache.hits,136*t);
      assert.equal(s.stats.db.rps,1000-136*t);
      assert.equal(s.errors,0);
    }
    const bypass = {...l,events:[{type:'flush',at:6,end:8}]};
    E.step(s,bypass,graph);
    assert.equal(s.stats.cache.down,true);
    assert.equal(s.stats.cache.hits,0);
    E.step(s,bypass,graph);
    E.step(s,bypass,graph);
    // An inline cache outage creates retries, while a side cache can be bypassed.
    assert.equal(s.stats.cache.hits, Math.round(s.stats.app.rps * 0.8 * 0.17));
  }
  const dangling = advance(l,10,net('gateway app cache'));
  assert.equal(dangling.errors,100);
  assert.equal(dangling.stats.cache.hits,0);
});

test('load balancer health checks vs static routes during an outage', () => {
  const l = level(800,{events:[{type:'outage',target:'app',at:1,end:3}]});
  const balanced = advance(l,1);
  assert.equal(balanced.stats.app.down,true);
  assert.equal(balanced.stats.app2.rps,800);
  assert.equal(balanced.errors,0);
  const direct = advance(l,1,net('gateway app db','gateway app2 db'));
  assert.equal(direct.errors,50);
  advance(l,2,base,balanced);
  assert.equal(balanced.stats.app.down,false);
  assert.equal(balanced.stats.app.rps,400);
});

test('replica offloads reads and excess returns to primary', () => {
  const graph = net('gateway lb app db','lb app2 db','app replica','app2 replica');
  const s = advance(level(2000),1,graph);
  assert.equal(s.stats.replica.rps,1600);
  assert.equal(s.stats.replica.dropped,0);
  assert.equal(s.stats.db.rps,850);
  assert.equal(s.failed,0);
  const writes = advance(level(2000,{writes:1}),1,graph);
  assert.equal(writes.stats.replica.rps,0);
  assert.equal(writes.failed,1000);
});

test('queues retain writes during outage, fill, overflow and drain', () => {
  const graph = net('gateway lb app queue db','lb app2 queue');
  const l = level(1800,{writes:1, events:[{at:1,end:17,type:'outage',target:'db'}]});
  const s = advance(l,15,graph);
  assert.equal(s.failed,0);
  assert.equal(s.stats.queue.queue,27000);
  E.step(s,l,graph);
  assert.equal(s.failed,1800);
  assert.equal(s.errors,100);
  E.step(s,level(0),graph);
  assert.equal(s.stats.queue.queue,26080);
  assert.equal(s.flows['queue>db'],920);
  advance(level(0),35,graph,s);
  assert.equal(s.stats.queue.queue,0);
  assert.equal(s.p99,0);
  const orphan = advance(l,1,net('gateway app queue'));
  assert.equal(orphan.errors,100);
});

test('persisted checkpoints resume deterministically and previews never consume time', () => {
  const graph = net('gateway lb app queue db','lb app2 queue','app cache db','app2 cache');
  const l = level(2600,{writes:0.78,events:[{at:11,end:26,type:'outage',target:'db'}]});
  const s = advance(l,15,graph);
  const checkpoint = JSON.stringify(s);
  for (let i=0;i<8;i++) E.preview(s,l,graph);
  assert.equal(JSON.stringify(s),checkpoint);
  const replay = JSON.parse(checkpoint);
  E.preview(replay,l,base);
  advance(l,30,graph,s);
  advance(l,30,graph,replay);
  assert.deepEqual(clone(replay),clone(s));
  assert.equal(checkpoint.includes('null'),false);
});

test('all campaign starts need intervention and every reference build wins within budget', () => {
  for (const l of levels) {
    for (const graph of [l.start,l.solution]) {
      assert.ok(E.cost(graph)<=l.budget,l.title);
      const checked = {nodes:graph.nodes, edges:[]};
      for (const edge of graph.edges) {
        assert.ok(E.canLink(checked,edge.from,edge.to),l.title);
        checked.edges.push(edge);
      }
      const before = JSON.stringify(l);
      const sim = advance(l,l.duration,graph);
      assert.equal(sim.good >= l.goal,graph === l.solution,l.title);
      assert.equal(sim.t,l.duration);
      assert.equal(JSON.stringify(l),before);
      assert.ok(sim.total >= sim.failed && sim.failed >= 0);
    }
  }
});
