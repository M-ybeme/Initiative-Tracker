// Live Share Milestone 8B: large-asset / slow-network profiling of the real asset path.
//
//   npx playwright test --config playwright.perf.config.js live-share-m8-transfer
//   (M8_CASES=0,2 runs only those cases)
//
// Real pages and real WebRTC: the Battle Map saves a map, the Live Share session page (the DM's other
// tab) commits it and its production AssetSender sends the background; a player (liveshare-dev.html,
// its own browser context) asks for it, reassembles it and checks its hash. Its own relay (port 8790,
// in this process) hands out a TURN server behind tests/perf/udp-shaper.mjs, so the forced-TURN cases
// run over a shaped link (rate, one-way delay, deterministic loss). Direct cases are loopback,
// unshaped: they measure the browsers, not a network.
//
// Instrumentation is test-only init scripts (nothing in the app changes): every data-channel send on
// the DM's pages (bytes, snapshot revisions, and the channel's bufferedAmount right after the send),
// every message the player receives (chunk asset id and index, snapshot revisions, map pings), the
// player's SHA-256 time, and JS heap sizes (performance.memory, Chromium only). Results:
// perf-results/live-share-m8/*.json (git-ignored) and a Markdown table on stdout.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { recordHostSends, watchErrors, importMap, makeMap, makeTokenPng, save, screenOf, startRoom, joinSeat } from '../helpers/battlemap-live-share.js';

const OUT = 'perf-results/live-share-m8';
const RELAY_PORT = 8790;
const RELAY = `ws://localhost:${RELAY_PORT}`;
const MBIT = 1e6 / 8; // bytes per second

let relay;
let shaper;

test.use({ launchOptions: { args: ['--disable-features=WebRtcHideLocalIpsWithMdns'] } });

test.beforeAll(async () => {
  // ES modules loaded at run time: Playwright compiles specs as CommonJS (as the e2e specs do).
  const { startRelay } = await import('../../relay/node-relay.mjs');
  const { startUdpShaper } = await import('./udp-shaper.mjs');
  shaper = await startUdpShaper({ target: { host: '127.0.0.1', port: 3479 } });
  relay = await startRelay({
    port: RELAY_PORT,
    allowedOrigins: 'http://localhost:3100',
    turnEnv: {
      DEV_TURN_URLS: `turn:127.0.0.1:${shaper.port}?transport=udp`,
      DEV_TURN_USERNAME: process.env.LIVE_SHARE_TEST_TURN_USERNAME,
      DEV_TURN_CREDENTIAL: process.env.LIVE_SHARE_TEST_TURN_CREDENTIAL,
    },
    turnRequestLimit: { limit: 100000, windowMs: 60000, maxClients: 64 },
  });
});

test.afterAll(async () => {
  await relay?.close();
  await shaper?.close();
});

// ---- instrumentation ------------------------------------------------------------------------------

function hostProbe() {
  const W = () => performance.timeOrigin + performance.now();
  const P = (window.__m8 = { sends: 0, bytes: 0, peakBuffered: 0, longtasks: [], snapshots: [], binSends: [], bc: [], pcs: [], samples: [], pingRx: [], pingTx: [] });
  // Ping split (B, D): a player's map-ping arriving on the host's channel (this listener is added when
  // the channel is created, before the app's own handler), and the accepted map-ping handed to send().
  const createDataChannel = RTCPeerConnection.prototype.createDataChannel;
  RTCPeerConnection.prototype.createDataChannel = function (...args) {
    const ch = createDataChannel.apply(this, args);
    ch.addEventListener('message', (e) => {
      if (typeof e.data === 'string' && e.data.includes('"map-ping"')) P.pingRx.push({ t: W(), created: performance.timeOrigin + e.timeStamp });
    });
    return ch;
  };
  // Latency split, Battle Map -> session page: every BroadcastChannel post and receipt (type and time).
  const BC = window.BroadcastChannel;
  if (BC) {
    const post = BC.prototype.postMessage;
    BC.prototype.postMessage = function (msg) {
      P.bc.push({ t: W(), dir: 'post', type: msg && msg.type });
      return post.call(this, msg);
    };
    window.BroadcastChannel = function (...args) {
      const ch = new BC(...args);
      ch.addEventListener('message', (e) => P.bc.push({ t: W(), dir: 'recv', type: e.data && e.data.type }));
      return ch;
    };
    window.BroadcastChannel.prototype = BC.prototype;
    if (P.bc.length > 5000) P.bc.length = 0;
  }
  const PC = window.RTCPeerConnection;
  window.RTCPeerConnection = function (...args) {
    const pc = new PC(...args);
    P.pcs.push(pc);
    return pc;
  };
  window.RTCPeerConnection.prototype = PC.prototype;
  setInterval(async () => {
    if (!P.pcs.length || P.samples.length > 6000) return;
    P.samples.push({ t: W(), appTx: P.bytes, ...(await window.__m8sample(P.pcs)) });
  }, 100);
  const send = RTCDataChannel.prototype.send;
  RTCDataChannel.prototype.send = function (data) {
    if (typeof data === 'string' && data.includes('"surface-snapshot"')) P.snapshots.push({ t: performance.timeOrigin + performance.now(), revision: JSON.parse(data).revision });
    const ping = typeof data === 'string' && data.includes('"map-ping"') ? { t: W(), id: JSON.parse(data).id, bufferedBefore: this.bufferedAmount } : null;
    const r = send.call(this, data);
    if (ping) P.pingTx.push({ ...ping, bufferedAfter: this.bufferedAmount });
    if (typeof data !== 'string') {
      P.lastChunkSentAt = performance.timeOrigin + performance.now();
      P.binSends.push({ t: P.lastChunkSentAt, buffered: this.bufferedAmount });
    }
    P.sends += 1;
    P.bytes += typeof data === 'string' ? data.length : data.byteLength;
    P.peakBuffered = Math.max(P.peakBuffered, this.bufferedAmount);
    return r;
  };
  try {
    new PerformanceObserver((l) => l.getEntries().forEach((e) => P.longtasks.push(Math.round(e.duration)))).observe({ type: 'longtask', buffered: true });
  } catch {}
}

function playerProbe() {
  const W = () => performance.timeOrigin + performance.now();
  const P = (window.__m8 = { arrivals: [], digests: [], pcs: [], longtasks: [], pairs: [], samples: [], appRx: 0, lag: [], revisions: [], taps: [], pingTx: [], pingShown: [] });
  // Ping split (A0, A, F): the tap (pointerup, which the player view turns into a ping), the ping handed
  // to RTCDataChannel.send() (below PeerLink.send), and the ping marker appearing on the map.
  document.addEventListener('pointerup', (e) => P.taps.push({ t: W(), created: performance.timeOrigin + e.timeStamp }), true);
  const dcSend = RTCDataChannel.prototype.send;
  RTCDataChannel.prototype.send = function (data) {
    if (typeof data === 'string' && data.includes('"map-ping"')) P.pingTx.push({ t: W(), bufferedBefore: this.bufferedAmount });
    return dcSend.call(this, data);
  };
  new MutationObserver((list) => {
    for (const m of list) {
      for (const n of m.addedNodes) {
        const el = n.nodeType === 1 ? (n.matches('[data-testid="map-ping"]') ? n : n.querySelector('[data-testid="map-ping"]')) : null;
        if (el) P.pingShown.push({ t: W(), id: Number(el.getAttribute('data-ping-id')) });
      }
    }
  }).observe(document, { childList: true, subtree: true });
  // Event-loop lag: how late a 20 ms timer fires (main-thread delay before any message handler runs).
  let due = performance.now() + 20;
  setInterval(() => {
    const now = performance.now();
    if (now - due > 30) P.lag.push({ t: W(), ms: Math.round(now - due) });
    due = now + 20;
  }, 20);
  setInterval(async () => {
    if (!P.pcs.length || P.samples.length > 6000) return;
    P.samples.push({ t: W(), appRx: P.appRx, ...(await window.__m8sample(P.pcs)) });
  }, 100);
  // When a new revision becomes visible on the map (data-revision on the rendered SVG).
  new MutationObserver((list) => {
    for (const m of list) if (m.attributeName === 'data-revision') P.revisions.push({ t: W(), revision: Number(m.target.getAttribute('data-revision')) });
  }).observe(document, { attributes: true, subtree: true, attributeFilter: ['data-revision'] });
  // Once a second: the newest peer connection's selected candidate pair and transport (last 120 kept),
  // to see what fails first when a link dies (ICE consent, DTLS or the data channel).
  setInterval(async () => {
    const pc = P.pcs.at(-1);
    if (!pc) return;
    try {
      const stats = await pc.getStats();
      let transport = null;
      stats.forEach((s) => { if (s.type === 'transport') transport = s; });
      const pair = transport && transport.selectedCandidatePairId ? stats.get(transport.selectedCandidatePairId) : null;
      P.pairs.push({ t: Math.round(performance.timeOrigin + performance.now()), pc: P.pcs.length, ice: pc.iceConnectionState, conn: pc.connectionState, dtls: transport && transport.dtlsState, pair: pair && { state: pair.state, req: pair.requestsSent, res: pair.responsesReceived, consent: pair.consentRequestsSent, rtt: pair.currentRoundTripTime, rx: pair.bytesReceived, tx: pair.bytesSent } });
      if (P.pairs.length > 120) P.pairs.shift();
    } catch {}
  }, 1000);
  try {
    new PerformanceObserver((l) => l.getEntries().forEach((e) => P.longtasks.push(Math.round(e.duration)))).observe({ type: 'longtask', buffered: true });
  } catch {}
  const PC = window.RTCPeerConnection;
  window.RTCPeerConnection = function (...args) {
    const pc = new PC(...args);
    P.pcs.push(pc);
    pc.addEventListener('datachannel', (e) => {
      e.channel.addEventListener('message', (m) => {
        P.appRx += typeof m.data === 'string' ? m.data.length : m.data.byteLength;
        if (typeof m.data !== 'string') {
          const b = new Uint8Array(m.data);
          let id = '';
          for (let i = 1; i < 9; i++) id += b[i].toString(16).padStart(2, '0'); // a prefix is enough to tell assets apart
          P.arrivals.push({ t: W(), chunk: b.length - 37, id, index: new DataView(m.data).getUint32(33, false) });
        } else {
          const msg = JSON.parse(m.data);
          P.arrivals.push({ t: W(), type: msg.type, revision: msg.revision, reason: msg.reason, id: msg.type === 'map-ping' ? msg.id : undefined });
        }
      });
    });
    return pc;
  };
  window.RTCPeerConnection.prototype = PC.prototype;
  const digest = crypto.subtle.digest.bind(crypto.subtle);
  crypto.subtle.digest = async (alg, data) => {
    const t0 = performance.now();
    const r = await digest(alg, data);
    if (data.byteLength > 65536) P.digests.push({ bytes: data.byteLength, ms: performance.now() - t0 });
    return r;
  };
}

// Transport counters from getStats, for the latency split (where bytes sent before a message wait).
async function sampleTransport(pcs) {
  const out = { pairTx: 0, pairRx: 0, pktTx: 0, pktRx: 0, discarded: 0, dcTx: 0, dcRx: 0, dcMsgTx: 0, dcMsgRx: 0, rtt: null };
  for (const pc of pcs) {
    if (pc.connectionState === 'closed') continue;
    let stats;
    try {
      stats = await pc.getStats();
    } catch {
      continue;
    }
    stats.forEach((s) => {
      if (s.type === 'transport' && s.selectedCandidatePairId) {
        const p = stats.get(s.selectedCandidatePairId);
        if (p) {
          out.pairTx += p.bytesSent || 0;
          out.pairRx += p.bytesReceived || 0;
          out.pktTx += p.packetsSent || 0;
          out.pktRx += p.packetsReceived || 0;
          out.discarded += p.packetsDiscardedOnSend || 0;
          out.rtt = p.currentRoundTripTime ?? out.rtt;
        }
      }
      if (s.type === 'data-channel') {
        out.dcTx += s.bytesSent || 0;
        out.dcRx += s.bytesReceived || 0;
        out.dcMsgTx += s.messagesSent || 0;
        out.dcMsgRx += s.messagesReceived || 0;
      }
    });
  }
  return out;
}
// Where a structured save sent during a large transfer spends its time (all clocks are this machine's):
//   A battle map: Save -> its publication posted on the BroadcastChannel; A2 -> received by the session page
//   B session page: received -> snapshot handed to RTCDataChannel.send
//   C channel: send() -> the player's message event (delivery, plus any wait in the player's task queue)
//   D+E player: message event -> the new revision rendered (data-revision on the map SVG)
// For C: how many bytes were sent before the save and not yet delivered, and where they were at that
// moment (host app -> host data channel -> host wire -> player wire -> player app), from getStats
// samples taken every 100 ms on both sides; the per-chunk one-way delay (n-th binary send to n-th binary
// arrival: one ordered channel, so order is preserved); packets lost between the two wires; and the
// player's event-loop lag while the save was in flight.
function latencySplit({ tSave, savedSent, savedSnapshot, base, hostPage, session, player }) {
  const r = (x) => (x == null ? null : Math.round(x));
  const post = hostPage.bc.find((e) => e.dir === 'post' && e.t >= tSave);
  const recv = post ? session.bc.find((e) => e.dir === 'recv' && e.type === post.type && e.t >= post.t) : null;
  const Ts = savedSent.t;
  const shown = player.revisions.find((e) => e.revision > base);
  const near = (samples, t) => samples.reduce((b, s) => (Math.abs(s.t - t) < Math.abs((b ? b.t : Infinity) - t) ? s : b), null);
  const hs = near(session.samples, Ts);
  const ps = near(player.samples, Ts);
  const chunks = player.arrivals.filter((a) => a.chunk !== undefined);
  const sends = session.binSends;
  const n = Math.min(chunks.length, sends.length);
  const owd = [];
  for (let i = 0; i < n; i++) owd.push(chunks[i].t - sends[i].t);
  const sorted = [...owd].sort((a, b) => a - b);
  const q = (p) => r(sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]);
  const sentBefore = sends.filter((s) => s.t <= Ts).length;
  const deliveredBy = chunks.filter((a) => a.t <= Ts).length;
  const last = (s) => s[s.length - 1];
  const first = (s) => s.find((x) => x.pktTx || x.pktRx);
  const hostWire = session.samples.length ? { pktTx: last(session.samples).pktTx - (first(session.samples)?.pktTx || 0), discarded: last(session.samples).discarded } : null;
  const playerWire = player.samples.length ? { pktRx: last(player.samples).pktRx - (first(player.samples)?.pktRx || 0) } : null;
  return {
    A_saveToPostMs: post ? r(post.t - tSave) : null,
    A2_postToSessionMs: post && recv ? r(recv.t - post.t) : null,
    B_sessionToSendMs: recv ? r(Ts - recv.t) : null,
    C_sendToPlayerMessageMs: r(savedSnapshot.t - Ts),
    DE_messageToRenderedMs: shown ? r(shown.t - savedSnapshot.t) : null,
    chunksAheadAtSend: sentBefore - deliveredBy,
    bytesAheadAtSend: (sentBefore - deliveredBy) * 16421,
    atSend: hs && ps ? { sampleSkewMs: r(Math.max(Math.abs(hs.t - Ts), Math.abs(ps.t - Ts))), hostAppTx: hs.appTx, hostDcTx: hs.dcTx, hostWireTx: hs.pairTx, playerWireRx: ps.pairRx, playerDcRx: ps.dcRx, playerAppRx: ps.appRx, rttMs: hs.rtt == null ? null : r(hs.rtt * 1000) } : null,
    chunkOneWayMs: { p50: q(0.5), p90: q(0.9), max: q(0.999), atSend: owd[sentBefore - 1] == null ? null : r(owd[sentBefore - 1]) },
    packets: hostWire && playerWire ? { hostSent: hostWire.pktTx, playerReceived: playerWire.pktRx, hostDiscardedOnSend: hostWire.discarded } : null,
    playerLagDuringC: player.lag.filter((e) => e.t >= Ts && e.t <= savedSnapshot.t).reduce((s, e) => s + e.ms, 0),
    playerMaxLagDuringC: Math.max(0, ...player.lag.filter((e) => e.t >= Ts && e.t <= savedSnapshot.t).map((e) => e.ms)),
  };
}

function refillStats(sends) {
  const left = [];
  for (let i = 1; i < sends.length; i++) if (sends[i].t - sends[i - 1].t > 5) left.push(Math.max(0, sends[i].buffered - 16421));
  left.sort((a, b) => a - b);
  return { bursts: left.length, emptyAtRefill: left.filter((x) => x === 0).length, minQueuedKiB: left.length ? Math.round(left[0] / 1024) : null, medianQueuedKiB: left.length ? Math.round(left[left.length >> 1] / 1024) : null };
}

const installSampler = `window.__m8sample = ${sampleTransport.toString()};`;

const heap = (page) => page.evaluate(() => (performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null));
const W = (page) => page.evaluate(() => performance.timeOrigin + performance.now());

// ---- one case -----------------------------------------------------------------------------------

async function openDm(browser, { forceRelay }) {
  const hostContext = await browser.newContext();
  await hostContext.addInitScript(recordHostSends);
  await hostContext.addInitScript(installSampler);
  await hostContext.addInitScript(hostProbe);
  const errors = [];
  const session = await hostContext.newPage();
  watchErrors(session, errors);
  await session.goto(`/live-share?relay=${RELAY}${forceRelay ? '&forceRelay=1' : ''}`);
  await expect(session.getByTestId('owner-status')).toHaveAttribute('data-state', 'owner');
  const joinUrl = await startRoom(session);
  const host = await hostContext.newPage();
  watchErrors(host, errors);
  await host.goto(`/battlemap?relay=${RELAY}`);
  await host.waitForFunction(() => window.BattleMapLiveShare);
  return { hostContext, session, host, joinUrl, errors };
}

async function openPlayer(browser, joinUrl) {
  const context = await browser.newContext();
  await context.addInitScript(installSampler);
  await context.addInitScript(playerProbe);
  const player = await context.newPage();
  const errors = watchErrors(player);
  await player.goto(joinUrl);
  await expect(player.getByTestId('player-status')).toHaveText('Connected to host', { timeout: 30000 });
  await joinSeat(player, joinUrl);
  return { context, player, errors };
}

const committed = (session) => session.evaluate(() => window.LiveShareSessionHost.committedSnapshot());
const diag = async (page) => JSON.parse(await page.getByTestId('diagnostics').textContent());

async function runCase(browser, c) {
  // M8_LINK (JSON) overrides a case's link settings, for one-off experiments.
  Object.assign(shaper.config, { rate: Infinity, delayMs: 0, dropEvery: 0, queueBytes: 256 * 1024 }, c.link || {}, process.env.M8_LINK ? JSON.parse(process.env.M8_LINK) : {});
  shaper.reset();
  const dm = await openDm(browser, { forceRelay: !!c.forceRelay });
  const p = await openPlayer(browser, dm.joinUrl);
  const heapBefore = { session: await heap(dm.session), player: await heap(p.player) };

  const art = [];
  for (let i = 0; i < (c.customTokens || 0); i++) art.push(`data:image/png;base64,${(await makeTokenPng(dm.host)).toString('base64')}`);
  const tokens = [
    { id: 't_bard', name: 'Bard', imgSrc: '/images/playerTokens/PlayerBardToken.png', x: 100, y: 100, w: 50, h: 50, rot: 0, showLabel: true },
    ...art.map((imgSrc, i) => ({ id: `t_art${i}`, name: `Art ${i}`, imgSrc, x: 200 + i * 60, y: 100, w: 50, h: 50, rot: 0, showLabel: true })),
  ];
  const mapUrl = await makeMap(dm.host, c.map);
  const tImport = await W(dm.host);
  await importMap(dm.host, mapUrl, { tokens, fogShapes: [] });
  await expect.poll(async () => (await committed(dm.session))?.background?.assetId, { timeout: 120000 }).toMatch(/^[0-9a-f]{64}$/);
  const tCommit = await W(dm.session);
  const big = await committed(dm.session);
  const prepared = await dm.host.evaluate(() => window.BattleMapLiveShare.getAssetDiagnostics());

  // During the transfer: a structured save, and a ping round trip, once the first chunk is in.
  let tSave = null;
  let tPing = null;
  let interrupt = null;
  if (c.during !== false) {
    await expect.poll(() => p.player.evaluate(() => window.__m8.arrivals.some((a) => a.chunk)), { timeout: 120000, intervals: [10] }).toBe(true);
    const bard = big.tokens[0];
    const at = await screenOf(dm.host, bard.x + 25, bard.y + 25);
    await dm.host.mouse.move(at.x, at.y);
    await dm.host.mouse.down();
    await dm.host.mouse.move(at.x + 60, at.y, { steps: 4 });
    await dm.host.mouse.up();
    tSave = await W(dm.host);
    await save(dm.host);
    const box = await p.player.getByTestId('player-map').boundingBox();
    tPing = await W(p.player);
    await p.player.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  }
  if (c.interrupt) {
    // After about a third of the chunks: the player's transport is cut, or the DM's session page reloads.
    const third = Math.floor(prepared.background.bytes / 16384 / 3);
    await expect.poll(() => p.player.evaluate(() => window.__m8.arrivals.filter((a) => a.chunk).length), { timeout: 120000, intervals: [10] }).toBeGreaterThan(third);
    interrupt = { at: await W(p.player), kind: c.interrupt };
    if (c.interrupt === 'player') await p.player.evaluate(() => window.__m8.pcs.forEach((pc) => pc.close()));
    else await dm.session.reload();
  }
  try {
    await expect(p.player.getByTestId('map-assets')).toHaveText('Map image shown.', { timeout: c.convergeMs || 240000 });
  } catch (err) {
    // A stall: record where it stopped before failing.
    const m = await p.player.evaluate(() => window.__m8).catch(() => null);
    const chunkTimes = m ? m.arrivals.filter((a) => a.chunk).map((a) => Math.round(a.t)) : [];
    const stall = {
      case: c.name,
      chunksReceived: chunkTimes.length,
      firstChunkAt: chunkTimes[0],
      lastChunkAt: chunkTimes.at(-1),
      now: await W(p.player),
      playerDiag: await diag(p.player).catch(() => null),
      hostAssets: await dm.host.evaluate(() => window.BattleMapLiveShare.getAssetDiagnostics()).catch(() => null),
      sessionDiag: await diag(dm.session).catch(() => null),
      hostM: await dm.session.evaluate(() => ({ peakBuffered: window.__m8.peakBuffered, sends: window.__m8.sends })).catch(() => null),
      shaper: c.forceRelay ? { ...shaper.stats } : null,
      pairs: m ? m.pairs : null,
    };
    console.log(`M8B-STALL ${JSON.stringify(stall)}`);
    throw err;
  }
  if (tSave !== null) await expect.poll(async () => Number(await p.player.getByTestId('player-map').getAttribute('data-revision')), { timeout: 60000 }).toBeGreaterThan(big.revision);
  const tDone = await W(p.player);
  // Control for the latency split: the same save on the same map once the transfer is over.
  let idleSave = null;
  if (c.during !== false && !c.interrupt) {
    const now = await committed(dm.session);
    const bard = now.tokens[0];
    const at = await screenOf(dm.host, bard.x + 25, bard.y + 25);
    await dm.host.mouse.move(at.x, at.y);
    await dm.host.mouse.down();
    await dm.host.mouse.move(at.x + 60, at.y, { steps: 4 });
    await dm.host.mouse.up();
    const t0 = await W(dm.host);
    await save(dm.host);
    await expect.poll(async () => Number(await p.player.getByTestId('player-map').getAttribute('data-revision')), { timeout: 60000 }).toBeGreaterThan(now.revision);
    const hm = await dm.session.evaluate(() => window.__m8);
    const pm = await p.player.evaluate(() => window.__m8);
    const sent = hm.snapshots.find((s) => s.revision > now.revision);
    const got = pm.arrivals.find((a) => a.type === 'surface-snapshot' && a.revision > now.revision);
    idleSave = latencySplit({ tSave: t0, savedSent: sent, savedSnapshot: got, base: now.revision, hostPage: await dm.host.evaluate(() => ({ bc: window.__m8.bc })), session: hm, player: pm });
    idleSave = { A_saveToPostMs: idleSave.A_saveToPostMs, B_sessionToSendMs: idleSave.B_sessionToSendMs, C_sendToPlayerMessageMs: idleSave.C_sendToPlayerMessageMs, DE_messageToRenderedMs: idleSave.DE_messageToRenderedMs };
  }
  // Link lifetime: keep the connection open with nothing to send, then count transports again.
  let held = null;
  if (c.holdMs) {
    const before = (await diag(p.player)).transportsOpened;
    await p.player.waitForTimeout(c.holdMs);
    const after = await diag(p.player);
    const m0 = await p.player.evaluate(() => window.__m8.pairs.map((e) => [e.t, e.pc, e.conn]));
    held = { trace: shaper.trace.slice(), ms: c.holdMs, transportsBefore: before, transportsAfter: after.transportsOpened, state: after.playerState, pcCloses: m0.filter((e, i) => i && e[1] !== m0[i - 1][1]).map((e) => e[0]) };
  }
  const pd = await diag(p.player);
  const pa = pd.assets;

  const m = await p.player.evaluate(() => window.__m8);
  const chunks = m.arrivals.filter((a) => a.chunk);
  const seen = new Set();
  let duplicateChunks = 0;
  for (const a of chunks) {
    const k = `${a.id}:${a.index}`;
    if (seen.has(k)) duplicateChunks += 1;
    seen.add(k);
  }
  let longestGap = 0;
  for (let i = 1; i < chunks.length; i++) longestGap = Math.max(longestGap, chunks[i].t - chunks[i - 1].t);
  const firstSnapshot = m.arrivals.find((a) => a.type === 'surface-snapshot' && a.revision >= big.revision);
  const savedSnapshot = m.arrivals.find((a) => a.type === 'surface-snapshot' && a.revision > big.revision);
  const pingBack = tPing === null ? null : m.arrivals.find((a) => a.type === 'map-ping' && a.t > tPing);
  const hostM = await dm.session.evaluate(() => window.__m8);
  const sentFirst = hostM.snapshots.find((s) => s.revision >= big.revision);
  const savedSent = hostM.snapshots.find((s) => s.revision > big.revision);
  const tCommitSent = sentFirst ? sentFirst.t : tCommit;
  const split = tSave !== null && savedSent && savedSnapshot ? latencySplit({ tSave, savedSent, savedSnapshot, base: big.revision, hostPage: await dm.host.evaluate(() => ({ bc: window.__m8.bc })), session: hostM, player: m }) : null;
  const result = {
    case: c.name,
    link: c.forceRelay ? { turn: true, ...shaper.config } : { turn: false },
    backgroundBytes: prepared.background.bytes,
    mapSize: `${c.map.width}x${c.map.height}${c.map.noise ? ' noise' : ''}`,
    customTokens: c.customTokens || 0,
    chunks: chunks.length,
    expectedBackgroundChunks: Math.ceil(prepared.background.bytes / 16384),
    chunkBytes: chunks.reduce((s, a) => s + a.chunk, 0),
    duplicateChunks,
    // From the import + Save (the DM's action) and from the session page sending the new snapshot.
    saveToSnapshotSentMs: Math.round(tCommitSent - tImport),
    firstUsableMapMs: firstSnapshot ? Math.round(firstSnapshot.t - tImport) : null,
    snapshotSentToPlayerMs: firstSnapshot ? Math.round(firstSnapshot.t - tCommitSent) : null,
    snapshotSentToFirstChunkMs: chunks.length ? Math.round(chunks[0].t - tCommitSent) : null,
    snapshotSentToBackgroundShownMs: Math.round(tDone - tCommitSent),
    backgroundShownMs: Math.round(tDone - tImport),
    longestChunkGapMs: Math.round(longestGap),
    saveDuringTransferToPlayerMs: savedSnapshot && tSave !== null ? Math.round(savedSnapshot.t - tSave) : null,
    // The same, split: the DM's save until the session page sends it, then the channel to the player.
    saveDuringTransferSentMs: savedSent && tSave !== null ? Math.round(savedSent.t - tSave) : null,
    saveDuringTransferSentToPlayerMs: savedSent && savedSnapshot ? Math.round(savedSnapshot.t - savedSent.t) : null,
    pingRoundTripDuringTransferMs: pingBack ? Math.round(pingBack.t - tPing) : null,
    hostPeakBufferedAmount: hostM.peakBuffered,
    // Did the sender ever let the channel run dry? A refill burst starts with a send more than 5 ms after
    // the previous one; what was still queued then is bufferedAmount after that send minus the chunk.
    hostRefill: refillStats(hostM.binSends),
    hostSends: hostM.sends,
    // How far the player's handling of the last chunk trails the host handing it to the channel.
    lastChunkSentToHandledMs: chunks.length && hostM.lastChunkSentAt ? Math.round(chunks[chunks.length - 1].t - hostM.lastChunkSentAt) : null,
    hostLongTasks: hostM.longtasks.length,
    hostLongestTaskMs: hostM.longtasks.length ? Math.max(...hostM.longtasks) : 0,
    playerDigestMs: m.digests.map((d) => Math.round(d.ms)),
    playerLongTasks: { count: m.longtasks.length, totalMs: m.longtasks.reduce((s, x) => s + x, 0), longestMs: m.longtasks.length ? Math.max(...m.longtasks) : 0 },
    playerAssets: { requests: pa.requests, failed: pa.failed, rejected: pa.rejected, cached: pa.cached, transportResets: pa.transportResets },
    playerTransports: { opened: pd.transportsOpened, reconnectAttempts: pd.recovery?.reconnectAttempts, reconnectSucceeded: pd.recovery?.reconnectSucceeded },
    heapMB: { sessionBefore: heapBefore.session, sessionAfter: await heap(dm.session), playerBefore: heapBefore.player, playerAfter: await heap(p.player) },
    shaper: c.forceRelay ? { ...shaper.stats } : null,
    interrupt,
    held,
    split,
    idleSave,
  };
  expect(pa.failed).toBe(0);
  expect(p.errors).toEqual([]);
  await dm.hostContext.close();
  await p.context.close();
  return result;
}

const SMALL = { width: 800, height: 600 };
const MEDIUM = { width: 2048, height: 2048, noise: true };
const LARGE = { width: 4096, height: 4096, noise: true };
const CASES = [
  { name: 'small direct', map: SMALL },
  { name: 'medium direct, 3 custom tokens', map: MEDIUM, customTokens: 3 },
  { name: 'large direct', map: LARGE },
  { name: 'large TURN, unshaped', map: LARGE, forceRelay: true },
  { name: 'large TURN, 50 Mbit/s, 20 ms one-way', map: LARGE, forceRelay: true, link: { rate: 50 * MBIT, delayMs: 20 } },
  { name: 'large TURN, 10 Mbit/s, 40 ms one-way', map: LARGE, forceRelay: true, link: { rate: 10 * MBIT, delayMs: 40 } },
  // The agreed degraded-network requirement (T3, set 2026-12-11 after the first measurements of this
  // case; see ADR 6.15): usable map within 10 s, background within 5 minutes of the DM's save, saves and
  // pings within about a second, no spontaneous reconnect, no duplicate chunk. Seeded random loss
  // (M8_LINK='{"seed":2}' picks another seed).
  { name: 'large TURN, 10 Mbit/s, 40 ms, 1% loss', map: LARGE, forceRelay: true, link: { rate: 10 * MBIT, delayMs: 40, dropEvery: 100, dropMode: 'random', seed: 1 }, convergeMs: 300000,
    require: { firstUsableMapMs: 10000, backgroundShownMs: 300000, saveDuringTransferSentToPlayerMs: 1000, pingRoundTripDuringTransferMs: 1000 } },
  { name: 'large direct, player transport cut mid-transfer', map: LARGE, interrupt: 'player', during: false },
  { name: 'large direct, DM session page reloaded mid-transfer', map: LARGE, interrupt: 'host', during: false },
  // How long a link lives on the shaped TURN path with nothing to send (no loss).
  { name: 'small TURN, 40 ms one-way, held 90 s', map: SMALL, forceRelay: true, link: { delayMs: 40 }, during: false, holdMs: 90000 },
  { name: 'small direct, held 90 s', map: SMALL, during: false, holdMs: 90000 },
  { name: 'small TURN, unshaped, held 90 s', map: SMALL, forceRelay: true, during: false, holdMs: 90000 },
];

test.describe.configure({ mode: 'serial' });
const results = [];
const only = process.env.M8_CASES ? process.env.M8_CASES.split(',').map(Number) : null;
CASES.forEach((c, i) => {
  if (only && !only.includes(i)) return;
  test(`M8B ${i}: ${c.name}`, async ({ browser }) => {
    test.setTimeout((c.convergeMs || 240000) + 360000);
    const r = await runCase(browser, c);
    results.push(r);
    console.log(`M8B ${JSON.stringify(r)}`);
    if (c.require) {
      for (const [k, max] of Object.entries(c.require)) {
        expect(r[k], k).not.toBeNull();
        expect(r[k], k).toBeLessThanOrEqual(max);
      }
      expect(r.duplicateChunks).toBe(0);
      expect(r.chunks).toBe(r.expectedBackgroundChunks);
      expect(r.playerTransports.opened).toBe(1); // no spontaneous reconnect
      expect(r.playerTransports.reconnectAttempts).toBe(0);
    }
  });
});

// ---- ping split (M8, case 6 follow-up) ------------------------------------------------------------
//
//   M8_CASES=-1 M8_PING_SEEDS=1,2,3 npx playwright test --config playwright.perf.config.js live-share-m8-transfer
//
// Case 6's link (forced TURN, 10 Mbit/s, 40 ms one-way, seeded random 1% loss), one player. Ten pings
// while the 11.2 MiB background transfers (12 s apart), then ten once it is shown (2 s apart). Each ping:
//   A0 player: the tap (pointerup)                 A  player: map-ping handed to RTCDataChannel.send()
//   B  host:   map-ping message event              D  host:   accepted map-ping handed to send()
//   E  player: accepted map-ping message event     F  player: the ping marker added to the map
// B -> D is one synchronous task on the host (rate limit, seat and bounds checks, encode, send): there
// is no separate C. A0->A, B->D, A->E and E->F each use one page's clock. A->B and D->E cross pages:
// each page's clock is mapped to this process's clock by bracketed round trips (page.evaluate between
// two local readings; the narrowest of 40 brackets; its half-width is the error), before and after.
// A->B + B->D + D->E = A->E exactly; only how A->E splits between the two legs depends on that mapping.
const nodeNow = () => performance.timeOrigin + performance.now();
async function clockOffset(page) {
  let best = null;
  for (let i = 0; i < 40; i++) {
    const t0 = nodeNow();
    const tp = await page.evaluate(() => performance.timeOrigin + performance.now());
    const t1 = nodeNow();
    if (!best || t1 - t0 < best.width) best = { offset: tp - (t0 + t1) / 2, width: t1 - t0 };
  }
  return { offset: best.offset, errMs: best.width / 2 };
}
const pct = (xs, p) => {
  const s = xs.filter((x) => x != null).sort((a, b) => a - b);
  return s.length ? Math.round(s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)]) : null;
};
const summary = (xs) => ({ n: xs.filter((x) => x != null).length, median: pct(xs, 0.5), p90: pct(xs, 0.9), max: pct(xs, 1) });

async function pingSeries(p, n, spacingMs, phase, stillTransferring) {
  const box = await p.player.getByTestId('player-map').boundingBox();
  const out = [];
  for (let i = 0; i < n; i++) {
    const before = await p.player.evaluate(() => window.__m8.arrivals.filter((a) => a.type === 'map-ping').length);
    const transferring = stillTransferring ? await stillTransferring() : false;
    const t = nodeNow();
    await p.player.mouse.click(box.x + box.width / 2 + (i % 5) * 8, box.y + box.height / 2);
    const got = await expect.poll(() => p.player.evaluate(() => window.__m8.arrivals.filter((a) => a.type === 'map-ping').length), { timeout: 15000, intervals: [20] }).toBeGreaterThan(before).then(() => true, () => false);
    out.push({ phase, i, transferringAtTap: transferring, answered: got });
    const wait = spacingMs - (nodeNow() - t);
    if (wait > 0 && i < n - 1) await p.player.waitForTimeout(wait);
  }
  return out;
}

function splitPings({ meta, host, player, offHost, offPlayer, drops, lanes }) {
  const toNodeH = (t) => t - offHost.offset;
  const toNodeP = (t) => t - offPlayer.offset;
  const chunksRx = player.arrivals.filter((a) => a.chunk !== undefined);
  const rows = [];
  for (let k = 0; k < meta.length; k++) {
    const A = player.pingTx[k];
    // The tap that made this ping: the last pointerup before the send (the seat-join click is one too).
    const A0 = A ? [...player.taps].reverse().find((x) => x.created <= A.t) : null;
    const B = host.pingRx[k];
    const D = host.pingTx[k];
    const E = D ? player.arrivals.find((a) => a.type === 'map-ping' && a.id === D.id) : null;
    const F = D ? player.pingShown.find((s) => s.id === D.id) : null;
    const r = (x) => (x == null ? null : Math.round(x));
    const row = { ...meta[k], id: D ? D.id : null };
    if (A0 && A) row.tapToSendMs = r(A.t - A0.created);
    if (A) row.playerBufferedAtSend = A.bufferedBefore;
    if (A && B) row.AB_playerToHostMs = r(toNodeH(B.t) - toNodeP(A.t));
    if (B) row.hostEventQueuedMs = r(B.t - B.created);
    if (B && D) row.BD_hostMs = r(D.t - B.t);
    if (D && E) row.DE_hostToPlayerMs = r(toNodeP(E.t) - toNodeH(D.t));
    if (A && E) row.AE_rttMs = r(E.t - A.t);
    if (A0 && E) row.tapToEventMs = r(E.t - A0.created);
    if (E && F) row.EF_renderMs = r(F.t - E.t);
    if (D) {
      row.hostBufferedBeforeSend = D.bufferedBefore;
      // Chunks handed to the host's channel before D and not yet delivered to the player at D.
      const sentBefore = host.binSends.filter((s) => s.t <= D.t).length;
      const deliveredBy = chunksRx.filter((a) => toNodeP(a.t) <= toNodeH(D.t)).length;
      row.chunksInFlightAtD = sentBefore - deliveredBy;
    }
    if (D && E) {
      const dN = toNodeH(D.t);
      const eN = toNodeP(E.t);
      const inLeg = chunksRx.filter((a) => toNodeP(a.t) > dN && toNodeP(a.t) <= eN);
      // Delivery gap: the longest stretch with no chunk delivered while the ping was on its way (a lost
      // packet holding the ordered channel), and how many chunks were delivered in the same 3 ms as it.
      let gap = 0;
      let prev = dN;
      for (const a of inLeg) {
        gap = Math.max(gap, toNodeP(a.t) - prev);
        prev = toNodeP(a.t);
      }
      gap = Math.max(gap, eN - prev);
      row.chunksDeliveredDuringDE = inLeg.length;
      row.longestDeliveryGapDuringDEMs = r(gap);
      row.chunksReleasedWithPing = chunksRx.filter((a) => Math.abs(toNodeP(a.t) - eN) <= 3).length;
    }
    // Losses the shaper made while the ping was on its way, per lane (this process's clock already).
    const win = (from, to) => (from == null || to == null ? null : drops.filter((d) => d.t >= from && d.t <= to).reduce((m, d) => ({ ...m, [d.lane]: (m[d.lane] || 0) + 1 }), {}));
    if (A && B) row.dropsDuringAB = win(toNodeP(A.t) - 200, toNodeH(B.t));
    if (D && E) row.dropsDuringDE = win(toNodeH(D.t) - 200, toNodeP(E.t));
    // The host's selected pair: packets discarded on send between the samples around D and E.
    if (D && E) {
      const s0 = [...host.samples].reverse().find((s) => s.t <= D.t);
      const s1 = host.samples.find((s) => s.t >= D.t + (toNodeP(E.t) - toNodeH(D.t)));
      row.hostDiscardedOnSendDuringDE = s0 && s1 ? s1.discarded - s0.discarded : null;
    }
    rows.push(row);
  }
  const phase = (ph) => rows.filter((x) => x.phase === ph);
  const sum = (ph) => ({
    pings: phase(ph).length,
    unanswered: phase(ph).filter((x) => !x.answered).length,
    AE_rttMs: summary(phase(ph).map((x) => x.AE_rttMs)),
    AB_playerToHostMs: summary(phase(ph).map((x) => x.AB_playerToHostMs)),
    BD_hostMs: summary(phase(ph).map((x) => x.BD_hostMs)),
    DE_hostToPlayerMs: summary(phase(ph).map((x) => x.DE_hostToPlayerMs)),
    tapToSendMs: summary(phase(ph).map((x) => x.tapToSendMs)),
    EF_renderMs: summary(phase(ph).map((x) => x.EF_renderMs)),
  });
  return { rows, transfer: sum('transfer'), idle: sum('idle'), lanes };
}

const PING_SEEDS = process.env.M8_PING_SEEDS ? process.env.M8_PING_SEEDS.split(',').map(Number) : [];
PING_SEEDS.forEach((seed) => {
  test(`M8P ping split, case 6 link, seed ${seed}`, async ({ browser }) => {
    test.setTimeout(900000);
    Object.assign(shaper.config, { rate: 10 * MBIT, delayMs: 40, dropEvery: 100, dropMode: 'random', seed, queueBytes: 256 * 1024, logDrops: true });
    shaper.reset();
    const dm = await openDm(browser, { forceRelay: true });
    const p = await openPlayer(browser, dm.joinUrl);
    const clocksBefore = { host: await clockOffset(dm.session), player: await clockOffset(p.player) };

    const tokens = [{ id: 't_bard', name: 'Bard', imgSrc: '/images/playerTokens/PlayerBardToken.png', x: 100, y: 100, w: 50, h: 50, rot: 0, showLabel: true }];
    const mapUrl = await makeMap(dm.host, LARGE);
    await importMap(dm.host, mapUrl, { tokens, fogShapes: [] });
    await expect.poll(async () => (await committed(dm.session))?.background?.assetId, { timeout: 120000 }).toMatch(/^[0-9a-f]{64}$/);
    await expect.poll(() => p.player.evaluate(() => window.__m8.arrivals.some((a) => a.chunk)), { timeout: 120000, intervals: [10] }).toBe(true);
    const shown = async () => (await p.player.getByTestId('map-assets').textContent()) === 'Map image shown.';
    const meta = await pingSeries(p, 10, 12000, 'transfer', async () => !(await shown()));
    await expect(p.player.getByTestId('map-assets')).toHaveText('Map image shown.', { timeout: 300000 });
    await p.player.waitForTimeout(3000);
    meta.push(...(await pingSeries(p, 10, 2000, 'idle', null)));
    await p.player.waitForTimeout(1500);
    const clocksAfter = { host: await clockOffset(dm.session), player: await clockOffset(p.player) };

    const host = await dm.session.evaluate(() => ({ pingRx: window.__m8.pingRx, pingTx: window.__m8.pingTx, binSends: window.__m8.binSends, samples: window.__m8.samples.map((s) => ({ t: s.t, discarded: s.discarded })) }));
    const player = await p.player.evaluate(() => ({ taps: window.__m8.taps, pingTx: window.__m8.pingTx, pingShown: window.__m8.pingShown, arrivals: window.__m8.arrivals.filter((a) => a.chunk !== undefined || a.type === 'map-ping') }));
    const pd = await diag(p.player);
    // The mapping used: the mean of before and after (drift is reported).
    const mean = (a, b) => ({ offset: (a.offset + b.offset) / 2, errMs: Math.max(a.errMs, b.errMs) + Math.abs(a.offset - b.offset) / 2 });
    const offHost = mean(clocksBefore.host, clocksAfter.host);
    const offPlayer = mean(clocksBefore.player, clocksAfter.player);
    const split = splitPings({ meta, host, player, offHost, offPlayer, drops: shaper.dropLog.slice(), lanes: shaper.lanes() });
    const result = {
      seed,
      clocks: { before: clocksBefore, after: clocksAfter, legErrorMs: Math.round((offHost.errMs + offPlayer.errMs) * 10) / 10 },
      counts: { taps: player.taps.length, playerPingSends: player.pingTx.length, hostPingRx: host.pingRx.length, hostPingTx: host.pingTx.length, pingEvents: player.arrivals.filter((a) => a.type === 'map-ping').length, rendered: player.pingShown.length },
      pingDiag: pd.pings,
      transports: { opened: pd.transportsOpened, reconnectAttempts: pd.recovery?.reconnectAttempts },
      shaper: { ...shaper.stats },
      ...split,
      raw: { host: { pingRx: host.pingRx, pingTx: host.pingTx }, player: { taps: player.taps, pingTx: player.pingTx, pingShown: player.pingShown, pingEvents: player.arrivals.filter((a) => a.type === 'map-ping') }, drops: shaper.dropLog.slice() },
    };
    fs.mkdirSync(OUT, { recursive: true });
    fs.writeFileSync(`${OUT}/ping-split-seed${seed}-${Date.now()}.json`, JSON.stringify(result, null, 1));
    console.log(`M8P ${JSON.stringify(result)}`);
    shaper.config.logDrops = false;
    await dm.hostContext.close();
    await p.context.close();
  });
});

test.afterAll(() => {
  if (!results.length) return;
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(`${OUT}/results-${Date.now()}.json`, JSON.stringify(results, null, 1));
  const rows = results.map((r) =>
    [r.case, (r.backgroundBytes / 1048576).toFixed(1), r.chunks, r.duplicateChunks, r.firstUsableMapMs, r.snapshotSentToBackgroundShownMs, r.longestChunkGapMs, r.saveDuringTransferToPlayerMs, r.pingRoundTripDuringTransferMs, r.hostPeakBufferedAmount, r.playerDigestMs.join('/')].join(' | ')
  );
  console.log(['| case | MiB | chunks | dup | save to first map ms | sent to background shown ms | longest gap ms | save to player ms | ping RTT ms | peak buffered | hash ms |', '|---|---|---|---|---|---|---|---|---|---|---|', ...rows.map((r) => `| ${r} |`)].join('\n'));
});
