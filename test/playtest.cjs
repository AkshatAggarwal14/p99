'use strict';
const assert = require('node:assert/strict');
require('../public/engine.js');
require('../public/levels.js');
const E = globalThis.P99Engine;
const levels = globalThis.P99Levels;

function validateNetwork(level, net) {
  assert.ok(E.cost(net) <= level.budget, 'Over budget');
  assert.equal(new Set(net.nodes.map(n => n.id)).size, net.nodes.length, 'Duplicate node IDs');
  assert.equal(net.nodes.filter(n => n.type==='gateway').length, 1);
  for (const {type, x, y} of net.nodes) {
    assert.ok(E.catalog[type], 'Unknown tier ' + type);
    assert.ok(x >= 65 && x <= 935 && y >= 80 && y <= 390, 'Off-canvas node');
  }
  const progressive = {nodes:net.nodes, edges:[]};
  for (const {from, to} of net.edges) {
    assert.ok(E.canLink(progressive,from,to), 'Invalid link ' + from + ' -> ' + to);
    progressive.edges.push({from,to});
  }
}

function run(level, net, replay = false) {
  let state = E.create(level, net);
  let good = 0, total = 0, branch;
  const midway = Math.floor(level.duration/2);
  for (let t=1; t<=level.duration; t++) {
    E.step(state, level, net);
    assert.equal(state.t, t);
    assert.ok(Number.isFinite(state.p99) && state.p99 >= 0);
    assert.ok(Number.isFinite(state.errors) && state.errors >= 0 && state.errors <= 100);
    if (state.p99 <= level.latency && state.errors <= level.errors) good++;
    assert.equal(state.good, good, 'Seconds within SLO');
    total += E.traffic(level,t);
    assert.equal(total,state.total,'Fresh traffic count');
    if (replay && t===midway) branch = JSON.parse(JSON.stringify(state));
  }
  if (replay) {
    for (let t=midway+1; t<=level.duration; t++) E.step(branch,level,net);
    assert.deepEqual(branch,state,'Replaying from a checkpoint changed the result');
  }
  return state;
}

// Each canonical topology can be reached by additions from the opening board.
// The only necessary reroute is putting a new load balancer before existing apps.
function upgrade(level) {
  const start = structuredClone(level.start);
  for (const n of level.solution.nodes) if (!start.nodes.some(prev=>prev.id===n.id)) start.nodes.push({...n});
  const rebuilt = {nodes:start.nodes, edges:[]};
  const hasLB = rebuilt.nodes.some(n => n.type==='lb');
  for (const src of rebuilt.nodes) for (const dst of rebuilt.nodes) {
    if (src.type==='gateway' && hasLB && dst.type==='app') continue;
    if (E.canLink(rebuilt,src.id,dst.id)) rebuilt.edges.push({from:src.id,to:dst.id});
  }
  return rebuilt;
}

assert.equal(levels.length,15);
const report = [];
for (const [i,level] of levels.entries()) {
  const {start,solution,goal,duration,title,budget,id,traffic,events} = level;
  const label = id + '. ' + title;
  assert.equal(id, i+1);
  assert.ok(0 < goal && goal <= duration,label);
  assert.equal(traffic[0][0],0,label);
  assert.equal(traffic.at(-1)[0],duration,label);
  for (let j=1;j<traffic.length;j++) assert.ok(traffic[j][0] > traffic[j-1][0],label);
  for (const ev of events) assert.ok(ev.at>=1 && ev.at<ev.end && ev.end<=duration,label);
  const playable = upgrade(level);
  for (const net of [start,solution,playable]) validateNetwork(level,net);
  const idle = run(level,start);
  const solved = run(level,solution,true);
  const built = run(level,playable);
  assert.ok(idle.good < goal,label + ' wins on its own');
  assert.equal(solved.good,duration,label + ' reference solution missed a target');
  assert.equal(solved.failed,0,label + ' dropped requests');
  assert.equal(built.good,duration,label + ' normal auto-linking cannot reach the benchmark');
  assert.ok(Object.values(solved.backlog).every(n=>n<1),label + ' has unprocessed writes');
  assert.equal(E.cost(solution),E.cost(playable));
  report.push({level:label,baseline:idle.good,required:goal,solved:solved.good,worstMs:solved.worst,spent:E.cost(solution),budget});
}
console.table(report);
console.log('All 15 levels won without dropping a request. Checkpoint replays matched.');
