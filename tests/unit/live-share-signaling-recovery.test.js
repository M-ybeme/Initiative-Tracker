// @vitest-environment node
//
// Milestone 7B on the client side: SignalingClient and HostSession recovery primitives, with a fake
// WebSocket. Recovery is off unless asked for, and the production Live Share host does not ask in 7B.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { SignalingClient } from '../../js/modules/live-share/signaling-client.js';
import { HostSession } from '../../js/modules/live-share/host-session.js';
import { parseRelayFrame } from '../../js/modules/live-share/protocol.js';

const ROOM = 'AbCdEfGhIjKlMnOpQrStUv';
const TOKEN_A = `A${'a'.repeat(42)}`;
const TOKEN_B = `B${'b'.repeat(42)}`;

// Records everything the client does with its socket, in order.
class FakeSocket {
  static last = null;
  constructor(url) {
    this.url = url;
    this.ops = [];
    FakeSocket.last = this;
  }
  send(text) {
    this.ops.push(['send', text]);
  }
  close(code, reason) {
    this.ops.push(['close', code, reason]);
  }
  open() {
    this.onopen && this.onopen();
  }
  frame(obj) {
    this.onmessage && this.onmessage({ data: JSON.stringify(obj) });
  }
  closedByRelay(code) {
    this.onclose && this.onclose({ code, reason: '' });
  }
}

function client(options) {
  const c = new SignalingClient({ relayUrl: 'wss://relay.test', roomId: ROOM, WebSocketImpl: FakeSocket, ...options });
  c.events = [];
  for (const type of ['ready', 'host-away', 'closed', 'peer-joined']) c.on(type, (d) => c.events.push({ type, ...d }));
  c.connect();
  return { c, ws: FakeSocket.last };
}

afterEach(() => vi.useRealTimers());

describe('relay frame parsing (7B fields)', () => {
  it('accepts a legacy registered, a recovery registered, resumed, host-away and welcome.hostAway', () => {
    expect(parseRelayFrame('{"type":"registered","version":0}').ok).toBe(true);
    expect(parseRelayFrame(JSON.stringify({ type: 'registered', version: 0, resumeToken: TOKEN_A, graceMs: 60000 })).ok).toBe(true);
    expect(parseRelayFrame(JSON.stringify({ type: 'resumed', version: 0, resumeToken: TOKEN_A, graceMs: 60000 })).ok).toBe(true);
    expect(parseRelayFrame(JSON.stringify({ type: 'host-away', graceMs: 60000 })).ok).toBe(true);
    expect(parseRelayFrame(JSON.stringify({ type: 'welcome', peerId: 'p1', hostAway: true })).ok).toBe(true);
  });

  it.each([
    ['registered with only a token', { type: 'registered', resumeToken: TOKEN_A }],
    ['registered with a bad token', { type: 'registered', resumeToken: 'short', graceMs: 1000 }],
    ['registered with a bad grace', { type: 'registered', resumeToken: TOKEN_A, graceMs: -1 }],
    ['resumed without a token', { type: 'resumed', graceMs: 1000 }],
    ['host-away without a grace', { type: 'host-away' }],
    ['host-away with an absurd grace', { type: 'host-away', graceMs: 10 ** 12 }],
    ['welcome with a non-boolean hostAway', { type: 'welcome', peerId: 'p1', hostAway: 'yes' }],
  ])('rejects %s', (_label, frame) => {
    expect(parseRelayFrame(JSON.stringify(frame)).ok).toBe(false);
  });
});

describe('SignalingClient: recovery is opt-in', () => {
  it('a host without options connects the legacy way and keeps no token', () => {
    const { c, ws } = client({ role: 'host' });
    expect(ws.url).toBe(`wss://relay.test/rooms/${ROOM}?role=host`);
    ws.open();
    ws.frame({ type: 'registered', version: 0 });
    expect(c.state).toBe('ready');
    expect(c.resumeToken).toBeNull();
    expect(c.graceMs).toBeNull();
    expect(ws.ops).toEqual([]);
  });

  it('recover: true asks for a recovery room and keeps the token and grace in memory (not in events)', () => {
    const { c, ws } = client({ role: 'host', recover: true });
    expect(ws.url).toBe(`wss://relay.test/rooms/${ROOM}?role=host&recover=1`);
    ws.open();
    ws.frame({ type: 'registered', version: 0, resumeToken: TOKEN_A, graceMs: 60000 });
    expect(c.resumeToken).toBe(TOKEN_A);
    expect(c.graceMs).toBe(60000);
    expect(JSON.stringify(c.events)).not.toContain(TOKEN_A);
  });

  it('recover: true against a relay without 7B (no token in registered): a plain legacy room, no token', () => {
    const { c, ws } = client({ role: 'host', recover: true });
    ws.open();
    ws.frame({ type: 'registered', version: 0 });
    expect(c.state).toBe('ready');
    expect(c.resumeToken).toBeNull();
  });

  it('a peer ignores recover and resume options', () => {
    const { ws } = client({ role: 'peer', recover: true, resumeToken: TOKEN_A });
    expect(ws.url).toBe(`wss://relay.test/rooms/${ROOM}?role=peer`);
    ws.open();
    expect(ws.ops).toEqual([]);
  });
});

describe('SignalingClient: resume', () => {
  it('the token goes in the first frame, never in the URL; the rotated token replaces it', () => {
    const { c, ws } = client({ role: 'host', resumeToken: TOKEN_A });
    expect(ws.url).toBe(`wss://relay.test/rooms/${ROOM}?role=host&resume=1`);
    expect(ws.url).not.toContain(TOKEN_A);
    ws.open();
    expect(ws.ops).toEqual([['send', JSON.stringify({ type: 'resume', token: TOKEN_A })]]);
    ws.frame({ type: 'resumed', version: 0, resumeToken: TOKEN_B, graceMs: 60000 });
    expect(c.state).toBe('ready');
    expect(c.events[0]).toEqual({ type: 'ready', peerId: null, resumed: true });
    expect(c.resumeToken).toBe(TOKEN_B);
    ws.frame({ type: 'peer-joined', peerId: 'p1' });
    expect(c.events.at(-1)).toEqual({ type: 'peer-joined', peerId: 'p1' });
  });

  it('a relay without 7B registers a new room instead of resuming: treated as refused', () => {
    const { c, ws } = client({ role: 'host', resumeToken: TOKEN_A });
    ws.open();
    ws.frame({ type: 'registered', version: 0 });
    expect(c.state).toBe('closed');
    expect(c.events.at(-1).error.code).toBe('resume-refused');
  });

  it.each([
    [4403, 'resume-refused'],
    [4408, 'host-expired'],
    [4411, 'host-replaced'],
  ])('close %i is reported as %s', (code, name) => {
    const { c, ws } = client({ role: 'host', resumeToken: TOKEN_A });
    ws.open();
    ws.closedByRelay(code);
    expect(c.events.at(-1).error.code).toBe(name);
  });
});

describe('SignalingClient: peers in recovery rooms', () => {
  it('welcome.hostAway and host-away are surfaced; a host signal clears hostAway', () => {
    const { c, ws } = client({ role: 'peer' });
    ws.open();
    ws.frame({ type: 'welcome', peerId: 'p1', version: 0, hostAway: true });
    expect(c.events[0]).toEqual({ type: 'ready', peerId: 'p1', hostAway: true });
    expect(c.hostAway).toBe(true);
    ws.frame({ type: 'signal', from: 'host', data: { kind: 'description' } });
    expect(c.hostAway).toBe(false);
    ws.frame({ type: 'host-away', graceMs: 60000 });
    expect(c.events.at(-1)).toEqual({ type: 'host-away', graceMs: 60000 });
    expect(c.state).toBe('ready');
  });

  it('a legacy welcome (no hostAway field) reads as host present', () => {
    const { c, ws } = client({ role: 'peer' });
    ws.open();
    ws.frame({ type: 'welcome', peerId: 'p1', version: 0 });
    expect(c.events[0]).toEqual({ type: 'ready', peerId: 'p1', hostAway: false });
  });
});

describe('SignalingClient.end()', () => {
  it('a ready host sends {type:"end"} and only then closes the socket; the token is forgotten', () => {
    const { c, ws } = client({ role: 'host', recover: true });
    ws.open();
    ws.frame({ type: 'registered', version: 0, resumeToken: TOKEN_A, graceMs: 60000 });
    c.end();
    expect(ws.ops).toEqual([
      ['send', '{"type":"end"}'],
      ['close', 1000, 'client closed'],
    ]);
    expect(c.resumeToken).toBeNull();
    expect(c.events.at(-1)).toEqual({ type: 'closed', error: null, code: null, reason: '' });
  });

  it('a legacy host sends end too (safe on old and new relays)', () => {
    const { c, ws } = client({ role: 'host' });
    ws.open();
    ws.frame({ type: 'registered', version: 0 });
    c.end();
    expect(ws.ops.map((o) => o[0])).toEqual(['send', 'close']);
  });

  it('a peer, or a host not yet registered, sends no end frame', () => {
    const peer = client({ role: 'peer' });
    peer.ws.open();
    peer.ws.frame({ type: 'welcome', peerId: 'p1', version: 0 });
    peer.c.end();
    expect(peer.ws.ops.map((o) => o[0])).toEqual(['close']);
    const host = client({ role: 'host' });
    host.c.end();
    expect(host.ws.ops.map((o) => o[0])).toEqual(['close']);
  });
});

describe('HostSession (7B)', () => {
  // A fake SignalingClient, so the options HostSession passes are visible.
  function fakeSignaling() {
    const made = [];
    const create = (options) => {
      const listeners = new Map();
      const s = {
        options,
        state: 'connecting',
        resumeToken: options.resumeToken || null,
        graceMs: null,
        calls: [],
        on(type, fn) {
          listeners.set(type, fn);
        },
        fire(type, detail) {
          listeners.get(type)?.(detail);
        },
        connect() {
          this.calls.push('connect');
        },
        end() {
          this.calls.push('end');
          this.state = 'closed';
        },
        close() {
          this.calls.push('close');
          this.state = 'closed';
        },
        sendSignal() {
          return true;
        },
      };
      made.push(s);
      return s;
    };
    return { made, create };
  }

  const session = (extra = {}) => {
    const { made, create } = fakeSignaling();
    const links = [];
    const s = new HostSession({
      relayUrl: 'wss://relay.test',
      createSignaling: create,
      resolveIce: async () => ({ iceServers: [], turn: 'unavailable' }),
      createLink: () => {
        const link = { start() {}, close() {}, handleSignal() {} };
        links.push(link);
        return link;
      },
      ...extra,
    });
    return { s, made, links };
  };

  it('recovery defaults to false: start() registers the legacy way', () => {
    const { s, made } = session();
    s.start();
    expect(made[0].options).toEqual({ relayUrl: 'wss://relay.test', roomId: s.roomId, role: 'host' });
    expect(s.resumeToken).toBeNull();
  });

  it('recovery: true asks for a recovery room; anything but true does not', () => {
    const on = session({ recovery: true });
    on.s.start();
    expect(on.made[0].options.recover).toBe(true);
    const odd = session({ recovery: 'yes' });
    odd.s.start();
    expect(odd.made[0].options.recover).toBeUndefined();
  });

  it('end() uses the signaling end() (the explicit end frame), not a bare close', () => {
    const { s, made } = session({ recovery: true });
    s.start();
    s.end();
    expect(made[0].calls).toEqual(['connect', 'end']);
  });

  it('resume() opens a resume connection for the given room; the token is read from the signaling, rotated', async () => {
    const { s, made, links } = session();
    const ready = [];
    s.on('ready', (d) => ready.push(d));
    expect(s.resume({ roomId: ROOM, resumeToken: TOKEN_A })).toBe(ROOM);
    expect(made[0].options).toEqual({ relayUrl: 'wss://relay.test', roomId: ROOM, role: 'host', resumeToken: TOKEN_A });
    made[0].state = 'ready';
    made[0].resumeToken = TOKEN_B;
    made[0].fire('ready', { peerId: null, resumed: true });
    expect(ready).toEqual([{ resumed: true }]);
    expect(s.resumeToken).toBe(TOKEN_B);
    made[0].fire('peer-joined', { peerId: 'p1' });
    made[0].fire('peer-joined', { peerId: 'p2' });
    await new Promise((r) => setTimeout(r, 0));
    expect(links).toHaveLength(2); // the replay goes through the normal peer path
    expect([...s.peers.keys()]).toEqual(['p1', 'p2']);
  });

  it('resume() refuses missing arguments and a session that is already active', () => {
    const { s } = session();
    expect(() => s.resume({ roomId: ROOM })).toThrow();
    s.start();
    expect(() => s.resume({ roomId: ROOM, resumeToken: TOKEN_A })).toThrow('already started');
  });
});

// 7C.2 moved the boundary: the DM's Live Share page (live-share-host.js) now opts into recovery rooms
// and resumes its own session after a reload; the development test page still never does.
describe('7C.2 boundary: only the Live Share page opts into recovery', () => {
  const sources = {
    host: readFileSync(new URL('../../js/live-share-host.js', import.meta.url), 'utf8'),
    dev: readFileSync(new URL('../../js/live-share-dev.js', import.meta.url), 'utf8'),
  };

  it('host: every HostSession opts into recovery, and the resume goes through the recovery record', () => {
    const calls = sources.host.match(/new HostSession\(\{[^}]*\}\)/g) || [];
    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) expect(call).toMatch(/recovery: true/);
    expect(sources.host).toMatch(/hostSession\.resume\(\{ roomId, resumeToken \}\)/);
    // The token reaches storage only through the recovery controller (sessionStorage), never localStorage.
    expect(sources.host).not.toMatch(/localStorage\s*[.[]/);
  });

  it('dev: the test host page is created without recovery, and nothing resumes', () => {
    const src = sources.dev;
    const calls = src.match(/new HostSession\(\{[^}]*\}\)/g) || [];
    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) expect(call).not.toMatch(/recover/);
    expect(src).not.toMatch(/\.resume\(\{/);
    expect(src).not.toMatch(/resumeToken/);
    expect(src).not.toMatch(/recover\s*:\s*true|recovery\s*:\s*true/);
  });
});
