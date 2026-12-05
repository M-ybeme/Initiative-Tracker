/**
 * Live Share host session: one room on the relay and one PeerLink per player who joins it.
 *
 * This is the host flow of the Milestone 0 prototype, without any page UI, so the prototype page
 * (js/live-share-dev.js) and the Battle Map (js/battlemap-live-share.js) share it. It moves no
 * session content itself: the page decides what to send when a player's link opens.
 *
 *   start()   generate a room id, register it with the relay; returns the room id
 *   resume({roomId, resumeToken})  take over a recovery room as its host again (Milestone 7B); the
 *             relay replays peer-joined for every peer connected now, which prepares links as usual
 *   end()     tell the relay the session is over and close it first (players hear "host ended the
 *             session"), then close the links
 *
 * Host recovery is opt-in: `recovery: true` asks the relay for a recovery room. Default false, and the
 * production Live Share host does not pass it yet (Milestone 7C will). The resume token is held in
 * memory only (`resumeToken`, rotated on every resume) and is never in an event.
 *
 * Every player gets freshly fetched TURN credentials before its PeerLink is created; the player
 * sends nothing until the host's offer, so nothing is missed meanwhile.
 *
 * Events (on(type, fn)):
 *   state        {state}          signaling state
 *   ready        {resumed}        the room is registered (resumed: a resume succeeded)
 *   closed       {error}          the relay connection closed (error null after end())
 *   peer-joined  {peerId}         a player reached the room; its link is being prepared
 *   turn         {turn}           TURN availability for the connection being prepared (no credentials)
 *   peer-link    {peerId, link}   the player's PeerLink exists; subscribe, it starts right after
 *   peer-left    {peerId}         the player left the relay; its link is closed
 */
import { generateRoomId } from './room-id.js';
import { SignalingClient } from './signaling-client.js';
import { PeerLink } from './peer-link.js';
import { resolveIceServers } from './ice-config.js';

export class HostSession {
  constructor({
    relayUrl,
    recovery = false,
    linkOptions = {},
    resolveIce = () => resolveIceServers({ relayUrl }),
    createSignaling = (options) => new SignalingClient(options),
    createLink = (options) => new PeerLink(options),
  }) {
    this.relayUrl = relayUrl;
    this.recovery = recovery === true;
    this.linkOptions = linkOptions;
    this.resolveIce = resolveIce;
    this.createSignaling = createSignaling;
    this.createLink = createLink;
    this.signaling = null;
    this.roomId = null;
    this.peers = new Map(); // peerId -> { link }
    this.listeners = new Map();
  }

  on(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(fn);
  }

  emit(type, detail) {
    for (const fn of this.listeners.get(type) || []) fn(detail);
  }

  get active() {
    return !!this.signaling && this.signaling.state !== 'closed';
  }

  /** The current resume token of a recovery room (null for a legacy room). In memory only. */
  get resumeToken() {
    return (this.signaling && this.signaling.resumeToken) || null;
  }

  /** The relay's authoritative grace period for this recovery room, or null. */
  get graceMs() {
    return (this.signaling && this.signaling.graceMs) || null;
  }

  start() {
    if (this.active) throw new Error('HostSession already started');
    this.roomId = generateRoomId();
    const options = { relayUrl: this.relayUrl, roomId: this.roomId, role: 'host' };
    if (this.recovery) options.recover = true;
    this.open(options);
    return this.roomId;
  }

  resume({ roomId, resumeToken }) {
    if (this.active) throw new Error('HostSession already started');
    if (typeof roomId !== 'string' || typeof resumeToken !== 'string') throw new Error('HostSession.resume() needs a roomId and a resumeToken');
    this.roomId = roomId;
    this.open({ relayUrl: this.relayUrl, roomId, role: 'host', resumeToken });
    return roomId;
  }

  open(options) {
    const signaling = this.createSignaling(options);
    this.signaling = signaling;
    signaling.on('state', ({ state }) => this.emit('state', { state }));
    signaling.on('ready', ({ resumed = false } = {}) => this.emit('ready', { resumed }));
    signaling.on('peer-joined', ({ peerId }) => this.addPeer(peerId));
    signaling.on('peer-left', ({ peerId }) => this.dropPeer(peerId));
    signaling.on('signal', ({ from, data }) => {
      const entry = this.peers.get(from);
      if (entry && entry.link) entry.link.handleSignal(data);
    });
    signaling.on('closed', ({ error, code }) => {
      if (error) for (const peerId of [...this.peers.keys()]) this.dropPeer(peerId);
      this.emit('closed', { error, code });
    });
    signaling.connect();
  }

  async addPeer(peerId) {
    const entry = { link: null };
    this.peers.set(peerId, entry);
    this.emit('peer-joined', { peerId });
    const { iceServers, turn } = await this.resolveIce();
    this.emit('turn', { turn });
    const session = this.signaling;
    if (this.peers.get(peerId) !== entry || !session || session.state !== 'ready') return; // left or ended meanwhile
    const link = this.createLink({ role: 'host', sendSignal: (data) => session.sendSignal(data, peerId), iceServers, ...this.linkOptions });
    entry.link = link;
    this.emit('peer-link', { peerId, link });
    link.start();
  }

  dropPeer(peerId) {
    const entry = this.peers.get(peerId);
    if (!entry) return;
    this.peers.delete(peerId);
    if (entry.link) entry.link.close();
    this.emit('peer-left', { peerId });
  }

  end() {
    if (!this.signaling) return;
    // End at the relay first so players get "host ended the session" rather than a bare channel close,
    // and a recovery room ends at once instead of waiting for a host that isn't coming back.
    this.signaling.end();
    for (const peerId of [...this.peers.keys()]) this.dropPeer(peerId);
  }
}
