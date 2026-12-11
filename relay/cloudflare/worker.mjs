/**
 * Deployed Live Share signaling relay: Cloudflare Worker + one Durable Object per room.
 *
 * The Worker validates the request and routes it to the room's Durable Object (named by room id);
 * the Durable Object holds that room's WebSockets and runs the shared room logic in
 * ../room-core.mjs, exactly as the local Node relay does.
 *
 * Sockets are plain (non-hibernating) WebSockets held in memory: while any socket is open the object
 * stays alive. Legacy rooms store nothing and live only while their sockets are open.
 *
 * Milestone 7B, recovery rooms (opt-in, room-core.mjs): the room's durable record (recovery phase,
 * the resume token's SHA-256 verifier, the grace deadline or the tombstone's end; never the raw token,
 * never sockets or game state) is kept in Durable Object storage under RECORD_KEY, and the room's next
 * deadline is the object's alarm. So a recovery host that leaves a room with no peers can resume it
 * even if the object was evicted meanwhile: the constructor restores the record, and the alarm ends
 * the grace (or the tombstone) at the stored time. Durable Object output gates hold outgoing messages
 * until pending storage writes are confirmed, so a host never receives a token whose verifier was not
 * stored.
 *
 * Milestone 8: peer joins per room are budgeted in room-core.mjs (RELAY_LIMITS.joinBurst), the same for
 * both runtimes. `/turn-credentials` requests are limited per client address (CF-Connecting-IP) by one
 * limiter per isolate (turn-credentials.mjs; the LIVE_SHARE_TURN_REQUESTS_PER_MINUTE var changes the
 * limit, as for the Node relay). Sockets stay non-hibernating: a room holds at most 1 host, 8 peers and
 * 4 waiting resumes, and an idle legacy room keeps nothing. Account-wide connection limits are the
 * platform's (Cloudflare), not this code's.
 *
 * `GET /turn-credentials` is a separate, stateless route (../turn-credentials.mjs): it mints
 * short-lived Cloudflare Realtime TURN credentials from the TURN_KEY_ID / TURN_KEY_API_TOKEN Wrangler
 * secrets. It never touches the Durable Objects, and TURN traffic itself never passes through here.
 */
import { RelayRoom, RELAY_RECOVERY, DURABLE_RECORD_KEY as RECORD_KEY, createRelayStats, parseRoomRequest } from '../room-core.mjs';

// The Worker entrypoint may export only handlers and Durable Object classes (workerd refuses to load a
// module whose entrypoint exports anything else), so shared constants live in room-core.mjs.
import { handleTurnCredentialRequest, isAllowedOrigin, createRequestLimiter, turnRequestLimitFrom } from '../turn-credentials.mjs';

// One per isolate (Milestone 8): bounded (TURN_REQUEST_LIMIT.maxClients keys), never logged. Made on the
// first request, since `env` (LIVE_SHARE_TURN_REQUESTS_PER_MINUTE) is only known then; remade only if
// that value differs (it doesn't within a deployment).
let turnLimiter = null;
let turnLimiterFor;
function turnLimiterOf(env) {
  const value = env.LIVE_SHARE_TURN_REQUESTS_PER_MINUTE;
  if (!turnLimiter || turnLimiterFor !== value) {
    turnLimiter = createRequestLimiter(turnRequestLimitFrom(value));
    turnLimiterFor = value;
  }
  return turnLimiter;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/health') {
      return new Response('ok', { headers: { 'access-control-allow-origin': '*' } });
    }
    if (url.pathname === '/turn-credentials') {
      const { status, headers, body } = await handleTurnCredentialRequest(
        { method: request.method, origin: request.headers.get('Origin'), clientKey: request.headers.get('CF-Connecting-IP') },
        env,
        { allowedOrigins: env.ALLOWED_ORIGINS, limiter: turnLimiterOf(env), log: (reason) => console.warn(`turn-credentials: ${reason}`) }
      );
      return new Response(body, { status, headers });
    }

    const parsed = parseRoomRequest(url);
    if (!parsed) return new Response('Not found', { status: 404 });
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('Expected a WebSocket upgrade', { status: 426 });
    }
    if (!isAllowedOrigin(request.headers.get('Origin'), env.ALLOWED_ORIGINS)) {
      return new Response('Origin not allowed', { status: 403 });
    }

    const stub = env.ROOMS.get(env.ROOMS.idFromName(parsed.roomId));
    return stub.fetch(request);
  },
};

// isAllowedOrigin: browsers always send Origin on WebSocket upgrades and cross-origin fetches. This
// stops other websites from using the relay from their visitors' browsers; it is not
// authentication (non-browser clients can set it).

export class RelayRoomObject {
  // The runtime passes (ctx, env); `options` exists for tests (a fake clock, short durations).
  constructor(ctx, env, { now = () => Date.now(), recovery = RELAY_RECOVERY } = {}) {
    this.ctx = ctx;
    this.env = env;
    this.stats = createRelayStats();
    this.room = new RelayRoom({ now, recovery, stats: this.stats });
    this.written = null; // JSON of the stored record (null: nothing stored)
    this.alarmAt = null; // the alarm this object last set (undefined: unknown, set it again)
    this.syncing = Promise.resolve();
    ctx.blockConcurrencyWhile(async () => {
      const record = await ctx.storage.get(RECORD_KEY);
      if (record) {
        this.written = JSON.stringify(record);
        this.alarmAt = undefined;
        this.room.restore(record);
      }
      await this.writeState();
    });
  }

  async fetch(request) {
    const parsed = parseRoomRequest(new URL(request.url));
    if (!parsed) return new Response('Not found', { status: 404 });

    const [client, server] = Object.values(new WebSocketPair());
    server.accept();
    this.attach(server, parsed);
    return new Response(null, { status: 101, webSocket: client });
  }

  /** Wire one accepted server-side WebSocket into the room. */
  attach(server, parsed) {
    const conn = {
      send: (text) => server.send(text),
      close: (code, reason) => server.close(code, reason),
    };
    const cleanup = () => {
      this.room.leave(conn);
      this.sync();
    };
    server.addEventListener('message', (event) => {
      this.room.receive(conn, event.data);
      this.sync();
    });
    server.addEventListener('close', () => {
      cleanup();
      // Complete the closing handshake (older compatibility dates do not reply automatically).
      try {
        server.close(1000, 'closed');
      } catch {}
    });
    server.addEventListener('error', cleanup);
    this.room.join(conn, parsed.role, parsed.mode);
    this.sync();
  }

  // The stored deadline came due (or an older alarm fired late: then nothing is due and nothing happens).
  async alarm() {
    this.alarmAt = undefined; // a fired alarm is gone; set the next one again if there is one
    this.room.onDeadline();
    await this.sync();
  }

  /** Persist the room's durable record and alarm after a change (writes are serialized, in order). */
  sync() {
    this.syncing = this.syncing.then(() => this.writeState()).catch((error) => console.warn(`relay storage: ${error && error.name}`));
    return this.syncing;
  }

  async writeState() {
    const record = this.room.durableRecord();
    const text = record ? JSON.stringify(record) : null;
    if (text !== this.written) {
      this.written = text;
      if (record) await this.ctx.storage.put(RECORD_KEY, record);
      else await this.ctx.storage.delete(RECORD_KEY);
    }
    const deadline = this.room.nextDeadline();
    if (deadline !== this.alarmAt) {
      this.alarmAt = deadline;
      if (deadline === null) await this.ctx.storage.deleteAlarm();
      else await this.ctx.storage.setAlarm(deadline);
    }
  }
}
