/**
 * Live Share signaling client: one WebSocket to the relay for one room, as host or peer.
 *
 * It only moves WebRTC negotiation messages; it never carries session content. Its failures are
 * reported as `signaling` problems with a specific code, so the diagnostics can tell "could not
 * reach the room" apart from "reached the room but WebRTC could not connect" (peer-link.js).
 *
 * Events (subscribe with on(type, fn)):
 *   state        {state}                 'connecting' | 'ready' | 'closed'
 *   ready        {peerId, resumed, hostAway}  registered with the room (peerId is null for the host;
 *                                        resumed: a host resume succeeded; hostAway: a peer joined a
 *                                        recovery room whose host is away)
 *   peer-joined  {peerId}                host only
 *   peer-left    {peerId}                host only
 *   signal       {from, data}            negotiation payload from the other side (validate it!)
 *   host-away    {graceMs}               peer only, recovery rooms: the host may come back within graceMs
 *   closed       {error, code, reason}   error is null after close() or a normal end
 *
 * Host recovery (Milestone 7B; opt-in, off by default). A host created with `recover: true` asks the
 * relay for a recovery room (`&recover=1`); a relay that supports it answers with a resume token,
 * kept here in memory only (`resumeToken`, `graceMs`; null/null for a legacy room or an older relay).
 * A host created with `resumeToken` resumes that room instead (`&resume=1`): the token goes in the
 * first frame, never in the URL, and the relay's rotated token replaces it. `end()` tells the relay
 * the session is over on purpose (no grace), then closes.
 */
import { parseRelayFrame } from './protocol.js';

// Must match CLOSE in relay/room-core.mjs.
const CLOSE_ERRORS = {
  4400: { code: 'bad-request', message: 'The relay rejected a malformed request.' },
  4403: { code: 'resume-refused', message: 'The relay refused to resume this room.' },
  4408: { code: 'host-expired', message: 'The host did not come back in time.' },
  4404: { code: 'no-host', message: 'No host is sharing this room. The link may be old, or the host has not started yet.' },
  4409: { code: 'host-exists', message: 'This room already has a host.' },
  4410: { code: 'host-left', message: 'The host ended the session.' },
  4411: { code: 'host-replaced', message: 'Another page resumed this room as its host.' },
  4413: { code: 'too-large', message: 'A message was too large for the relay.' },
  4429: { code: 'rate-limited', message: 'Too many messages or connection attempts reached the relay. Try again in a moment.' },
  4503: { code: 'room-full', message: 'The room is full.' },
};

export class SignalingClient {
  constructor({ relayUrl, roomId, role, recover = false, resumeToken = null, WebSocketImpl = globalThis.WebSocket, connectTimeoutMs = 10000 }) {
    this.relayUrl = relayUrl;
    this.roomId = roomId;
    this.role = role; // 'host' | 'peer'
    this.mode = role === 'host' && resumeToken ? 'resume' : role === 'host' && recover === true ? 'recover' : null;
    this.resumeToken = this.mode === 'resume' ? resumeToken : null; // never sent in the URL
    this.graceMs = null;
    this.hostAway = false;
    this.WebSocketImpl = WebSocketImpl;
    this.connectTimeoutMs = connectTimeoutMs;
    this.state = 'idle';
    this.peerId = null;
    this.lastError = null;
    this.listeners = new Map();
    this.ws = null;
    this.timer = null;
    this.hostLeft = false;
  }

  on(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(fn);
    return () => this.listeners.get(type).delete(fn);
  }

  emit(type, detail) {
    for (const fn of this.listeners.get(type) || []) fn(detail);
  }

  setState(state) {
    this.state = state;
    this.emit('state', { state });
  }

  connect() {
    if (this.state !== 'idle') throw new Error('SignalingClient.connect() called twice');
    this.setState('connecting');
    const capability = this.mode === 'recover' ? '&recover=1' : this.mode === 'resume' ? '&resume=1' : '';
    const url = `${this.relayUrl}/rooms/${encodeURIComponent(this.roomId)}?role=${this.role}${capability}`;
    let opened = false;
    try {
      this.ws = new this.WebSocketImpl(url);
    } catch {
      this.finish({ code: 'unreachable', message: 'The relay address is invalid.' });
      return;
    }
    this.timer = setTimeout(() => {
      this.finish({ code: 'timeout', message: 'Timed out waiting for the relay.' });
    }, this.connectTimeoutMs);

    this.ws.onopen = () => {
      opened = true;
      // A resume must prove the token before anything else; it is the first and only frame until `resumed`.
      if (this.mode === 'resume') this.ws.send(JSON.stringify({ type: 'resume', token: this.resumeToken }));
    };
    this.ws.onmessage = (event) => this.handleFrame(event.data);
    this.ws.onclose = (event) => {
      const known = CLOSE_ERRORS[event.code];
      let error = null;
      if (this.hostLeft || event.code === 4410) error = CLOSE_ERRORS[4410];
      else if (known) error = known;
      else if (!opened) error = { code: 'unreachable', message: 'Could not reach the relay (offline, blocked, or wrong address).' };
      else if (this.state !== 'closed') error = { code: 'relay-disconnected', message: `Lost the connection to the relay (code ${event.code}).` };
      this.finish(error, event.code, event.reason);
    };
    // onerror is always followed by onclose, which carries the useful information.
    this.ws.onerror = () => {};
  }

  handleFrame(raw) {
    const parsed = parseRelayFrame(raw);
    if (!parsed.ok) {
      this.lastError = { code: 'protocol', message: `Ignored a relay frame: ${parsed.error}` };
      return;
    }
    const msg = parsed.message;
    switch (msg.type) {
      case 'registered':
        if (this.role !== 'host' || this.state !== 'connecting') break;
        // A relay without 7B ignores `&resume=1` and would register a brand-new, empty room: that is
        // not the room being resumed, so it is a refusal.
        if (this.mode === 'resume') return void this.finish(CLOSE_ERRORS[4403], 4403, 'not resumed');
        if (this.mode === 'recover' && msg.resumeToken) {
          this.resumeToken = msg.resumeToken;
          this.graceMs = msg.graceMs;
        }
        this.becomeReady({ peerId: null, resumed: false });
        break;
      case 'resumed':
        if (this.mode !== 'resume' || this.state !== 'connecting') break;
        this.resumeToken = msg.resumeToken; // rotated: the token this page presented no longer works
        this.graceMs = msg.graceMs;
        this.becomeReady({ peerId: null, resumed: true });
        break;
      case 'welcome':
        if (this.role !== 'peer' || this.state !== 'connecting') break;
        this.peerId = msg.peerId;
        this.hostAway = msg.hostAway === true;
        this.becomeReady({ peerId: this.peerId, hostAway: this.hostAway });
        break;
      case 'host-away':
        if (this.role !== 'peer') break;
        this.hostAway = true;
        this.emit('host-away', { graceMs: msg.graceMs });
        break;
      case 'peer-joined':
      case 'peer-left':
        if (this.role === 'host') this.emit(msg.type, { peerId: msg.peerId });
        break;
      case 'signal':
        if (this.role === 'peer' && msg.from === 'host') this.hostAway = false; // a resumed host signals again
        this.emit('signal', { from: msg.from, data: msg.data });
        break;
      case 'host-left':
        this.hostLeft = true;
        break;
      case 'error':
        this.lastError = { code: String(msg.code || 'relay-error'), message: String(msg.message || '') };
        break;
    }
  }

  becomeReady(detail) {
    clearTimeout(this.timer);
    this.setState('ready');
    this.emit('ready', detail);
  }

  sendSignal(data, to) {
    if (this.state !== 'ready') return false;
    const frame = this.role === 'host' ? { type: 'signal', to, data } : { type: 'signal', data };
    this.ws.send(JSON.stringify(frame));
    return true;
  }

  close() {
    this.finish(null);
  }

  /**
   * Host only: the session is over on purpose. The relay ends the room at once (players get
   * host-left / 4410; a recovery room gets no grace and its resume token stops working), then the
   * socket closes. A relay without 7B treats the frame as unknown and closes the host, which ends the
   * room the same way.
   */
  end() {
    if (this.role === 'host' && this.state === 'ready' && this.ws) {
      try {
        this.ws.send(JSON.stringify({ type: 'end' }));
      } catch {}
    }
    this.resumeToken = null;
    this.finish(null);
  }

  finish(error, code = null, reason = '') {
    if (this.state === 'closed') return;
    clearTimeout(this.timer);
    if (error) this.lastError = error;
    const ws = this.ws;
    if (ws) {
      ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
      try {
        ws.close(1000, 'client closed');
      } catch {}
    }
    this.setState('closed');
    this.emit('closed', { error, code, reason });
  }
}
