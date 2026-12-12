import {test} from 'node:test';
import assert from 'node:assert/strict';
import {verifyRun} from '../src/verify.mjs';

const {P99Levels: levels, P99Rules: rules, P99Engine: engine} = globalThis;
const today = '2026-12-13';
const first = levels[0];
const verify = (frames, id=1) => verifyRun('campaign-' + id, frames, today);
const copy = value => JSON.parse(JSON.stringify(value));

// Independent browser-side playback order, including the paused preview
// between committed seconds, with the original game's scoring expression.
function browser(level, frames) {
  let net = frames[0][1], peakCost = 0, next = 1;
  const sim = engine.create(level, net);
  for (let t = 1; t <= level.duration; t++) {
    peakCost = Math.max(peakCost, engine.cost(net));
    engine.step(sim, level, net);
    if (frames[next]?.[0] === t) {
      net = frames[next++][1];
      engine.preview(sim, level, net);
    }
  }
  const {good, worst, failed, total} = sim;
  const win = good >= level.goal;
  const score = Math.round(7000 * good / level.duration +
    1000 * (1 - failed / Math.max(1, total)) +
    1000 * (1 - peakCost / level.budget) + (win ? 1000 : 0));
  return {score, good, duration:level.duration, win, peakCost, worst, failed, frames};
}

for (const level of levels) {
  test('campaign-' + level.id + ': ' + level.title + ' matches browser playback', () => {
    const frames = [[0, level.solution]];
    const result = verify(frames, level.id);
    assert.deepEqual(result, browser(level, frames));
    assert.equal(result.win, true);
    assert.ok(result.score <= 10000);
    assert.ok(result.peakCost <= level.budget);
    const starter = [[0, level.start]];
    const attempt = verify(starter, level.id);
    assert.deepEqual(attempt, browser(level, starter));
    assert.equal(attempt.win, false);
  });
}

test('daily selection, UTC date, traffic, score, and immutable campaign data', () => {
  const original = copy(levels);
  const day = rules.daily(levels, today);
  assert.equal(day.id, 3);
  assert.equal(day.goal, 54);
  assert.deepEqual(day.traffic, [[0,490],[10,940],[19,1505],[35,1833],[48,1707],[60,1066]]);
  const frames = [[0,day.solution]];
  assert.deepEqual(verifyRun('daily-' + today, frames, today), browser(day,frames));
  assert.deepEqual(levels,original);
  day.start.nodes.length = 0;
  assert.deepEqual(levels,original);
  assert.throws(() => verifyRun('daily-2026-12-12',frames,today));
  assert.throws(() => verifyRun('daily-2026-12-14',frames,today));
  assert.throws(() => verifyRun('daily-2026-02-30',frames,'2026-02-30'));
  assert.throws(() => verifyRun('daily-undefined',frames));
});

test('all 65 daily traffic and mission combinations can be won', () => {
  const missions = new Set();
  for (let i=0; i<65; i++) {
    const key = new Date(Date.parse(today) + i*86400000).toISOString().slice(0,10);
    const day = rules.daily(levels, key);
    missions.add(day.id);
    assert.equal(verifyRun('daily-' + key, [[0,day.solution]], key).win, true, key);
  }
  assert.equal(missions.size,13);
});

test('server ignores submitted telemetry and returns deeply detached, canonical frames', () => {
  const raw = copy(first.start);
  raw.nodes[0].cost = -5000;
  raw.nodes[1].capacity = 1e12;
  raw.edges[0].text = 'unused';
  raw.score = 10000;
  raw.good = 60;
  raw.win = true;
  raw.stats = {};
  const result = verify([[0,raw]]);
  raw.nodes[0].x = 30;
  raw.edges[0].from = 'unused';
  assert.deepEqual(result, browser(first,[[0, first.start]]));
  assert.equal(result.win, false);
  assert.equal(result.good,22);
  assert.equal(result.failed,23998);
});

test('edits take effect next second, peak cost includes a brief upgrade', () => {
  const expensive = copy(first.start);
  expensive.nodes.push({id:'replica-42',type:'replica',x:902,y:82.5});
  const frames = [[0,first.start],[22,first.solution],[53,expensive],[54,first.solution]];
  const result = verify(frames);
  assert.deepEqual(result,browser(first,frames));
  assert.equal(result.peakCost,480);
  const late = [[0,first.start],[first.duration-1,first.solution]];
  assert.deepEqual(verify(late),browser(first,late));
});

test('queued writes survive rewiring and cannot be deleted or renamed before draining', () => {
  const {start,solution} = levels[3];
  const rewired = copy(solution);
  rewired.edges = rewired.edges.filter(edge => edge.to !== 'queue-1');
  const renamed = JSON.parse(JSON.stringify(solution).replaceAll('queue-1','queue-23'));
  assert.throws(() => verify([[0,solution],[22,start]],4), /queue/);
  assert.throws(() => verify([[0,solution],[22,renamed]],4), /queue/);
  assert.throws(() => verify([[0,solution],[22,rewired],[23,start]],4), /queue/);
  const permitted = [[0,solution],[45,start]];
  assert.deepEqual(verify(permitted,4),browser(levels[3],permitted));
});

test('reject unsupported challenges, malformed inputs and non-chronological changes', () => {
  const frames = [[0,first.start]];
  for (const key of ['sandbox','campaign-0','campaign-16','campaign-01','campaign-2.0',
    'campaign-15\n','constructor','daily-2026-12-13-extra',null,1,{},['campaign-1']]) {
    assert.throws(() => verifyRun(key,frames,today));
  }
  const f = t => [t,first.start];
  for (const invalid of [null,{},[],[{}],[[]],[[0]],[[0,first.start,10000]],
    [f(1)],[f(-1)],[f('0')],[f(0),f(0)],[f(0),f(3),f(2)],[f(0),f(2.5)],
    [f(0),f(60)],[f(0),f(Infinity)],Array(61).fill(f(0)),Array(5)]) {
    assert.throws(() => verify(invalid));
  }
});

test('reject illegal nodes, coordinates, links, gateway changes, budget and graph limits', () => {
  const component = (type,i) => ({id:type+'-'+i,type,x:500,y:240});
  const gateway = component('gateway',1);
  const group = (...types) => ({nodes:[gateway,...types.map((name,i) => component(name,21+i))],edges:[]});
  for (const value of [null,[],{},1,{nodes:[],edges:[]},{nodes:[],edges:null},
    {nodes:[gateway], edges:Array(111).fill({})},
    {nodes:Array(22).fill(gateway),edges:[]},
    {nodes:[null],edges:[]},{nodes:[gateway],edges:[null]},
    group('gateway'),group('db','db','db'),group(...Array(6).fill('lb'))]) {
    assert.throws(() => verify([[0,value]]));
  }
  for (const types of [['cache','queue'],['db','replica'],['app','app'],['lb','lb']]) {
    const mixed = group(...Array(3).fill(types).flat());
    assert.throws(() => verify([[0,mixed]],15), /tier/);
  }
  const changes = [
    n => n.nodes.shift(),
    n => n.nodes[0].id = 'gateway-2',
    n => n.nodes.push(n.nodes[1]),
    n => n.nodes[1].id = 'lb-0',
    n => n.nodes[1].id = 'lb-01',
    n => n.nodes[1].id = '__proto__',
    n => n.nodes[1].id = 'app-1',
    n => n.nodes[1].type = 'constructor',
    n => n.nodes[1].type = ['lb'],
    n => n.nodes[1].x = NaN,
    n => n.nodes[1].y = Infinity,
    n => n.nodes[1].x = -1,
    n => n.nodes[1].x = 1001,
    n => n.nodes[1].y = '0',
    n => n.nodes[1].y = 481,
    n => n.edges.push(n.edges[0]),
    n => n.edges.push({from:'db-1',to:'app-1'}),
    n => n.edges.push({from:'app-1',to:'app-1'}),
    n => n.edges.push({from:'app-2',to:'missing'}),
    n => n.edges.push({from:'gateway-1',to:'db-1'}),
    n => n.nodes.push(component('db',22))
  ];
  for (const change of changes) {
    const bad = copy(first.start);
    change(bad);
    assert.throws(() => verify([[0,first.start],[5,bad]]), Error, String(change));
  }
});
