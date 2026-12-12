/* P99 campaign. Every exercise has a reproducible traffic trace and a tested
   reference architecture. A and B runs of a level get identical inputs. */
(() => {
  'use strict';
  function network(apps, { db = 1, cache = 0, queue = 0, replica = 0, lb = 1, launch = false } = {}) {
    const nodes = [], edges = [];
    const rows = n => [[ ], [240], [135, 345], [86, 240, 390]][n];
    function column(types, x, ys = rows(types.length)) {
      const count = {};
      return types.map((type, i) => {
        const id = type + '-' + (count[type] = (count[type] || 0) + 1);
        nodes.push({id, type, x, y: ys[i]});
        return id;
      });
    }
    function link(sources, targets) {
      for (const from of sources) for (const to of targets) edges.push({from, to});
    }
    const repeat = (type, count) => Array(count).fill(type);
    const gw = column(['gateway'], launch ? 110 : 88);
    const front = column(repeat('lb', lb), launch ? 330 : 274);
    const services = column(repeat('app', apps), launch ? 550 : 470, launch ? [132, 348] : undefined);
    const middle = column([...repeat('cache',cache), ...repeat('queue',queue)], launch ? 695 : 673);
    const storage = column([...repeat('db',db), ...repeat('replica',replica)], launch ? 840 : 887);
    if (lb) link(gw, front);
    link(lb ? front : gw, services);
    link(services, [...middle, ...storage]);
    for (const id of middle) link([id], id.startsWith('queue') ? storage.slice(0,db) : storage);
    return {nodes, edges};
  }
  const outage = (at, end, target, text) => ({at, end, type:'outage', target, text});
  const degrade = (at, end, target, text, factor=.5) => ({at, end, type:'degrade', target, text, factor});
  const flush = (at, end, text) => ({at, end, type:'flush', target:'cache', text});
  const writes = (at, end, value, text) => ({at, end, type:'writes', target:'db', value, text});
  globalThis.P99Levels = [
    {
      id:1, title:'Launch Day',
      brief:'Your app just hit the front page. Keep reads off the database as traffic climbs to 1,900 req/s.',
      hint:'Add a cache. It can answer repeated reads while the database handles writes and cache misses.',
      duration:60, budget:500, latency:300, errors:2, goal:48, writes:.20,
      traffic:[[0,300],[10,500],[25,1150],[45,1700],[60,1900]], events:[],
      start:network(2,{launch:true}), solution:network(2,{launch:true,cache:1})
    },
    {
      id:2, title:'Lunch Rush',
      brief:'A food delivery app sends out free lunch coupons. Everyone opens the menu at once.',
      hint:'Even cached requests pass through an app server. Add another server behind the load balancer.',
      duration:60, budget:510, latency:260, errors:2, goal:50, writes:.14,
      traffic:[[0,480],[10,790],[20,1580],[30,2090],[45,2010],[60,1470]], events:[],
      start:network(1,{cache:1}), solution:network(2,{cache:1})
    },
    {
      id:3, title:'Live Scores',
      brief:'The score changes with every ball. For 30 seconds, fans need fresh results straight from storage.',
      hint:'A read replica answers queries during a cache bypass. The primary database still takes writes.',
      duration:60, budget:500, latency:240, errors:2, goal:51, writes:.20,
      traffic:[[0,510],[10,940],[19,1520],[35,1870],[48,1760],[60,1110]],
      events:[flush(16,46,'Live scoring bypasses caches')],
      start:network(2), solution:network(2,{replica:1})
    },
    {
      id:4, title:'Ticket Drop',
      brief:'Fans have ten seconds to claim seats. Let the database finish processing claims after the rush.',
      hint:'Add a queue. It accepts writes during the spike and drains them as the database catches up.',
      duration:60, budget:485, latency:260, errors:2, goal:52, writes:.88,
      traffic:[[0,270],[14,430],[16,1820],[25,1820],[28,420],[60,250]], events:[],
      start:network(2), solution:network(2,{queue:1})
    },
    {
      id:5, title:'Rolling Deploy',
      brief:'One app server is going offline for an upgrade. The gateway sends it traffic even when it is down.',
      hint:'Install a load balancer to skip failed servers. Leave enough app capacity for the surviving traffic.',
      duration:65, budget:555, latency:240, errors:1.5, goal:56, writes:.16,
      traffic:[[0,480],[14,1240],[22,1840],[39,2130],[55,1810],[65,980]],
      events:[outage(19,47,'app','One app server restarts')],
      start:network(2,{lb:0,cache:1}), solution:network(3,{cache:1})
    },
    {
      id:6, title:'Trending Now',
      brief:'A celebrity shares a clip. A memory limit cuts each cache to half capacity during the rush.',
      hint:'Check both the app and cache tiers. Split hot reads across two caches while memory is limited.',
      duration:70, budget:610, latency:245, errors:1.5, goal:60, writes:.08,
      traffic:[[0,490],[13,1350],[25,2520],[38,2950],[55,2680],[70,1690]],
      events:[degrade(18,56,'cache','Cache capacity drops to 50%')],
      start:network(2,{cache:1}), solution:network(3,{cache:2})
    },
    {
      id:7, title:'Payday',
      brief:'A bank is posting salaries. One database shuts down halfway through the payment run.',
      hint:'A read replica cannot accept salary writes. Keep a second writable database connected.',
      duration:70, budget:650, latency:225, errors:1, goal:61, writes:.34,
      traffic:[[0,410],[16,1040],[28,1470],[42,1720],[59,1640],[70,1170]],
      events:[outage(25,54,'db','One database goes offline')],
      start:network(2,{cache:1}), solution:network(2,{cache:1,db:2})
    },
    {
      id:8, title:'Election Night',
      brief:'Vote totals pour in for a full minute. Nearly every request changes the count.',
      hint:'A queue buys a few seconds. For sustained writes, spread the load across multiple writable databases.',
      duration:75, budget:655, latency:235, errors:1, goal:66, writes:.10,
      traffic:[[0,540],[12,1020],[24,1870],[45,2070],[62,1900],[75,810]],
      events:[writes(12,72,.84,'Voting opens · 84% writes')],
      start:network(2,{cache:1}), solution:network(2,{cache:1,db:2})
    },
    {
      id:9, title:'Chart Toppers',
      brief:'A new album lands at midnight. A backup slows the database while fans refresh the charts.',
      hint:'Serve cache misses from a read replica to preserve the slowed database for writes. Watch app load too.',
      duration:75, budget:640, latency:220, errors:1, goal:66, writes:.11,
      traffic:[[0,560],[10,1000],[20,2190],[37,3020],[60,2750],[75,2030]],
      events:[degrade(19,64,'db','Database backup cuts capacity to 50%')],
      start:network(2,{cache:1}), solution:network(3,{cache:1,replica:1})
    },
    {
      id:10, title:'Two for One',
      brief:'Two coupon batches expire seconds apart. Each deadline turns a wave of browsers into buyers.',
      hint:'Keep the cache for the browsing traffic. Buffer checkout writes and drain them between the two waves.',
      duration:80, budget:550, latency:225, errors:1, goal:72, writes:.14,
      traffic:[[0,650],[12,1900],[19,1910],[29,1850],[33,490],[42,460],[50,1690],[56,1970],[63,1900],[68,440],[80,310]],
      events:[writes(19,29,.80,'First coupon expires · 80% writes'), writes(54,64,.82,'Second coupon expires · 82% writes')],
      start:network(2), solution:network(2,{cache:1,queue:1})
    },
    {
      id:11, title:'Fiber Cut',
      brief:'One traffic route fails just as the evening commute begins. A map update slows down storage.',
      hint:'Put another load balancer in parallel. Make sure app servers can handle the full peak together.',
      duration:80, budget:615, latency:215, errors:1, goal:72, writes:.07,
      traffic:[[0,740],[15,1700],[25,2510],[41,3030],[60,2880],[80,1720]],
      events:[outage(19,57,'lb','A load balancer loses its uplink'),degrade(35,68,'db','Map update leaves 75% DB capacity',.75)],
      start:network(2,{cache:1}), solution:network(3,{lb:2,cache:1})
    },
    {
      id:12, title:'The Recount',
      brief:'A recount forces a cache bypass. Just as caching resumes, auditors take a replica offline.',
      hint:'Use two read replicas for the uncached rush. Provision enough app servers to feed them.',
      duration:85, budget:740, latency:210, errors:1, goal:76, writes:.18,
      traffic:[[0,520],[16,1280],[24,2160],[42,2950],[62,2810],[74,2630],[85,2410]],
      events:[flush(19,70,'Auditors bypass the cache'),outage(72,85,'replica','Auditors take one replica offline')],
      start:network(2,{cache:1}), solution:network(3,{cache:1,replica:2})
    },
    {
      id:13, title:'Night Shift',
      brief:'A server upgrade overlaps with a storage outage. A burst of orders lands during both.',
      hint:'Leave two healthy app servers, keep a writable database online, and queue orders during failover.',
      duration:90, budget:805, latency:210, errors:1, goal:81, writes:.16,
      traffic:[[0,560],[14,1320],[26,1910],[41,1930],[53,1890],[59,480],[72,1450],[90,1920]],
      events:[outage(20,65,'app','One app server goes offline'),outage(32,69,'db','One database loses power'),writes(42,53,.82,'Order batch · 82% writes')],
      start:network(2,{cache:1}), solution:network(3,{cache:1,db:2,queue:1})
    },
    {
      id:14, title:'Festival Sale',
      brief:'The sale starts with a wave of checkouts. Then shoppers bypass the cache to check their orders.',
      hint:'Spread writes across three databases. Plan for uncached order lookups while storage is still busy.',
      duration:95, budget:860, latency:215, errors:.8, goal:86, writes:.14,
      traffic:[[0,560],[14,1620],[26,2470],[39,2720],[64,2610],[75,2560],[86,2140],[95,1520]],
      events:[writes(22,64,.9,'Checkout rush · 90% writes'),flush(51,86,'Order tracking bypasses the cache')],
      start:network(2,{db:2}), solution:network(3,{db:3})
    },
    {
      id:15, title:'Last Ball',
      brief:'The final goes to the last ball. Keep scores live through a routing failure, a replay and a fan vote.',
      hint:'Use redundant routing and writable storage. Plan for an uncached replay and a vote during failover.',
      duration:105, budget:960, latency:205, errors:.75, goal:96, writes:.13,
      traffic:[[0,670],[12,1620],[25,2670],[39,2790],[54,2600],[62,1540],[72,1920],[82,1930],[88,630],[93,3010],[99,3180],[105,3270]],
      events:[outage(16,59,'lb','A load balancer goes dark'),flush(27,53,'Replay bypasses cache'),outage(60,93,'db','A database loses power'),writes(71,82,.82,'Fan vote · 82% writes'),degrade(93,105,'db','Scores archived · 65% DB capacity',.65)],
      start:network(2,{cache:1}), solution:network(3,{lb:2,cache:1,db:2,replica:1,queue:1})
    }
  ];
})();
