// The browser and the leaderboard use the same daily traffic and scoring rules.
(function (root) {
  'use strict';

  function daily(levels, day) {
    const n = Math.floor(Date.parse(day) / 86400000);
    const level = JSON.parse(JSON.stringify(levels[2 + ((n * 7) % 13)]));
    level.traffic = level.traffic.map(([t, rate], i) =>
      [t, Math.round(rate * (0.96 + ((i * 19 + n * 17) % 5) * 0.01))]);
    level.goal = Math.min(level.duration, level.goal + 3);
    return level;
  }

  function score(sim, level, peakCost) {
    const healthy = 7000 * sim.good / level.duration;
    const success = 1000 * (1 - sim.failed / Math.max(1, sim.total));
    const budget = 1000 * (1 - peakCost / level.budget);
    return Math.round(healthy + success + budget + (sim.good >= level.goal ? 1000 : 0));
  }

  root.P99Rules = Object.freeze({daily, score});
})(globalThis);
