/**
 * Local Live Share signaling relay for development and Playwright tests.
 *
 * Same wire protocol and room logic as the deployed Cloudflare relay (both use room-core.mjs).
 *
 *   node relay/node-relay.mjs [--port 8787]
 *
 * GET /health answers "ok"; WebSocket upgrades go to /rooms/<roomId>?role=host|peer (a host may add
 * &recover=1 or &resume=1: room-core.mjs, Milestone 7B).
 * GET /turn-credentials is the same TURN credential endpoint as the Cloudflare relay
 * (turn-credentials.mjs). It reads TURN_KEY_ID/TURN_KEY_API_TOKEN (real Cloudflare TURN) or
 * DEV_TURN_URLS/DEV_TURN_USERNAME/DEV_TURN_CREDENTIAL (a local TURN server) from the environment;
 * with neither it answers 503 and browsers continue STUN-only. LIVE_SHARE_ALLOWED_ORIGINS overrides
 * the page origins it serves (default: the development origins in cloudflare/wrangler.toml).
 *
 * Milestone 8 parity with the Cloudflare relay:
 *   - a WebSocket upgrade whose Origin header is not an allowed origin is refused (403), as the Worker
 *     refuses it. One deliberate difference: an upgrade with NO Origin header (a non-browser client,
 *     such as the Node test harnesses) is accepted here and refused by the Worker. Browsers always send
 *     Origin, and a non-browser client can claim any Origin anyway, so this is not a security boundary.
 *     To test from a phone on the same Wi-Fi, add the page's origin to LIVE_SHARE_ALLOWED_ORIGINS.
 *   - `/turn-credentials` is limited per client address (turn-credentials.mjs TURN_REQUEST_LIMIT, or
 *     LIVE_SHARE_TURN_REQUESTS_PER_MINUTE: the Playwright suite, all on one loopback address, raises it).
 */
import http from 'node:http';
import { pathToFileURL } from 'node:url';
import { WebSocketServer } from 'ws';
import { RelayRoom, RELAY_LIMITS, RELAY_RECOVERY, PHASE, createRelayStats, parseRoomRequest } from './room-core.mjs';
import { handleTurnCredentialRequest, isAllowedOrigin, createRequestLimiter, TURN_REQUEST_LIMIT, turnRequestLimitFrom } from './turn-credentials.mjs';

// The development origins of cloudflare/wrangler.toml's ALLOWED_ORIGINS (a unit test checks they agree).
export const DEV_ALLOWED_ORIGINS = 'http://localhost:3000,http://localhost:3100';

// `host` defaults to all interfaces (dual-stack), so both localhost/::1 and a phone on the same
// Wi-Fi can reach a development relay.
export function startRelay({
  port = 8787,
  host,
  limits = RELAY_LIMITS,
  recovery = RELAY_RECOVERY,
  // Ended recovery rooms kept as tombstones at once (memory bound); the oldest goes first.
  maxTombstones = 10000,
  now = () => Date.now(),
  turnEnv = process.env,
  allowedOrigins = process.env.LIVE_SHARE_ALLOWED_ORIGINS || DEV_ALLOWED_ORIGINS,
  fetchImpl = globalThis.fetch,
  turnRequestLimit = TURN_REQUEST_LIMIT,
} = {}) {
  const rooms = new Map(); // roomId -> RelayRoom
  const turnLimiter = createRequestLimiter({ ...turnRequestLimit, now });
  const timers = new Map(); // roomId -> timeout for the room's next deadline
  const tombstones = new Set(); // roomIds in PHASE.ENDED, oldest first
  const stats = createRelayStats();

  // After anything that may change a room: arm its next deadline (grace, tombstone, resume
  // handshake), track tombstones, and forget the room once nothing is left to keep.
  const sync = (roomId, room) => {
    clearTimeout(timers.get(roomId));
    timers.delete(roomId);
    if (rooms.get(roomId) !== room) return;
    if (room.phase === PHASE.ENDED) {
      tombstones.delete(roomId);
      tombstones.add(roomId);
      while (tombstones.size > maxTombstones) {
        const oldest = tombstones.values().next().value;
        tombstones.delete(oldest);
        const old = rooms.get(oldest);
        if (old && old.phase === PHASE.ENDED) {
          clearTimeout(timers.get(oldest));
          timers.delete(oldest);
          rooms.delete(oldest);
        }
      }
      if (rooms.get(roomId) !== room) return;
    } else {
      tombstones.delete(roomId);
    }
    if (room.isEmpty) {
      rooms.delete(roomId);
      return;
    }
    const deadline = room.nextDeadline();
    if (deadline !== null) {
      const timer = setTimeout(() => {
        timers.delete(roomId);
        room.onDeadline();
        sync(roomId, room);
      }, Math.max(0, deadline - now()));
      timer.unref?.();
      timers.set(roomId, timer);
    }
  };

  const server = http.createServer((req, res) => {
    const path = String(req.url || '').split('?')[0];
    if (path === '/health') {
      res.writeHead(200, { 'content-type': 'text/plain', 'access-control-allow-origin': '*' });
      return res.end('ok');
    }
    if (path === '/turn-credentials') {
      handleTurnCredentialRequest({ method: req.method, origin: req.headers.origin, clientKey: req.socket.remoteAddress }, turnEnv, {
        allowedOrigins,
        fetchImpl,
        limiter: turnLimiter,
        log: (reason) => console.warn(`turn-credentials: ${reason}`),
      }).then(({ status, headers, body }) => res.writeHead(status, headers).end(body));
      return;
    }
    res.writeHead(404).end();
  });

  // maxPayload makes ws drop oversized frames itself (close 1009) before buffering them whole.
  const wss = new WebSocketServer({ noServer: true, maxPayload: limits.maxMessageBytes * 2 });

  server.on('upgrade', (req, socket, head) => {
    // Node removes its own socket error handler on upgrade; without one, a reset on this socket
    // would be an uncaught 'error' event and end the process.
    socket.on('error', () => socket.destroy());
    let parsed = null;
    try {
      parsed = parseRoomRequest(new URL(req.url, 'http://relay.local'));
    } catch {
      // A malformed request target (e.g. "GET http://[/") makes new URL() throw.
    }
    if (!parsed) {
      socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
      return;
    }
    // Same check as the Worker's (see the header for the one deliberate difference: no Origin at all).
    if (req.headers.origin !== undefined && !isAllowedOrigin(req.headers.origin, allowedOrigins)) {
      socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      let room = rooms.get(parsed.roomId);
      if (!room) {
        room = new RelayRoom({ limits, recovery, now, stats });
        rooms.set(parsed.roomId, room);
      }
      const conn = {
        send: (text) => ws.send(text),
        close: (code, reason) => ws.close(code, reason),
      };
      const cleanup = () => {
        room.leave(conn);
        sync(parsed.roomId, room);
      };
      ws.on('message', (data, isBinary) => {
        room.receive(conn, isBinary ? data : data.toString('utf8'));
        sync(parsed.roomId, room);
      });
      ws.on('close', cleanup);
      ws.on('error', cleanup);
      room.join(conn, parsed.role, parsed.mode);
      sync(parsed.roomId, room);
    });
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      resolve({
        port: server.address().port,
        rooms,
        stats,
        close: () =>
          new Promise((done) => {
            for (const timer of timers.values()) clearTimeout(timer);
            timers.clear();
            for (const client of wss.clients) client.terminate();
            wss.close();
            server.close(() => done());
          }),
      });
    });
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const portArg = process.argv.indexOf('--port');
  const port = portArg > -1 ? Number(process.argv[portArg + 1]) : Number(process.env.PORT) || 8787;
  const turnRequestLimit = turnRequestLimitFrom(process.env.LIVE_SHARE_TURN_REQUESTS_PER_MINUTE);
  startRelay({ port, turnRequestLimit }).then(({ port: actual }) => {
    console.log(`Live Share relay listening on ws://localhost:${actual}`);
  });
}
