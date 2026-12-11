// Live Share Milestone 8: a deterministic network shaper for profiling (test-only, loopback only).
//
// A UDP proxy that sits in front of the test TURN server (tests/helpers/live-share-turn-server.js).
// Browsers forced onto TURN (?forceRelay=1) send every WebRTC packet through it, so each browser gets
// its own shaped "access link": per client and per direction, a byte-rate limit (serialization), a
// fixed one-way delay, a bounded queue (tail drop when full, like a router buffer), and an optional
// deterministic loss pattern (every Nth packet dropped). Nothing is random: two runs with the same
// settings drop the same packets. The settings are read on every packet, so a test may change them
// between phases.
//
// It only forwards datagrams; it never parses STUN/TURN or looks inside the (DTLS-encrypted) payloads.
import dgram from 'node:dgram';
import { performance } from 'node:perf_hooks';

export async function startUdpShaper({ target = { host: '127.0.0.1', port: 3479 }, settings = {} } = {}) {
  // rate: bytes per second (Infinity: unlimited); delayMs: one-way; queueBytes: per lane; dropEvery: 0 = none.
  // dropOnly: 'all' (default) or 'data': lose only relayed data (TURN ChannelData / Send / Data
  // indications), never TURN control (Allocate, Refresh, CreatePermission, ChannelBind and their
  // answers), to tell a lost-control-message failure from a lost-data one.
  // dropMode: 'periodic' (default: exactly every dropEvery-th packet per lane) or 'random' (each packet
  // lost with probability 1/dropEvery, from a seeded PRNG: still the same losses on every run). Strictly
  // periodic loss can line up with a protocol's own regular timing; random loss does not.
  const config = { rate: Infinity, delayMs: 0, queueBytes: 256 * 1024, dropEvery: 0, dropOnly: 'all', dropMode: 'periodic', seed: 1, ...settings };
  // mulberry32: a tiny deterministic PRNG.
  let prng = config.seed >>> 0;
  const random = () => {
    prng = (prng + 0x6d2b79f5) >>> 0;
    let t = prng;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const stats = { packets: 0, bytes: 0, dropped: 0, droppedControl: 0, queueDrops: 0, peakQueueBytes: 0 };
  // Optional trace (config.trace = true): every TURN control message (method, class, client, direction,
  // time) and every gap of 2 s or more in a lane's packets. Headers only; payloads are never read.
  const trace = [];
  // Optional drop log (config.logDrops = true): every packet this shaper loses on purpose, with its
  // lane and the time on this process's clock (performance.timeOrigin + performance.now()), so a test
  // can line losses up with page timestamps after correlating the clocks.
  const dropLog = [];
  const t0 = performance.now();

  // The packet's TURN kind, from its first bytes (TURN/STUN framing is not encrypted; the DTLS inside is).
  // ChannelData starts 0x40-0x7F; a STUN message starts 0b00; Send (0x0016) / Data (0x0017) indications
  // carry relayed data; every other STUN method is control.
  const isData = (msg) => {
    if (msg.length < 2) return true;
    if (msg[0] >= 0x40 && msg[0] <= 0x7f) return true;
    const method = ((msg[0] & 0x3e) << 6) | ((msg[1] & 0xe0) >> 1) | (msg[1] & 0x0f);
    // STUN message type bits interleave method and class; methods 0x006 (Send) and 0x007 (Data).
    return method === 0x006 || method === 0x007;
  };
  const front = dgram.createSocket('udp4');
  const clients = new Map(); // "addr:port" -> { upstream, up: lane, down: lane }
  const timers = new Set();

  const lane = (send, name) => ({ queue: [], queued: 0, nextFree: 0, count: 0, timer: null, send, name, last: 0, packets: 0, bytes: 0 });
  const note = (l, msg) => {
    if (!config.trace) return;
    const now = Math.round(performance.now() - t0);
    if (l.last && now - l.last >= 2000) trace.push({ t: now, lane: l.name, gapMs: now - l.last });
    l.last = now;
    if (msg.length >= 20 && msg[0] < 0x40 && !isData(msg)) {
      const method = ((msg[0] & 0x3e) << 6) | ((msg[1] & 0xe0) >> 1) | (msg[1] & 0x0f);
      const cls = ((msg[0] & 0x01) << 1) | ((msg[1] & 0x10) >> 4);
      trace.push({ t: now, lane: l.name, method, cls: ['req', 'ind', 'ok', 'err'][cls] });
    }
  };

  function flush(l) {
    l.timer = null;
    const now = performance.now();
    while (l.queue.length && l.queue[0].due <= now + 0.5) {
      const { msg } = l.queue.shift();
      l.queued -= msg.length;
      l.send(msg);
    }
    schedule(l);
  }

  function schedule(l) {
    if (l.timer || !l.queue.length) return;
    l.timer = setTimeout(() => {
      timers.delete(l.timer);
      flush(l);
    }, Math.max(0, l.queue[0].due - performance.now()));
    timers.add(l.timer);
  }

  function push(l, msg) {
    note(l, msg);
    l.count += 1;
    l.packets += 1;
    l.bytes += msg.length;
    stats.packets += 1;
    stats.bytes += msg.length;
    const lose = config.dropEvery > 0 && (config.dropMode === 'random' ? random() < 1 / config.dropEvery : l.count % config.dropEvery === 0);
    if (lose && (config.dropOnly !== 'data' || isData(msg))) {
      stats.dropped += 1;
      if (!isData(msg)) stats.droppedControl += 1;
      if (config.logDrops) dropLog.push({ t: performance.timeOrigin + performance.now(), lane: l.name, bytes: msg.length, data: isData(msg) });
      return;
    }
    if (l.queued + msg.length > config.queueBytes) {
      stats.queueDrops += 1;
      return;
    }
    const now = performance.now();
    const start = Math.max(now, l.nextFree);
    l.nextFree = Number.isFinite(config.rate) ? start + (msg.length / config.rate) * 1000 : start;
    l.queue.push({ msg, due: l.nextFree + config.delayMs });
    l.queued += msg.length;
    stats.peakQueueBytes = Math.max(stats.peakQueueBytes, l.queued);
    schedule(l);
  }

  front.on('message', (msg, rinfo) => {
    const key = `${rinfo.address}:${rinfo.port}`;
    let c = clients.get(key);
    if (!c) {
      const upstream = dgram.createSocket('udp4');
      upstream.bind(0, '127.0.0.1');
      c = {
        upstream,
        up: lane((m) => upstream.send(m, target.port, target.host), `${clients.size}up`),
        down: lane((m) => front.send(m, rinfo.port, rinfo.address), `${clients.size}down`),
      };
      upstream.on('message', (reply) => push(c.down, reply));
      upstream.on('error', () => {});
      clients.set(key, c);
    }
    push(c.up, msg);
  });
  front.on('error', () => {});

  await new Promise((resolve) => front.bind(0, '127.0.0.1', resolve));
  return {
    port: front.address().port,
    config,
    stats,
    trace,
    dropLog,
    // Per lane since the last reset: packets and bytes offered (before loss).
    lanes() {
      return [...clients.values()].flatMap((c) => [c.up, c.down]).filter((l) => l.packets).map((l) => ({ name: l.name, packets: l.packets, bytes: l.bytes }));
    },
    reset() {
      Object.assign(stats, { packets: 0, bytes: 0, dropped: 0, droppedControl: 0, queueDrops: 0, peakQueueBytes: 0 });
      dropLog.length = 0;
      for (const c of clients.values()) for (const l of [c.up, c.down]) Object.assign(l, { packets: 0, bytes: 0 });
    },
    async close() {
      for (const t of timers) clearTimeout(t);
      for (const c of clients.values()) c.upstream.close();
      clients.clear();
      await new Promise((resolve) => front.close(resolve));
    },
  };
}
