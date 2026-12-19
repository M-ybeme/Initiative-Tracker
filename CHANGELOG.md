# Changelog

All notable changes to The DM's Toolbox are documented here.
The format is based on Keep a Changelog, and this project adheres to Semantic Versioning.

## Version Series Overview

The DM's Toolbox has evolved through focused feature releases. Minor versions (2.x.0) introduce major new systems; patch versions (2.3.x) add features and fixes to the current focus area.

- **2.4.x**: Live Share (in development) — the DM's Live Share session page, player pings, automatic player reconnect and DM page refresh recovery, and production networking hardening (relay and TURN limits, abuse controls, large-background profiling)
- **2.3.x**: Shop Generator overhaul — Shopkeeper DM Notes with 20 wants / 20 hooks / 20 rumors per settlement tier across all 30 shop types, restock timers, stock depletion, Sell to Shop, item search/filter; Name Generator UX — lock tiles, quick-count chips, Enter shortcut, in-results filter; Tavern Generator UX — per-section reroll/copy/collapse, quick presets, Advanced settings panel, patron NPC expansion
- **2.2.x**: Compendium overhaul (pins, Conditions tab, keyboard shortcuts); Journal TipTap editor with wikilinks/backlinks; Loot Generator weapons & armor, per-item reroll, new hoard templates, Markdown export, modularization
- **2.1.x**: Characters, Battle Map, and Encounter Builder UX overhauls; Initiative Tracker reaction/legendary-action tracking
- **2.0.x**: Starting equipment selection, subclass cantrips, feat UI, ability check rolls, custom monster creator, and content pack integration
- **1.11.x**: Journal system with rich text editor, import/export (Word/PDF/TXT/Markdown), and Battle Map → Initiative Tracker integration
- **1.10.x**: Full character manager with multiclass support, spell learning, subclass selection, and character sheet export
- **1.9.x**: Battle map measurement tools, persistent fog shapes, and generator integration across NPC/Tavern/Shop systems
- **1.8.x**: Spell database expansion to 432+ spells, inventory management, loot generator overhaul, and character token generation

**Current version: 2.4.2 (December 2026, not yet tagged)**

---

## [Unreleased]

## [2.4.2] - 2026-12-19 (not yet tagged)
**Bug fixes from the December polish review**

### Fixed
- **Compendium:** the first spell list no longer shows non-SRD spells; the SRD filter now runs before any page draws its lists.
- **Encounter Builder:** XP and difficulty use the monster's published CR, or the one picked in the editor. The estimate from its stats, which counted an Acolyte as CR 0, is used only when there is no stated CR and is now labelled "est." CR 21-30 monsters are worth XP too (they counted as 0).
- **Tavern → NPC Generator:** "Open in NPC Gen" opens with that NPC instead of a random batch.
- **Battle Map → Initiative Tracker:** "Add to Initiative" keeps the token's current HP (0 included). Tokens are added as NPCs, and tokens newly sent from the Character Manager as PCs.
- **Battle Map:** placing, deleting, duplicating or selecting a token shows on the map at once, not after the next pan or zoom. On phones the menu button no longer covers the Fog tab.
- **Loot Generator:** Clear and Download .md can be clicked again at about 1024 px wide.
- **Help and notes side panels:** the Close button is no longer hidden behind the navbar.
- **Home page:** the privacy line now says the site counts page views anonymously with GoatCounter.

## [2.4.1] - 2026-12-11 (not yet tagged)
**Live Share: the session panel on the Battle Map, and player pings on the DM's map**

### Live Share (in development)
- **Live Share panel:** the Battle Map's **Live Share** button now opens a panel on the right of the map (a sheet from the bottom on phones) holding the Live Share page itself: Start and End Session, the join link, seats, password and lock. No second tab to manage. Close it with ✕, Esc or the button: Live Share keeps running and players stay connected, and the button shows the session in short ("2 players · Sharing", "Not running", "Another tab shares"). Opening the panel starts nothing by itself.
- **Pings on the DM's map:** when a player pings the map, the DM's Battle Map shows it too, with the seat's name, at that spot for about three seconds, whether the panel is open or closed. Only pings Live Share accepted from a joined player appear (never from a waiting, removed or rate-limited player); nothing is saved or replayed, and ending the session clears them.
- **Reloading the Battle Map** brings a panel-run session back by itself, through the existing host recovery (players keep their seats). Closing the Battle Map ends it unless it is reopened within about a minute.
- The standalone Live Share page (`/live-share`) still works; only one page runs Live Share at a time, and the other says so.
- The floating Live Share card in the Battle Map's corner is gone: its lines (what players have, unsaved edits private, Publish from this tab) are in the panel.

### Technical
- Session authority is unchanged: the embedded page is the session host (Web Lock, room, players, recovery record) exactly as in its own tab, and the Battle Map only publishes over the surface boundary. `?embedded=1` changes presentation only.
- Surface boundary: new targeted host → surface `player-ping { surface, id, x, y, seat: { id, name } }`, sent after the host accepts a ping, to the active compatible publisher only (ADR §6.16).
- New `js/modules/live-share/live-share-panel.js`; the drawer is hidden with `visibility` and `inert`, never by unloading the frame.
- Tests: `live-share-panel.test.js` (new), ping and boundary unit tests, `live-share-entry.spec.js` (rewritten for the panel: 9 tests), DM-side checks in `live-share-map-ping.spec.js`, and the host UX and Battle Map session specs updated for the panel. Chromium only; Safari, Firefox and mobile not validated for these changes.

## [2.4.0] - 2026-12-11 (release candidate, not yet tagged)
**Live Share: the DM's session page, pings, reconnect and refresh recovery, and networking hardening (Milestones 5C, 6, 7 and 8)**

### Live Share (in development)
- **Where to find it:** the Battle Map has a **Live Share** button next to Save, above the map (on phones too, without opening Controls). It opens the Live Share page in a new tab, or switches to it if this Battle Map opened it; press **Start Session** there and share the join link. Opening it starts nothing by itself, and if Live Share is already open in another tab the Battle Map says so instead of opening a second one.
- Milestone 7A.2: players get their seat back by themselves. Reloading the player page, or losing the connection for a moment (a phone switching networks, a laptop waking up), now reconnects to the same seat with no DM help, as long as the DM's Live Share page is still open. While it reconnects the last map stays on screen, marked as not live.
- If it can't reconnect within about two minutes, the page says so and offers **Try again**. Retries pause while the page is in the background and resume as soon as it's shown again.
- Leaving, or being kicked, reset or disabled, never reconnects, not even after a reload. If the seat can't be given back (for example the same seat was reclaimed from another tab), the page says "Your previous seat can no longer be restored." and shows the normal join form.
- The page remembers the seat only for this browser tab (closing the tab forgets it), and never the password.
- Milestone 7A.3: after reconnecting, the map catches up properly. Images the player already had aren't downloaded again, an image that was still on its way when the connection dropped is fetched again instead of staying on "Loading the map image…", and the player's zoom and position are kept.
- Milestone 7B (no visible change yet): the Live Share relay can now keep a room open for a minute while the DM's page reconnects, and let it take the room back. Nothing uses this yet: closing or reloading the Live Share tab still ends the session for everyone, exactly as before.
- Milestone 7C.1 (no visible change): the DM's Live Share page no longer keeps the room password or the players' seat keys in readable form, only one-way checks of them, ready for surviving a page reload later. Setting or changing a password may take a split second longer. Reloading the Live Share tab still ends the session, exactly as before.
- Milestone 7C.2: reloading the DM's Live Share tab no longer ends the session. The page takes the same session back by itself: same join link, same seats, password and lock. Players see "The DM's Live Share page is reconnecting…" for a few seconds and then get their seats back without doing anything. An open Battle Map shares its saved map again by itself (no need to save again); if the Battle Map was closed, the page says "Nothing is being shared. Open the Battle Map to share your saved map again."
- Closing or leaving the Live Share tab without **End Session** now keeps the session for about a minute. If you reopen Live Share in the same tab in time, it continues; if not, players see "The DM's Live Share page didn't come back, so the session ended." **End Session** still ends it at once, for good. The browser still asks before you reload or close a live session.
- If the browser won't let Live Share save the session for a reload (for example, storage is blocked), the page says "Refresh recovery unavailable", and reloading ends the session as before. If a session can't be taken back, the page says "Could not recover the previous Live Share session." and offers **Start Session**; it never starts a new session by itself.
- A second Live Share tab waits while the first one reloads ("Live Share is recovering in another tab") instead of taking over. It can't continue the first tab's session.
- Milestone 7D: in Firefox, leaving the DM's Live Share tab (going to another site, or Back) and coming back within about a minute now continues the session, as it already did in Chrome. Before, Firefox ended it the moment you left.
- In Firefox, players now see "The DM's Live Share page is reconnecting…" when the DM's page goes away, and notice a dropped connection. Before, a Firefox player could stay on "connected" until the session expired.
- Milestone 8: Live Share copes better with bad networks. If the connection to the DM dies and the browser reports it only as a failed connection (seen when a TURN relay dropped the connection), the player page now notices and reconnects by itself, and the map image finishes. Before, it could stay on "Connected" with "Loading the map image…" forever.
- Reloading the DM's Live Share tab no longer makes the Battle Map rebuild the shared map image (a couple of seconds of work on a large map); the same image is shared again as it is.
- A player who has been connected for hours keeps the TURN relay after the DM's tab reloads: the player page fetches fresh relay credentials while the DM's page is away.
- If the relay refuses TURN credentials because too many were asked for from the same network, the page says so, and direct connections still work.
- Milestone 6: players can ping the map. Click or tap a spot on the shared Battle Map and every player in the session sees a marker there for a few seconds, with your seat's name. It lands on the same spot of the map for everyone, whatever their own pan, zoom or screen size. Dragging still pans and pinching still zooms; neither pings.
- Pings go through the DM's browser, which checks that the player has joined, that the spot is on the shared map, and that they aren't pinging too fast (4 every 4 seconds per player). Extra clicks are simply ignored. Players waiting to join never see pings.
- Pings are only for the moment: they aren't saved, don't change the map, and players who join later don't see earlier ones. Locking the room or changing the password doesn't stop players already in the session from pinging. The DM's Battle Map doesn't show pings.
- Milestone 5C: the Live Share page is now a page a DM can run a session from, in plain words. It shows the session's status (Not running, Live, Session ended, or what went wrong) with **Start Session** and **End Session**, the join link (hidden until you choose **Show Join Link**; **Copy Join Link** copies it without showing it), the players, room access and what's being shared. Technical details moved into a collapsed "Troubleshooting details" section.
- Seats show their state (Available, Joined, Disconnected — seat reserved, Disabled) with only the actions that apply. Rename edits in place. Kicking a player, or resetting or disabling a seat someone is in, asks first; Kick says it isn't a ban. If that player leaves and someone else takes the seat while you're deciding, confirming does nothing and tells you the seat changed. A seat's buttons stay in the same place when its state changes, so a click never lands on a different action. A disconnected player's seat stays reserved, and **Reset Seat** is the highlighted action to let them join again.
- Sessions still start with no seats, but the page says so next to the join link, and **Add Seat** suggests "Player 1", "Player 2"… so one click adds a seat.
- The password has **Set**, **Change** and **Remove Password**. It's typed hidden (you can show it while typing), saved exactly as typed, and then cleared from the page. **Lock Room** / **Unlock Room** is separate, and says players already in the session stay.
- The counts say how many players joined, how many are waiting to join, and how many seats are reserved for disconnected players.
- **Sharing** says what players see: your saved Battle Map, that it's being prepared, that the Battle Map has nothing saved yet, or that it's closed and players still see the last map. **Open Battle Map** opens it in its own tab, or switches to the one it opened, without reloading it; if you already have the Battle Map open in a tab it can't switch to, it says so instead of opening a second one.
- While a session is live, closing or reloading the Live Share tab asks first (the browser's own "leave this page?" dialog). It doesn't ask before you start, after you end, in a second Live Share tab, or when you close the Battle Map.
- A second Live Share tab says Live Share is already open in another tab and offers no controls.
- The Battle Map's Live Share panel is simpler. It shows how many players joined, whether this tab is the one sharing, whether players have your last save, and a note while you have unsaved edits ("they stay private until you save"). **Open Live Share** no longer opens a second Live Share tab when one is already open in a tab it can't switch to; it says where Live Share is instead.

### Internal
- Live Share Milestone 7A.1: a valid seat credential now reclaims its seat even while the old connection still looks connected. The first valid reclaim wins and rotates the credential, so the old one is refused (`invalid-credential`). The replaced connection is closed quietly, with no "removed" message, and leaves the map and asset senders. Nothing it sends or reports afterwards changes the new player's seat. No player page uses this yet: automatic reconnect comes next. Unit tests (`live-share-seat-takeover.test.js`, new cases in `live-share-admission.test.js`) and a real-peer browser test. Design note: relay recovery (7B) will be opt-in per host, so older hosts and players keep today's behavior.
- Live Share Milestone 7A.2: the player page's seat recovery record (`seat-recovery-store.js`, sessionStorage, one record, strict parse), a bounded visibility-aware retry scheduler (`reconnect-scheduler.js`) and the recovery controller (`player-recovery.js`) with explicit transient/definitive tables for rejoin refusals and relay closes. The player page now opens, retires and reopens transports, each with a generation number that every callback checks. Snapshot revision-floor and asset-cache reset on reconnect are left to 7A.3. Unit tests for all three modules and a new real-peer spec (`live-share-reconnect.spec.js`).
- Live Share Milestone 7A.3: each new admission starts a new receive epoch on the player. The snapshot receiver's `resetForAdmission()` lowers the revision floor, ready for a host whose revisions restart (7C). The asset cache's `resetTransport()` clears transfer state (waiting, partial, verifying, tries, failures, superseded), keeps verified assets, and discards hash checks from before the reset (transport epoch). Both run when the host accepts the join, never when an attempt starts. No host change. With 7A.1–7A.3, player reconnect (7A) is complete; Milestone 7 continues with 7B. Unit tests (`live-share-transport-reset.test.js`) and real-peer reconnect tests.
- Live Share Milestone 7B: relay host recovery primitives, opt-in per room (`?role=host&recover=1`; legacy rooms are unchanged). Recovery rooms get a 256-bit resume token (stored as SHA-256 only) and a 60 s grace on unexpected host loss (`host-away`; peers stay; signals dropped, not queued), resume with `?role=host&resume=1` and the token as the first frame (rotated on every resume, one winner, a half-open old host replaced with 4411, `peer-joined` replayed for current peers), an explicit `end` frame (immediate), 4408 on expiry, 4403 for every refused resume, and a 15-minute tombstone. Node relay timers with bounded tombstones; the Cloudflare Durable Object stores the record and uses an alarm so a zero-peer grace survives eviction. `SignalingClient` / `HostSession` gain `recover`, `resume()` and `end()`; `HostSession` sends `end` before closing. The production host does not opt in (a unit and a browser test check it). Unit, Durable Object, real-WebSocket and browser tests.
- Live Share Milestone 7C.1: admission export/restore. The admission model keeps seat credentials as SHA-256 verifiers (`credential-verifier.js`) and the room password as a PBKDF2-HMAC-SHA-256 verifier (`password-verifier.js`: 600 000 iterations, 16-byte salt, exact UTF-16LE bytes). `exportRecoveryState()` returns a JSON-safe, detached record (`v`, `nextSeat`, `locked`, `passwordVerifier`, seats with `claim.credentialVerifier`); `createAdmissionModel({ recoveryState })` restores it after a strict check (`parseRecoveryState`), all or nothing, every claim claimed-disconnected. Admission is split into async `prepareAdmission` (hashing, PBKDF2 tagged with the password generation) and sync `decideAdmission` (current lock, seat and password; `{ retry }` for a stale password check); `setPassword` and `credentialValid` are async. Session players run each peer's join/rejoin, and what follows it, on a per-peer queue (at most 8 waiting) and drop work whose peer left meanwhile. The host page awaits Set password. No storage, relay or protocol change. Unit tests for both verifiers, export/restore A–K and the async races, plus a browser test for Change/Remove password.
- Live Share Milestone 7C.2: host refresh recovery. New `host-recovery-store.js` (strict `sessionStorage` record `dmtoolbox.liveShare.hostRecovery.v1`: `{v, roomId, resumeToken, graceMs, savedAt, admissionState}`, verifier-only admission state, 32 KB bound, never throws), `host-recovery-marker.js` (shared `localStorage` `dmtoolbox.liveShare.recovering` = `{v, until}` only, plus the `recovery-finished` BroadcastChannel) and `host-recovery.js` (inspect, persist, departing, end, resume with bounded retry inside the grace; definitive relay refusals never retried). The production host opts into 7B recovery rooms; `pagehide` of a recoverable live session no longer Ends it; End clears storage before the network teardown; the admission model is restored before the resume socket opens; the rotated token is saved at once; surfaces get `host-hello { sessionActive: true }` and republish. `session-players.exportRecoveryState()`. Player page: `host-away` / `welcome.hostAway` → `host-reconnecting` on the kept relay socket (no 7A loop), the resumed host's offer adopted on that socket, 4408 `host-expired` → `session-expired` (definitive), `transportsOpened` diagnostic. No relay, protocol-v1 or version change. Unit tests (`live-share-host-recovery.test.js`, new player-recovery cases), a real-peer spec (`live-share-host-recovery.spec.js`, including a shortened-grace relay) and updated 5A.2/7A/7B tests for the new behavior.
- Live Share Milestone 7D: recovery hardening. New real-peer spec `live-share-recovery-hardening.spec.js` (repeated player and host recoveries with socket/peer-link/listener/timer counts, host/player failure races, the grace deadline both ways on a short-grace relay, a relay that's unreachable from the host or a player, End racing a reload, an owner that crashes without `pagehide`, a queued second tab, duplicated tabs and stale credentials/tokens after several rotations, storage that fails mid-session or right after a resume, password/lock/seat churn across reloads, saved-vs-draft/hidden-token/fog privacy across republication, a large background, pings and leaks). Two Firefox defects found and fixed, each with a test that fails without the fix: `PeerLink` read `pc.remoteDescription` for its diagnostics after `pc.close()`, which Firefox rejects (`InvalidStateError`), so `close()` threw before its `close` event (new Firefox-like cases in `live-share-peer-link.test.js`); and Firefox closes a leaving page's WebSockets with 1001 before `pagehide`, which the Live Share page treated as a lost relay and ended the session. A 1001 close (only browsers send it; the relays never do) now leaves the session to `pagehide` and the relay's grace (`HostSession` `closed` now carries the close code). No relay or protocol change.
- Live Share Milestone 8: production networking hardening (ADR §6.15). Relay: a per-room peer-join token bucket (`RELAY_LIMITS.joinBurst` 32, `joinRefillPerSecond` 0.5; refused joins close 4429 `too many joins`, `joinsRateLimited`), a full resume-handshake table evicts its oldest socket (`resumesEvicted`), `/turn-credentials` limited per client address (`TURN_REQUEST_LIMIT` 60/min, 4096 clients; `429 rate-limited`, `retry-after: 60`; `LIVE_SHARE_TURN_REQUESTS_PER_MINUTE` on both runtimes via `turnRequestLimitFrom`), and the Node relay now refuses a disallowed browser `Origin` with 403 like the Worker (an Origin-less client is still accepted by Node only). `PeerLink`: at most `MAX_REMOTE_CANDIDATES` (128) remote candidates (`remoteDropped`), fails on `connectionState === 'failed'` (a dead transport Chromium reported only there), and reports `connectMs`. Asset sender diagnostics `cancelled` and `peakBuffered`. `ice-config.js`: `TURN_RATE_LIMITED_MESSAGE` for a 429. Player page: fresh TURN credentials fetched on `host-away` for the next peer link, used only if they include TURN. Battle Map: republishing the same saved record (by `saveId`) reuses that save's background inputs, so host recovery no longer recomposes the background. Tests: `live-share-m8-limits.test.js`, `live-share-m8-resources.test.js`, the real-peer `live-share-m8-hardening.spec.js`, new relay/TURN/peer-link/store/asset-cache cases, and a profiling harness (`tests/perf/live-share-m8-transfer.perf.js` with the test-only UDP shaper `tests/perf/udp-shaper.mjs`; not part of the regular suites). No protocol change; the asset budget is unchanged (measured). Resumable transfers, tiled or delta backgrounds and extra data channels were considered and not adopted (no measurement called for them).
- Test TURN server: `tests/helpers/live-share-turn-server.js` now corrects three `node-turn` 0.0.6 defects that killed every relayed browser link about 40 s after it was set up (ChannelBind success without MESSAGE-INTEGRITY, client ChannelData never relayed, Refresh deleting the allocation). TURN results measured before the fix were discarded. New `tests/unit/live-share-test-turn-server.test.js` (a minimal TURN client) and a 90 s idle forced-TURN browser test. No production relay change.
- The large-transfer save delay carried since 5A.1 is explained: on a same-machine (loopback) direct connection the operating system refuses some of Chrome's sends, SCTP recovers them by retransmission, and the single ordered channel holds what follows. The app adds no queueing; on the TURN paths measured the same save arrived 6–495 ms after it was sent. A direct connection between two machines has not been measured. Documented, not changed (session-host ADR §6.15).
- Live Share Milestone 6: protocol v1 `map-ping` both ways (exact fields; the host adds its event id and the seat), listed in the admission gate for admitted peers only; a per-player ping limit on the session host on top of the inbound limit; the player's temporary marker layer (`ping-layer.js`). Unit tests (`live-share-map-ping.test.js`) and browser tests (`live-share-map-ping.spec.js`): views, privacy, rate limit, hostile and removed players, gestures, lifecycle. `live-share-player-view.spec.js` now expects its tap to ping.
- Live Share: the attempt limiter's `clear(key)` forgets only that key. Before, one player disconnecting reset every player's inbound message window.
- Live Share: browser tests drive the DM's controls (`live-share-host-ux.spec.js`): the whole session, seats, kick and disable, a reserved seat and Reset, password, lock, the leave warning (observed as the browser's real dialog), Open Battle Map / Open Live Share, the Battle Map panel, live updates during edits, and a narrow screen. The other Live Share specs use shared helpers for the new controls. A link being closed is no longer counted as waiting to join.

## [2.3.37] - 2026-10-16
**The Live Share player join screen (Milestone 5B.3)**

### Live Share (in development, not yet part of the product flow)
- Milestone 5B.3: the player join screen. A player who opens the join link sees what is happening: connecting, then a **Join Live Share** form with a seat list, a password field only when the DM set one, and a **Join Room** button. Then "Joining…", "Loading map…" and the map.
- If joining fails the player stays on the form and is told why in plain words: wrong password, room locked, seat just taken (choose another), too many attempts. The form keeps the chosen seat and the typed password while the DM changes other seats or the lock.
- With no seats yet the player waits ("No seats are available yet") and can join as soon as the DM adds one. If the DM hasn't shared a map yet, a joined player is told so instead of loading forever.
- Leave Session frees the seat. Reloading the page doesn't: the seat stays reserved, and the player is told to ask the DM to reset it (reconnecting comes later).
- Players are told why a session ended for them (the host ended it, they were removed, their seat was reset or disabled, or the connection was lost), and are told when the host runs a different version of the Toolbox. Technical connection details moved into a collapsed "Troubleshooting details" section.
- Ending a session no longer briefly reports it as still running to the Battle Map, a relay hiccup while it closes no longer replaces "Session ended" with a signaling error, and a player arriving just as it ends is no longer listed on the Live Share page.

### Internal
- Live Share: the host tells a player who has joined whether a map is shared (`session-state`). Browser tests drive the player join flow through its visible controls: joining, no seats, password, lock, the same-seat race, reload versus Leave, removal reasons, live room changes, no map yet and a version mismatch.
- Browser tests prove the session teardown finishes by itself, both when players close their connections and, for a player that never does, after the 1 s grace (the Live Share diagnostics now record which). A unit test proves the send gate alone also stops an asset transfer already under way. Docs: relay-failure behavior and the send gate's test coverage corrected; 2.3.36 dated to its release day.

## [2.3.36] - 2026-10-16
**Live Share admission on real players and rooms for up to 8 (Milestone 5B.2)**

### Live Share (in development, not yet part of the product flow)
- Milestone 5B.2: joining a seat is now required to see anything. A player who opens the join link is connected but sees only the seats, whether a password is needed and whether the room is locked; the map and its images are sent only after they join a seat.
- The Live Share page has working (not final) controls to add, rename, disable, kick and reset seats, set or remove a password, and lock the room. Players have simple join buttons. A locked room or a wrong password lets no one new in; players already in stay.
- Up to 8 players can be connected to a room at once, each on their own seat, all seeing the same saved map. A slow or misbehaving player does not hold up or disturb the others.
- Leaving frees the player's seat; a dropped connection keeps the seat reserved (no one else can take it). Kick, reset and disable remove only that player, who is told why. Ending the session tells every connected player and forgets all seats and the password.
- Players and the Live Share page now speak protocol v1 (`surface-snapshot`, join and session messages). The Live Share page refuses older (v0) messages.

### Internal
- `js/modules/live-share/session-players.js`: the session's players and its one admission model; every message to a player passes the admission gate, and the map senders only know joined players.
- Relay: 8 players per room, with the host's signaling allowance scaled to match.
- Unit tests for the session players, and browser tests with several real players: no map or asset reaches a player before it joins, the same-seat race, password / lock / throttling and seat reclaim, hostile clients, disconnect and kick isolation, session end and a large background to two players.

## [2.3.35] - 2026-10-03
**Live Share admission model and protocol-v1 foundation (Milestone 5B.1)**

### Internal (Live Share, not in the product path yet)
- Milestone 5B.1, the foundation for joining a Live Share room. All new modules in `js/modules/live-share/`, used by nothing in the app yet; players still connect exactly as in 2.3.34:
  - `admission.js`: the host's room and admission model:
    - seats;
    - optional password and room lock;
    - random per-seat session credentials;
    - one join decision at a time;
    - the join screen's sanitized seat list.
  - `admission-throttle.js`: bounded limits on failed and repeated join attempts.
  - `protocol-v1.js`: the next player protocol (join messages, session messages and `surface-snapshot`, with a Battle Map-only validator registry).
  - `admission-gate.js`: what a not-yet-admitted player may be sent (only join-related messages).
- Unit tests for all of it, including the decision order, the lock-before-password rule, credential scope and rotation, the send policy, throttling and protocol strictness.
- A saved seat credential reclaims only a disconnected seat (a seat whose player is still connected can't be taken over), and every successful reclaim issues a new credential.

## [2.3.34] - 2026-10-03
**Battle Map on the Live Share session host (Milestone 5A.4; Milestone 5A complete)**

### Live Share (in development, not yet part of the product flow)
- **The Battle Map now shares through the Live Share session page** (`live-share.html`) instead of running its own room. Open the session page, start Live Share there, and keep using the Battle Map in another tab; players join from the session page's link, as before.
  - Players still see only your last saved map (Save, Ctrl+S or Save Session). Unsaved edits, failed saves and your working draft stay private.
  - A map saved before you start Live Share is shared as soon as it starts; you don't need to save again.
  - Closing or reloading the Battle Map no longer ends the session. Players keep the map, and new players still get it. Reopening the Battle Map doesn't resend anything that didn't change.
  - Without a Live Share session, the Battle Map prepares nothing for it (no background composition, encoding or hashing). It only keeps a lightweight listener for a session page.
  - A small Live Share panel on the Battle Map, shown once a session page is open, says whether this tab is sharing, how many players there are and whether players have your last save. It has **Open Live Share** and, with two Battle Map tabs, **Publish from this tab**. A tab that isn't publishing saves normally without updating players.
  - Players use the same player page and see exactly what they did before.

### Internal / Tests
- `js/battlemap-live-share.js` is now a thin publisher on the 5A.3 surface boundary. The Battle Map's room, connection, sender and join-link code is removed.
- Asset preparation is switched on and off by the Battle Map's new `setLiveShareActive` hook rather than `?liveshare=1`, which now only shows the Live Share panel early, for development.
- Only a publication made with its assets during the current session is offered (`isLiveShareReady` / `onLiveShareReady` on the seam). A map published before the session started, or one whose saved image turns out unreadable when prepared, is never shared.
- Small additions:
  - `getAssetMeta` on the seam (and the unused `hasAsset` removed);
  - an optional `hasPublication` callback and `lastOffered` status in the surface publisher;
  - an inactive tab now re-announces its publication only while a session runs;
  - the session host window name moved to `session-host-lock.js`;
  - a read-only `window.LiveShareSessionHost.committedSnapshot()` on the session page, for diagnostics and tests.
- The Battle Map Live Share browser tests and the profiling harness now run the product topology (session page + Battle Map + player).
- New `live-share-battlemap-session.spec.js`:
  - the full Milestone 5A exit path;
  - sharing a map saved before the session;
  - the save boundary across reloads;
  - two tabs with a claim;
  - session end and restart;
  - a near-limit background on the real path. That re-check found the known transfer delay (a save made during an 11.7 MB transfer reached the player after 3.7–5.6 s), with no data lost; it is deferred to Milestone 8.

## [2.3.33] - 2026-10-03
**Live Share surface boundary and publication store (Milestone 5A.3)**

### Live Share (in development, not yet part of the product flow)
- **Toolbox pages can now publish to the Live Share session page** (`live-share.html`) over a same-origin channel. Nothing in the app uses this yet: the Battle Map keeps its own Live Share test mode until the next step.
  - The session page keeps the last published map and its images itself, so players keep the map, and new players still get it, after the publishing page closes.
  - A publication reaches players only once all its images have arrived and checked out, never half-updated. A page reloaded with the same map doesn't count as a change for players.
  - With two tabs of the same page, only one publishes: normally the most recently opened. A tab with nothing to share never takes over from one that has a map, so players are never left on an old map. A tab from an older version of the Toolbox is shown as needing a reload and can't publish.
  - The session page lists which pages are connected, and whether each is publishing, closed or not responding.
  - Players still use the existing player page, and see exactly what they did before.

### Internal / Tests
- New modules in `js/modules/live-share/`: `surface-boundary.js` (the protocol), `session-host-boundary.js` (the host side), `publication-store.js` (the host publication store), `battlemap-publication.js` (the Battle Map's publication format, checked with the players' own validator) and `surface-publisher.js` (the publishing side)
- How it works, in short:
  - **The boundary:** surface pages talk to the session page over a same-origin BroadcastChannel protocol (`v: 1`), one control channel plus one data channel per page type for image bytes. Every message is checked field by field.
  - **The session page's publication store:** a publication commits all at once, only after every image has arrived and passed its checks (metadata, size, image type, SHA-256). The images players already have stay until the replacement commits.
  - **Revisions:** the session page assigns the revisions players see. They rise only when the content changes, and the background revision only with the background.
  - **Which tab publishes:** a tab with nothing to share never displaces one that has a map, and a manual claim holds while the claimed tab has something to publish. Otherwise the most recent tab wins.
  - **Liveness** is shown as status only, and never removes what players see. The list of registered tabs is bounded.
- Unit tests for the protocol, the store (validation, asset checks, atomic commit, revisions, retention, races) and the host side (registration, roles and claims, liveness, registry eviction, session gating, serving players), with mutation checks
- Browser tests with a test-only publisher page (`tests/fixtures/live-share-test-publisher.*`, localhost only): a publication reaching a real player, the publisher closing, a late player, two publisher tabs, an outdated tab, malformed messages, and a near-16 MiB background
- Known, not fixed: the near-16 MiB check confirmed the transfer stall seen in the hidden-tab spike, a few seconds where nothing reaches the player while a large image is sent. It is a delay, with no data lost. It is deferred to Milestone 5A.4 / 8 (live-share-session-host-architecture.md §9)

## [2.3.32] - 2026-10-03
**Live Share session host foundation (Milestone 5A.2)**

### Live Share (in development, not yet part of the product flow)
- **New Live Share session page** (`live-share.html`, not linked from the site yet). This tab owns the Live Share room and every player connection.
  - Only one session page per browser can host at a time: a second tab says Live Share is already running and starts nothing. Browsers without the Web Locks API can't host.
  - Closing or reloading the page ends the session.
  - Players connect with the existing player page. No Toolbox page shares through it yet, so they see no map; the Battle Map's own Live Share test mode is unchanged.
- The snapshot sender can now send a published change straight from the event that announced it (`sendNow()`), instead of waiting for a timer that a background tab may delay. Nothing uses it yet; the session page will when pages start publishing to it

### Internal / Tests
- `js/modules/live-share/session-host-lock.js`: the exclusive Web Lock `dmtoolbox.live-share.session-host`, with unit tests against a fake lock manager
- `tests/e2e/live-share-session-host.spec.js`: hosting a room, a player connecting over WebRTC, End and restart, one host per browser profile with takeover when the owner closes, close/reload ending the room, and failing closed without Web Locks. The ownership tests call `start()` past the disabled button to prove its own guard refuses
- `SnapshotSender.sendNow()` unit tests: immediate flush, coalescing, a late throttle timer released by the event, backpressure, and no return value

### Docs
- Live Share Milestone 5A.1 hidden-tab spike (test-only harness in `tests/perf/hidden-host/`):
  - In desktop Chrome and Firefox, a hidden session-host tab stayed connected and correct for 10+ minutes behind another tab, then minimized. Events stayed prompt and 16 MiB backgrounds transferred normally; only timers slowed, to about 1 s.
  - The session-host architecture stands. Milestone 5A.3 will send committed publications straight from the BroadcastChannel event.
  - Safari still needs a manual check on a Mac. Nothing changed in the app
- Live Share session ownership decided before Milestone 5 (`docs/live-share-session-host-architecture.md`):
  - browsers can't share WebRTC connections between tabs;
  - from Milestone 5 a dedicated Live Share session page will own the room, seats, admission and every player connection;
  - the Battle Map (and later the Initiative Tracker) publish their player-safe state to it, so players join once and closing the Battle Map no longer ends the room.
  - The planning document's Milestone 5 is now 5A (session host foundation), 5B (admission) and 5C (product UX). Nothing changed in the app
- Live Share Milestone 4 is complete. The real-device check in production passed: desktop host and player, and a phone on 5G, with prompt updates and no meaningful Save or sync delay. Whole-background transfer stays, with no part C optimization pass. Profiling found some cost inside the Battle Map's own Save path, but real-device testing showed no meaningful user-visible delay, so no optimization is planned without an observable UX problem. Next: Milestone 5, product room UX and admission

---

## [2.3.31] - 2026-10-01
**Live Share performance profiling (Milestone 4B)**

No change to how the app behaves: this release adds a profiling harness and its results.

### Live Share
- **Profiled the Battle Map Save → player-visible path** on the real pages over real WebRTC (direct and through TURN), for an ordinary dungeon map, painted and high-detail maps, a heavily fogged map, a large map at the size limits, custom token art, and a map with 200 tokens and 60 measurements. Results: `docs/live-share-m4-profiling.md`
- **Findings:**
  - Live Share's own work is fast: map composition takes 25–140 ms, and WebP encoding and hashing run off the main thread.
  - Typical backgrounds are 40 KiB–1.2 MiB, with the largest at 3.6 MiB of the 16 MiB cap.
  - Token, aura, vision cone, rotation and grid saves send a snapshot of about 0.6–40 KB and never resend the background.
  - Whole-background transfer stays; no protocol change is needed.
- **One bottleneck found, in the Battle Map itself:** every save PNG-encodes the whole fog layer synchronously to store it. The DM's page freezes for about 0.23 s on an ordinary map and up to about 1.9 s on a very large one, and Live Share publishing waits for it. A targeted fix is proposed (reuse the stored fog when it hasn't changed, encode it without blocking otherwise), not yet made
- Still to do for Milestone 4: a real-device check on a real network (step-by-step instructions are in the report)

### Internal / Tests
- `tests/perf/live-share-save-profile.perf.js` with `playwright.perf.config.js` (`npx playwright test --config playwright.perf.config.js`): a profiling harness outside the normal test run. It times each phase from Save to the player showing the new background (persistence, composition, encoding, hashing, snapshot, transfer, verification, image load), the host's long tasks and frame gaps, saves that don't change the background, and the first save after a reload. Results go to `perf-results/` (git-ignored)

---

## [2.3.30] - 2026-10-01
**Live Share player view polish**

### Live Share
- **Players can pan and zoom the Battle Map on their own screen.** Drag to pan, scroll the mouse wheel to zoom about the pointer, or use one finger to pan and two to pinch-zoom on a touch screen. **Fit** shows the whole map again. Zoom stays between twice as far out and 8x closer than the fitted view, and the map can't be panned out of sight. This view is the player's alone: nothing is sent to the host, and the DM's map, view and unsaved state are untouched. Saved updates (tokens, overlays, grid, a new fog background) keep the player's view; only a different map (another image size or map transform) starts fitted again. A click or tap that doesn't drag is kept apart from panning, for player pings later
- **Built-in token images are shown to players.** A token using one of the Battle Map's built-in Player or Enemy token images is drawn with that image on the player instead of a colored marker. The image is named by a short preset id (for example `player-bard`), and the player loads it from its own copy of the site: no URL or path is sent, an unknown id draws a marker, and anything that isn't an id is rejected. Custom art is still transferred as before, other images (including other images on the site, and external images the host can't read) still show as markers, and a hidden token still sends nothing
- **Grid:** the player's grid uses the DM's saved grid color, opacity, cell size, offset and Show Grid setting, and changes only when the DM saves, without resending the map background. It already did this; browser tests now check it. The light-blue grid players see by default is the Battle Map's default grid color (#6aa5ff). One difference remains: the DM's grid is drawn under the fog, the player's on top of it, because the fog is part of the player's background image
- Host and player must both be on 2.3.30: the Battle Map snapshot is now version 4, and other versions are refused rather than misread

### Battle Map
- The built-in token list now lives in one place (`js/modules/battle-map-token-presets.js`), shared with Live Share. The preset dropdown is unchanged

### Internal / Tests
- Tests cover preset ids in the projection (exact built-in paths only; data, blob, external, look-alike and unlisted paths get none; hidden tokens send none), the player's validation (ids only: URLs, paths, traversal, markup, wrong case or length rejected), the renderer (built-in image, custom art first, unknown id or a non-built-in path drawn as a marker, every registry preset accepted by the renderer's path check; a marker's color, derived from the token id since 2.3.25, stays the same across updates), the player view (geometry, zoom limits, pan bounds, tap vs. drag, wheel, pinch, one-finger pan), and in the browser: built-in, custom, unlisted and hidden tokens, hostile preset ids sent down the channel (no image requested for them), the grid style following saves with no background work, and pan/zoom staying local through saves, a new background, resizing, Fit and a new map

---

## [2.3.29] - 2026-10-01
**Live Share presentation overlays**

### Live Share
- **Players now see the auras of tokens they can see, as saved.** A token's aura (Set Aura: radius in cells and color) is drawn on the player's map like on yours: a circle of the radius plus half a cell around the token, in its color, under the tokens. It follows the token and the grid size
- **Players now see vision cones, as saved.** A token's vision cone (Set Vision: range in cells, angle and color) is drawn from the token's centre, pointing the way the token is turned, and turns with it. It is an indicator only: it does not decide what players can see, does not touch the fog and does not hide or reveal anything
- **Auras and vision cones are sent as small structured values, never as part of the map image.** Changing one, or turning a token, and saving sends a new structured update; the fogged map background is not composed again or resent (its id and revision stay the same)
- **A token hidden from players (Visible to Players off) sends nothing of its aura or vision cone**, just as it sends nothing else. Hiding or showing a token takes its overlays away or brings them back on the next save
- **Battle Map Save still decides what players see.** Changing an aura or vision cone marks the map unsaved; players keep the last saved overlays until you save
- **Fixed: the Vision dialog could store a negative angle**, which your map drew as a backward wedge (players would have seen a normal 90° cone). The angle is now kept within the dialog's 10–360° range: below 10 becomes 10, above 360 becomes 360, and empty or 0 is still the 90° default
- Only exact `#rrggbb` colors, finite in-range sizes (up to 1000 cells) and angles (up to 360°) are sent, and the player checks them again before drawing. A player and host must both be on 2.3.29: the player refuses map updates in the older format rather than misreading them

### Internal / Tests
- The Battle Map's player-safe snapshot is now version 3: each token has `aura` (`null` or `{ radius, color }`) and `visionCone` (`null` or `{ range, angle, color }`). Tests cover the projection (primitives only, detached copies, coercion of bad values, hidden tokens), the player's validation (NaN, Infinity, negative, huge, wrong types, CSS or markup in colors, extra properties), the player's drawing (geometry, rotation, grid scale, layer order), and in the browser: saving vs. unsaved edits for auras, vision cones, rotation and grid size, Visible to Players (custom art included), the background not being rebuilt or resent, a reload with a draft, and different player screen shapes
- A typical 12-token snapshot grows from about 2.1 KB to 2.4 KB (about 3.2 KB if every token has both overlays)

---

## [2.3.28] - 2026-09-30
**Battle Map interaction fixes**

### Battle Map
- **Fixed Persistent Measure creating a stray measurement when Measure mode was turned off through the UI.** With Measure and Persistent on, clicking the Measure button to turn measuring off stored an extra persistent measurement from the last measurement's start to the button (and marked the map unsaved). Any release of the mouse anywhere on the page could finish a measurement; now only the release of a measurement gesture that began on the map does. Clicking the Measure or Persistent buttons, the tabs, the Save button, the sidebar or the context menu never creates a measurement. Turning Measure off, right-clicking to leave measuring, a two-finger pinch or a cancelled pointer discard an unfinished measurement instead of storing it. Measuring on the map works as before
- **Fixed right-clicking an off-grid token moving/snapping the token before opening its context menu.** A right-click started a token drag: on release the token snapped to the grid (moving an off-grid token, for example after a grid size change, away from the cursor so its menu could fail to open) and the map was marked unsaved, even for a token already on the grid. A right-click (or another secondary button) now only opens the context menu: it changes nothing on the map, and the menu's token becomes the only selection (so Delete removes just that token). The left mouse button, touch, a pen tip and the middle mouse button work as before

### Live Share
- **Fix (shipped after 2.3.27 in commit bd1ba05): a background replaced while it was being sent is no longer asked for again too early.** When the fog changed during a background transfer, the player could ask again for the replaced background before the update naming its successor arrived; the host could only answer that it no longer had it. The player now waits for the newer update. Nothing changed in what players see; the extra request is gone (it made a Live Share test fail on CI, depending on timer resolution)

### Internal / Tests
- Browser tests for both fixes on the real Battle Map in Live Share mode: Measure / Persistent / tab / Save / sidebar clicks, a press that starts off the map and ends over it, a cancelled pointer and Measure turned off mid-gesture store nothing; genuine gestures store exactly one measurement each; Alt+drag quick measure stores exactly one measurement; right-clicks on and off the grid and next to another (hidden) token open the right menu and change nothing (position, size, rotation, unsaved state, draft, Live Share publication); a fog shape or measurement selected before a right-click is not deleted with the token; a right-button drag moves nothing; left-drag still moves and snaps; the middle button still pans; real touch input (drag and measurement) still works. Each guard was checked by removing it and confirming its test fails

---

## [2.3.27] - 2026-09-30
**Battle Map staged publishing: Live Share players see only the saved map**

### Battle Map
- **Save button.** A Save button next to the Fog / Measure tabs is both the save control and the unsaved-changes indicator: subdued when everything is saved, highlighted (pulsing) with unsaved changes, "Saving…" while writing, "Saved" briefly after. The Save button, Ctrl+S and Save Session run one and the same save; saves never overlap (a save asked for during one runs right after it). A save that fails leaves the map unsaved and says so
- **Private drafts.** Actions that have always stored the map straight away (placing a token, loading a map, fog on/off, clearing fog, adding a fog shape, importing, tokens sent from the Character Manager) now store a separate *draft*: it is kept, but stays unsaved and never replaces the last saved map. After a reload the draft is restored as your working map, still marked unsaved; Save makes it the saved map. Maps stored by earlier versions load as saved maps
- **Visible to Players.** A token's right-click menu has **Visible to Players**. A hidden token stays on the DM's map, dimmed with a crossed-eye badge, and is left out of everything sent to players, its art included. The setting is saved, and Export / Import keeps it (files exported earlier have no setting: their tokens are visible)
- **Fix: Export JSON kept no Visible to Players setting**, so importing an export and saving would have shown hidden tokens to players (found in review before release)
- **Fix: importing a map now redraws it at once**; previously only the fog was redrawn, so the imported map and tokens appeared only after the next pan or edit
- **Fix: the token list now shows a reloaded map's tokens**; it stayed empty until the next edit
- **A saved map image that can't be loaded** is reported to the DM instead of failing silently
- **Fix: saving while a map is still loading no longer stores it without its image or fog.** Right after a reload, an Import or loading a map image, the map image and fog are decoded in the background, and the fog layer is blank until then. A save (or an automatic draft) made in that moment used to store the map without its image or with no fog, and since players get the saved map, the next reload could have shown them the whole map. Saves and drafts now wait until the map has finished loading ("Saving…" shows meanwhile)

### Live Share
- **Players see only saved maps.** What Live Share sends is the Battle Map as last saved, never the working state: token moves, new tokens, fog and visibility changes stay private until the DM saves, and one save publishes them together, background and tokens in step. A failed save publishes nothing. A player who joins while the DM has unsaved changes gets the last saved map. A map that was never saved can't be shared until it is
- **After a reload, the saved map is what is shared**, built from the saved record itself: neither a restored draft nor edits made while the map image is still loading can be published as saved. While the saved map is loading, or if its image can't be read, starting a room says so and opens nothing (fails closed)
- **Images stay available until the next save is published.** The background and token art of the published map are kept until a newer save has been published, so a player joining while a save is being prepared still gets every image; older ones are released then
- This is the Battle Map's policy: the generic Live Share modules send whatever a surface publishes, so surfaces without a save workflow can publish as they change

### Internal / Tests
- `js/modules/battle-map-publication.js`: the publisher (capture at save time, build the background for exactly those inputs, then commit structured state and assets together; newest save wins). Asset preparation is driven only by publication (`flush()`, then `retain()` of what was committed); the earlier per-frame `check()` / `schedule()` paths are no longer called by the Battle Map
- Storage: the explicit save and the draft are separate records (IndexedDB `current-session` / `current-draft`, localStorage `dmtoolbox.battlemap.mvp.v3` / `…v3.draft`); each save has an id and a draft records the save it continues, so a stale draft is ignored
- Unit tests for the publisher, save-time capture and asset lifetime across publications; browser specs for staged publishing (drafts private, one save publishes, failed save, late joiner, never-saved map), every kind of unsaved edit on the ordinary Battle Map, Visible to Players (including the art), Export / Import of the setting on a fresh page, a delayed map decode with an edit during it, save / draft / reload / save, an unreadable saved map image, saves and drafts made while the map and fog are still decoding (after a reload and after an Import; checked on the published background, pixel by pixel), and which stored draft is restored (stale, continuing a 2.3.26 save, pre-release). Each of those regressions was checked by breaking its guard on purpose and confirming the test fails
- Browser tests: opening a sidebar panel now waits for the accordion animation (a panel still collapsing counted as visible, which made a test click a button as it disappeared), and the "unsaved" badge assertion now checks the badge itself

---

## [2.3.26] - 2026-09-29
**Live Share player-visible asset transfer (Live Share Milestone 3)**

### Live Share
- **Players see the real map, with fog baked in.** The DM's browser composites the map image and the current fog (painted fog, cover shapes and reveal shapes, exactly as the DM's map draws them) into one player-visible image and sends only that. Anything under fog is opaque in it, soft fog edges and see-through fog colours included, so the uncovered map never leaves the DM's browser. Moving tokens, changing the grid or moving/scaling the map sends no image; changing the fog or the map sends a new one (debounced, and never a composite made stale by later fog edits)
- **Custom token art.** Uploaded token images and Character Manager tokens appear on the player's map. Built-in preset tokens keep their markers, and images the DM's browser can't read (other sites without CORS) fall back to the marker. Players never load token images from other sites; a shared image is sent once
- **Progressive, request-based transfer.** The player shows the map structure at once, then asks for the images it is missing (in batches); they fill in as they arrive, and a new background replaces the old one without flashing. If the new one can't be loaded, the player shows the neutral map surface, never an older image with different fog, and fog states that come back (fog toggled off and on) are shown every time. Images are sent in 16 KiB binary chunks, paced so token movement never waits behind them, and are verified (type, size, SHA-256) before use. Everything received is released when the session ends; nothing is stored
- Background encoding: WebP (quality 0.85) with PNG fallback, chosen by benchmark (a 3072×2048 painted map: 488 KiB vs 11.2 MiB PNG). Limits: 8192 px per side, 16.7 M pixels (larger maps are scaled down), 16 MiB per background; 512 px and 1 MiB per token image
- **Only in Live Share mode.** The map image and token art are prepared only when the Battle Map is opened with `?liveshare=1`; the ordinary Battle Map does no extra work
- **Fog that fails to load covers the map.** A saved fog layer that can't be decoded now covers the whole map (previously it was silently cleared, and could even stop an import from finishing), and nothing is shared while saved fog is still loading
- The player-safe snapshot (now version 2) gains only references: `background: { assetId, revision }` and a token `assetId`. Diagnostics show background revision, encode status and time, and asset counts and bytes, never image content or sources

### Internal / Tests
- Unit tests for fog masking, change detection and the background revision (token moves never rebuild, and grid and map transform are not background inputs at all; fog, shapes, fog on/off and map changes do), stale-composite discard, failure fallbacks, custom-art rules, the asset protocol (validation, binary chunks), the player cache (possession, reassembly in any order, duplicates, hash/type/length checks, object URL lifetime) and the sender (budgeted pacing, supersession, limits). Integration through the local relay with a bandwidth-limited in-memory channel proves snapshots keep flowing during a large transfer. Browser specs check composition pixel by pixel after encoding, and drive the real Battle Map: fogged map, token move with no image traffic, fog change, custom art sent once, unreadable art falling back, cleanup at session end, and a background of more than 100 chunks with a structured update arriving mid-transfer. During development each key guard was deliberately broken to confirm a test fails (not recorded as a script)
- Review fixes before release, each with a regression test: a background that comes back (fog A, B, A, … with identical ids) is requested, served and shown every time, in unit tests and over the local relay (retries now count only unfinished attempts, the host's per-player send cap resets when an asset leaves, and a failed background never falls back to an older one); more than 64 missing assets are requested in batches (70-asset test); asset preparation only runs with `?liveshare=1` (browser test counting encodes and hashes, with a Live Share control); the token-move test now waits past the rebuild window before asserting no new background; and a corrupt saved fog layer is checked pixel by pixel on the player to be fully covered
- `scripts/bench-live-share-background.mjs` benchmarks background encoding

---

## [2.3.25] - 2026-09-29
**Live Share remote structured rendering (Live Share Milestone 2)**

### Live Share
- **The Battle Map can share itself (development prototype).** Opening the Battle Map with `?liveshare=1` adds a small Live Share panel: **Start room** creates a room and a join link that opens the Live Share test page as a player. Without that parameter the Battle Map is unchanged and opens no connections. Still a development prototype: anyone with the link can watch, and there are no seats or passwords yet (Milestone 5)
- **Players see the map live.** The DM's browser sends the Milestone 1 player-safe snapshot, unchanged, over the WebRTC data channel as one `battlemap-snapshot` message: at once when a player connects, then whenever something players can see changes (one centralized signal, not each edit). Sends are throttled to one per 100 ms, always carry the latest state (the last state of a burst is always sent), never happen inside the Battle Map's redraw, and hold back while a player's channel is busy (keeping one pending flag, never a queue)
- **Read-only player view.** The player draws the grid, tokens (as markers at their position, size and rotation), public names, conditions and persistent measurements with distance labels, fitted to the screen. There are no editing controls. Map and token images, fog and HP are not shared yet (images come with Milestone 3, fog with Milestone 4). If the connection drops, the last map stays on screen, marked as disconnected
- **Untrusted input.** The player validates every snapshot (schema, version, revision, types, finite in-range numbers, list and text sizes), copies only the allowlisted fields, draws text as text only, and applies a snapshot only if its revision is newer than the last one: late or repeated snapshots are ignored, never replayed. Messages up to 240 KB (a full 500-token table fits)
- Diagnostics show snapshot counts and revisions (sent, received, applied, ignored as stale, rejected, pending, throttled), never map content

### Internal / Tests
- The prototype's host flow is now a shared `HostSession` module used by both the test page and the Battle Map; the Milestone 0 behavior and its tests are unchanged
- Unit tests for snapshot validation (including the contract that every seam snapshot, up to the projection's limits, is accepted unchanged), the revision gate, throttling and backpressure (hand-driven clock), the renderer (geometry, text safety, no mutation) and PeerLink sending; an integration test runs the seam, host session, sender and receiver through the local relay; a browser spec drives the real Battle Map with a player in a separate context (initial snapshot, token drag, condition, measurement, a burst of rotate/resize/drag/grid edits, a replayed stale snapshot, malformed and hostile snapshots, disconnect)

---

## [2.3.24] - 2026-09-28
**Battle Map Live Share state seam (Live Share Milestone 1)**

### Live Share
- **Battle Map share-state seam (Milestone 1).** The Battle Map now has one read-only, player-safe view of its state for Live Share to use later (`js/modules/battle-map-share-state.js`). It is an allowlist: only map size, map transform, grid, token positions, sizes, rotation, names (only where the label is shown) and conditions, and persistent measurements are copied, so fields added to the Battle Map later are never shared by accident. A share-state revision moves only when something players could see changes, and one centralized signal reports it (checked after each redraw, unsaved-change mark and save, not at each edit site). HP and max HP, token and map images (no data URLs or image sources), auras, vision cones, fog, selection, drag, dialog and save bookkeeping, the DM's own pan/zoom and browser-storage data are never included. Nothing is sent over the network yet (that is Milestone 2), and saving, loading and editing the map work as before

### Internal / Tests
- Unit tests for the projection (hand-written expected snapshots, explicit absence of HP, private, editor, fog, asset and storage data, unknown fields never leaking, read-only) and for the revision (every player-visible change bumps it once; editor-only changes never do); a browser spec drives the real Battle Map (placing a token, editing HP through the HP dialog, toggling a label, reloading)

---

## [2.3.23] - 2026-09-28
**Live Share networking hardening and TURN fallback**

Still the Milestone 0 development prototype (`liveshare-dev.html`, not linked from the site). **Milestone 0 is complete and validated in production** (2026-09-28, after release): with the Cloudflare Worker, Durable Objects and Cloudflare Realtime TURN deployed, a clean Chrome host reached a Brave desktop player directly (`usingTurnRelay: false`) and an Android phone on 5G through TURN (`usingTurnRelay: true`; the phone's pair was `prflx` / `relay` over UDP, with all 16 received ICE candidates applied). Both received `"hello"` over the data channel. TURN was used only on the path that needed it. The developer's normal Chrome profile gathering zero candidates was an environment issue (WebRTC blocked in that profile), not an application defect. Results are in `relay/README.md`.

### Added
- **ICE candidate lifecycle diagnostics.** Each connection counts its ICE candidates through every step (generated, sent, received, queued before the offer/answer, applied, `addIceCandidate` errors), by candidate type and never by address, and shows whether the remote description is set. A connection timeout now says which step stalled: no candidates received from the other side, candidates received but none applied, or candidates exchanged with no working path. A browser that gathers no candidates at all (WebRTC blocked by an extension, privacy setting or policy) is reported at once as "WebRTC blocked in this browser" instead of timing out 20 s later; on the host this stays on its status line
- **TURN fallback via Cloudflare Realtime TURN.** When no direct path works (for example a desktop host and a phone on mobile data, confirmed in production on 5G), a connection can go through a TURN relay over UDP, TCP or TLS. Each page fetches short-lived (4-hour) TURN credentials from the relay's new `/turn-credentials` route, which is restricted to the site's origins and kept separate from room signaling; the long-term TURN key stays in Wrangler secrets and never reaches the page, logs or diagnostics. The diagnostics show `turn.status`, `turnConfigured`, the selected candidate pair, `usingTurnRelay` and `turnTransport`

### Changed
- **Direct connections are still preferred.** Peer connections keep ICE transport policy "all", so a direct (`host` / `srflx` / `prflx`) path wins whenever one works and TURN is used only when nothing direct does. `usingTurnRelay` comes from the selected candidate pair in `getStats()`, never from TURN merely being configured. Relay-only (`?forceRelay=1`) stays a debug/test switch
- **STUN-only fallback when TURN credentials are unavailable.** If the credential request fails, times out (5 s), is refused or returns anything unusable, the page says "TURN unavailable; direct connections may still work." and connects STUN-only; a relay with no TURN key answers "not configured". Neither stops a room from being created or joined

### Fixed
- Importing `relay/node-relay.mjs` without a script path (e.g. `node -e`) no longer crashes on start-up

### Internal / Tests
- Playwright's global setup starts a loopback TURN server (`node-turn`, dev dependency; its unused CLI dependencies `log4js` and `js-yaml` are overridden to patched versions) with per-run credentials, and always starts a fresh local relay that hands them out, so forced-relay tests need neither Cloudflare nor the internet
- New tests: credential endpoint (origin checks, no secret in any response, provider failures, not configured, Node/Cloudflare origin parity, no TURN secret in `wrangler.toml`), browser ICE server resolution and STUN fallback, selected-pair classification (`usingTurnRelay` true only for a relay candidate, Chrome and Firefox stats shapes), candidate lifecycle (queueing and exactly-once flush, apply errors, zero-candidate detection), real Chrome-shaped candidates, and browser specs for the direct path with TURN available, forced TURN, TURN unavailable, mDNS candidate gathering and blocked WebRTC
- `relay/README.md` documents signaling vs TURN roles, the credential flow, Wrangler secret setup and rotation, local development variables, diagnostics and troubleshooting

---

## [2.3.22] - 2026-09-28
**Live Share Milestone 0 — Networking Proof of Concept**

Development prototype only: it isn't linked from the site, it has no seats, password or admission, and anyone holding a room link can connect to that room (see `docs/DMS_Toolbox_Live_Share_Planning.md` §11, §24).

### Added
- **Live Share signaling relay** (`relay/`): one generic room protocol (`room-core.mjs`, one host and one player per room in Milestone 0 — a second player is refused as "room full" — opaque WebRTC offer/answer/ICE relay, frame size and rate limits; a malformed upgrade request is answered with 400 instead of stopping the Node relay) shared by a local Node relay (`node-relay.mjs`, for development and Playwright) and a Cloudflare Worker with one Durable Object per room (`cloudflare/`). The relay knows nothing about seats, passwords or game state
- **Browser Live Share client** (`js/modules/live-share/`): relay WebSocket client, RTCPeerConnection + RTCDataChannel link (STUN only), validation of every relayed and data-channel message, 128-bit room ids carried in the join link's URL fragment. A `?relay=` development override is honoured only on localhost pages; the live site always uses its configured relay, so a crafted link can't redirect signaling
- **Prototype page** `liveshare-dev.html`: the host starts a room and gets a (hidden by default) join link; when a player joins, the two browsers open a data channel and the host sends "hello", which the player displays. Both sides can disconnect cleanly. A diagnostics panel shows signaling, peer connection, ICE and data channel states and labels failures as signaling, ICE, data channel or negotiation. It never contains the room link or IP addresses

### Internal / Tests
- Unit tests for the relay room logic, message validation, room ids and PeerLink failure classification; an integration test of the Node relay over real WebSockets; a Playwright spec that connects a host and a player in separate browser contexts through the local relay (started by `playwright.config.js` on port 8788) and checks "hello", leave, end session, no-host and unreachable-relay signaling failures, and an ICE failure. The same spec passes against the Cloudflare relay under `wrangler dev` (`LIVE_SHARE_TEST_RELAY`)
- `ws` is now an explicit dev dependency
- `relay/README.md` documents the protocol, local and Cloudflare commands, deployment, and the manual remote-network test

---

## [2.3.21] - 2026-09-27
**Test Infrastructure Stabilization**

### Fixed
- **Character Sheet: choosing an option on the New Character screen while it was still opening left it stuck open** — Bootstrap ignores a modal's hide() during its fade-in, so a quick click on "Start blank" (or "Use the wizard"), including on the start screen that opens as the page loads, created the character but left the screen and its dark backdrop over the sheet for good. A choice made while the screen is opening now closes it as soon as it has finished opening

### Internal / Tests
- **The full browser suite runs in one process again.** The test server crashed with `EMFILE` part-way through a full run, failing every later test with `ERR_CONNECTION_REFUSED`, so the suite had to be run in groups. Cause (measured by counting the server's open files through a full run): `serve` turns on ETags by default, and `serve-handler` 6.1.6 opens a file before comparing its ETag, then answers `304 Not Modified` without closing it. Browsers revalidate cached scripts on every reload and second tab — about 8,200 times per run — so the server leaked one file per 304 until it hit the Windows limit of 8,192 open files. The test server now runs with `--no-etag` (it always answers 200 and closes every file; at most about 20 are open at once) on its own port, 3100, so a dev server running on 3000 (`npx serve .`, ETags on) is never reused in its place, and `npm run test:e2e` runs all 494 tests in one go
- **The flaky hit-dice test ("a blank count is invalid…") is fixed.** Captured cause: the test opened the hit-dice modal without answering the sheet's start screen, which then finished fading in on top and its focus trap took focus from the count field while the test typed into it, so the field kept "1" and a normal roll followed. The test now answers the start screen first, as a user must. Not a hit-dice bug
- **The intermittent "backdrop still there" failure in Character Sheet test setup is fixed** — it was the start-screen bug above, reached when a test's click landed during the fade-in under load
- A test that only passes on a retry now fails the run (`failOnFlakyTests`); CI keeps its retries only to record traces
- New `start-screen` spec (a choice 0, 50 and 250 ms into the fade-in closes the screen; a later open is not closed by a leftover request); it fails on 2.3.20
- `CONTRIBUTING.md` documents the canonical commands and the harness notes

### Known issues (follow-ups)
- The d20 bonus (attack bonus text on the sheet and in Combat Mode) is still not bounded like dice-notation modifiers; a 16+ digit typed attack bonus can give an inexact total on the advantage/disadvantage paths. A clean refusal needs each d20 caller to check before its side effects (Combat Mode marks the action used before it rolls), so it is left for its own change
- Clicking a New Character choice twice in quick succession (for example a double-click on "Start blank") still creates two characters; this fix only stops the screen from staying open

---

## [2.3.20] - 2026-09-27
**Dice Engine and Combat Mode Correctness Pass**

### Fixed
- **The Character Sheet rolls attack damage with several dice groups** — damage such as `2d6+1d4` or `2d6 - 1d4 + 3` rolled nothing on the sheet (only a console error), while Combat Mode rolled it. The sheet now rolls it the same way: the history entry records each subtracted or keep/drop group with its sign, so the dice add up to the total
- **A critical hit on several dice groups doubles every damage die** — both the sheet and Combat Mode rolled `2d6+1d4+3` as written on a crit (Combat Mode since 2.3.18), dealing normal damage while the same click's smite dice were doubled. Every dice group is now rolled twice, independently, keeping its sign and keep rule, with flat modifiers added once: `2d6+1d4+3` rolls like `4d6+2d4+3`, and `2d6 - 1d4 + 3` like `4d6 - 2d4 + 3`. A crit that would take any group past the dice limit, or the total past the number bound, is refused with that reason, never rolled as normal damage
- **Great Weapon Fighting and Savage Attacker apply to damage with several dice groups** — they were silently dropped. GWF rerolls every die showing 1 or 2, and Savage Attacker rolls all the dice (the whole critical set on a crit) twice and keeps the higher total, as for a single group. For damage that subtracts a dice group these rules do not say what to do, so they are not applied: the roll history says `[GWF, SA not applied: subtracted dice]` and a notice is shown
- **Spell roll toasts show every roll correctly** — the combined toast for a spell cast read the first die of each roll directly: a flat-number roll such as Goodberry's `1` showed `Healing: undefined +1 = 1`, and a subtracted dice group lost its sign. It now uses the same formatting as the roll history
- **A flat bonus (Dueling +2) is no longer dropped silently** — it was only added to damage written exactly like `1d8+3`; for `1d8 + 3` (spaces), `4d6kh3+1` (a keep rule), `2d6+1d4` or a flat number the bonus was lost while the roll's label still said "+2". The bonus is now added to anything the dice engine can roll (merged into a single group's modifier, so a critical hit can still double the dice, or added as a term to an expression)
- **Damage that cannot be rolled is refused with a reason, not recorded as a roll** — Combat Mode rolled unreadable notation as 0 and added a 0-damage entry to the roll history; the sheet did nothing visible. Both now show a message naming the problem (not recognized, too many dice, too many sides, too long, numbers too large, or a critical past the dice limit; a critical that is only too large in its numbers says so rather than blaming the dice limit), record nothing, and do not roll the attack's extra feature dice on their own. The Initiative Tracker's dice box names a broken limit instead of calling valid notation an "Invalid format"
- **Totals are always exact** — a modifier past `Number.MAX_SAFE_INTEGER` (`1d6+9007199254740993`, or several large modifiers together) was accepted and the total lost precision. Such rolls are refused: every flat term, and the largest total a roll could reach, must be a safe integer
- **Whitespace can no longer join two numbers** — the dice parsers removed all whitespace before reading, so a typo such as `2d6 3` was rolled as a d63. It is refused; spacing between symbols (`1d8 + 3`, `1 d 6`) still reads normally
- **Combat Mode's damage history now carries the Savage Attacker / Great Weapon Fighting note** (`[SA: 9 vs 4]`) that the sheet's history already had, so an entry says when a second set of dice was rolled and discarded

### Verified, not changed
- **Critical hits on keep/drop dice stay exact:** a crit rolls the original group twice, independently, and adds the modifier once (`4d6kh3` is two keep-3-of-4 rolls), as since 2.3.15, and the same now holds for each group of a multi-group expression. The `8d6kh6` transformation is the approximation 2.3.14 used and 2.3.15 replaced, because keeping the best 6 of 8 dice has different odds
- **Signed and keep/drop roll metadata was already truthful in the engine and Combat Mode** (2.3.18); it now also comes from one shared summary (`DiceEngine.summarizeExpression`), and a randomized reconstruction test (2000 rolls per expression) checks that the recorded dice and modifiers add up to every total
- **Legacy damage words:** only a trailing run of recognized words is dropped; anything ambiguous (`2d6 fire and 1d6 cold`, `1d8+2 plus 1d6 radiant`) is refused whole, never partly rolled
- **Combat Mode host dependencies** (app toast, condition sync, Short/Long Rest, initiative reminder, roll history): every `window.*` function the card uses is published by the sheet or guarded, and the 2.3.14 damage-history `ReferenceError` fix is still covered by real-browser tests

### Internal / Tests
- New engine functions `describeDiceProblem` (the reason a roll is refused, from the parsers' own scanner, so it cannot disagree with them) and `summarizeExpression` (the history fields of an expression roll), used by the sheet, Combat Mode and the Initiative Tracker instead of separate copies
- `rollDiceExpression` takes the same `{ critical, rerollLowDice, rollTwiceTakeBest }` features as `rollDiceNotation`; one critical-limit check (`criticalProblem`) serves both rollers and `describeDiceProblem`. Combat Mode has one refusal path (the separate critical-refusal flag, wrapper and hard-coded message are gone); every refusal shows the engine's reason prefixed with the attack name
- The sheet's roll toasts (single and spell-cast rows) share one formatter with the roll history
- `addFlatBonusToNotation` reads notation with the engine's parsers instead of its own regular expression
- New `dice-semantics` unit tests (number bounds, a reason for every refusal and agreement with the rollers, with and without a crit, crit keep/drop on single groups and expressions, GWF/SA on expressions, signed/negative keep-drop reconstruction, legacy strings) and a real-browser `dice-damage-paths` spec that runs each damage case through both the sheet and Combat Mode, plus the spell roll toast
- `dice-callers` tests that pinned "unreadable notation totals 0" now pin the refusal (message shown, nothing rolled, nothing recorded); the Combat Mode test that pinned "a crit on several dice groups is rolled as written" now pins the doubled roll; the engine's public API list, the expression result shape and one `addFlatBonusToNotation` expectation (`d6` is now written `1d6+2`, the same roll) were updated

### Known issues (follow-ups)
- The flaky "a blank count is invalid" hit-dice test (see [Unreleased]) was reproduced on 2.3.19 code as well (5 of 30 runs): `#appToastBody` is empty when the test reads it. It is not caused by this pass
- `rollD20`'s bonus (attack bonus text on the sheet and in Combat Mode) is not bounded like dice-notation modifiers; an absurd typed attack bonus (16+ digits) could still give an inexact total on the advantage/disadvantage paths
- The roll-history list on the sheet builds its rows from HTML strings that include the roll description (the attack name)

---

## [2.3.19] - 2026-09-27
**Initiative Tracker Stabilization Pass**

### Fixed
- **Clicking a button right after typing in a field no longer loses the click** — typing an HP value (or a name or initiative) and then clicking −5, the reaction bolt or any other button on another row saved the edit but silently dropped the button press. The commit redrew the whole list between the mouse press and its release, replacing the button under the pointer. The list now waits for the press (or a Tab to another field) to finish before redrawing, so both the edit and the button apply, once each
- **Focus is kept when the list redraws** — Enter now keeps focus in the committed field (following the combatant if the edit re-sorted the list), Tab moves on to the next field instead of dropping focus to the page, a button pressed from the keyboard stays focused so it can be pressed again, and a change arriving from another tab keeps focus on the same combatant's field. Focus is matched by combatant id and kind of control, never by row position, and is not handed to anyone else if the focused combatant was deleted
- **Combat Log renders its text as text** — names, summaries, details and sources were written into the log table as HTML, so a combatant named with markup (or an imported session's log) could inject elements. Every log field is now text, and a log entry whose round is not a plain number (for example `"01"` or text from an imported file) no longer breaks the log's grouping
- **An edit for a combatant that no longer exists no longer looks saved** — if the combatant was deleted, undone or removed by another tab before its field was committed, nothing was written (correctly), but the field kept the typed text as if it had been. The field now goes back to its previous value and the list is redrawn from the saved state
- **A tab no longer writes back state it just received from another tab** — every storage-driven redraw saved the snapshot straight back; when the other tab saved again in between, that echo overwrote the newer save (five quick −1 clicks in one tab could arrive as one). Only local changes are saved now, and closing a tab writes only changes it has not saved yet (with Auto-Save on there are none), so an idle tab that has not caught up can no longer write an older snapshot over a newer one when it closes
- **Another tab's update no longer commits a half-typed edit** — a redraw from another tab removed the field being typed in, and the browser then committed whatever it held: a "1" on the way to "15" was saved (and logged as damage) as 1 HP. The update now reaches the saved state at once, but the list waits to redraw until the edit is finished (Tab, Enter, clicking elsewhere), cancelled (Escape) or typed back to its original value; the finished edit then changes only that field, on top of the other tab's update
- **Dragging a row no longer loses the drop** — a redraw arriving mid-drag (another tab's update, or the edit committed by pressing the drag handle) removed the dragged row, briefly showed it twice, and the drop was discarded. The list now waits for the drop, then shows both
- **Numbers from saved sessions, imports and other pages follow the editors' whole-number rule** — text such as `"12.5"`, `"1e3"` or `"0x10"` used to be taken at face value (`"1e3"` became 1000) and is now refused (read as 0 or the field's default); a value that is already a number is truncated (a Max HP of `45.5` sent from the Character Sheet arrives as 45), while infinite values and integers too large to store exactly fall back. A turn pointer outside the list or a non-whole round is reset, and list entries that are not objects are dropped instead of failing the whole load
- **Remaining typed-number fields reject what they used to reinterpret** — a negative precision amount is refused instead of being flipped positive; Legendary Actions refuses `0`, negatives and non-whole text instead of silently using 3 or 1; a status duration that is not blank or a whole number of rounds is refused instead of being dropped; the Add form and saved templates refuse a negative HP or AC; a Battle Map hand-off whose initiative bonus arrives as text is added to the d20 roll instead of appended to it

### Internal / Tests
- One `applySessionData` path for autosave, manual saves and imported files (they each had their own copy); `toWholeNumber` for stored values (strict for text, truncating for finite numbers) next to the editors' `parseWholeNumber`, which now also rejects integers too large to store exactly
- The list's redraw is held while focus moves between list controls, while a pointer press on the list is in progress, during a Sortable drag (from Sortable's `choose` to `end`, since its `start` event arrives after the browser's pointercancel) and while the focused list editor holds uncommitted text. A held redraw is shown once every hold has ended. Local changes are saved at once (`persistLocal`, which also tracks unsaved local changes for unload); state loaded from storage is never saved back
- The concentration prompt, roll toast and status dropdown are built from DOM nodes instead of HTML strings
- New real-Chromium spec (`initiative-stabilization`): focus and clicks across re-renders, a six-step storage-driven sequence with focus, exact row counts and model equality after every step, write/event counters that prove there is no echo or loop, half-typed edits under another tab's updates (finished, cancelled, and deleted underneath), closing an idle tab, dragging with an edit or an update pending, mobile taps (move up/down, duplicate, delete, −5) while a card holds an uncommitted edit with exact row and card counts, several render requests queued in one task, and hostile Combat Log text. Tests that type after a held redraw wait for the redraw itself (the old element disconnecting), not for focus, which could match the element about to be replaced
- New integration file (`initiative-session-data`) for stored/imported number normalization (including the Character Sheet's fractional Max HP, infinite JSON literals and safe-integer bounds), the Combat Log and the typed-number boundaries; new identity tests for a commit after the combatant is gone (writing nothing), focus across re-renders, storage renders not writing back, dirty editors under external updates, unload writes, every press-hold release path (click, pointercancel, pointerup without a click, touch) and the drag hold
- Existing tests that asserted the old behavior (another tab's update committing an unfinished edit) now assert the new rule
- The integration harness can stage extra localStorage keys before the tracker boots; identity tests read an absent `combatLog` in another tab's snapshot as empty (they had relied on the echo write adding it)

### Known issues (follow-ups)
- **Two tabs changing the tracker at the same moment is still last-save-wins**: each tab saves the whole session, so a change made in one tab while it has not yet received the other tab's newer save can overwrite it. Removing the echo and unload writes closed the cases where a tab only received changes; true concurrent edits need per-change sync, which is Live Share's job. A finished inline edit is applied to the newest state this tab has, so it only loses to a save it has not yet received
- While a list field holds an unfinished edit, other tabs' changes are saved but not shown in the list until the edit is finished or cancelled; a field left mid-edit indefinitely keeps the list showing older values
- Clicking a list control whose click never arrives (for example a disabled button) holds the list redraw until the press ends; the redraw then runs on the next task
- A Sortable drag between rows lands where Sortable's swap geometry puts it; the drag tests move one row past its neighbour rather than across several rows

---

## [2.3.18] - 2026-09-23
**Combat Mode + Dice History Correctness Pass**

### Fixed
- **Dice history now correctly represents subtracted dice groups and reconciles with displayed totals** — a signed multi-term expression such as `2d6 - 1d4 + 3` used to store and display every die as if it were added (`[4, 5, 2] +3` for a roll that actually totals 10, not 14); the breakdown and history now show `[4, 5] -[2] +3 = 10`, matching the real math
- **Keep/drop history now preserves signed group semantics** — a subtracted keep-highest/lowest group (`2d6 - 4d6kh3 + 2`) now shows all four dice rolled, which three were kept, and that the group as a whole was subtracted, instead of folding every rolled and kept die from both groups into one flat, unsigned list
- **Critical rolls that exceed the dice limit now show a specific user-facing message** ("Critical roll exceeds the maximum dice limit.") **instead of a misleading invalid-notation error**, in both Combat Mode and the Character Sheet's own critical-hit buttons
- **Refused critical rolls no longer produce misleading history or a fake CRIT badge** — a crit refused for exceeding the dice limit (main damage, secondary damage, or an extra feature roll) now aborts the whole roll before anything is committed: no 0-damage history entry, no partially-applied secondary damage or feature bonus, and no stranded entry from an earlier part of the same roll
- **A multi-group damage expression rolled with the Critical button is no longer mislabeled as a crit** — since a multi-group notation (`2d6+1d4`) can't actually double, the notation, description and CRIT badge now follow whether a crit really happened, not which button was pressed
- **Combat Mode's mobile roll toast** (shown automatically on narrow screens) **now shows the same correct signed/kept/dropped breakdown as the roll history**, instead of a flattened, sign-agnostic dice list for the same roll

### Internal
- Extracted a shared `DiceEngine.describeSignedGroup` formatter (one signed dice group's display text) used by both Combat Mode's inline roll breakdown and the sheet's shared history formatter, so the two cannot drift apart on how a signed/kept/dropped group is shown
- Extracted a shared `formatRollDisplay` history-entry formatter used by the sheet's roll-history list, Combat Mode's dice-history modal, and the mobile roll toast — previously each implemented its own copy of the kept/dropped/advantage rendering
- Audited `showAppToast`'s Bootstrap Toast lifecycle: disposing and recreating the toast instance on every call raced a still-in-flight fade transition from a prior call, which could throw ("Cannot read properties of null (reading 'classList')") when the stale transition's callback later ran against the disposed instance. Fixed with `animation: false`, which makes show/hide complete synchronously so there is nothing left pending to race a later call — a deliberate, minimal trade of the fade transition for lifecycle correctness
- Added deterministic history/crit-limit regression coverage (Vitest + Playwright), including a reconciliation check (`sum(signed kept groups) + modifier === total`) for the signed-expression cases

### Known issues (follow-ups)
- The Character Sheet's own damage-rolling path (`rollDice`/`rollAttackDamage`) still only understands single dice-group notation; a multi-term expression such as `2d6 - 1d4 + 3` rolls nothing there (Combat Mode's separate roller handles it). This pass fixed how Combat Mode *displays* signed expressions; it did not add expression support to the sheet's own roller
- `showRollToast`'s multi-result (spell attack + damage) branch was not audited for the same lifecycle pattern as `showAppToast`; it constructs a new `bootstrap.Toast` on every call without disposing the previous one first, which is a separate, pre-existing pattern outside this pass's scope
- The `groups` field on a history entry (a signed multi-term expression's per-group breakdown) and DiceEngine's own `rolled.groups` (a critical hit's two independent, unsigned groups) are two different shapes that happen to share a name; both are now commented to warn against mixing them, but they were not unified or renamed

---

## [2.3.17] - 2026-09-21
**NPC Generator: Naming-Style Dropdown**

### Fixed
- **NPC Generator naming-style dropdown now uses the selected race/culture directly** instead of re-detecting it from text — manually picking a style in the "Pick a Name" modal (or the Regenerate button) no longer routes it through the free-text description heuristic that only recognized 12 of 29 styles
- **Human cultural styles and races such as Goliath, Firbolg, Triton, Aarakocra, Tabaxi, Kenku, Hobgoblin, Kobold, Bugbear, Yuan-ti, Changeling and Warforged now generate from their correct naming tables** instead of silently collapsing to Human (Latin)
- **Half-Orc no longer incorrectly generates plain Orc names**
- A failed or slow load of the naming-style data no longer breaks NPC generation or the name picker; naming degrades to "[No name yet]" instead

### Internal
- NPC Generator now uses the shared canonical Name Generator style registry (`js/name/name-data.js`) instead of maintaining a duplicate copy; the Race/Culture dropdown is built from that registry instead of a hand-typed option list
- Added regression coverage across every visible NPC naming style, including the Half-Orc/Orc and Hobgoblin/Goblin substring traps and a selection sequence that rules out stale-style reuse

### Known issues (follow-ups)
- The naming-style registry's error path (an unknown or unavailable style) is console-only, with no user-visible message in the modal
- A future style renamed or removed in the shared registry without an existing raceMap keyword entry updated to match would silently stop being auto-detected from description text; no test currently pins that cross-consistency
- The dropdown's category grouping (Common/Uncommon/Monstrous/Special) is still hand-curated in two places (this page and the dedicated Name Generator), though each entry is now guarded against a missing key

---

## [2.3.16] - 2026-09-21
**Initiative Status Modal: Cross-Tab Pending Selection**

### Fixed
- **The status modal keeps an uncommitted effect selection across cross-tab redraws** — picking an effect (and typing a duration) in the modal used to be lost the instant another tab changed the combatant's statuses and the modal redrew; the pick and its duration now survive that redraw and Add still works normally
- **A pending duration no longer leaks onto a different effect** — if the picked effect is invalidated by a cross-tab redraw (another tab already added it), its typed duration is cleared along with the pick, so a duration meant for one effect cannot silently apply to whatever is picked next
- Cross-tab status updates keep refreshing the open modal immediately, without ever committing the pending pick on their own

### Internal / Tests
- New two-tab (real browser contexts) regression coverage: the pick and duration surviving a redraw and being added exactly once; another tab removing or adding an effect while a pick is pending; the combatant being deleted; closing and reopening starting clean; keyboard focus on the dropdown surviving a redraw; and the duration-invalidation/duration-preservation pair
- Mutation-checked: removing the pending-state restore, resetting on every render, skipping the close/open reset, committing the pick during a redraw, skipping invalidation, dropping focus restoration, clearing duration on every redraw, and skipping the duration reset on invalidation are all caught

### Known issues (follow-ups)
- Picking a different effect in the same tab (no other tab involved) does not clear a previously typed duration; this pass only covers the cross-tab invalidation case
- True independent-group crit semantics for keep/drop dice (roll the original group twice and sum)
- Hand-typed miscellaneous bonuses for skills/saves would need an explicit override field

---

## [2.3.15] - 2026-09-21
**Critical-Hit Keep/Drop Dice**

### Fixed
- **Critical hits on keep-highest/lowest damage dice are now exact** — a crit rolls the original group twice, independently, and adds both results, so `4d6kh3` is two separate keep-3-of-4 rolls instead of the approximation `8d6kh6` (which changed the odds). `4d6kl2` behaves the same way. The flat modifier is added once. Great Weapon Fighting applies inside each group, and Savage Attacker rolls the whole critical set twice and keeps the higher
- **Combat Mode: crit damage is marked critical in the roll history** (it was always recorded as not critical), but only when the damage was really rolled as a crit; damage on several dice groups is still rolled as written and is not marked
- **Roll history is truthful for keep/drop rolls** — entries now record every die rolled, the dice that counted and the dice dropped, and both history views show `[6, 6, 1, 1] → kept [6, 6, 1]`, so the dice always add up to the total

### Changed
- Combat Mode's damage breakdown shows each group when a keep rule dropped dice; plain dice read as before
- The Critical Hit button titles say "roll the dice twice"

### Internal / Tests
- Critical hits are a `critical` option on `DiceEngine.rollDiceNotation` (results add `kept`, `dropped` and `groups`); `getCriticalHitNotation` is removed because one notation string cannot express two independent groups
- New deterministic unit tests (27 vs 30 for `kh`, 14 vs 4 for `kl`, modifier once, feature interactions, dice-limit boundary) and Combat Mode / sheet E2E coverage, mutation-checked

### Known issues (follow-ups)
- History `kept` for a multi-group expression with a subtracted dice term is unsigned, so its dice do not sum to the total
- A crit refused for passing the dice limit only logs to the console
- The status modal's cross-tab redraw loses an effect that was picked but not yet added
- Hand-typed miscellaneous bonuses for skills/saves would need an explicit override field

---

## [2.3.14] - 2026-09-21
**User-Facing Correctness Pass**

### Fixed
- **Character Sheet: saving throws update immediately** when an ability score or the level changes (they used to stay stale until a proficiency toggle or reload)
- **Character Sheet: skill and saving-throw totals are consistently derived** — they looked editable but were overwritten on the next save or ability edit; they are now read-only calculated values
- **Character Sheet: the selected Notes category is remembered** across reloads and character switches instead of resetting to General
- **Character Sheet: the last-opened character reopens on startup** when it still exists (falls back to the first character otherwise)
- **Combat Mode: damage rolls now reach the roll history** (a swallowed `ReferenceError` dropped them); the entry records the dice, modifier and total
- **Combat Mode: conditions added or removed on the card now sync to the sheet's Conditions field and are saved**, and the initiative-advantage reminder toast now appears
- **Short Rest now adds the character's CON modifier** to each hit die (the dialog read a field that does not exist)
- **Initiative Tracker: numeric fields reject exponent, decimal and junk text** (`1e3`, `12.5`, `3abc`) instead of partly parsing it; the Add form refuses non-integer text (`12.5`, `1e2`) with a message instead of silently turning it into 0
- **Initiative Tracker: the status modal refreshes immediately** after adding or removing an effect, and when another tab changes the combatant
- **Initiative Tracker: concentration prompts resolve once** — repeated Pass/Fail clicks no longer consume queued prompts, dismissing the prompt with × no longer blocks later checks (a dismissed check records neither pass nor fail), and the next prompt waits for the previous toast to finish hiding
- **Initiative Tracker: saved-character names, dice history and status names/icons are rendered as text**, not markup
- Sheet and Combat Mode now clean legacy damage text such as `1d8+3 slashing` the same way, so one stored attack rolls identically in both

### Changed
- Character skill and saving-throw totals are explicitly derived, read-only UI (there is no miscellaneous-bonus field yet)
- Initiative whole-number input validation is stricter
- A critical hit on a keep-highest/lowest damage group now doubles both the dice and the kept count (`4d6kh3` becomes `8d6kh6`) instead of silently dropping the keep rule; this is an approximation of rolling the original group twice
- `-0` modifiers are normalised to `0` in the dice engine

### Internal / Tests
- New targeted regression coverage for the Character Sheet, Initiative Tracker and Combat Mode (`character-correctness-pass`, `initiative-correctness-pass`, `combat-mode-correctness`, `initiative-numeric-input`), mutation-checked
- The shared app toast now honours its per-call delay (Bootstrap ignored the option after the first toast)
- Legacy damage-notation cleanup lives once in the dice engine (`DiceEngine.normalizeLegacyDamageNotation`)

### Known issues (follow-ups)
- True independent-group crit semantics for keep/drop dice (roll the original group twice and sum)
- The status modal's cross-tab redraw loses an effect that was picked but not yet added
- Hand-typed miscellaneous bonuses for skills/saves would need an explicit override field

---

## [2.3.13] - 2026-09-20
**SRD 5.2.1 Licensing and Journal Word Export**

### Fixed
- **Journal: Word export did not work** — `journal.html` loaded the `docx` library from `https://unpkg.com/docx@8.5.0/build/index.js`, which returns 404, so the library never loaded. It now loads the same version's working build, `build/index.umd.js`. Word export produces a real `.docx`
- **SRD licensing: the app mixed SRD 5.1 and 5.2** — the shared notices served SRD 5.1 text and the 5.1 PDF link (`media.wizards.com`), while four export formatters printed a hard-coded "SRD 5.2" label beside it. The notices, the label and the reference link now all come from one place and refer to SRD 5.2.1; the reference link is the official SRD 5.2.1 PDF. No formatter guesses the version any more
- **Exports: the official SRD 5.2.1 attribution statement is used, exactly as published** — Journal (Plain Text, Markdown, Word, PDF), the character-sheet exports and footer, and the diagnostics panel print it once and unchanged. Formatters no longer link words inside it, append a second Creative Commons URL, or add a separate "License:" line, because the statement already contains the SRD and Creative Commons links. The product identity disclaimer stays a separate element
- **SRD licensing: a missing shared dependency now says so** — if the shared notices are not available, an export fails with "SRD licensing information is unavailable." instead of a cryptic error, and the diagnostics panel shows that message

### Changed
- The 2.3.12 Journal load error (`SRD_PDF_URL` declared in both `site.js` and `journal-export.js`) stays covered by the Journal export tests. The 2.2.6 `const` to `var` change never addressed it: a global `var` also collides with a global `const`
- The root README's SRD reference link points at the canonical `https://www.dndbeyond.com/srd`; `docs/licensing/README.md` and the README quote the official attribution statement

### Internal / Tests
- The notices (version, label, reference link, attribution, disclaimer) are defined once in `js/site.js` (`window.getSrdLicenseNotices()`), inside a scope that adds no globals; `error-handling.js`, `character-sheet-export.js`, `journal-export.js` and `export-utils.js` no longer keep copies. `export-utils.js`, which no page loads, takes the notices as an explicit option
- New SRD licensing spec: the notices identify SRD 5.2.1 and the official PDF, the attribution equals the official statement word for word, and Journal TXT, Markdown, Word and PDF, the character-sheet footer and the diagnostics panel each print it once and unchanged. The Journal Word test is now a real export (no skip) that checks a `.docx` container is produced

### Known issues (follow-ups)
- `docs/SPELLS.md` still describes the spell dataset as SRD 5.1; that is a data-source claim to audit separately, not licensing metadata
- The product identity disclaimer still says "System Reference Document 5.2" (only the required attribution statement names 5.2.1)
- The Journal PDF test skips if the jsPDF library cannot be loaded from its CDN

---

## [2.3.12] - 2026-09-20
**Fix — Journal Export**

### Fixed
- **Journal: every export button did nothing** — the browser console showed `Uncaught SyntaxError: Identifier 'SRD_PDF_URL' has already been declared (at journal-export.js)`. `site.js` and `journal-export.js` are plain scripts that share one global namespace, and both declared a top-level `SRD_PDF_URL`, so `journal-export.js` never loaded and `window.JournalExport` did not exist. The script now runs in its own scope and publishes only `window.JournalExport`. Plain Text, Markdown and PDF export and bulk export work again. The `const` to `var` change made in 2.2.6 (to stop a "Live Server re-evaluation" error) could not have fixed this, because a global `var` also collides with a global `const`
- **Journal: SRD license notices have a single source** — the export script no longer keeps its own copy of the SRD defaults, which could never run on the page; exports read the notices from `site.js`, so their text is unchanged

### Changed
- **Tests:** new Journal export spec (8 tests: page loads with no script errors, a second load of the script, reload and back/forward navigation, and Plain Text, Markdown, Word, PDF and bulk export through the real controls), mutation-checked against the original file

### Known issues (follow-ups)
- **Word export still does not work:** `journal.html` loads the `docx` library from `https://unpkg.com/docx@8.5.0/build/index.js`, which returns 404 (`build/index.umd.js` exists). The Word test skips until the library loads
- The SRD 5.1 and 5.2 defaults disagree between `site.js`, `character-sheet-export.js`, `error-handling.js` and `export-utils.js`, and exports print "SRD 5.2" next to the SRD 5.1 link. This needs one decision and one place for the notices
- If `site.js` is not loaded before `journal-export.js`, an export shows "window.getSrdLicenseNotices is not a function" instead of a clear message
- A private build made before `npm run build:pack` is re-run still contains the old script

---

## [2.3.11] - 2026-09-20
**Level-Up Follow-Ups and Multiclass Hit Dice**

### Fixed
- **Character Sheet: multiclass hit dice were tracked as one die size** — a mixed pool such as `3d8 + 4d6` could only be spent from its first die. Hit dice are now a pool by die size: the short-rest window offers a die choice when more than one size is left, spending a d6 leaves the d8s, a long rest restores half the total number of dice (at least 1) largest die first, and Combat Mode asks which die to spend. Level-up adds its die to that size (or starts a new size). Single-class values such as `5d8` read and print exactly as before, and an older single remaining value (for example `6d6` against a total of `2d8 + 4d6`) is counted against the total, not discarded
- **Character Sheet: a remaining hit-dice value that cannot be right is now kept in range** — a count above the total is cut back, a die size the total does not have is dropped, and blank or `0d0` means no dice are left ("No hit dice remaining") instead of "Invalid hit dice format". Spending or adding with a non-numeric, fractional or negative count changes nothing
- **Character Sheet: switching a single-class level-up to a new class kept the current class's steps** — the current class's features, ASI requirement, spell learning and spell slots stayed on screen. Changing the path or the chosen class now rebuilds the level-up: the steps, hit die and spell slots belong to the class being added, and switching back restores the current class's. An HP method already picked is kept when it still applies
- **Character Sheet: a new class with no usable hit die** — no die is guessed and the current class's die is never used. The HP step explains that hit-die data is missing and lets you type the HP gained; nothing is added to the hit-dice pool. Text that is not a die (for example `d8 (large)` in homebrew data) counts as missing; numeric text such as `10` still works. The New Class list is now built from the classes the app knows, so homebrew classes appear in it
- **Character Sheet: a save that finished after switching characters could change the wrong sheet** — the unsaved dot, last-saved time and "Character saved" message are now touched only if the same character is still on screen. The write itself always completes
- **Character Sheet: older resource records lost keys on level-up** — the conversion to the resource list now keeps every `res1`, `res2`, `res4`, … key in numeric order, with each record's own fields
- **Character Sheet: one failure message per failed save** — a failed Save shows a single "not saved" message (no extra browser alert), a failed level-up shows only its own notice, and repeated automatic-save failures are reported once until a save succeeds or you press Save. The sheet stays marked unsaved throughout and autosave keeps trying
- **Character Sheet: the level-up class picker** — a class already at level 20 is shown but not offered, and the choices stay disabled until the window has finished opening, so a click during the fade-in is no longer lost

### Changed
- New shared hit-dice module (`js/modules/hit-dice-engine.js`) used by the sheet, Combat Mode, the rest rules and level-up; the stored `hitDice` and `hitDiceRemaining` stay plain text with no schema change
- A multiclass hit-dice total now merges equal die sizes (Cleric d8 + Rogue d8 prints `3d8`), and a class with no hit-die data adds no dice
- Removed the unused long-rest helper `calcLongRestHitDiceRestored`; its rule is now covered by the hit-dice tests
- **Tests:** new level-up follow-up spec (24 tests) and hit-dice unit tests (38), mutation-checked; `HitDicePool` added to the ESLint globals

### Known issues (follow-ups)
- Changing the level-up path or new class clears a racial-feature choice and a manual HP value, and the class list loses focus
- If a level-up save fails, later automatic-save failures stay quiet; a failure for a character no longer on screen shows no unsaved marker; the level-up save chain has no catch for an error after a successful write
- A newly added class's level-1 features, spells and selectable choices (for example a Fighter's Fighting Style) are not offered
- The sheet export prints hit dice as `remaining/level` followed by the raw hit-dice text
- The long-rest hit-dice logic is written twice (sheet and rest module)
- The Playwright test server can crash with `EMFILE` on long runs of the full suite; run the specs in smaller groups

---

## [2.3.10] - 2026-09-20
**Level-Up Hardening**

### Fixed
- **Character Sheet: a class level stored as text could be corrupted by level-up** — `"3"` became `"31"` and a missing level became `NaN`. Class levels are now read as numbers while levelling, and a missing or malformed level reads as 0. Stored records are not rewritten, and other classes' entries are left as stored
- **Character Sheet: "Add a new class" used the primary class's hit die** — the HP step now waits for the new class to be chosen and rolls or averages that class's die (Wizard adding Fighter gains a d10). Changing the choice re-applies a method already picked, and going back to the current class restores its die
- **Character Sheet: adding a spellcasting class did not update shared spell slots** — slots are now recomputed from the multiclass caster level when the new class is confirmed, and only when that level changes: a full caster raises them, a half caster at level 1 or a non-caster does not. Adding a Warlock sets Pact Magic on its own and leaves shared slots alone
- **Character Sheet: level-up resource updates were lost on saved characters** — the sheet stores resources as a list, but level-up wrote the older `res1`, `res2`, `res3` keys. Level-up now updates the list (matching by name, refilling to the new maximum, adding new ones, keeping unrelated ones) and converts an older object to the list. The Pact Slots resource follows a Warlock level-up
- **Character Sheet: a refused level-up changed the spell list** — the known-spell snapshot is now taken only after every check that can refuse the level-up
- **Character Sheet: the sheet said "saved" before the write finished, and a failed save could look saved** — Save and level-up now wait for the storage write before clearing the unsaved dot or showing "Character saved" / "Level Up Complete". A failed write shows a "Character NOT saved" message, leaves the sheet marked unsaved, and (for level-up) shows a "Level Up Not Saved" notice. An edit made while a write is in progress keeps the sheet marked unsaved
- **Character Sheet: adding a class the character already has** — the level-up now refuses it with an explanation instead of adding a duplicate entry, double-counting caster levels, or overwriting existing Pact Magic (Cleric 3 / Warlock 3 adding Warlock dropped pact slots from 2 x level 2 to 1 x level 1). To gain a level in that class, choose it in the level-up picker

### Changed
- The unreachable "resource names may have been customized" warning was removed; the remaining resource-update notice is generic
- **Tests:** new level-up hardening spec (29 tests, mutation-checked) drives the real Level Up button and modal with a controllable storage stub

### Known issues (follow-ups)
- A failed write can show an alert, a toast and a level-up notice together, and the 30-second autosave repeats them while storage keeps failing
- If a save finishes after switching characters, the "last saved" time can briefly show the previous character's
- Level-up keeps only `res1`–`res3` when converting an older resource object
- In the single-class level-up window, switching to "Multiclass" still shows the current class's features, ASI and spell steps
- A new class with no hit-die data cannot complete the HP step; `hitDiceRemaining` still holds a single die size
- The class picker ignores a click made during its fade-in, and still offers a class already at level 20

---

## [2.3.9] - 2026-09-20
**Multiclass Level-Up Correctness**

### Added
- **Character Sheet: class picker for multiclass level-up** — pressing Level Up on a multiclass character first asks which class gains the level (each current class, with its level, or "Add a new class"). Single-class characters go straight to the level-up window as before

### Fixed
- **Character Sheet: a finished level-up was not saved until the next manual save** — the level-up reloaded the sheet and then called a save that the sheet skips while it is loading. The updated character is now written straight to storage, so the level-up survives a reload with no Save press
- **Character Sheet: levelling a non-primary class used the wrong class's rules** — features, ASI, spell learning and subclass selection now follow the chosen class's own level; hit die and class resources follow the chosen class; Wild Shape updates only when the Druid is the class levelled; proficiency bonus and racial features still follow total level. A subclass chosen for a non-primary class is stored on that class only
- **Character Sheet: shared spell slots after a multiclass level-up** — slots come from the multiclass caster level, and change only when that level changes. Adding a non-caster class no longer raises them
- **Character Sheet: "Add a new class" stored the class as `Cleric (Life Domain)`** — the primary class field now holds just the class name; the subclass stays on the class entry
- **Character Sheet: level-up class picker** — class, subclass and character names are escaped, and pressing Level Up twice quickly no longer stacks a second window

### Changed
- **Level-up resources:** if the first resource slot holds another class's resource, the levelled class's resource goes to a matching or free slot instead of being skipped
- **Hit dice:** a multiclass character's hit dice now list each class's dice (for example `2d8 + 4d6`)
- **Tests:** new multiclass level-up spec drives the real Level Up button and picker and reads storage with no Save press (mutation-checked); the older direct-API level-up tests it replaces were removed

### Known issues (follow-ups)
- Add a new class: the HP step still uses the primary class's hit die, and a newly added caster class does not recompute shared slots
- A class level stored as text (`"3"`) or missing can be written as `"31"` or `NaN` by level-up
- Class resources stored as an array (after a sheet save) are not updated by level-up; `hitDiceRemaining` holds a single die size
- The save-failure message can be missed because the sheet marks itself saved before the storage write finishes

---

## [2.3.8] - 2026-09-19
**Fixes — Character Sheet Multiclass Correctness**

### Fixed
- **Character Sheet: passive Investigation and passive Insight were stale after editing Intelligence or Wisdom** — an ability score or level edit updated only the modifiers and Passive Perception, so the skill bonuses and these two passives stayed old until a reload, and the first save stored the stale passive. Every ability score or level edit now recalculates the skills, then the passives (Jack of All Trades, proficiency and expertise respected). Passive Perception follows the same edits; typing a Perception bonus by hand still only updates Passive Perception
- **Character Sheet: the multiclass dialog dropped a single-class character's subclass** — opening and applying it turned `Wizard (Evocation)` into `Wizard`. The dialog now reads the subclass and its level from the character
- **Character Sheet: level-up always raised the first class in `classes[]`** — level-up now finds the class it was started for by name, and a subclass chosen at level-up is stored on that class (the top-level subclass mirrors the first class only). This is groundwork: the level-up window has no class picker yet, so from the sheet it still levels the primary class
- **Character Sheet: a half-typed class field could destroy a multiclass character's classes** — text such as `Cleric /`, an empty or whitespace-only segment, an unclosed subclass, or a single class left after deleting the rest is no longer applied. The stored `classes[]`, levels and subclasses are kept, and a warning points to Manage Multiclass, which is the way to remove a class on purpose

### Changed
- **Class field format:** a class list typed in the field is applied only when it is complete: every segment valid, every new class given a level (`Rogue 1` or `Wizard (Evocation) 2`), and the levels adding up to the character level. Missing levels are no longer guessed as 1. Old multiclass records whose levels do not add up are still kept as stored while the field is unchanged
- **Character sheet: portrait, token preview, and Send to code moved out of `character.js`** into `js/character/character-portrait.js` (the portrait and its edit dialog) and `js/character/character-send-to.js` (Send to the Initiative Tracker / Battle Map and the token preview). Same behavior: the tracker and Battle Map hand-off payloads, the generated token images, and the saved portrait data are unchanged

### Tests / Internal
- Regression tests for the fixes above, each checked by temporarily reintroducing the defect: live passive scores (Int/Wis, proficiency, expertise, Jack of All Trades), the multiclass dialog subclass, first- and second-class level-up, and malformed class-field text, including a multiclass character edited down to one class
- End-to-end and unit tests for portrait editing, the token preview, and both Send to payloads

### Known follow-ups
- The save at the end of a level-up is skipped while the sheet reloads; a non-first-class level-up still uses primary-class data; saving throws do not update live on score edits; hand-typed skill bonuses are replaced on save; old records with wrong stored class levels and `/` inside homebrew class names remain product decisions

---

## [2.3.7] - 2026-09-19
**Fixes — Character Sheet Load-Time Values, Multiclass Levels Preserved on Save**

### Fixed
- **Character Sheet: spell save DC and spell attack bonus were wrong right after a character loaded** — the sheet worked them out before the ability scores had been filled in, so a saved Wizard with Int 19 showed "DC 6" and "-2" until a score was edited. They are now calculated after the scores are loaded
- **Character Sheet: passive Investigation drifted after a reload with Jack of All Trades on** — the saved value (10 + Int modifier + half proficiency) was recalculated without Jack of All Trades on load, so the sheet showed one point less and the next save stored that lower value. Saved skill bonuses now include Jack of All Trades for skills the character is not proficient in, matching what the sheet shows while editing
- **Character Sheet: multiclass characters lost their per-class levels on save** — the class field shows only class and subclass names, and every save re-read it as if each class were level 1. The class list (`classes[]`) is now the record: a save keeps it as it is while the field is unchanged, and when the field is edited, classes that remain keep their level and subclass level. The multiclass dialog now saves the levels it shows
- **Character Sheet: a multiclass character was turned into a single-class one after a reload and save** — the class field showed only the first class, so the next save took the single-class path (`multiclass` false, no class list). The field now shows every class (`Cleric (Life Domain) / Wizard (Evocation)`), and the multiclass dialog reopens with all classes and their levels

### Tests / Internal
- Regression tests for the four fixes above: spell DC/attack after load, Jack of All Trades across a reload and re-save, repeated load/save cycles for multiclass and single-class characters, the multiclass dialog, and a record whose class levels do not add up to the character level (kept as stored)

---

## [2.3.6] - 2026-09-19
**Fixes — Initiative Tracker Targeting & Editing Reliability, Shared Dice Engine, Combat Mode Module**

### Fixed
- **Initiative Tracker: actions could hit the wrong combatant after the order changed** — every control now finds its combatant by its stable id instead of its row position, so re-sorting, deleting, dragging, undo, or another tab reloading the list can no longer send an action to a different creature. This covers HP, precision damage/heal, temp HP, death saves, rename, notes, concentration, reaction, legendary actions, the status modal, duplicate, delete, and move/drag reorder. Queued concentration-check prompts now hold ids too, and the status modal re-resolves its combatant when another tab replaces the list while it is open. Ids are made unique (and strings) on load, undo, session import, and Encounter Builder import
- **Initiative Tracker: duplicating a combatant ahead of the active one shifted the turn to a different creature** — the current turn now stays on the same combatant through every operation that moves combatants
- **Initiative Tracker: inline name/HP/initiative editors could write stale text over newer state** — after another tab updated the list, a re-render removed the focused editor and its blur committed the old value back (and logged a phantom Heal). An editor now commits only when its value differs from what it showed on focus, and never commits the same edit twice. Entering the HP a combatant already has is now a no-op (no history entry, no death-save reset)
- **Initiative Tracker: duplicated desktop rows** — a re-render triggered while another render was running (an edit in a mobile card plus an update from another tab) appended rows twice, leaving twice as many desktop rows as combatants. Renders that arrive mid-render are now queued and run once afterward
- **Initiative Tracker: an empty HP or initiative field counted as 0** — clearing HP downed a healthy combatant. Empty or non-numeric entries are now rejected and the previous value is restored, with no log entry or reorder. A value that normalizes (`020` → `20`) now updates the field to the stored value
- **Initiative Tracker: combatant names, ids, types, AC, and status names are now escaped** wherever they are written into the page, including inside quoted attributes
- **Character Manager: Fighter multiclass prerequisite** — the live check now accepts STR 13 *or* DEX 13, as the rules state, instead of missing the OR rule. Class names carrying a level or subclass (e.g. `Fighter (Champion) 5`) are also read correctly

### Changed
- **One shared dice engine** (`js/modules/dice-engine.js`) now rolls and parses dice for the Initiative Tracker, the character sheet, Combat Mode, the character wizard, level-up, and the Encounter Builder. Visible differences: the Initiative Tracker's custom roll box rejects trailing operators, zero-sized dice, and keep counts of 0 or more than the dice rolled; the character sheet honors keep-highest/lowest; Combat Mode rolls `d8+2` and `2d6+1d4` correctly and a normal attack uses one d20; a blank hit-dice count now says it is invalid rather than "too many". Notation over 200 characters, more than 1000 dice, or more than 1,000,000 sides is rejected
- **Character import now validates each character** and warns about malformed data instead of merging it in silently
- **Character sheet uses the shared character helper modules** for damage/healing, death saves, critical-hit dice, spell save DC / attack bonus, concentration DC, hit-dice healing, and XP thresholds, replacing several inline copies. Four unused modules (`storage.js`, `migrations.js`, `generators.js`, `level-up-calculations.js`) were removed
- **Combat Mode moved out of `characters.html`** into `js/character/combat-mode.js` (same behavior; it is now linted and covered by tests)
- **Character sheet event wiring split into named `wireXxxEvents()` helpers** that run in the original order (same behavior)

### Tests / Internal
- Character save/load persistence now has an end-to-end round-trip test (sheet → IndexedDB → reload → sheet, plus switching characters and legacy-data handling)

---

## [2.3.5] - 2026-09-04
**Fixes — Concentration False Positives, Turn/Defeated Row Visuals, Bestiary Fallback CR Data**

### Fixed
- **Initiative Tracker: false concentration-check prompts** — `concDamagePending` accumulated on every HP loss regardless of whether the combatant was actually concentrating at the time, so damage taken before a spell was cast (or after a previous spell's concentration had already ended) could sit unresolved and trigger a bogus concentration prompt the moment concentration was next turned on. Damage is now only tallied while `concentration` is actually `true` at the moment it lands, and toggling concentration (on or off) clears any stale pending damage so it can't leak into the next spell
- **Compendium Bestiary: `dnd5eapi.co` fallback 301 + missing CR/type data** — `dnd5eapi.co` moved its endpoints under a versioned `/api/2014/` path, so the old `/api/monsters` URL now 301-redirects there; separately (and the bigger issue) the fallback's list endpoint only ever returns `{index, name}` — no CR, type, or size — so every monster shown via the fallback displayed "CR —" and the CR/Type filters silently returned zero matches. Fallback calls now hit `/api/2014/...` directly, and a new rate-limit-aware background pass backfills CR/type/size a few monsters at a time so badges and filters work correctly once Open5e is unreachable

### Changed
- **Initiative Tracker: current-turn row highlight** — replaced the per-cell fading background gradient (which reset at every column boundary and read as stripes) with a flat tint plus a continuous border frame around the whole active row
- **Initiative Tracker: defeated combatants** — a combatant at 0 HP with all 3 death saves failed now shows a "💀 Dead" badge in place of the save pills, and the row is desaturated/dimmed, so a defeated combatant reads clearly at a glance instead of just a strikethrough name

### Docs
- **`docs/INITIATIVE_TRACKER.md`** — corrected the Concentration section (damage accumulation is tied to being actively concentrated, not "the current turn") and documented the new Dead badge
- **`docs/COMPENDIUM.md`** — updated the Bestiary section for the versioned `dnd5eapi.co` fallback URL and the new background CR/type backfill

---

## [2.3.4] - 2026-07-07
**Engineering — CI Pipeline, Pre-Commit Hook Restored, ESLint Config Drift Fixed**

### Added
- **`.github/workflows/test.yml`** — GitHub Actions workflow running lint, unit/integration tests (Vitest), and E2E tests (Playwright) on every push and pull request to `main`; README and CHANGELOG had described this kind of CI for several releases but the workflow file itself didn't exist yet

### Fixed
- **`.husky/pre-commit` was missing entirely** — only the internal Husky helper script existed, not the project's own hook, so the `lint-staged` config in `package.json` had never actually run on a commit despite `CONTRIBUTING.md` describing it as automatic; restored with `npx lint-staged`
- **402 ESLint `no-undef` errors from config drift** — `eslint.config.mjs`'s manually maintained globals list was never updated as the Shop, Loot, Tavern, and Name generators were split into `data/engine/ui` modules (2.2.9–2.3.2); each directory's files share globals at runtime via `<script src>` load order (e.g. `pick`, `prand`, `SETTLEMENT`, `buildStaff`), which ESLint had no record of. Added four scoped `globals` overrides (one per generator directory) so lint reflects the actual, working runtime behavior instead of flagging it — zero functional change, confirmed by an identical 930/930 unit+integration and 77/80 (3 skipped) E2E pass rate before and after
- **Duplicate `"Tanner"` key** in `shop-data.js`'s `RESTOCK_BASE` table (harmless — both entries held the same value — but flagged by `no-dupe-keys` once lint could actually run clean)
- **Three `var` declarations** in `journal-export.js` converted to `const` per the project's own `no-var` rule
- **`package.json` version/license drift** — was still `1.0.0` / `ISC` despite the project being at v2.3.3 under an MIT `LICENSE.md`; synced to match
- **README overclaims corrected** — "630+ automated tests" updated to the actual ~1,000+ (930 unit/integration + 77 E2E); "GitHub Actions CI/CD with coverage enforcement" and the `srd-build.yml` deploy-workflow description corrected to describe what actually exists today (`test.yml` only; Netlify auto-deploy is planned, not yet wired up pending repo secrets)

---

## [2.3.3] - 2026-06-28
**Documentation — Content Pack Reference Rewrite, Audience-Organized Guides; Character JS Modularization**

### Changed
- **`docs/CONTENT_PACKS.md` rewritten** — replaced the stale Phase 2/3 planning document with a present-tense technical reference covering the full content pack lifecycle, all record types with payload shapes, operations (add/replace/remove) and merge behavior, validation rules, the event system (`dmtoolbox:packs-applied`, `dmtoolbox:srd-filtered`, `dmtoolbox:packs-ready`), storage driver fallback chain (IndexedDB → localStorage → memory), public API surface, and how to add new record types or storage backends
- **`docs/README.md` reorganized by audience** — removed all "Phase 2 of the roadmap will let you…" language (content packs are live); replaced the flat link list with labeled sections for DMs, developers, and process docs; added a "Where to Start" block so different readers know which doc to open first
- **`README.md` SRD & Content Packs section** — leads with a plain-language DM question ("Own other books and want to use that content?") before the technical detail; added four direct bullet links for the most common DM journeys; Documentation section now has audience headers (Using the app / For developers) for faster scanning
- **`docs/CONTENT_PACK_AUTHORING.md`** — fixed metadata table (⛔ on optional fields replaced with the word "optional" — ⛔ visually reads as forbidden rather than merely optional); added a "Just want to add one spell?" callout with a minimal 15-line example before the full reference example; added a "What Packs Can't Do" section listing five clear limitations (no executable code, no new UI pages, no SRD prose overrides, no remote image hosting, no cross-device sync)
- **`CHANGELOG.md` Version Series Overview** — added one sentence explaining what minor vs. patch versions mean for non-developer readers

### Refactored
- **Character Manager modularized** — moved all 12 character-related files into `js/character/`, following the same data/engine/ui folder pattern used for the Shop, Loot, Name, and Tavern generators:
  - From `js/` root: `character.js`, `character-creation-wizard.js`, `character-sheet-export.js`, `level-up-system.js`, `multiclass-ui.js`
  - From `js/modules/`: `character-attacks.js`, `character-calculations.js`, `character-combat.js`, `character-rest.js`, `character-spell-data.js`, `character-xp.js`, `level-up-calculations.js`
  - Updated all import paths in the moved files, `js/modules/export-utils.js`, `characters.html`, and 13 test files; 930 tests pass

---

## [2.3.2] - 2026-06-16
**Tavern Generator — Per-Section Reroll, Quick Presets, Advanced Settings, Patron NPC Expansion**

### Added
- **Per-section reroll** — every results card (Meals, Drinks, Rooms, Staff, Patrons, What's Happening, and the two Rumors & Whispers subsections — From the Bartender and Overheard from Patrons) has its own ↻ reroll button that regenerates only that section, leaving the tavern name, sign, ambience, and every other section untouched
- **Per-section copy** — 📋 button on each card header copies just that section's text to the clipboard
- **Per-section collapse** — ⌄/⌃ button on each card header collapses/expands that section's body to declutter the screen during a long session
- **Quick presets** — Rough Roadhouse, Noble Inn, Seedy Dive, Dwarven Hall buttons set settlement/quality/size/tavern-type and generate in one click
- **Advanced settings panel** — Context Influence slider, Seed field, and Unique touch % are now tucked behind a collapsible "Advanced settings" toggle, decluttering the default settings panel
- **Enter key shortcut** — pressing Enter anywhere on the page (outside a form field, button, or link) triggers Generate, matching the Name Generator's existing pattern
- **Patron NPC expansion** — patron cards now have a "Generate NPC Details" button that expands them into the same full 8-field NPC modal used for staff (voice/mannerisms are generated fresh since base patron data has none)

### Fixed
- **Cultural drink menus were non-deterministic** — `flattenDrinkList()` used `Math.random()` instead of the seeded RNG, so the 7 cultural tavern types (Dwarven, Elven, Halfling, Orcish, Coastal, Desert, Mountain) produced different drink lists every time even with the same seed; now fully seeded
- **Dead variable silently broke nothing only by luck** — `generate()` read `tv-showRooms` into an unused `showStaff` variable while a second, correctly-named `showStaffReal` variable did the real work; removed the dead read and renamed the real one to `showStaff`
- **Patrons were missing from Copy/Download export** — `serializeOut()` never included the generated patrons; they're now part of both exports
- **Download filename was always `tavern_inn.txt`** — now derived from the generated tavern's name (e.g. `tavern-the-gilded-cock.txt`)
- **Clear button left empty card shells visible** — clearing now also resets the show/hide wrappers for Rooms, Staff, Patrons, Events, and Rumors so optional sections fully disappear instead of showing an empty card
- **Heading text mismatch** — page `<h1>` read "Tavern Inn Generator" while the nav and title said "Tavern/Inn Generator"; now consistent
- **Documentation drift** — `docs/GENERATORS.md` claimed 27 patron types / 22 quirks / 27 hooks and a 0–100 Context Influence range; corrected to the actual 47 / 30 / 36 and 0–10

### Technical
- Generation is now driven by a per-section seeded RNG (`prandSection`) derived from a single numeric base seed XORed with a hash of the section name, so each section can be rerolled independently while the rest of the tavern stays reproducible from the original seed
- `buildEventsAndRumors()` split into `buildEventsOnly()`, `buildBartenderRumors()`, and `buildPatronRumors()` so events, bartender rumors, and patron whispers can reroll independently
- Render logic extracted from the monolithic `generate()` into per-section render functions (`renderMeta`, `renderMeals`, `renderDrinks`, `renderRooms`, `renderStaff`, `renderPatrons`, `renderEventsSection`, `renderBartenderRumors`, `renderPatronRumors`), each callable standalone for reroll or as part of a full generate

### Refactored
- **Tavern Generator modularized** — extracted the ~2040-line inline IIFE script into three modules under `js/tavern/`, following the same data/engine/ui pattern used for the Name Generator:
  - `tavern-data.js` — every pure data pool (SETTLEMENT/QUALITY profiles, AMBIENCE, MEAL_BASE, DRINKS, the 7-culture CULTURAL_MENU, HOUSE_TWISTS, TAVERN_EVENTS and all time/type/settlement/quality/size context variants, BARTENDER_RUMORS/PATRON_RUMORS and their context variants, staff trait pools, STAFF_BY_TYPE, inn sign-name pools, PATRON_TYPES/QUIRKS/HOOKS and their context variants)
  - `tavern-engine.js` — seeded RNG (`hashString`/`mulberry32`/`prand`/`prandSection`), generic helpers (`pick`, `pickN`, `within`, `boostedPool`, `money`, `priceScale`), `buildInnName`, and all `build*` functions (`buildAmbience`, `buildMeals`, `buildDrinks`, `buildRooms`, `buildStaff`, `buildPatrons`, `buildEventsOnly`, `buildBartenderRumors`, `buildPatronRumors`, `generateFullNPCFromStaff`)
  - `tavern-ui.js` — DOM helper, `_tavState`, all `render*` functions, `generate()`, per-section reroll/copy, serialize/copy/download, the NPC detail modal, and `DOMContentLoaded` event wiring
  - `tav.html` reduced from 2489 to 451 lines; loads the three modules via `<script src>` tags with no inline script remaining

---

## [2.3.1] - 2026-06-15
**Name Generator — Lock Tiles, Quick-Count Chips, Enter Shortcut, In-Results Filter**

### Added
- **Lock tiles** — each name tile now has a 🔒 icon in its top-right corner (visible on hover, always visible when locked); clicking it pins that name with a gold border; re-generating the list fills only unlocked slots and leaves locked names exactly in place; locked names also block the per-tile re-roll button and double-click; click again to release
- **Quick-count chips** — four buttons (5 / 10 / 20 / 50) sit below the Count input and set it instantly without typing or using the number spinner; synced between desktop and mobile settings panels
- **Enter key shortcut** — pressing Enter anywhere on the Name Generator page (when focus is not inside a form field, textarea, button, or link) triggers Generate; makes rapid iteration hands-free
- **In-results text filter** — a search bar appears above the results grid after the first generate; type to hide non-matching tiles in real time; clear to restore all; does not trigger a new generation; filter wrap is hidden when no names are present
- **Count ceiling raised** — max names per generate increased from 200 to 500

### Changed
- Help text in the Quick Start banner updated to mention the lock feature and Enter shortcut

### Refactored
- **Name Generator modularized** — extracted the ~1000-line inline IIFE script into three focused modules under `js/name/`, following the same pattern used for the Shop and Loot generators:
  - `name-data.js` — `TABLES` (race syllable tables), `RACE_PRESETS`, `HARSH_CLUSTERS`
  - `name-engine.js` — seeded RNG (Mulberry32), core generators (`makeOne`, `makeFullName`), shared state (`CURRENT_CFG`, `CURRENT_SEED`)
  - `name-ui.js` — all DOM/UI code: settings form, favorites, session/URL state, `renderList`, `generate`, tile delegation, Advanced mode toggle, Enter shortcut, in-results filter
- `name.html` now loads only three `<script src>` tags; no inline script remains

---

## [2.3.0] - 2026-06-15
**Shop Generator — Shopkeeper DM Notes Overhaul, Sell to Shop, Stock Depletion, Item Search**

### Added
- **Shopkeeper DM Notes** — every shop card includes a collapsible DM Notes panel with a personal **Want**, a **Rumor**, and a **Hook**, all tailored to shop type and settlement size; hidden from players, included in Copy/Download exports
- **Expanded RP content pool** — all 30 shop types now have **20 wants, 20 hooks, and 20 rumors per settlement tier** (village / town / capital), totaling 60 unique rumor lines per shop type; up from the previous 5 wants / 4 hooks / 3 rumors per tier; deep variety ensures non-repetitive content across hundreds of sessions
- **Restock Timers** — each shop header displays a realistic restock window derived from shop type × settlement size (e.g., Bakery: daily; Blacksmith: 5–10 days; Oddities: 2–4 weeks); Village adds ~3 days, Capital subtracts ~1 day
- **Stock Depletion** — each item row has a Mark Sold (bag-x) button; sold rows dim and badge reads SOLD; state saves to `localStorage` keyed by seed and restores automatically on next visit with the same seed; Restock button on each shop header clears all sold items for that shop
- **Sell to Shop** — each shop card has a Sell to Shop button opening a modal for inverse transactions; DM enters item name, description, value (gp), and condition (Good 100% / Worn 75% / Damaged 50%); system calculates offer via shop-type base affinity × settlement multiplier × condition × keyword match; modal generates an in-character NPC response line; players can then attempt Persuasion to push the offer higher
- **Item Search & Rarity Filter** — the floating navigator panel now includes a live text search (matches name, description, use) and four rarity filter buttons (All / Common / Uncommon / Rare); shops with no matching items dim rather than hide; combines with the existing shop-anchor jump list
- **Shop Navigator** — replaced the old Shops toggle with a floating Search button (bottom-right); when 2+ shops are generated, anchor links appear for direct shop-to-shop scrolling

### Changed
- **Copy & Download exports** — now include DM Notes (want, rumor, hook) and sold status per item
- **`// @ts-nocheck`** added to the inline `<script>` block in `shop.html` to suppress VS Code false-positive JSX/TypeScript errors on inline script content

### Refactored
- **Shop Generator modularized** — extracted the 2622-line single-file inline script into five organized modules under `js/shop/`, following the same pattern used for the Loot Generator in 2.2.9:
  - `shop-data.js` — SETTLEMENT profiles, PRESETS, RESTOCK_BASE timers, SHOP_BUYS keyword affinities, SHOPS inventory (~600 items across 32 shop types)
  - `shop-rp.js` — SHOPKEEPER_NAMES, SHOPKEEPER_PERSONALITY archetypes, flavor pools (FLAV_ADJ/MAT/DEC/UNIQUE), SHOPKEEPER_RP (all 30 types × 20 wants / 20 hooks / 60 rumors)
  - `shop-engine.js` — seeded RNG, restock label logic, stock depletion persistence, pure helpers (pick, formatPrice, decorateDesc, slugifyShop), makeShopkeeper
  - `shop-sell.js` — sell offer calculation, keyword matching, NPC response lines, Sell to Shop modal, Negotiate Price modal
  - `shop-ui.js` — DOM helpers, type checkbox builder, shop nav, generate(), copy/download, character inventory integration, DOMContentLoaded wiring
  - `shop.html` reduced from 2622 to 421 lines; IIFE wrapper dropped; all declarations promoted to global scope consistent with the loot module pattern

### Fixed
- **Smart quotes in JS string literals** — replaced all 377 instances of Unicode curly quotes (U+2018/U+2019) that had been written into JS code as string delimiters, causing `SyntaxError: Invalid or unexpected token` at runtime; all strings now use straight ASCII apostrophes (U+0027)

---

## [2.2.9] - 2026-06-14
**Loot Generator — Weapons & Armor, Per-Item Reroll, New Templates, Markdown Export**

### Added
- **Weapons & Armor category** — 28 weapon types (dagger, shortsword, longsword, handaxe, battleaxe, greataxe, greatsword, rapier, scimitar, glaive, halberd, longbow, shortbow, hand crossbow, light crossbow, and more) and 14 armor types (leather, studded leather, chain shirt, chain mail, scale mail, ring mail, breastplate, half plate, shield, buckler, gambeson, hide, and more); each type has 10 condition variants (battered, rusty, dented, battle-worn, field-repaired, well-maintained, polished, quality, notched, scarred); names are material-aware ("Battle-worn iron longsword", "Polished yew longbow", "Quality bronze shield"); 340 total entries
- **Template integration for Weapons & Armor** — bandit (1.3×), goblin (1.2×), tomb/ship (1.1–1.2×), barracks (2.2×), wizard (0.7×); monster templates giant (1.3×) and undead (1.1×); noble/cult slightly suppressed
- **Per-item reroll** — every loot tile now has a small 🎲 dice icon button in its top-right corner; click it to swap only that item from the same category using current settings, leaving all other results unchanged
- **Tomb / burial chamber hoard template** — biases toward gems (1.4×), clothing (1.3×), curios (1.5×), writing, grave goods, old weapons; aged flavor text ("dust-covered", "etched with funerary marks", "centuries-preserved", "stone-cold"); food nearly absent
- **Barracks / guard post hoard template** — weapons heavily weighted (2.2×), mundane gear (1.5×), rations; gems and curios suppressed; flavor text ("standard-issue", "military-stamped", "campaign-worn", "battle-ready")
- **Markdown export** — new "Download .md" button exports the loot list as structured Markdown grouped by category with bold item names and gp values; ideal for Obsidian, Notion, Homebrewery, or any Markdown-based session notes tool

### Fixed (Docs)
- **GENERATORS.md** — quick bundle count corrected from "6" to "8"; Potion Bundle category fixed ("Adventuring Gear of Note" → "Potions & Elixirs"); Scroll Bundle category fixed ("Toolkits & Supplies" → "Arcane Scrolls"); added Weapons & Armor category documentation; added new hoard templates section; added per-item reroll and Markdown export entries; updated version history

### Refactored
- **Loot Generator modularized** — extracted the 2641-line single-file script into five organized modules under `js/loot/`:
  - `loot-engine.js` — seeded RNG, utility functions, full generation algorithm (generateCount, generateToBudget, makeOne, categoryWeights, etc.)
  - `loot-tables.js` — flavor pools (COLORS, MATERIALS, MARKS, etc.) and all 12 `build*Entries()` item-array builder functions
  - `loot-catalogs.js` — CATS catalog object (18 categories), TEMPLATE hoard biases, MONSTER_TEMPLATES
  - `loot-bundles.js` — PRESETS (tier presets) and QUICK_BUNDLES (8 one-click bundles)
  - `loot-ui.js` — state vars, renderList, doGenerate, reroll, save/load presets, DOMContentLoaded wiring
  - `loot.html` reduced from 2641 lines to 431 lines; all behavior and output are identical

---

## [2.2.8] - 2026-06-14
**Compendium Overhaul — Persistent Pins, Conditions Tab, Keyboard Shortcuts, Bestiary Fix**

### Added
- **Persistent pins** — pinned spells, monsters, and rules are now saved to `localStorage` (`dmtoolbox_refpins_v1`) after every toggle and restored on page load; pinned cards survive page refresh and tab close mid-session
- **Conditions tab** — fourth Compendium tab shows all 15 SRD conditions as always-visible cards (no pin flow needed); each card carries a severity badge (Deadly / Severe / Moderate), a copy-to-clipboard button in the header, and is filterable via a live search field; conditions data is pulled from the existing `RULES_DATA` "Conditions" category
- **Result counts** — all three original tabs (Spells, Bestiary, Rules) now display a live result count above the list (e.g., "23 of 437" when filters are active, "437 spells" when unfiltered)
- **Keyboard shortcuts** — `/` focuses the active tab's search field when no input is focused; `Esc` clears and blurs it; both shortcuts are shown in the page subtitle
- **Clear (×) button on all search fields** — all four search inputs (Spells, Bestiary, Rules, Conditions) now include an `×` button that appears when the field has content and clears it on tap; improves mobile usability

### Fixed
- **Open5e Bestiary API** — updated both URLs from the deprecated `/monsters/` path to the new `/v1/monsters/`; the old path returned 404, causing every load to fall back to the minimal `dnd5eapi.co` list
- **Bestiary initial load** — switched from `limit=500` (which timed out, triggering the fallback) to `document__slug=wotc-srd&limit=400`; loads all 322 SRD monsters in a single request with full stat blocks; look-ahead search still queries the full 3,207-monster Open5e dataset for non-SRD creatures

### Docs
- **`docs/COMPENDIUM.md`** — new file documenting all four Compendium tabs, pin persistence, keyboard shortcuts, copy-to-clipboard behaviour, file map, and SRD compliance notes
- **`docs/README.md`** — updated Compendium entry to reflect the new tabs and features

---

## [2.2.7] - 2026-06-14
**Test Suite Maintenance — E2E spec fixes for v2.2.x toolbar reorganization**

### Fixed
- Five Playwright e2e specs that drifted from the v2.2.x toolbar overhaul: `#exportCharacterBtn`, `#exportAllCharactersBtn`, and `#sendToBattleMapBtn` moved into the "More Actions" overflow dropdown (changed assertions to `toBeAttached`); `#importCharacterBtn` renamed to `#importCharacterMenuBtn`; dropdown-click test now dismisses the auto-shown `newCharacterChoiceModal` (appears when no characters exist) before interacting with the toolbar

---

## [2.2.6] - 2026-06-14
**Journal — Phase 1, 2 & 3 Overhaul (TipTap Editor, Organization, Power Features & Help)**

### Changed
- **Editor engine (Phase 1)** — migrated the Journal from the previous rich text implementation(Quilljs) to **TipTap 2** (ProseMirror-based), delivering a faster, more reliable editing experience with full HTML persistence in IndexedDB and a richer extension model

### Added
**Phase 2 — Organization & UX**
- **Tags** — add comma-separated tags to any entry via the field below the title; sidebar tag-filter dropdown shows only entries with a specific tag; tags persist through saves
- **Templates** — four one-click starters (Session Log, NPC Profile, Location, Encounter) pre-fill the editor with structured headings and placeholder text; every field is fully editable after loading
- **Auto-save** — silently saves every 60 seconds when unsaved changes exist and an entry is open; Save button shows an asterisk (`Save *`) as the unsaved-change indicator
- **Auto-restore last opened entry** — the last active entry ID is written to `localStorage` on every load; the journal reopens it automatically on the next visit so no manual navigation is required
- **Pinned entries** — click the pin icon on any sidebar entry to float it to the top of the list regardless of sort order; click again to unpin; pin state persists across sessions
- **Keyboard sidebar navigation** — ↑/↓ arrow keys move focus through the entry list; Enter opens the focused entry; active item highlighted with a visible focus ring
- **Focus mode** — click the fullscreen icon to hide the sidebar for distraction-free writing; press Escape to restore the sidebar
- **Blockquote toolbar button** — one-click blockquote insert in the editor toolbar; also accessible via `/quote`; great for NPC speech or flavor text
- **Horizontal rule toolbar button** — one-click divider insert; also accessible via `/divider`
- **Print button** — printer icon in the entry header triggers `window.print()` with a print stylesheet that hides the sidebar, toolbar, and all UI chrome; only entry content and title print
- **Entry count badge** — the sidebar header shows "N entries" at all times; while search or tag filter is active it switches to "N of M" to show filtered vs. total count

**Phase 3 — Notion/Obsidian-Style Power Features**
- **Slash commands** — type `/` anywhere in the editor to open a command palette; filter by typing, navigate with ↑/↓, confirm with Enter or click; covers Heading 1/2/3, Bullet List, Numbered List, Task List, Table, Collapsible Section, Blockquote, Code Block, Horizontal Rule, and Image
- **`[[Wikilinks]]`** — type `[[` to open a fuzzy-search picker of all journal entries; inserts a green `[[Entry Name]]` inline link; clicking any wikilink in the editor navigates to that entry
- **Backlinks panel** — automatically appears below the word count when other entries reference the current one; lists all back-referencing entries as clickable buttons; refreshes on every save
- **Collapsible sections** — `<details>/<summary>` blocks insertable via toolbar ⤢ button or `/collapse`; title text is automatically selected on insert so you can immediately type a custom name; click ▶ to toggle open/closed; toggle state persists through saves and editor re-renders; pressing Enter on an empty last paragraph inside exits the section and inserts a paragraph below
- **Block drag handles** — hover over any top-level block (paragraph, heading, list, table, image, etc.) to reveal a ⠿ grip icon; drag to reorder anywhere in the entry; a green drop-indicator line shows the target position; implemented with capture-phase `dragover`/`drop` handlers and `application/x-tiptap-drag` MIME type so ProseMirror does not intercept the reorder as a text insertion
- **Typography auto-corrections** — `--` → em dash, `"text"` → curly double quotes, `'text'` → curly single quotes, `(c)` → ©, `(r)` → ®, `(tm)` → ™, `...` → ellipsis (confirmed by a trailing space or character)
- **Help offcanvas** — **?** button in the entry header opens a slide-in panel with 11 accordion sections covering every live feature: Getting Started, Slash Commands, Text Formatting, Lists/Blocks/Tables, Links & Images, Wikilinks & Backlinks, Drag to Reorder Blocks, Tags/Search/Sorting, Saving & Storage, Export/Print/Focus Mode, and a Keyboard Shortcuts cheat sheet

### Fixed
- **Block drag text insertion** — changed drag dataTransfer MIME type from `text/plain` to `application/x-tiptap-drag` and added `{ capture: true }` + `stopPropagation()` to `dragover`, `dragleave`, and `drop` handlers; ProseMirror now never receives block-drag events and cannot insert the block tag string as editor text
- **Collapsible toggle state reset on re-render** — added `open` to `DetailsNode.addAttributes()` with `parseHTML: el => el.hasAttribute('open')` and `renderHTML: attrs => attrs.open ? { open: '' } : {}`; TipTap now stores the toggle state in the document model so editor re-renders (triggered by any subsequent edit) no longer silently reset closed sections to open
- **Collapsible exit shortcut** — added `addKeyboardShortcuts` to `DetailsNode`; pressing Enter on an empty paragraph that is the last block inside a `details` node deletes that paragraph and inserts a new paragraph immediately after the `details` node, placing the cursor there
- **Drag handle grip disappearing** — increased `scheduleHide` debounce from 150ms to 300ms and enlarged the grip hit area to 26×30px with 2px padding so the handle stays visible long enough to click and drag reliably
- **Live Server re-evaluation console error** — changed three top-level `const` declarations in `journal-export.js` (`JOURNAL_LICENSE_PHRASE`, `SRD_PDF_URL`, `JOURNAL_LICENSE_DEFAULTS`) to `var`; `const` at global script scope throws `SyntaxError: already declared` when VS Code Live Server re-evaluates the script tag on a hot-reload without a full page refresh

### Docs
- **`docs/JOURNAL.md`** — updated to document all Phase 2 & 3 features: collapsible section auto-select rename, block drag handles (Ctrl+Z undo note), new help offcanvas section; keyboard shortcuts table now includes Enter-to-exit-collapsible row

---

## [2.2.5] - 2026-06-13
**Characters — Area 7: Export, Level-Up & Help Docs**

### Added
- **Level Up button** — a persistent "Level Up" button now sits next to the Level field in Basic Information. Clicking it opens the level-up wizard directly, without requiring XP tracking. This makes the wizard accessible for milestone campaigns and eliminates the need to know about manually incrementing the Level input.
- **Help modal — Power User Tips** — a new "Power User Tips — Hidden Gems" accordion in the Features tab surfaces 12 non-obvious features: milestone level-up, right-click advantage popup, Shift/Ctrl+click rolls, TWF auto-detection, magical item badge, coin weight toggle, categorized notes, Jack of All Trades, action economy modal, Send to Battle Map token crop, ritual cast path, and pact slot short rest recovery.

### Fixed
- **Initiative modifier — new characters** — `fillFormFromWizardData` now pre-fills the Initiative Mod field with the DEX modifier after wizard completion; previously the field was left blank and roll initiative used +0.
- **Initiative modifier — roll button fallback** — `rollInitiative()` now falls back to DEX mod when the Initiative Mod field is blank, matching the existing Combat View display logic.
- **Alert feat — initiative not applied** — the level-up wizard's feat application block now reads `featData.benefits.initiative` and adds it to `character.initMod`; previously picking Alert had no mechanical effect on the stored initiative modifier.
- **Initiative advantage reminder** — rolling initiative (both the Combat Snapshot dice button and the Combat View initiative box) now checks the character's Features & Traits text and feats list for Feral Instinct, Assassinate, and Rakish Audacity and shows a 5-second toast reminder before the roll (e.g. "roll with advantage (Feral Instinct)").
- **Help modal — Combat View exhaustion range** — the Combat View section incorrectly stated exhaustion goes from 0–6; corrected to 0–10 (2024 PHB, dead at level 10). The Stats & Combat tab was already correct.
- **Help modal — Notes tab description** — updated from "general-purpose scratchpad" to accurately describe the four category buckets (General, Session Notes, Loot Leads, Quest Hooks) and the category dropdown.
- **Help modal — Inventory section** — now documents the ★ magical item badge, the coin weight toggle (50 coins = 1 lb), and TWF auto-generated off-hand attack row; these were added in 2.2.3 but omitted from the help text.

### Docs
- **CHARACTER_MANAGER.md — Categorized Notes** — the section body incorrectly listed "General Notes / Character Background / Backstory / Personality, Bonds & Flaws / DM Notes"; corrected to match the actual UI: General / Session Notes / Loot Leads / Quest Hooks.
- **CHARACTER_MANAGER.md — Exhaustion** — Combat View section said "0–6"; corrected to "0–10".
- **CHARACTER_MANAGER.md — Export & Sharing** — added Send to Battle Map entry (token preview modal, zoom/pan, portrait crop, localStorage staging to battlemap.html).

---

## [2.2.4] - 2026-06-13
**Characters — Area 6 Completeness (Combat Card View Redesign)**

### Added
- **Combat View responsive grid** — the combat card now uses a named CSS grid with four breakpoints: single-column on mobile, 2-column on tablet, 3-column on desktop, and 4-column on large screens. Named areas: `header`, `vitals`, `abilities`, `saves`, `skills`, `actions`, `spells`, `resources`.
- **Skills panel in Combat View** — all 18 skills are displayed as compact click-to-roll buttons. Proficient skills show a gold indicator; expertise shows teal. Bonus values are read live from the full sheet.
- **Advantage / disadvantage on all Combat View rolls** — every skill, saving throw, and ability check button now supports three modes: left-click = normal, Shift+click = advantage, Ctrl/Cmd+click = disadvantage. Saving throw and ability check buttons also support right-click to open a small popup with all three options.
- **Interactive conditions** — active conditions appear as removable badges with a × button. A + dropdown button lets you add any of the 19 standard conditions (Blinded, Charmed, Deafened, Exhaustion, Frightened, Grappled, Incapacitated, Invisible, Paralyzed, Petrified, Poisoned, Prone, Restrained, Stunned, Unconscious, Surprised, Concentrating, Blessed, Hexed, Raging). Add/remove syncs to the full sheet's condition buttons and `conditionsText` field.
- **Exhaustion +/− controls** — the exhaustion row in Combat View now has − and + buttons to adjust level 0–6 without leaving the card. Changes save automatically.
- **Short Rest and Long Rest buttons** — two buttons at the bottom of the Resources panel. Short Rest opens the hit dice healing dialog; Long Rest fully restores HP, spell slots, and class resources, matching the full sheet behavior.
- **HP last-change log in Combat View** — the last HP event (e.g., "Took 8 dmg: 47 → 39") is now synced from the full sheet and displayed below the HP bar in Combat View.
- **Action economy Bootstrap modal** — when an action slot (Action, Bonus Action, Reaction) is already used and clicked again, a styled Bootstrap modal asks whether to start a new turn. Replaces the browser `confirm()` dialog that was previously used.

### Fixed
- **Initiative display in Combat View** — was reading `modDex` (raw Dexterity modifier) instead of `charInitMod`, the field that accumulates Dex modifier plus any initiative feat bonuses (e.g., Alert +5). Characters with initiative-boosting feats now show the correct value.

### Changed
- **Help modal — Combat View section** — fully rewritten to document the skills panel, interactive conditions, adv/disadv mechanics (Shift/Ctrl/right-click), exhaustion controls, Short/Long Rest buttons, HP last-change log, and action economy modal.

---

## [2.2.3] - 2026-06-13
**Characters — Area 5 Completeness (Attacks, Inventory & Notes)**

### Added
- **Magical item badge** — the inventory item modal now has a "Magical Item" switch and a Rarity dropdown (Common / Uncommon / Rare / Very Rare / Legendary / Artifact). The inventory table shows a color-coded badge next to the item name: gray = Common, green = Uncommon, blue = Rare, teal = Very Rare, yellow = Legendary, red = Artifact. Items with the magical flag but no rarity set show a generic "✦ Magical" badge. Fully backward-compatible with existing inventory data.
- **Coin weight toggle** — the encumbrance panel in the Inventory tab now includes a "Include coin weight (50 coins = 1 lb)" toggle switch. When enabled, the total from all five currency denominations (cp/sp/ep/gp/pp) is divided by 50 and added to carried weight, matching D&D 5e RAW. The toggle state is saved per character. Currency inputs update encumbrance live while the toggle is on.
- **Off-hand attack (TWF)** — the attack modal now has an "Off-hand attack" switch at the bottom, with an inline reminder that no ability modifier is added to damage unless the character has the Two-Weapon Fighting Style. Off-hand attacks display an `off-hand` badge in the attack list alongside the attack type. The player still enters the full damage notation; the flag is informational.
- **Categorized Notes** — the Notes tab now has a Category dropdown with four slots: General, Session Notes, Loot Leads, and Quest Hooks. Each category stores its own text independently; switching categories flushes and loads content automatically. Each category has a contextual placeholder. Data is stored as `char.categorizedNotes`; existing `extraNotes` strings migrate into General automatically.

### Fixed
- **CHANGELOG** — [2.1.2] resources list still referenced "Ki Points" for Monk; corrected to "Discipline Points" (2024 PHB rename).

---

## [2.2.2] - 2026-06-12
**Characters — Area 4 Completeness (Spells & Spellcasting)**

### Added
- **Spell list grouped by level** — the Known Spells list now renders section headers (Cantrips, 1st Level, 2nd Level, … 9th Level) and sorts spells within each group. All existing Cast / Roll / Prep / Remove buttons continue to work via their original `currentSpellList` indices.
- **Ritual badge** — spells flagged as rituals (via `spell.ritual`, a "ritual" tag, school text containing "(ritual)", or casting_time containing "(ritual)") display a cyan **Ritual** badge alongside the spell name in the list.
- **Cast-as-Ritual button** — ritual leveled spells show a **Ritual** button (hourglass icon) in addition to the normal Cast button. Clicking it casts the spell without consuming a spell slot; casting time increases by 10 minutes. Handles concentration replacement with a confirmation dialog. No action economy cost (ritual casting takes 10 minutes, not an action).
- **Ritual checkbox on custom spell form** — the homebrew spell entry form now includes a **Ritual** checkbox beside the Concentration checkbox. The value is saved as `ritual: true/false` on the spell object and persists with the character.
- **Pact Magic action buttons** — the Pact Magic (Warlock) section now shows Use (−) / Regain (+) / Reset (↺) buttons matching the layout of the regular spell slot table. Event handlers for these buttons were already wired; the UI now exposes them.
- **Pact Magic label** — the pact slot section is now headed "Pact Magic (Warlock) — recovers on short rest" to clarify the different recovery rule.

### Changed
- **Help modal — Spell Slots** entry updated to accurately describe pact slot button behavior and short-rest recovery.
- **Help modal — Known Spells** entry updated: lists level grouping, Cast with upcast picker, Ritual cast path, Prep toggle, and Remove; removes inaccurate "type name and press Enter" add instruction.

---

## [2.2.1] - 2026-06-11
**Characters — Area 3 Completeness (Combat Snapshot & Resource Tracking)**

### Added
- **Inline HP adjustment** — a number input sits alongside Heal / Damage / Temp / Max buttons on both the full sheet and Combat View, replacing all `prompt()` dialogs. Enter key on the input triggers Heal. Inputs clear after each action.
- **HP progress bar** — color-coded bar on the HP card: green (> 50%), yellow (26–50%), red (11–25%), pulsing red (≤ 10% critical). Updates live as HP changes.
- **HP last-change log** — a single line below the progress bar shows the most recent HP event (e.g. "Took 12 dmg: 47 → 35" or "+7 healed: 35 → 42").
- **Move action slot** — the turn action tracker now has Action / Bonus / Reaction / Move; New Turn resets all four.
- **Condition tooltips** — every condition button now shows a hover tooltip explaining the mechanical effect (e.g. Blinded: "Can't see, auto-fails sight-based checks, attacks against you have advantage...").
- **Surprised and Raging conditions** — two new condition toggle buttons added to the Conditions row.
- **Dynamic resource rows** — the fixed 3-slot resource section is replaced with an unlimited list. Each row has: Name, Now / Max counters (click to adjust), a Resets-on selector (SR / LR / —), and a remove button. An Add Resource button appends new rows.
- **Warlock wizard** — pact slots now also appear as a "Pact Slots (Lvl X)" short-rest resource row alongside the dedicated pact section.

### Changed
- **Concentrating condition** — clicking the Concentrating button now opens a `prompt()` asking for the spell name. The button tooltip updates to "Concentrating on: [spell]" while active; reverting to the generic reminder when inactive. The Concentrating checkbox and the condition button are now two-way synced — toggling either drives the other.
- **Combat View HP popup** — redesigned from a single cramped `input-group` row (which collapsed the number input to near-zero width) to a stacked layout: full-width number input on top, three equally-spaced buttons (Damage / Heal / Temp) below. Fixed `width: 156px`. Popup now opens below the HP card instead of overlapping its content.
- **Short Rest** — only resets resource rows whose Resets-on is set to SR. Long Rest resets SR + LR rows. Manual rows (—) are never auto-reset.

### Fixed
- **Combat View HP controls closing on click** — buttons and the number input inside the HP popup no longer bubble a click up to the toggle handler. Clicking outside the popup still closes it.
- **Combat View Proficiency Bonus** — was always showing +2 (hardcoded fallback due to a wrong element ID); now correctly reads the live value from the character.
- **Exhaustion** — levels 1–4 now show the correct −2/−4/−6/−8 d20 penalty; level 5 adds Speed halved; level 10 is Dead. The old code was erroneously showing Dead at level 6 (2014 PHB rule).
- **Old resource format migration** — characters saved with the previous `{res1, res2, res3}` object format are automatically converted to the array format on first load via the schema v2 migration in `migrations.js`.

---

## [2.2.0] - 2026-06-11
**Characters — Area 2 Completeness (Identity, Stats & Skills)**

### Added
- **Languages & Proficiencies card** — dedicated section at the bottom of the left column with three fields: Languages, Armor & Weapon Proficiencies, and Tool Proficiencies. All fields save with the character and round out the information a physical character sheet would carry.
- **Jack of All Trades toggle** — checkbox above the Skills table. When enabled, adds `floor(proficiency bonus / 2)` to all non-proficient skill bonuses, covering the Bard class feature without manual edits. Saves with the character; recalculates immediately on toggle or level change.
- **Proficiency Bonus inline display** — shown at the bottom of the Ability Scores & Modifiers card so the number driving all save and skill math is always visible without scrolling to the Senses card.

### Fixed
- **Passive Investigation and Passive Insight** were editable inputs that silently drifted out of sync. Both fields are now `readonly` and auto-calculate from their respective skill bonus (10 + Investigation bonus / 10 + Insight bonus), matching the existing Passive Perception behavior. Values update immediately when ability scores, proficiency toggles, or skill bonuses change.

---

## [2.1.9] - 2026-06-10
**Characters — UX Overhaul (Area 1: Modals, Toasts, and First-Run Flow)**

### Added
- **New Character choice modal** — clicking New Character now opens a Bootstrap modal with "Guided Wizard (Recommended)" and "Blank Sheet" options, replacing a native `confirm()` dialog.
- **`showAppToast()` helper** — styled Bootstrap toast replaces ~40 `alert()` calls across the character management flow (import feedback, send-to-tracker/battle-map validation, spell/attack/inventory guards, rest results, portrait errors).
- **Unsaved-changes indicator** — a yellow dot (●) appears on the Save button whenever the form has been edited but not yet saved; cleared on manual save, auto-save, or character switch.
- **Silent auto-save** — the 30-second background save timer no longer shows a toast. "Character saved" only fires on explicit Save button clicks.
- **Duplicate import detection** — importing a file whose character names already exist in storage shows a warning toast and offers skip or add-as-copy per duplicate.
- **Wizard abandonment cleanup** — closing the creation wizard without finishing removes the empty character shell that was prematurely pushed to storage, preventing ghost entries.
- **Delete last character** — deleting the final character no longer auto-fires the new character flow; shows an info toast instead and leaves a blank form ready for input.

### Changed
- **Header button bar reorganized** — Help promoted to the first position; Export All, Import, and Send to Battle Map consolidated into a `⋯` overflow dropdown to reduce clutter.
- **Wizard completion** — success and error `alert()` calls replaced with custom DOM events (`dmtoolbox:wizard-complete`, `dmtoolbox:wizard-error`) that `character.js` listens to for toast feedback.

### Fixed
- **Help modal — wizard steps** no longer mention subclass selection (SRD-gated, unavailable without a content pack); updated to reflect the actual 13-step wizard.
- **Help modal — Level Up location** now correctly describes the XP badge click path instead of a non-existent "Level Up button at the top."
- **Help modal — page layout** left/right column descriptions were swapped; corrected to match the real layout (identity/combat/abilities/skills on the left; portrait/notes/history tabs on the right).
- **Character Info tab intro paragraph** corrected to match the same left/right layout fix.

---

## [2.1.8] - 2026-06-10
**Encounter Builder — Power-User Overhaul**

### Added
- **Two-column stat-block tooltips** — hover previews for large monsters (ancient dragons, liches, etc.) automatically reflow into a two-column layout when the content exceeds ~82% of viewport height. Headers/subtitles span full width; action blocks never break mid-entry.
- **Save / Load encounter slots** — an Encounter Name field and Save / Load / Delete controls sit below the party row and persist named encounters (roster + party levels + resist mode) to `localStorage`. Slots survive browser sessions and can be overwritten with a confirmation prompt.
- **Edit button on roster entries** — each monster row now has a pencil (✏) icon that pre-populates the Full Mode custom monster editor with all of that monster's data for in-place tweaking without starting from scratch.
- **Roll Initiative checkbox** — when checked, every monster sent to the tracker or exported via JSON receives a pre-rolled `d20 + DEX modifier` initiative value instead of the default placeholder.
- **Encounter Name field** — a text input that prefixes all exported filenames (`goblin_ambush_roster_...json`, `goblin_ambush_statblocks_...txt`) and appears as the header in the stat-block `.txt` file.
- **CR filter expanded to 0–30** — was previously capped at CR 15, preventing filtering for any legendary monster (CR 16–30).
- **Monster breakdown in summary** — the roster summary now shows `3× Goblin, 1× Bugbear` above the XP/difficulty line instead of just a raw count.

### Fixed
- `ENCOUNTER_BUILDER.md` incorrectly listed "size" as a searchable filter (no size filter exists) and described "edit monster names" in a way that implied inline renaming rather than send-to-tracker auto-numbering. Both corrected.

---

## [2.1.7] - 2026-06-05
**Battle Map — UX Overhaul**

### Added
- **Mode tabs toolbar** — Fog and Measure controls now live in separate tabbed panels (🌫 Fog / 📐 Measure) instead of a single flat scrollable bar. Switching tabs shows only the relevant controls, reducing clutter significantly.
- **Fog brush cursor** — A dashed circle preview follows the cursor while in brush mode, showing the exact paint radius before and during strokes. Reveal mode uses a blue tint; Cover mode uses white.
- **Bootstrap modals for token editing** — Right-click context menu actions (Set HP, Add Status, Set Aura, Set Vision, Add to Initiative Tracker) now open Bootstrap modals instead of chaining native browser `prompt()` dialogs. Allows editing without losing canvas focus and works properly on mobile.
- **Sidebar collapse toggle** — A floating button at the top-left of the canvas opens and closes the controls sidebar on desktop. Canvases resize correctly after the CSS animation.
- **Clear Measures confirmation** — "Clear Measures" and "Clear Fog" both ask for confirmation before destructive removal.

### Changed
- **Fog brush strokes render immediately** — Previously strokes were invisible until the map was panned. Fixed by setting the dirty flag and calling `requestRender()` inside `fogDot()`.
- **Sidebar layout stabilized** — Sidebar now maintains a fixed 300 px width and stretches to full viewport height regardless of which accordions are open or closed.
- **Section 1 (Map & Grid) controls slimmed** — Label text shortened ("Base Scale (px per cell)" → "Cell size (px)", "Map Offset X (px)" → "Offset X", etc.), buttons condensed ("Reset Map Transform" → "Reset Transform", "Align to Clicked Intersection" → "Align to Grid"), all number inputs given explicit compact widths, and file inputs stacked vertically to prevent overlap.
- **Section 2 (Tokens & Presets) controls slimmed** — "Upload Token Image" → "Upload Image", "Token Size (cells)" → "Size (cells)", "Add Selected Preset" → "Add Preset"; preset `<select>` min-width removed; file input stacked vertically.
- **Export JSON** now serializes the current in-memory session state rather than reading potentially stale localStorage.
- **Keyboard guard added** — Window-level `keydown` handler skips game hotkeys (Delete, Backspace, R, +, −, [, ]) when focus is inside an input, textarea, or contenteditable element. Fixes token deletion when editing aura/HP values in modals.
- **Help panel updated** — Shortcuts, Tokens, Fog of War, and Saving sections rewritten to cover brush mode, context menu modals, keyboard shortcuts, and the Ctrl+S save shortcut.

---

## [2.1.6] - 2026-06-01
**Initiative Tracker — Combat Utility Improvements**

### Added
- **Reaction tracker** — Every combatant row now has a ⚡ lightning bolt button. Click to mark a creature's reaction as used (fills yellow); the reaction automatically resets to available at the start of that creature's turn. Reaction use and restoration are logged in the Combat Log.
- **Legendary Actions counter** — A dim 👑 crown button appears in the Actions column of every combatant row. Clicking it prompts for the maximum (default: 3) and enables a `remaining/max` counter with Use (−), Reset (↺), and Disable (✕) controls. The counter automatically resets to full at the start of that creature's turn. All LA events (use, reset, enable, disable) are logged in the Combat Log.
- **On-deck indicator** — A subtle dim caret appears next to the next combatant in the turn order, giving players advance notice of who acts next.
- **Combat Log now tracks reactions and legendary actions** — Source labels "Reaction" and "Legendary Action" added to the log formatter.
- **Quick Help panel — three new sections**: "Reactions & Legendary Actions", "Bulk HP Adjustment", and "Combat Log". These features were fully implemented but had no help entries.
- **Quick Help panel — Compendium** added to the Toolbox Overview card (both the tool list and the button grid), correcting an omission.
- **Quick Help panel — HP section** updated to mention the precision Amount + damage/heal buttons, which were previously undiscovered by first-time users.

### Changed
- **`docs/INITIATIVE_TRACKER.md`** rewritten as a complete feature reference covering turn order, HP tracking, bulk HP, concentration, death saves, status effects, reactions, legendary actions, dice roller, character templates, saving, session notes, player view, rules reference, keyboard shortcuts, integrations, and SRD scope.
- **`normalizeChar`** extended with `reactionUsed` (boolean) and `legendaryActions` (`{ max, remaining }`) fields; both are persisted through auto-save, manual save, and export/import transparently.

### Fixed
- On-deck row no longer shows a white/clear background that let the map bleed through; the indicator is the dim caret only.
- LA enable button removed from the Notes & Effects column (where it added invisible height to every row); moved to the Actions column where it is always accessible but does not affect row height.

---

## [2.1.5] - 2026-03-22
**character.js Modularization — Phases 1–6**

### Changed
- **Phase 1 — Attack roll logic extracted to `Attack-rolls.js`** — The following pure functions were moved out of the `character.js` IIFE into a standalone ES module:
  - `CONCENTRATION_ATTACK_BONUSES` (data constant) — Hex, Hunter's Mark, Spirit Shroud bonus dice
  - `addFlatBonusToNotation(notation, bonus)` — pure string transform for baking flat bonuses into dice notation
  - `getConcentrationAttackBonus(spellName)` — pure lookup returning the concentration damage entry for a given spell
  - `getAttackFeatureBonuses(char, attack)` — checks Dueling (+2 melee), Great Weapon Fighting (reroll 1s/2s), Savage Attacker (roll twice keep best), and Improved Divine Smite (Paladin 11+)
  - `rollDiceWithFeatures(notation, desc, features)` — feature-aware damage roller (pure, no DOM)
  - `rollDiceSimple(notation, desc)` — simple dice roller used as the fallback inside `rollDiceWithFeatures`
- **Phase 2 — Spell data logic extracted to `character-spell-data.js`** — Pure spell-related functions moved out of the IIFE:
  - `normalizeSpellEntry(spellLike, lookupFn)` — enriches raw spell entries from the library; handles string, object, and null inputs; preserves `prepared`, `alwaysPrepared`, `higher_level_dice`
  - `getSpellSlotsForClassLevel(className, level)` — looks up spell slot arrays from the embedded table (all standard 5e classes); returns `null` for non-casters and Warlocks
  - `getPactMagicSlots(level)` — returns Warlock pact slot count and level per the 5e table
  - `searchSpells(term, spellList)` — filters by name, school, description body, tags, and class; caps at 25 results
  - Full spell slot table data (previously embedded in the IIFE)
- **Phase 3 — `character-calculations.js` extended** — New pure exports added to the existing calculations module:
  - `recalcDerivedStats(char, skillConfigs, spellSlotsFn)` — pure version of the in-IIFE `recalcDerivedOnCharacter`; recalculates stat mods, proficiency bonus, saving throw bonuses, skill bonuses, spell slot maxes, and passive perception on a plain character object
  - `calculateConcentrationCheckDC(damage)` — `max(10, floor(damage/2))`
  - `calculateEncumbrance(items, strScore)` — carrying capacity, heavy load, encumbrance status
  - `calculateSpellDC(level, abilityScore)` — `8 + profBonus + mod`
  - `calculateSpellAttackBonus(level, abilityScore)` — `profBonus + mod`
- **Phase 4 — Rest logic extracted to `character-rest.js`** — Pure rest mechanics pulled out of the IIFE:
  - `applyShortRest(char, healAmount, diceSpent)` — applies healing (capped at max HP) and decrements hit dice remaining
  - `applyLongRest(char)` — restores HP to max, clears temp HP, resets all spell slot `used` counts to 0, resets pact slot `used` to 0, restores `floor(total/2)` hit dice (minimum 1)
  - `rollHitDiceForHealing(sides, count, conMod, randomFn)` — rolls hit dice for short rest healing with CON modifier; enforces minimum 1 per die; injectable random function for tests
- **Phase 5 — `character.js` IIFE thinned** — Legacy in-IIFE spell, attack, and derived-stat helpers now delegate to extracted modules through thin wrappers that preserve runtime injection and existing side effects. Duplicate low-level helpers (`rollDie`, `parseDiceNotation`, `getAbilityModFromScore`, `getProficiencyBonusFromLevel`) deleted outright; DOM-coupled rollers (`rollDice`, `rollWithAdvantage`, etc.) kept internal since they write to `rollHistory` and fire `showRollToast`. Converted `character.js` to `type="module"` with static imports; added `defer` to dependent plain scripts. Net reduction: ~270 lines removed from the IIFE.
- **Phase 6 — Integration tests added** — Two new integration test files:
  - `tests/integration/character-rest-integration.test.js` (28 tests) — short rest HP recovery, hit dice expenditure, spell slot preservation, `rollHitDiceForHealing` seeded results, long rest full reset (HP, temp HP, spell slots, pact slots, hit dice), multiclass slot restoration, full combat→short rest→long rest sequence
  - `tests/integration/character-sheet.test.js` (21 tests) — serialize/deserialize round-trips, `recalcDerivedStats` integration (prof bonus, stat mods, save bonuses, skill bonuses, expertise, passive perception), `normalizeSpellEntry` integration (library lookup, flags, JSON round-trip)
- **`error-handling.js`** — Changed `// @ts-check` to `// @ts-nocheck`; the file intentionally uses runtime-provided globals (`window.SRDLicensing`, `window.ContentPackManager`, etc.) that TypeScript cannot statically verify

### Fixed
- **`exportAllCharacters()` now merges live initiative tracker state** — When a combat session is active in the initiative tracker, exporting all characters from the Character Manager now merges the tracker's live `currentHP`, `tempHP`, and `deathSaves` for any PC whose name matches a character in the manager. Active status effects are also captured in a `combatStatus` field. Full character sheet data (stats, spells, inventory, etc.) continues to come from IndexedDB; the merge is non-destructive and wrapped in a try/catch so tracker unavailability never blocks the export.

### Infrastructure
- All 930+ existing tests continue to pass after each phase
- No new `window.*` globals introduced by the module refactor
- Module import chain: `character.js` → `Attack-rolls.js`, `character-spell-data.js`, `character-calculations.js`, `character-rest.js` (via `level-up-calculations.js` and `dice.js`)

---

## [2.1.4] - 2026-03-05
**Feature Damage Automation, Cantrip Scaling, Pact Slot Sheet Support & Magic Missile Fix**

### Added
- **Automatic feature damage bonuses — Phase 1 (always-on)** – Three always-active damage modifiers are now applied automatically when rolling weapon attacks or cantrips, on both the regular character sheet and the combat view:
  - **Agonizing Blast** (Eldritch Invocation) — When rolling Eldritch Blast, the roller checks `character.eldritchInvocations` for `'Agonizing Blast'` and adds CHA modifier × beam count to the damage notation. A level-5 Warlock with CHA 20 rolls `2d10+10` instead of `2d10`.
  - **Dueling** (Fighting Style) — Adds +2 to every `melee-weapon` damage roll. The bonus is baked into the notation so it appears in roll history naturally; the description appends ` +2` so the source is visible.
  - **Improved Divine Smite** (Paladin 11+) — After every melee weapon damage roll, a separate `1d8` labelled `Radiant (Improved Divine Smite)` is rolled automatically. On critical hits the smite die is doubled; on resistance (half damage) the smite die is rolled separately so players can decide independently whether the radiant damage is also resisted.
  - Shared helper `getAttackFeatureBonuses(char, attack)` (exposed on `window`) centralises all checks; both the regular sheet (`rollAttackDamage`) and combat view (`rollCombatDamage`) call it through the same path.
- **Concentration spell damage bonus — Phase 2 (per-attack confirm)** – When concentrating on a damage-adding spell, a confirm dialog is shown before each weapon or spell-attack damage roll asking whether to add the bonus die. Confirmed rolls include the extra die in the same roll history entry and inline result. Three spells are supported:
  - **Hex** — +1d6 Necrotic per attack against the hexed target.
  - **Hunter's Mark** — +1d6 per attack against the marked target.
  - **Spirit Shroud** — +1d8 (type chosen at cast time, tracked by the player) per nearby hit.
  - The prompt fires before any dice are rolled so the player decides with full context. Concentration dice are never doubled on critical hits per 2024 RAW. On resistance (half damage), the concentration die is rolled separately since it may have a different damage type.
  - Applies to all three damage call sites: `rollAttackDamage` (regular sheet weapons), `rollCombatDamage` (combat view weapons), and `rollSpellDice` for `rollType === 'attack'` spells (e.g. Eldritch Blast + Hex).
- **Reroll mechanics — Phase 3 (GWF & Savage Attacker)** – Two reroll-based features are now automatically applied to the main weapon damage roll:
  - **Great Weapon Fighting** (Fighting Style) — Each damage die showing 1 or 2 is immediately rerolled; the new value is always used (per RAW "must use the new roll"). Applied on both the original roll and on doubled critical hit dice. Annotated `[GWF]` in roll history.
  - **Savage Attacker** (Feat) — All damage dice are rolled twice and the higher total is kept automatically (once-per-turn limit is trust-based). The discarded total is shown in the history description, e.g. `[SA: 11 vs 6]`. Works alongside GWF — both rolls use GWF rerolling if both apply.
  - Both features work in the regular sheet (`rollDiceWithFeatures`) and combat view (`parseDiceAndRollWithFeatures`). Critical hits pass doubled-dice notation through the same feature-aware path. Extra rolls such as Improved Divine Smite and concentration dice are not affected (they use `rollDice` directly).
  - *Empowered Spell (Metamagic)* is not included — it requires live sorcery point tracking which is out of scope for this pass.
- **Cantrip damage scaling** – Cantrip damage dice now automatically scale with character level per the 2024 PHB table: +1 die at level 5, +2 at level 11, +3 at level 17. Applies in both the combat view and the regular character sheet. Examples: Fire Bolt rolls `1d10` at levels 1–4, `2d10` at 5–10, `3d10` at 11–16, `4d10` at 17–20. Eldritch Blast beams are combined into a single scaled roll (e.g. `2d10` at level 5) since beam-splitting is a targeting decision handled at the table.
- **Pact slot support on the regular character sheet** – Warlocks can now cast leveled spells from the character sheet, not only from the combat view. The shared `getAvailableSlotLevels` / `showUpcastModal` / `executeCast` functions (previously internal to the combat IIFE) are now exposed on `window` so `castSpellFromSheet` delegates to them. Pact slots are presented in the same upcast picker that the combat view uses; last-slot warnings, concentration checks, action economy, and upcast dice previews all work identically. `updateSpellSlotsDisplay` is also exposed on `window` so the slot table refreshes after every cast.

### Fixed
- **Magic Missile upcast scaling broken** – `computeUpcastDice` used `/^(\d+)d(\d+)$/` to parse `higher_level_dice`, which silently failed on entries with flat modifiers like `"1d4+1"`. The regex returned `null`, the function fell into the "different die type" fallback, and added `1d6` per slot level instead of the correct darts. Fixed the regex to `/^(\d+)d(\d+)([+-]\d+)?$/` and updated the same-die-type merge path to scale both the die count and the flat modifier independently. Magic Missile now rolls correctly at all slot levels: `3d4+3` at 1st, `4d4+4` at 2nd, `5d4+5` at 3rd, up to `9d4+9` at 9th. The upcast modal dice preview is also correct since it calls the same function.
- **`higher_level_dice` not carried through spell normalization** – `normalizeSpellEntry` built the `currentSpellList` entry via `Object.assign` without copying the `higher_level_dice` field, so upcast dice previews in the modal were always blank and `computeUpcastDice` always fell back to base dice. Fixed in both the string-lookup (legacy) path and the object-normalization path.
- **Warlock pact slots not syncing after level-up** – `applyLevelUp` set the flat `character.pactLevel` / `pactMax` / `pactUsed` properties, but `fillFormFromCharacter` reads from the nested `character.pactSlots` object (`{level, max, used}`). After leveling up, the combat card showed the old pact slot values until the page was refreshed. Fixed by also populating `character.pactSlots` in the level-up path; the matching Resources tab entry (identified by a name containing "pact slot") is also updated in place.
- **Action economy consumed on failed spell casts** – `triggerActionEconomy` was called at the top of `castSpell` before slot availability was checked, so attempting to cast with no slots marked the action as used even though the cast was rejected. Moved: cantrips check action economy locally (no slot path), leveled spells delegate to `executeCast` which checks action economy only after confirming a slot is available and the last-slot warning is accepted.

---

## [2.1.3] - 2026-03-02
**Combat View — Spell Upcasting, Pact Slot Fixes, Class Resources & Concentration Modal**

### Added
- **Spell upcast level picker** – Casting a leveled spell in the combat view when multiple slot levels are available now opens a level-picker modal instead of consuming the lowest available slot automatically. Each option shows the slot level label ("3rd Level Slot" / "Pact Slot Level 2"), remaining count badge, and a live dice preview for spells with upcast scaling data (e.g. Fireball at 4th → `9d6`, at 5th → `10d6`). When only one slot level is available, the spell casts immediately (no extra tap). Pact slots appear as their own distinct option alongside regular slots.
- **Upcast damage scaling** – Added `higher_level_dice` field to 24 SRD spells that scale with slot level. `rollSpellDice` now accepts the actual cast level and calls `computeUpcastDice` to merge the extra dice automatically. Die types that match are combined into a single notation (e.g. `8d6 + 2×1d6 = 10d6`); differing die types roll as separate entries. Spells covered:
  - *Damage:* Acid Arrow, Blight, Burning Hands, Call Lightning, Cone of Cold, Disintegrate, Dissonant Whispers, Finger of Death, Fireball, Guiding Bolt, Harm, Hellish Rebuke, Lightning Bolt, Shatter, Sunbeam, Sunburst, Thunderwave, Vampiric Touch, Witch Bolt
  - *Healing:* Cure Wounds, Healing Word, Mass Cure Wounds, Mass Healing Word, Prayer of Healing
  - Spells with non-dice upcast effects (Magic Missile adds darts, Scorching Ray adds rays) are intentionally excluded — the picker still shows them at all available levels; only the auto-dice preview is omitted.
- **Class resources in combat view** – Named resources (Ki Points, Rage, Bardic Inspiration, etc.) now appear in the Resources panel of the combat card alongside Hit Dice and Death Saves. Resources are sourced from the three custom resource slots in the Resources & Rests tab; only slots with a name and a max value greater than 0 are shown. Each resource displays the current/max count with `−` and `+` buttons. Pressing a button when the resource is already at its limit flashes the button red (empty) or green (full) rather than silently wrapping.
- **Concentration check modal** – Tapping the Concentrating badge in the combat view now opens a full modal instead of a bare browser confirm dialog. The modal shows the spell being concentrated on, an optional damage field that calculates the save DC live (`max(10, floor(damage/2))`), and the character's CON saving throw bonus. Three buttons: **Roll Save** (rolls 1d20 + CON bonus and shows the result in a toast), **End Concentration** (clears the spell and badge immediately), and **Keep Concentrating** (dismiss without change). The roll result is shown only — failing the save does not auto-end concentration so the DM retains adjudication control.
- **Combined spell roll toast** – Casting an attack spell (e.g. Eldritch Blast, Guiding Bolt) now shows a single stacked toast listing every roll at once: spell name as the header, then one line per roll (e.g. `Spell Attack: [14] +5 = 19` / `Damage: [8] = 8`). Previous behaviour fired a separate toast per roll, so only the last one was visible. Toast duration increased from 3 seconds to **6 seconds** across all roll types so new players have time to read it.
- **Non-rollable spell cast toast** – Casting Shield, Web, or any other spell with no dice now shows a brief Bootstrap toast confirming the cast (e.g. "Spell Cast — Shield — Level 1 Slot"), matching the feedback given for rollable spells.

### Fixed
- **Warlock pact slot spurious alert** – The combat view showed a "No level X spell slots remaining!" alert for Warlocks whose character sheet had non-zero values in regular spell-slot fields (e.g. a stale `slots1Max = 1` from character creation) before finally using the correct pact slot. Both `getSpellSlotStatus` and `useSpellSlotFromCombat` now fall back to pact slots not only when regular-slot max is 0, but also when regular slots exist but are fully exhausted and the pact slot level covers the spell level. The upcast picker's `getAvailableSlotLevels` helper was built with the same logic from the start, so the picker path never had this issue.
- **Weapon attacks in combat view not triggering action economy** – `rollCombatAttack` was missing the call to `triggerActionEconomy('actionUsed', true)` that the regular sheet's `rollAttack` makes. The Action slot is now marked used automatically when a weapon attack is rolled from the combat card.
- **Roll history not sticky below 992 px viewport** – The two-column layout that makes the roll history panel sticky was gated at Bootstrap's `lg` breakpoint (992 px), but the sticky CSS rule was also `min-width: 992px`. On viewports between 768–991 px the layout stayed single-column so sticky had no anchor. Both breakpoints changed to `md` (768 px).
- **Roll history only collapsible on mobile** – The collapse JS was guarded by `window.innerWidth < 768` and the CSS hide rule was inside `@media (max-width: 767px)`. Removed the JS width guard, moved the CSS rule to global scope, added a chevron rotation animation.
- **Spell roll index mismatch in combat view** – `updateCombatSpells` was assigning sequential per-group counters to `data-spell-index` attributes, but `castSpell` looked up spells in `currentSpellList` by original array index. Fixed by tracking and storing the original `forEach` index (`originalIdx`).
- **Stale saved character tags overriding updated library tags** – `normalizeSpellEntry` used `Object.assign({}, fromLib, spellLike)`, putting the character's saved spell entry last so its old `tags` array overwrote the freshly updated library entry. Fixed by making the library entry authoritative for all system fields; only `prepared` and `alwaysPrepared` come from saved character data.
- **Missing `"attack"` tag on 12 spell-attack spells** – Eldritch Blast, Chill Touch, Fire Bolt, Ray of Frost, Guiding Bolt, Scorching Ray, Shocking Grasp, Ray of Enfeeblement, Flame Blade, Spiritual Weapon, Thorn Whip, Crown of Stars were missing the `"attack"` tag, causing only damage to roll without a prior attack roll.
- **Content pack records stripping spell tags** – `applySpellRecords` did a full replacement (`spells[index] = normalized`), silently stripping tags from any spell a pack touched. Changed to a merge so pack authors can write minimal records.
- **Dice roll history modal showing blank descriptions** – `renderDiceHistoryModal` read `roll.label`, `roll.type`, and `roll.details` but `rollDice` stores `roll.description`, `roll.notation`, and `roll.rolls`. Every entry showed "Roll" with no dice breakdown. Corrected field names.

---

## [2.1.2] - 2026-02-26
**XP Tracking, Wild Shape Notes, Class Resource Overhaul & Bug Fixes**

### Added
- **XP tracking** – Optional XP system in the Basic Information section for tables using experience-point leveling. Milestone players can ignore it entirely.
  - Clickable badge displays current XP and next-level threshold (e.g. `1,250 / 2,700`). Clicking opens a small modal with Add / Subtract buttons.
  - Color-coded progress bar: gray (0%), red (1–33%), yellow (34–66%), green (67–99%), cyan + "⬆ Level Up!" badge when the threshold is crossed.
  - Clicking the "⬆ Level Up!" badge opens the level-up wizard directly.
  - Adding XP that crosses a level threshold offers a confirm dialog to open the wizard immediately.
  - XP overage carries forward — 350 XP at the 300 threshold shows 50 XP toward the next level after leveling up.
  - Characters created at levels 3 or 5 start with the correct XP floor (900 / 6,500) so the progress bar reflects their actual position.
  - 2024 PHB thresholds baked into `LevelUpData.XP_THRESHOLDS` and read by the character sheet.
- **Wild Shape notes for Druids** – At-the-Table Reminders (Detailed Notes tab) are automatically populated with Wild Shape information.
  - Level 1 creation: notice explaining Wild Shape arrives at level 2 with 2024 PHB basics (uses, temp HP, Known Forms, can-speak).
  - Level 3 or 5 creation (Circle of the Moon included): full formatted beast list for all available forms at that level.
  - Level-up to 2: the notice is replaced with the full beast list.
  - Each subsequent level-up appends newly unlocked beast forms.
- **Wild Shape resource tracking** – Wild Shape added to the Resources tab for Druids with correct 2024 PHB scaling: 2 uses (levels 2–5), 3 uses (levels 6–16), 4 uses (levels 17–20). Hidden below level 2 via `minLevel: 2`.
- **Class resources overhaul (2024 PHB)** – All class resource definitions in `CLASS_RESOURCES` updated to match the 2024 Player's Handbook:
  - **Bard** – Bardic Inspiration uses Proficiency Bonus formula instead of the 2014 Charisma modifier.
  - **Cleric** – Channel Divinity starts at level 2 with 2 uses (not 1 use from level 1).
  - **Monk** – Ki Points renamed to Discipline Points; `minLevel: 2` added.
  - **Paladin** – Divine Sense (Cha-mod uses, 2014) replaced with Channel Divinity (level 3+, 2 uses, short rest).
  - **Druid** – Wild Shape added (see above).
- **Polymorph / True Polymorph spell notes** – Adding either spell to a character (via spell lookup, character creation wizard, or level-up wizard) automatically appends a reference block to the Spells tab Notes textarea:
  - 2024 PHB rules summary: CR limit, stat block replacement, HP behavior, fly/swim note (Polymorph has no restriction).
  - True Polymorph: includes permanent-transformation rules, any-creature-type option, and object-transform rules.
  - Full beast-form list from `BEAST_FORMS` data organized by CR tier, capped at the character's current level.
  - Duplicate check — notes are only inserted once even if the spell is re-added.

### Fixed
- **Level-up wizard not launching from XP system or Level Up button** – `LevelUpSystem` was defined as a module-level IIFE constant and never assigned to `window`, so `window.LevelUpSystem.startLevelUp()` was always `undefined`. Added `window.LevelUpSystem = LevelUpSystem` after the IIFE closes.
- **Warlock level-up wizard crash** – `options.filter is not a function` at `renderFeatureSelectionUI` (level-up-system.js). `getAvailableInvocationsForLevel` returns a plain object `{}`, not an array; the Eldritch Invocation `dataGetter` now wraps the result in `Object.keys()`.
- **`def.getMax is not a function` on character creation** – `site.js` backed up `CLASS_RESOURCES` using `JSON.parse(JSON.stringify(...))`, which silently strips all arrow-function properties. On the next backup-restore cycle (triggered by content-pack events), every `getMax` became `undefined`. `CLASS_RESOURCES` is now excluded from the backup/restore cycle; content packs never modify it so it needs no restore path.

---

## [2.1.1] - 2026-02-24
**Compendium: Spell, Monster & Rules Reference**

### Added
- **Compendium page** – New mid-session reference page (`reference.html`) under the Campaign nav. Three browsable, searchable, pinnable tabs in one place:
  - **Spells tab** – All 437 pack-filtered spells in a compact scrollable list. Filter by name/body/class/tag (text search), level, class, school, concentration, and ritual. Click any row to pin a full spell card below showing casting time, range, duration, components, description, and tags, with a Copy to Clipboard button. Click again to dismiss.
  - **Bestiary tab** – Full monster list via the Open5e API (dnd5eapi.co fallback). Infinite scroll progressively loads alphabetical pages; a debounced search look-ahead fetches targeted matches from the API when the local list is incomplete. Filter by name, CR (exact and range buckets), and creature type. Pinned stat-block cards show AC, HP, speed, ability scores, saving throws, skills, damage modifiers, senses, languages, actions, special abilities, and legendary actions.
  - **Rules tab** – All 88 SRD rules entries from `rules-data.js` in a compact list. Full-text search across title, body, category, and tags. Filter by category dropdown. Pinned rules appear as full-width Bootstrap accordion cards — each one expands to show the complete rule text and tags inline.
- **Compendium on index.html** – Feature card added to the Campaign section of the homepage.
- **Compendium in all nav files** – "Compendium" link added to the Campaign dropdown across all 11 HTML nav files.

### Fixed
- **Bestiary: D-monsters (and other mid-alphabet letters) incomplete when searching** – The look-ahead previously fetched `?search=<firstLetter>` (e.g. `?search=d`), a substring match that consumed the 500-result limit with A/B/C monsters containing "d" before finishing all D-starters. Look-ahead now fetches `?search=<full query>` (debounced 300 ms after the user pauses typing), so searching "drow" returns precisely the Drow monsters instead of 500 unrelated entries.
- **Bestiary: monsters out of alphabetical order after scroll-load** – `loadMoreMonsters` deduplicated new pages but did not re-sort, causing late-loaded monsters (e.g. "Bugbear Chief") to appear below monsters they should precede alphabetically. All three load paths (initial fetch, infinite-scroll page, search look-ahead) now sort `allMonsters` after every deduplication.
- **Bestiary: search results not updated after look-ahead completes** – If the look-ahead fetch failed, `renderMonsterResults()` was only called inside the `try` block and was silently skipped on failure, leaving the "No monsters match" state permanently frozen. Results now always re-render after the fetch attempt regardless of success or failure.

---

## [2.1.0] - 2026-02-23
**Rules Reference Overhaul, Mobile Polish & Data Quality**

### Added
- **Combat log clear button** – The combat log modal in the Initiative Tracker now has a "Clear Log" button in the footer. Clicking it prompts for confirmation and wipes the log, saving state automatically.
- **Rules reference: Complete 2024 rewrite** – `rules-data.js` rebuilt from scratch: 22 entries across 8 categories expanded to 88 entries across 16 categories. New coverage includes:
  - Combat split into 6 focused sub-categories: Initiative & Setup, Action Economy, Movement & Position, Attacks & Damage, Special Situations (grappling, shoving, cover, flanking, mounted/underwater), and HP/Death/Recovery
  - Full Spellcasting section: spell slots, components, concentration, cantrips, upcasting, rituals, bonus-action and reaction spell rules, spell save DC formula, AoE shapes, Counterspell, and casting in armor
  - Resting & Recovery section with short rest, long rest, Hit Dice mechanics, and a healing spell quick reference
  - Conditions expanded with practical DM notes and common sources for each
  - 2024 rule callouts on: Exhaustion (−2/level stacking), Initiative order swapping, Heroic Inspiration, and Two-Weapon Fighting (one-handed weapons, not just Light)

### Fixed
- **Mobile: Dice roll history scrolls with page** – `#rollHistoryPanel` had Bootstrap's `sticky-top` class applied globally. Removed from HTML; sticky positioning now applied only via CSS at the `lg` breakpoint (992 px+), so on mobile the panel flows normally with the page.
- **Name generator: Settings offcanvas hidden behind navbar** – The mobile settings offcanvas (`#settingsOffcanvas`) on `name.html` now opens below the fixed navbar via `top: 70px`.
- **NPC page: Name generator output quality** – The NPC name picker used a smaller, older copy of the syllable tables. All tables replaced with the exact data from `name.html`'s `TABLES.Styles` so both pages draw from the same pool.

---

## [2.0.9] - 2026-02-18
**Structured Sense Tracking & Inventory Equip Toggle**

### Added
- **Sense type fields on character sheet** – The Senses section now has dedicated numeric inputs for Darkvision, Blindsight, Tremorsense, and Truesight (in feet), replacing the single freeform textarea. An "Other Senses" notes field remains for anything unusual.
- **Auto-population from character creation wizard** – When creating a character, race traits are scanned for sense keywords and their ranges are extracted and pre-filled automatically. Races with Superior Darkvision (e.g. Drow, Duergar) correctly get 120 ft. instead of the base 60 ft.
- **Sense types in character sheet export** – Exported character sheets now render Darkvision, Blindsight, Tremorsense, and Truesight as labeled stat boxes when they are set.
- **Inventory equip toggle button** – The equipped indicator in the inventory list is now a one-click button. Green filled button = equipped; muted outline button = unequipped. Toggling saves instantly without opening the edit modal.
- **Equipment pack info icons** – Each equipment choice option in the character creation wizard now displays a blue `?` icon (consistent with the spell list pattern) when the option has associated contents. Hovering or focusing the icon shows the full pack contents — e.g., Dungeoneer's Pack lists its crowbar, torches, rations, rope, etc.; Arcane Focus shows available form options; multi-item options list each piece with its own notes. The previous subtle dotted-underline approach on item names has been replaced by this more discoverable icon.

### Fixed
- **Warlock spells in combat view** – Cast button now works correctly for Warlocks. Previously it tried to consume regular spell slots (which Warlocks don't have), producing "No level X spell slots remaining!" for every leveled spell. Spells now draw from pact slots, with the cast confirmation and button tooltip updated to say "pact slot (lvl X)".
- **Warlock pact slots not set after character creation wizard** – Pact slots were silently skipped because the initialization block was nested inside a `if (spellSlots)` guard that is intentionally `null` for Warlocks. The block now runs unconditionally for Warlocks, correctly populating the Pact Max, Pact Level, and Pact Used fields in the Spells tab.
- **Warlock pact slots not tracked as a resource** – After wizard completion, pact slots are now also written to the first available tracked resource slot (e.g. "Pact Slots (Lvl 2): 2/2") so they appear alongside other class resources.
- **Hit dice remaining not set on character creation** – The wizard set total hit dice (`charHitDice`) but not current hit dice (`charHitDiceRemaining`). Both fields are now set to the same value on creation (e.g. "5d8" for a level 5 character), so newly created characters start with all hit dice available.
- **Spell tooltips hidden behind modal** – Bootstrap tooltips defaulted to z-index 1070, lower than the character creation wizard modal's z-index of 1250, causing spell info and feat info tooltips to appear invisible or behind the modal backdrop. All tooltips now render at z-index 1300, consistently above all modals.
- **Warlock spells not appearing in combat view continued** – After completing the character creation wizard, `window.currentSpellList` was never updated (only the internal closure variable was), so the combat view always saw an empty spell list. All spell categories (selected spells, cantrips, subclass spells, racial spells) now sync to `window.currentSpellList` immediately after the wizard populates the form. Additionally, spell objects were being built with wrong field names (`castingTime`, `description`) instead of the standard ones (`casting_time`, `body`); they now go through `normalizeSpellEntry` like the rest of the app.

---

## [2.0.8.1] - 2026-02-02
**SRD Filtering, Content Pack Hotfix, and Content Pack Record Types Expansion**

### Fixed
- **Content pack allowlists not unlocking content** – Fixed critical bug where content packs couldn't unlock non-SRD subraces, races, and other content. The SRD filter now properly merges pack allowlists before filtering data.
- **Data restoration on pack toggle** – Added backup/restore mechanism so toggling packs on/off correctly restores or removes content. Previously, pruned data was permanently deleted and couldn't be restored when packs were enabled.
- **SRD filter reset** – Added `resetToBaseAllowlist()` and `mergePackAllowlist()` methods to properly handle pack enable/disable cycles.
- **Homebrew feature options** – Content pack fighting styles, pact boons, eldritch invocations, and metamagic options now properly appear in the level-up selection UI alongside SRD options.

### Changed
- **SRD Regression Pack completeness** – Updated `srd-regression-pack.json` allowlist to include ALL non-SRD content from the blocklist, ensuring the pack fully restores pre-SRD content. Now includes:
  - 96 non-SRD spells (Booming Blade, Green-Flame Blade, Absorb Elements, etc.)
  - 12 non-SRD backgrounds (Charlatan, Criminal, Entertainer, Folk Hero, etc.)
  - 70 non-SRD feats (Alert, Great Weapon Master, Lucky, Sentinel, etc.)
  - 89 non-SRD subclasses (Battle Master, Hexblade, Wild Magic, Circle of the Moon, etc.)
  - 7 non-SRD fighting styles (Blessed Warrior, Blind Fighting, Unarmed Fighting, etc.)
  - Artificer class with all infusions, equipment, and resources
  - Pact of the Talisman, additional Eldritch Invocations, and Metamagic options
  - All non-SRD racial features, racial spells, and subclass spells
- **Regression pack generator** – Updated `generate-srd-regression-pack.mjs` to include all 21 non-SRD subraces (Drow, Eladrin, Sea Elf, Duergar, Ghostwise, Tiefling bloodlines, Shifter variants, etc.) in the QA allowlist overrides.
- **Content pack runtime** – Extended `content-pack-runtime.js` to capture baseline data for and sync changes to `SUBRACE_DATA`, `FIGHTING_STYLE_DATA`, `PACT_BOON_DATA`, `ELDRITCH_INVOCATION_DATA`, and `METAMAGIC_DATA`.
- **Allowlist auto-population** – New record types are automatically added to the allowlist when packs are applied.
- **Template documentation** – Updated `content-pack-template.json` with examples of all new record types using original homebrew content (Crystalborn subraces, Refracted Defense fighting style, Pact of the Shard, Crystalline Gaze invocation, Fractured Spell metamagic).
- **Renamed "Checks and Saves" to "Saving Throws"** – Clarified section naming to distinguish saving throws (which use save proficiency) from ability checks (which use just the ability modifier).
- **Level-up features step** – Now separates auto-granted features from selectable features, showing selection UI only for features that require player choice.
- **SRD 5.1 → SRD 5.2 license updates** – Updated all SRD references across the codebase from 5.1 to 5.2, including license documentation, export utilities, error handling, and PDF links. The official SRD PDF link now points to the 2024 Creative Commons release.

### Added
- **Subrace records** – Content packs can now add new subraces with full data definitions using the `subrace` record type. Subraces use the `Race:Subrace Name` ID format and include name, race, and description fields.
- **Fighting style records** – Content packs can now add custom fighting styles using the `fighting-style` record type. Includes name, description, and optional classes field.
- **Pact boon records** – Content packs can now add custom warlock pact boons using the `pact-boon` record type.
- **Eldritch invocation records** – Content packs can now add custom eldritch invocations using the `eldritch-invocation` record type. Supports optional prerequisites field.
- **Metamagic records** – Content packs can now add custom sorcerer metamagic options using the `metamagic` record type. Includes cost field.
- **Interactive class feature selection in level-up wizard** – Features that require player choices (Fighting Style, Pact Boon, Eldritch Invocations, Metamagic) now display interactive selection UI during level-up instead of just listing feature names. Players select from available options with full descriptions, prerequisites are shown for Eldritch Invocations, and homebrew options from content packs appear with a "Homebrew" badge.
- **Ability check rolls** – Added roll buttons (advantage/normal/disadvantage) to the Ability Scores & Modifiers section. Players can now roll raw ability checks (d20 + modifier) directly, separate from skill checks and saving throws.
- **Combat view ability checks** – The Ability Scores section in Combat View is now clickable. Click any ability (STR, DEX, CON, INT, WIS, CHA) to roll an ability check. Results show in a toast notification and are stored in roll history, matching the existing save roll functionality.
- **Full custom monster creator** – Completely rewrote the custom monster import in Encounter Builder with Simple/Full mode toggle. Simple mode provides quick entry for basic monsters. Full mode includes all D&D 5e stat block fields organized into accordion sections:
  - Basic Info: name, size, type, subtype, alignment, CR override, proficiency bonus
  - Combat Stats: AC (with type), HP (with hit dice), multi-mode speed (walk/fly/swim/climb/burrow/hover)
  - Ability Scores: all six abilities with auto-calculated modifiers
  - Defenses: saving throw proficiencies, damage vulnerabilities/resistances/immunities, condition immunities
  - Skills & Senses: skill proficiencies, passive perception, senses, languages
  - Special Abilities: name/description pairs
  - Spellcasting: innate or standard, spell save DC, attack bonus, at-will/per-day spells, spell slots by level
  - Actions: name, to-hit, save DC, damage, description
  - Bonus Actions, Reactions: name/description pairs
  - Legendary Actions: with count per round
  - Mythic Actions: with mythic trait description
  - Lair Actions & Regional Effects: for legendary monsters
  - Notes: free-form notes field
- **Enhanced monster text export** – Text file export now includes all new monster fields: subtype, alignment, AC type, hit dice, proficiency bonus, languages, damage/condition modifiers, spellcasting details, bonus actions, mythic actions, lair actions, regional effects, and legendary action count.
- **Custom monster example help** – Added collapsible help section in Full mode with a complete homebrew monster example ("Crystalwing Marauder") demonstrating all available fields.
- **Homebrew class support in character creation** – Character creation wizard now displays homebrew classes from content packs in a dedicated "Homebrew Classes" optgroup. Classes added via content pack records appear with their description, hit die, and primary ability.
- **Race records in content pack template** – Added Crystalborn race record to the content pack template example. Previously only subraces were defined without the parent race.
- **Feature selection storage** – Selected class features are now stored on the character object (`character.fightingStyles`, `character.pactBoon`, `character.eldritchInvocations`, `character.metamagic`) and full descriptions are written to the character's features field.
- **`rollAbilityCheck()` function** – New dice rolling function in character.js for raw ability modifier rolls with advantage/disadvantage support.

### Fixed
- **Critical: Content pack allowlists not merging** – Fixed `TypeError: packManager.getRuntimeContext is not a function` that was preventing content pack allowlists from being merged into the SRD filter. The function was incorrectly named `getRuntimeContext()` instead of `getMergedContext()`. This bug caused the srd-regression-pack and other packs to fail silently, leaving all non-SRD content blocked.
- **Content Pack Manager modal positioning** – Fixed modal appearing too high and being covered by the navbar. Added proper margin-top to match other modals.
- **Feat tooltip in level-up wizard** – Fixed tooltips not displaying for feats in the ASI/Feat selection step. The tooltip content wasn't being properly escaped (missing `&` and `'` escaping). Now uses the proper `escapeHtml()` function matching spell tooltips.
- **Homebrew class equipment sync** – Fixed bug where homebrew class equipment choices from content packs weren't syncing to `LevelUpData.CLASS_EQUIPMENT_CHOICES` and `LevelUpData.DEFAULT_CLASS_EQUIPMENT`. The content pack runtime now initializes these structures directly on LevelUpData instead of using local fallback objects.
- **Monster text export field name mismatches** – Fixed 7 field name mismatches between the custom monster form (snake_case) and the text stat block export (camelCase). Affected fields: `proficiency_bonus`, `damage_vulnerabilities`, `damage_resistances`, `damage_immunities`, `condition_immunities`, `legendary_action_count`, and `mythic_trait`. Text export now checks for both naming conventions to support data from the form and from JSON imports.
- **Monster spellcasting text export** – Fixed spellcasting section in text export looking for `spellSaveDC`/`spellAttackBonus` instead of `dc`/`attack` (the names used by the form's `buildSpellcasting()`). Also added fallback to output the form's free-text `spells` field when structured per-level spell data isn't available.
- **Lair actions/regional effects crash** – Fixed text export crashing when lair actions or regional effects are plain text strings (as stored by the custom form). The export expected arrays of `{name, desc}` objects but now handles both text strings and arrays.
- **Monster description in text export** – Added the `description` field to the text stat block export. Previously this field was collected by the form but never included in exports.

### Added
- **Roster JSON import/export** – New "Roster (Full Monster Data)" export mode preserves all custom monster fields (actions, abilities, defenses, spellcasting, etc.) for later re-import. "Import Roster" button loads a roster JSON file and adds all monsters to the current encounter. The JSON textarea also now accepts arrays and `{ roster: [...] }` objects for bulk adding.

### Changed
- **Send to Initiative Tracker now includes full stat block** – The "Send to Initiative Tracker" button now populates each monster's notes field with a complete combat reference including ability scores, defenses (resistances, immunities, vulnerabilities), actions, bonus actions, reactions, legendary actions, spellcasting, saves, skills, and senses. Previously only CR, type, and size were included.

### Testing
- **Playwright web server configuration** – Added `serve` web server to `playwright.config.js` for e2e tests. Required because scripts with absolute paths (`/js/...`) don't load with file:// protocol. Tests now run against `http://localhost:3000`.
- **Navigation URL pattern fixes** – Updated navigation tests to handle `serve` stripping `.html` extensions from URLs. Patterns like `/initiative\.html/` now use `/initiative(\.html)?$/` to match both formats.
- **Initiative tracker help button test** – Fixed flaky test by adding Bootstrap offcanvas backdrop handling. The help offcanvas was sometimes already open on page load, blocking subsequent clicks.
- **SRD filtering test updates** – Updated e2e tests for SRD 5.2 compliance: subclasses are now allowed (Champion, Life Domain, Thief), and only Acolyte background is in SRD 5.2 (not 4 backgrounds as in 5.1).
- **Unit test SRD version** – Fixed export-utils test expecting "System Reference Document 5.1" to expect "System Reference Document 5.2".
- **Duplicate function lint fix** – Removed duplicate `calculateAbilityModifier` function in level-up-system.js that was causing lint errors.
- All 77 e2e tests pass (3 character wizard tests skipped pending button ID updates).

---

## [2.0.8] - 2026-01-28
**SRD 5.2 Compliance Overhaul / 2024 PHB Updates / Diagnostics Enhancements**

### Changed
- **SRD 5.2 allowlist alignment** – Updated the content manifest to match the 2024 PHB System Reference Document. This involved 302 changes: 41 items added to the allowlist and 261 removed. The filter now targets SRD 5.2 rather than SRD 5.1.
- **Exhaustion system updated to 2024 PHB rules** – The exhaustion mechanic now uses the simplified 2024 rule: each level applies a −2 penalty to all d20 rolls (ability checks, attack rolls, saving throws). The old 2014 PHB tiered system (disadvantage → speed halved → etc.) has been replaced. Level 6 still means death.
- **Subclass blocking** – All subclasses are now blocked by default (SRD 5.2 contains no subclass text or features). The character creation wizard and level-up system show an info notice pointing users to content packs.
- **Background filtering** – Only 4 SRD backgrounds remain available: Acolyte, Criminal, Sage, and Soldier. Non-SRD backgrounds (Charlatan, Entertainer, Folk Hero, etc.) are now gated with `data-srd-block` attributes.
- **Class feature filtering** – Added SRD filtering for Fighting Styles (6 SRD / 7 non-SRD), Pact Boons (3 SRD / 1 non-SRD), Eldritch Invocations (23 SRD / 3 non-SRD), and Metamagic (8 SRD / 2 non-SRD). Non-SRD options from Tasha's and other sources are now properly gated.
- **Subrace filtering** – Added SRD filtering for subraces (19 SRD / 21 non-SRD). Character creation wizard now dynamically loads subraces from filtered SUBRACE_DATA instead of hardcoded lists. SRD subraces include High Elf, Wood Elf, Hill Dwarf, Mountain Dwarf, all 10 Dragonborn ancestries, and others. Non-SRD subraces like Drow, Eladrin, Duergar, and Tiefling variants are gated.
- **Modal positioning** – Fixed modals on Initiative and Characters pages that were opening too close to the top and being obscured by the fixed navbar.
- **Species terminology** – Updated character creation wizard to use "Species" instead of "Race" per 2024 PHB terminology. Step 2 now reads "Choose Your Species" with updated labels, tooltips, and validation messages.
- **Background ability score increases** – Backgrounds now grant +2 to one ability and +1 to another ability (player choice) following 2024 PHB rules. New wizard step added for selecting where to apply these bonuses. Bonuses can increase abilities above 20 during character creation.
- **Origin feats** – Each background automatically grants an origin feat: Acolyte grants Magic Initiate (Cleric), Criminal grants Alert, Sage grants Magic Initiate (Wizard), Soldier grants Savage Attacker.

### Fixed
- **Spell lookup timing bug** – Character sheet spell search now properly uses filtered spell data. Previously, `ALL_SPELLS` was captured at module load before `pruneSpells()` ran, causing unfiltered spells to appear. Converted to lazy-loaded `getAllSpells()` with cache invalidation on `window.load` and `dmtoolbox:packs-applied` events.
- **Empty allowlist filter bug** – When a content type had blocklist entries but no allowlist entries (like subclasses), the filter incorrectly returned `true` (allow all). Fixed by ensuring empty arrays are created in the allowlist for blocked-only types.
- **Vitest 4.0.17 Windows drive letter bug** – Fixed "No test suite found" error on Windows caused by vitest's case-sensitive drive letter matching. Added root path normalization to vitest.config.js that converts lowercase drive letters (c:/) to uppercase (C:/) on Windows. All 632 tests now pass successfully.
- **Content pack toggle/removal not reverting to SRD state** – Fixed issue where disabling or removing content packs did not properly revert data to SRD 5.2 state. The `dmtoolbox:packs-applied` event handler now re-filters spells and level-up data (`pruneSpells`, `pruneLevelUpData`) in addition to refreshing DOM nodes. When packs are toggled off or deleted, non-SRD content is now correctly removed and the application returns to pure SRD 5.2 compliance.

### Added
- **Class feature data structures** – New comprehensive data in `level-up-data.js` for Fighting Styles (`FIGHTING_STYLE_DATA`), Pact Boons (`PACT_BOON_DATA`), Eldritch Invocations (`ELDRITCH_INVOCATION_DATA`), and Metamagic (`METAMAGIC_DATA`). Each entry includes `srd: true/false` flags for filtering.
- **Subrace data structure** – New `SUBRACE_DATA` in `level-up-data.js` with 40 subrace entries (19 SRD, 21 non-SRD). Each entry includes race, description, and `srd` flag. Replaces hardcoded subrace lists in character creation wizard.
- **Class feature helper functions** – `getFightingStylesForClass()`, `getPactBoonOptions()`, `getEldritchInvocationOptions()`, `getAvailableInvocationsForLevel()`, `getMetamagicOptions()` added to LevelUpData API.
- **Subrace helper functions** – `getSubracesForRace()`, `getSubraceData()`, `getSubraceByName()`, `getAllSubraceKeys()`, `getRacesWithSubraces()` added to LevelUpData API.
- **Exhaustion penalty calculation** – New `getExhaustionPenalty()` and `isDeadFromExhaustion()` functions in character-calculations module for 2024 PHB exhaustion rules.
- **Content pack authoring documentation** – Updated authoring guide with SRD 5.2 references, new content types (fighting-style, pact-boon, eldritch-invocation, metamagic), and pure homebrew examples. Template now includes examples for all content types.
- **SRD filtering unit tests** – 24 new tests covering `isAllowed()`, `filterArray()`, `filterObject()`, edge cases, and SRD 5.2 compliance verification.
- **Class feature filtering tests** – 16 new tests verifying filtering for Fighting Styles, Pact Boons, Eldritch Invocations, and Metamagic options.
- **Subrace filtering tests** – 9 new tests verifying SRD compliance for elf, dwarf, dragonborn, halfling, gnome, tiefling, aasimar, and shifter subraces.
- **Content pack integration tests** – 27 new tests covering pack validation, allowlist merging, JSON parsing, and regression pack structure.
- **E2E filtering tests** – Browser tests verifying race/background filtering, `SRDContentFilter` global availability, and subclass blocking.
- **Exhaustion unit tests** – 10 new tests for exhaustion penalty calculation and death-from-exhaustion checks.
- **Step 8: Background Ability Scores** – New character creation wizard step for assigning background's +2 and +1 ability score increases after background selection.  Subsequent steps renumbered (Equipment is now Step 9, final Review is now Step 13).
- **Background ASI structure** – Added `abilityScoreIncreases` and `originFeat` fields to all 4 SRD backgrounds (Acolyte, Criminal, Sage, Soldier) in BACKGROUND_DATA.
- **applyBackgroundASIs()** – New function applies background ability score increases during character finalization.
- **grantOriginFeat()** – New function automatically grants the origin feat from the selected background to character's feat list.
- **Footer settings button** – Gear icon in the page footer opens the diagnostics panel, providing mobile-friendly access (Ctrl+Alt+D doesn't work on touch devices).
- **Export All Data** – New button in diagnostics panel exports all characters, journal entries, and settings to a single JSON backup file.
- **Import All Data** – New button in diagnostics panel restores a complete backup from a previously exported JSON file.
- **Fog shape rotation** – Rectangle and square fog shapes on the Battle Map can now be rotated. When selected, a circular orange rotation handle appears above the shape. Drag it to rotate the shape to any angle. Rotation is preserved when saving/loading sessions.

### Technical
- Moved internal scripts (`generate-srd-regression-pack.mjs`, `apply-srd-5.2-corrections.mjs`) to `internal-roadmaps/scripts/` (gitignored) to keep content-generating tools out of public repo.
- Updated `generate-srd-allowlist.mjs` to create empty allowlist arrays for types with only blocklist entries.
- Updated `dump-content-ids.mjs` with extractors for new content types (fighting-style, pact-boon, eldritch-invocation, metamagic, subrace).
- Added 93 new entries to `srd-audit.json` manifest (53 class features + 40 subraces).
- Updated `generate-srd-allowlist.mjs` to use `metadata.srd` flags for content types with SRD flags (fighting-style, pact-boon, eldritch-invocation, metamagic, subrace).
- Runtime filtering in `site.js` extended to prune non-SRD class features and subraces at load time.
- Character creation wizard (`character-creation-wizard.js`) now dynamically loads subraces from `LevelUpData.SUBRACE_DATA` instead of hardcoded arrays.
- Regression pack updated to SRD 5.2 format (535 records, no subclasses).
- Character creation wizard now has 13 steps (was 12) due to new background ASI selection step.
- Background ability score increases are applied after species bonuses in `finishWizard()`.
- Origin feats are automatically added during character creation and stored in `wizardData.feats` array.
- **Terminology updates** – Updated all UI labels from "Race" → "Species" and comments from "RACIAL" → "SPECIES" per 2024 PHB.
- **Function renames** – `applyRacialBonuses()` → `applySpeciesBonuses()`, `gatherRacialFeatures()` → `gatherSpeciesFeatures()`, `gatherRacialSpellData()` → `gatherSpeciesSpellData()`.
- **LevelUpData API renames** – `getRacialSpells()` → `getSpeciesSpells()`, `getRacialSpellsAtLevel()` → `getSpeciesSpellsAtLevel()`, `formatRacialFeaturesAsText()` → `formatSpeciesFeaturesAsText()`, `getFullRacialFeatures()` → `getFullSpeciesFeatures()`.
- **Data structure comments** – Updated section headers in level-up-data.js from "RACIAL BASE FEATURES", "RACIAL SPELLS", etc. to "SPECIES BASE FEATURES", "SPECIES SPELLS", etc.

### Testing
- `npm run test:run` – All unit and integration tests pass (60 new tests added: 51 class features + 9 subraces).
- `npm run test:e2e` – E2E tests verify filtering works in browser.
- All 632 tests pass. New testing guide to be found in `docs/Content_Pack_Testing.md` with manual test procedures included.

---

## [2.0.7] - 2026-01-26

### Added
- **Tag-aware NPC generator** – `npc.html` now defines life-stage and social tags for every role, plus curated age, attire, and demeanor buckets keyed to those tags. Description assembly pulls exclusively from the permitted buckets so phrases like "elderly arcane student" or "noble in mud-streaked rags" no longer occur.
- **Role preset gating** – Settlement presets (nobles, guards, merchants, villagers, bandits, cultists, guild) now declare `allowedTags`, ensuring each preset only samples roles that fit the intended vibe (e.g., nobles avoid laborer tags, bandits stay within outlaw pools).
- **NPC smoke harness** – Added `tmp/npc-smoke/README.md` and `tmp/npc-smoke/run-smoke.mjs`, a Playwright-driven script that opens `npc.html`, iterates presets, captures generated descriptions, and flags heuristic mismatches for rapid regression checks.
- **Initiative tracker quality-of-life** – Added a direct damage subtraction control plus a rolling combat log that captures every turn change, major action, and timestamp so post-round auditing is trivial.
- **Shop generator navigation** – Introduced a dismissible floating table of contents that follows the viewport, letting users jump directly to any generated shop section without endless scrolling.

### Changed
- **Battlemap navbar layout** – Reworked the Battlemap top bar so it sits above the collapsible side panel, preventing the tools/search strip from getting hidden whenever the panel is open.

### Fixed
- **Loot quick bundle filters** – Addressed data bleed between bundle categories so quick bundles now only surface the expected item pools (no more stray potions sneaking into mundane kits).

### Testing
- `node tmp/npc-smoke/run-smoke.mjs --presets nobles,guards,merchants,villagers,bandits,cultists,guild --runs=20` – 760 NPCs sampled; zero heuristic mismatches reported (see `tmp/npc-smoke/report.txt`).

---

## [2.0.6] - 2026-01-24

### Changed
- **SRD documentation scrub** – README plus SPELLS/CHARACTER_MANAGER/LEVEL_UP_SYSTEM docs now describe the SRD-only baseline, call out the `data-srd-block` UX, and point contributors to the upcoming private content-pack workflow. This aligns the public messaging with the new gating runtime completed earlier in Phase 1.
- **Lint configuration tuning** – Expanded the ESLint global allowlist with modern browser APIs (e.g., `structuredClone`, `TextEncoder`, `HTMLInputElement`) and exempted the new content-pack runtime modules from the `no-restricted-globals` rule so their DOM interactions stop blocking lint.

### Testing
- `npm run lint` – warnings only (unused vars and `let`→`const` suggestions remain).
- `npm run test:run` (Vitest) – 15 files / 552 tests passed locally.

---

## [2.0.5] - 2026-01-24
**Loot Generator Expansion & Wizard HP Fix**

### Added
- **Massive loot dataset growth** – Quick bundle pools now draw from builder functions that generate 100+ entries for coins, provisions, tools, mundane gear, adventuring gear, toolkits, bags, clothing, potions, scrolls, and gemstones/art objects. Each builder layers premium picks with rustic or “well-used” variants so every category comfortably exceeds the requested 50+ items.
- **Potion & scroll catalogs** – Introduced dedicated categories for potions/elixirs and arcane scrolls, adding 30 handcrafted tonics/remedies plus all 6th–8th level spells so themed bundles surface the right magic items.

### Changed
- **Quick bundle balance** – Rewired presets to these richer datasets and added low/mid-value fillers (e.g., humble purses, patched satchels, basic toolkits) to keep results from skewing overly valuable while still supporting high-tier pulls.

### Fixed
- **Character creation HP regression** – `applyRacialBonuses()` now adjusts hit points based on Constitution modifier deltas instead of resetting to level-1 HP, resolving reports of level 5 wizards falling back to 10 HP after choosing a race.

### Testing
- `npm test` (Vitest) – 15/15 files, 550/550 tests passed.
- `npm run lint` – warnings only (unused vars/`let`→`const`).
- `npm run test:e2e` (Playwright) – 70/70 browser tests passed.

---

## [2.0.4] - 2026-01-23
**Engineering Quality & Diagnostics**

### Added
- **Global error handling + diagnostics panel** – Centralized `window.error` and `unhandledrejection` listeners now capture stack traces, build metadata, and timestamps, while a Ctrl+Alt+D shortcut opens a diagnostics overlay with version info, storage stats, and last-error details. The overlay also exposes quick actions for clearing errors and copying a debug bundle.
- **Developer documentation suite** – Added architecture diagram, codebase overview, coding standards, data schema reference, and release checklist to the `docs/` folder so future changes follow consistent module boundaries and naming conventions.

### Changed
- **Stable, versioned save formats** – Characters, battle maps, and journals now embed `schemaVersion` fields. Loading data automatically runs the new migration helpers to upgrade legacy saves without clobbering originals, and the schema history is documented for reference.
- **Build metadata** – `DM_TOOLBOX_BUILD` bumped to `2.0.4` with updated release highlights surfaced in the diagnostics panel and console banner.

### Technical
- New modules: `js/error-handling.js`, `js/modules/migrations.js`, and `js/types.js` (JSDoc typedefs powering soft typing across modules) plus `jsconfig.json` to enable `@ts-check` in editors.
- Tooling: Introduced ESLint/Prettier configs and relaxed rules that warn on unused values but block implicit globals, aligning the codebase with the documented standards.
- Tests: `npm run lint` (warnings only) and `npm test` (Vitest – all 550 tests) executed successfully for this release.

---

## [2.0.3] - 2026-01-23
**Character Creation UX Improvements**

### Added
- **Animated Roll Button** - Ability score roll button now features a pulsing golden glow and shaking dice icon to make it obvious it's clickable
  - Hover effects include scale-up and dice spin animation
  - Button text changed to "Click to Roll Ability Scores!" for clarity

- **Point Buy System** - New toggle to switch between rolling and point buy for ability scores
  - Standard 27-point allocation system per D&D 5e rules
  - All scores start at 8, maximum of 15
  - +/- buttons for each ability with live cost tracking
  - Color-coded remaining points indicator (green/yellow/red)

- **Spell Selection Hints** - New hint box on spell selection step for new players
  - Explains difference between cantrips (unlimited use) and leveled spells (use spell slots)
  - Explains concentration mechanic (one spell at a time, damage can break it)

### Technical
- Added `.btn-roll-stats` CSS class with `pulse-glow` and `dice-shake` keyframe animations
- Added `.point-buy-control` and `.points-remaining` CSS classes for point buy UI
- Updated Step 5 (Ability Scores) in character creation wizard with method toggle and point buy logic
- Updated Step 11 (Spells) with explanatory alert box for new players
- Ran all Unit/Integration tests and e2e tests and all pass (620/620 Pass).


---

## [2.0.2] - 2026-01-23
**Interactive Combat View & Concentration Tracking**

### Added
- **Interactive Combat View Enhancements** - Fully functional combat companion
  - **Cast Spell Buttons** - Cast button on each spell with slot tracking
    - Cantrips cast with visual feedback (no slot used)
    - Leveled spells decrement appropriate spell slot
    - Warning dialog when using last slot of a level
    - Color-coded slot indicators (green/yellow/red based on usage)
  - **Dice Roller Integration** - Roll buttons on attacks and saves
    - Hit and damage roll buttons on each attack
    - Advantage/disadvantage/critical roll options
    - Inline roll result display with crit/fumble highlighting
    - Clickable saving throw and ability check boxes
  - **Clickable Initiative** - Roll initiative directly from combat view
    - Click initiative box to roll with Dexterity modifier
    - Visual feedback showing roll result
  - **Dice History Modal** - View all recent dice rolls
    - Bootstrap modal showing last 50 rolls
    - Visual indicators for critical hits and fumbles
    - Timestamps on each roll entry
    - Clear history button
  - **Interactive HP Management** - Click HP to reveal controls
    - Damage/Heal/Temp HP quick buttons
    - HP bar with color gradient (green→yellow→red)
    - Temp HP display and tracking
  - **Death Save Rolling** - Roll death saves with auto-tracking
    - Natural 20: Regain 1 HP and become conscious
    - Natural 1: Two failures (critical fail)
    - 10+: Success tracked; 3 successes = stable
    - 1-9: Failure tracked; 3 failures = death
  - **Hit Dice Rolling** - Spend hit dice to heal
    - Click hit dice button to roll and heal
    - Choose how many dice to spend
    - Auto-applies CON modifier per die
    - Updates HP and remaining hit dice
  - **Clickable Concentration Badge** - End concentration with one click
    - Shows spell name directly on badge
    - Click to end concentration

- **Concentration Tracking System** - Automatic concentration management
  - Casting concentration spells auto-sets concentration status
  - Visual indicator shows current concentration spell
  - Damage triggers concentration saving throw prompt
  - DC calculated as max(10, damage÷2) per D&D 5e rules
  - Pass/fail handling with automatic concentration drop on failure
  - Works in both combat view and main character sheet

- **Cast Buttons on Main Character Sheet** - Quick casting from spell list
  - Cast button appears on prepared spells and cantrips
  - Same slot tracking and warnings as combat view
  - Concentration spells automatically set concentration

### Fixed
- **NPC Type in Initiative Tracker** - NPCs added from NPC Generator now correctly default to "NPC" type instead of "PC"
- **Combat View Initialization** - Combat view now properly populates when returning to page with combat mode enabled
- **Dice Roll History Integration** - All combat view rolls now properly appear in dice history

### Technical
- Event delegation for dynamically rendered combat view elements
- Custom `characterLoaded` event for async data loading coordination
- Window object exposure for cross-script dice function communication
- Try/catch error handling with fallback alerts for roll functions

---

## [2.0.1] - 2026-01-21
**Comprehensive Testing Suite Implementation**

### Added
- **Testing Suite** - 614 total tests providing comprehensive coverage across the codebase
  - **Unit Tests (342 tests)** - Pure function testing with extracted modules
  - **Integration Tests (202 tests)** - Cross-component workflow testing
  - **E2E Tests (70 tests)** - Playwright browser automation tests

- **Pure Function Modules** - Extracted testable logic to `js/modules/` directory
  - `dice.js` - Dice parsing and rolling (d20, advantage/disadvantage, modifiers)
  - `character-calculations.js` - Ability modifiers, proficiency bonus, AC, HP calculations
  - `initiative-calculations.js` - Initiative sorting, tie-breaking, turn management
  - `spell-utils.js` - Spell slot management, prepared spell calculations, spell lookups
  - `storage.js` - LocalStorage/IndexedDB abstraction with fallback logic
  - `validation.js` - Input validation for character data, forms, imports
  - `generators.js` - Name, loot, NPC, and tavern generation logic
  - `export-utils.js` - PDF/Word/PNG export formatting utilities
  - `level-up-calculations.js` - HP rolling, ASI allocation, multiclass spell slots

- **Integration Test Coverage** - Comprehensive workflow testing
  - Character creation flow (wizard steps, validation, data persistence)
  - Level-up system (HP calculation, feature unlocks, spell learning)
  - Combat mechanics (initiative ordering, damage/healing, death saves)
  - Cross-tool communication (Battle Map → Initiative Tracker, Shop → Inventory)
  - Storage operations (save/load cycles, import/export, migration)

- **E2E Test Coverage** - Browser automation with Playwright
  - Navigation tests (homepage, dropdowns, cross-page links, footer)
  - Initiative Tracker tests (form interactions, dice roller, view options)
  - Character Sheet tests (page elements, buttons, dropdowns)
  - Character Wizard tests (trigger elements, import functionality)

- **CI/CD Pipeline** - GitHub Actions workflow for automated testing
  - Unit and integration tests run on push to main/develop branches
  - E2E tests run on pull requests
  - Coverage reports uploaded as artifacts
  - Playwright reports and screenshots on failure

- **Pre-commit Hooks** - Husky + lint-staged for quality gates
  - Related tests run automatically on staged files
  - Prevents commits with failing tests

- **Coverage Enforcement** - Vitest coverage thresholds
  - Statements: 70% minimum (current: 95.80%)
  - Branches: 60% minimum (current: 82.74%)
  - Functions: 70% minimum (current: 99.10%)
  - Lines: 70% minimum (current: 97.15%)

- **Documentation** - Contributing guidelines for test requirements
  - [CONTRIBUTING.md](CONTRIBUTING.md) - Test patterns, code style, PR requirements
  - [docs/TESTING_ROADMAP.md](docs/TESTING_ROADMAP.md) - Complete implementation record

### Technical
- **Test Framework**: Vitest with happy-dom environment for unit/integration tests
- **E2E Framework**: Playwright with Chromium for browser automation
- **Coverage Provider**: V8 with HTML, text, and lcov reporters
- **Module System**: ES modules in `js/modules/` with CommonJS compatibility shims
- **File Protocol Support**: E2E tests work with `file://` protocol (no web server required)

### Testing Statistics
| Category | Tests | Files |
|----------|-------|-------|
| Unit Tests | 342 | 9 |
| Integration Tests | 202 | 5 |
| E2E Tests | 70 | 4 |
| **Total** | **614** | **18** |

---

## [2.0.0] - 2026-01-19
**Starting Equipment Selection, Subclass Bonus Cantrips & Enhanced UI**

### Added
- **Starting Equipment Selection** - New wizard step for choosing starting equipment or gold
  - Choose between PHB-style equipment packages or take starting gold instead
  - Equipment choices per class with multiple options (armor, weapons, packs)
  - "Any martial weapon", "Any simple weapon" dropdowns for flexible selection
  - Roll for gold or take average based on class (2d4×10 to 5d4×10)
  - Background equipment always included regardless of choice
  - Weapons from equipment automatically generate attack entries

- **High Elf Cantrip Selection** - High Elf characters now properly choose their wizard cantrip
  - Cantrip dropdown appears when High Elf subrace is selected
  - Full wizard cantrip list available for selection
  - Validation ensures cantrip is chosen before proceeding
  - Selected cantrip properly added to character's spell list

- **Nature Domain Druid Cantrip** - Nature Domain Clerics can now choose their bonus druid cantrip
  - Cantrip selection appears in subclass step for Nature Domain
  - Full druid cantrip list available
  - Properly integrated with subclass bonus cantrip system

- **Subclass Bonus Cantrips System** - Automatic cantrip grants for subclasses
  - `SUBCLASS_BONUS_CANTRIPS` data structure in level-up-data.js
  - Light Domain Cleric: Light cantrip at level 1
  - Celestial Warlock: Light and Sacred Flame cantrips at level 1
  - Circle of Spores Druid: Chill Touch at level 2
  - `getSubclassBonusCantrips()` helper function for retrieving bonus cantrips
  - Bonus cantrips automatically added to spell list during character creation

- **Feat Selection as Searchable List** - Replaced dropdown with searchable list UI
  - Character creation wizard: Searchable feat list with radio buttons
  - Level-up system: Matching searchable list interface
  - Real-time search filtering by feat name
  - Tooltip icons showing feat description, benefits, and prerequisites
  - Consistent UI pattern matching spell selection interface

- **Site.js Navigation Enhancement** - Improved cross-page navigation
  - Streamlined dropdown menu organization
  - Better tool categorization (Combat, Generators, Campaign)

### Fixed
- **Level 1 Subclass Selection** - Fixed bug where Clerics/Sorcerers/Warlocks couldn't select subclass at level 1
  - Removed incorrect early return that skipped subclass step for all level 1 characters
  - Classes that get subclass at level 1 now properly show subclass selection

- **"Racial spell not found" Error** - Fixed error when creating High Elf characters
  - "Wizard Cantrip (choice)" placeholder now properly replaced with selected cantrip
  - `gatherRacialSpellData()` updated to handle cantrip choice substitution

### Technical
- Added `SUBCLASS_BONUS_CANTRIPS` data structure to [level-up-data.js](data/srd/level-up-data.js)
- Added `getSubclassBonusCantrips()` helper function to [level-up-data.js](data/srd/level-up-data.js)
- Added `renderFeatList()` function to [character-creation-wizard.js](js/character-creation-wizard.js)
- Added `renderLevelUpFeatList()` function to [level-up-system.js](js/level-up-system.js)
- Updated `finishWizard()` to gather subclass bonus cantrips
- Updated `fillFormFromWizardData()` in [character.js](js/character.js) to handle bonus cantrips
- Added High Elf cantrip selection UI and validation in race step
- Added Nature Domain cantrip selection UI in subclass step

---

## [1.11.12] - 2026-01-17
**Artificer Class Support & Enhanced Multiclass System**

### Added
- **Full Artificer Class** - Complete Artificer implementation in CLASS_DATA
  - Hit die (d8), saving throws (CON, INT), armor/weapon/tool proficiencies
  - Half-caster spell progression (rounded up for multiclass per RAW)
  - All 20 levels of class features
  - Cantrips known progression (2 at level 1, 3 at level 10, 4 at level 14)
  - Spell slots for all levels
  - Infusions known and infused items scaling

- **Artificer Infusions System** - `ARTIFICER_INFUSIONS` data structure with 16 infusions
  - Level 2: Armor of Magical Strength, Enhanced Arcane Focus, Enhanced Defense, Enhanced Weapon, Homunculus Servant, Mind Sharpener, Repeating Shot, Replicate Magic Item, Returning Weapon
  - Level 6: Boots of the Winding Path, Radiant Weapon, Repulsion Shield, Resistant Armor
  - Level 10: Helm of Awareness, Spell-Refueling Ring
  - Level 14: Arcane Propulsion Armor
  - Helper functions: `getAvailableInfusions()`, `getInfusionsKnown()`, `getInfusedItemsMax()`, `formatInfusionsReference()`

- **Artificer Resources & Equipment**
  - Added to `CLASS_RESOURCES`: Flash of Genius (INT mod uses at level 7+), Infused Items tracking
  - Added to `DEFAULT_CLASS_WEAPONS`: Light Crossbow, Fire Bolt cantrip
  - Added to `DEFAULT_CLASS_EQUIPMENT`: Light Crossbow, Light Hammer, Scale Mail, Shield, Thieves' Tools, Tinker's Tools, Dungeoneer's Pack

- **Multiclass Hit Dice Tracking** - Per-class hit dice management for multiclass characters
  - `calculateMulticlassHitDice(classes)` - Returns breakdown like "3d10 + 2d8"
  - `initMulticlassHitDiceState(classes)` - Initialize state object with pools by die size
  - `spendMulticlassHitDice(state, dieSize, count)` - Spend from specific hit die pool
  - `restoreMulticlassHitDice(state)` - Long rest restoration (half total, prioritizes larger dice per RAW)
  - `formatMulticlassHitDice(state)` - Display string like "2/3 d10, 1/2 d8"

- **Class Level vs Character Level Helpers** - Proper multiclass feature tracking
  - `getClassLevel(classes, targetClass)` - Get level in a specific class
  - `getTotalCharacterLevel(classes)` - Sum of all class levels
  - `hasClassFeature(classes, className, requiredLevel)` - Check if feature is available by class level
  - `getMulticlassFeatures(classes)` - Get all features with class attribution
  - `getMulticlassProficiencyBonus(classes)` - Based on total character level
  - `getMulticlassExtraAttack(classes)` - Handles Extra Attack stacking rules (Fighter 5/11/20 gets 2/3/4 attacks)

### Technical
- Added full Artificer class to `CLASS_DATA` in [level-up-data.js](data/srd/level-up-data.js)
- Added `ARTIFICER_INFUSIONS` data structure with 16 infusions across 4 level tiers
- Added 5 multiclass hit dice helper functions
- Added 6 class level vs character level helper functions
- All new functions exported in public API

---

## [1.11.11] - 2026-01-17
**Character Creation & Level-Up: Class Resources, Auto-Attacks, Racial Features & Spells**

### Added
- **Class Resource Trackers** - Auto-populates class-specific resources during character creation
  - `CLASS_RESOURCES` data structure with resources for all 12 classes
  - Resources scale with level and ability scores where applicable (e.g., Bardic Inspiration = CHA mod)
  - Uses existing "Tracked Resources" UI (res1, res2, res3 slots)
  - **Resources by class:** Barbarian (Rage), Bard (Bardic Inspiration), Cleric (Channel Divinity), Druid (Wild Shape), Fighter (Second Wind, Action Surge), Monk (Ki Points at level 2+), Paladin (Lay on Hands, Divine Sense), Sorcerer (Sorcery Points at level 2+), Wizard (Arcane Recovery)

- **Auto-Generate Basic Attacks** - Characters receive class-appropriate weapon/cantrip attacks during creation
  - `DEFAULT_CLASS_WEAPONS` data structure with weapons for all 12 classes
  - `generateDefaultAttacks()` function creates properly formatted attack entries
  - `getCantripDamageDice()` helper for cantrip damage scaling at levels 5, 11, 17
  - **Examples:** Fighter gets Longsword + Longbow, Warlock gets Dagger + Eldritch Blast (with scaling)

- **Spell Tooltip Info Icons** - Question mark icons next to spells in character creation and level-up wizards
  - Shows full spell description, casting time, range, components, duration on hover
  - Dark aesthetic matching site theme (subtle gray icon)
  - Available in both character creation wizard and level-up spell selection

- **Class Resource Auto-Update on Level-Up** - Resources automatically update when leveling up
  - Matches existing resources by name (case-insensitive)
  - Updates max values and replenishes to new max (like a long rest)
  - Graceful failure with warning banner if resources can't be matched (e.g., user renamed them)
  - Success message shows "Class resources updated and replenished"

- **Comprehensive Racial Features** - Automatically populates racial traits in Features & Feats section during character creation
  - `RACIAL_BASE_FEATURES` data structure originally covered 30+ races from PHB, Volo's Guide, Ravnica, Theros, and Eberron; the SRD allowlist now exposes only SRD races by default, with the rest available through private content packs
  - Base racial traits (speed, size, languages, darkvision, etc.) for all races
  - Subrace-specific traits automatically included (e.g., High Elf weapon training, Lightfoot Halfling's Naturally Stealthy)
  - Level-gated features tracked (e.g., Aasimar's Celestial Revelation at level 3)
  - Scaling features with level-appropriate values (e.g., Dragonborn breath weapon damage)
  - Formatted as markdown with clear headers for easy reference

- **Racial Spells (Innate Spellcasting)** - Races with innate spellcasting now have their spells auto-added to spell list
  - `RACIAL_SPELLS` data structure tracking spells granted by racial features
  - **Tiefling**: Thaumaturgy (lvl 1), Hellish Rebuke (lvl 3), Darkness (lvl 5)
  - **Aasimar**: Light (lvl 1)
  - **Drow/High Elf/Forest Gnome**: Dancing Lights, cantrip choices, Minor Illusion
  - **Genasi (Fire/Earth/Water/Air)**: Produce Flame, Pass Without Trace, Shape Water, etc.
  - **Yuan-ti Pureblood**: Poison Spray, Animal Friendship (snakes), Suggestion
  - **Firbolg**: Detect Magic, Disguise Self
  - **Triton**: Fog Cloud, Gust of Wind, Wall of Water
  - Racial spells marked with usage notes (e.g., "Racial: 2nd-level, 1/long rest")
  - Added during both character creation and level-up when unlocked
  - Marked as "always prepared" and excluded from prepared spell count
  - Default SRD builds show only spells tied to SRD races; non-SRD entries stay hidden unless a private pack opts in

- **Level-Up Racial Support** - Level-up system now properly handles racial progression
  - Race name parsing fixed for formats like "Tiefling (Asmodeus)"
  - Racial features unlocked at new levels shown in success notification
  - Racial spells gained at new levels automatically added to spell list
  - Success message shows "Racial feature unlocked: X" and "Racial spell gained: Y"

- **Background Features** - Background features now auto-populate in Features & Feats section
  - `BACKGROUND_DATA` structure with all 13 PHB backgrounds (Acolyte, Charlatan, Criminal, Entertainer, Folk Hero, Guild Artisan, Hermit, Noble, Outlander, Sage, Sailor, Soldier, Urchin)
  - Full feature descriptions with mechanical benefits
  - Skill and tool proficiencies tracked
  - Background feature formatted as markdown and added alongside racial and class features

- **Starting Equipment Auto-Population** - Characters now receive starting equipment from class and background
  - `DEFAULT_CLASS_EQUIPMENT` structure with sensible default loadouts for all 12 classes
  - Includes weapons, armor, and gear appropriate to each class
  - Background equipment also added (holy symbol, tools, clothing, etc.)
  - All items properly formatted for inventory system with weight, quantity, and notes
  - Equipment with `equipped: true` flag for armor and shields

- **Wild Shape Beast Form Reference** - Druids now get a comprehensive beast form reference in Features & Feats
  - `BEAST_FORMS` data structure with 50+ beasts from CR 0 to CR 6
  - Complete stat blocks: AC, HP, Speed, ability scores, skills, senses, attacks, traits
  - Organized by Challenge Rating for easy reference
  - Automatic filtering based on druid level and Circle of the Moon progression
  - **Standard Druid**: CR 1/4 at level 2, CR 1/2 at level 4, CR 1 at level 8 (no fly until 8, no swim until 4)
  - **Moon Druid**: CR 1 at level 2, up to CR 6 at level 18 (swim at 2, fly at 8)
  - Wild Shape reference automatically updates on level-up when new forms become available
  - Helper functions: `getWildShapeLimits()`, `getAvailableBeastForms()`, `formatWildShapeReference()`, `getWildShapeSummary()`
  - SRD gating ensures the default public build lists only SRD beast stat blocks; additional forms activate when a private pack is loaded

### Technical
- Added `CLASS_RESOURCES` and `getClassResources()` to [level-up-data.js](data/srd/level-up-data.js)
- Added `DEFAULT_CLASS_WEAPONS`, `generateDefaultAttacks()`, `getCantripDamageDice()` to [level-up-data.js](data/srd/level-up-data.js)
- Added `RACIAL_BASE_FEATURES` data structure (~1300 lines) to [level-up-data.js](data/srd/level-up-data.js)
- Added `RACIAL_SPELLS` data structure with helper functions `getRacialSpells()` and `getRacialSpellsAtLevel()`
- Added `getFullRacialFeatures()`, `formatRacialFeaturesAsText()`, `getScalingFeatureValue()`, `getBaseRacialFeatures()` helpers
- Added `BACKGROUND_DATA` structure with all 13 PHB backgrounds and helper functions:
  - `getBackgroundData()`, `getBackgroundFeature()`, `getBackgroundEquipment()`
  - `getBackgroundProficiencies()`, `getBackgroundStartingGold()`, `formatBackgroundFeatureAsText()`
- Added `DEFAULT_CLASS_EQUIPMENT` structure with default loadouts for all 12 classes and helper functions:
  - `getClassEquipmentData()`, `getStartingEquipment()`, `getAllStartingEquipment()`
- Added `BEAST_FORMS` data structure (~800 lines) with 50+ beasts organized by CR from CR 0 to CR 6
- Added Wild Shape helper functions: `getWildShapeLimits()`, `compareCR()`, `getAvailableBeastForms()`, `formatBeastForm()`, `formatWildShapeReference()`, `getWildShapeSummary()`
- Added `gatherWildShapeReference()` to [character-creation-wizard.js](js/character-creation-wizard.js)
- Wired attack and resource generation into character creation in [character.js](js/character.js)
- Added `gatherRacialFeatures()`, `gatherRacialSpellData()`, `gatherBackgroundFeature()`, `gatherStartingEquipment()` to [character-creation-wizard.js](js/character-creation-wizard.js)
- Added starting equipment population to `fillFormFromWizardData()` in [character.js](js/character.js)
- Added spell tooltip helpers and UI to [character-creation-wizard.js](js/character-creation-wizard.js) and [level-up-system.js](js/level-up-system.js)
- Added resource auto-update logic to `applyLevelUp()` in [level-up-system.js](js/level-up-system.js)
- Added racial spell and feature handling to `applyLevelUp()` in [level-up-system.js](js/level-up-system.js)
- Added Wild Shape reference update logic to `applyLevelUp()` in [level-up-system.js](js/level-up-system.js)
- Fixed race string parsing to handle "Race (Subrace)" format throughout level-up system

---

## [1.11.10] - 2026-01-16
**Character Creation: Multi-Level Character Support Improvements**

### Added
- **Multi-Level HP Calculation** - Characters created above level 1 now properly calculate HP with choice of rolling or taking average
  - New HP method selection UI appears for characters created at level 2+
  - "Roll Hit Dice" option allows rolling for each level 2-N with full breakdown display
  - "Take Average (Recommended)" option calculates guaranteed HP using standard averages
  - Level 1 HP always uses maximum hit die + CON modifier (as per D&D rules)
  - HP rolls are tracked and displayed with per-level breakdown (e.g., "Level 2: 5 + 2 = 7 HP")
  - Validation ensures HP method is selected before proceeding

### Fixed
- **Hit Dice Scaling** - Hit dice now correctly scale with character level (e.g., "3d8" for a level 3 Wizard)
  - Previously all characters had "1d{hitDie}" regardless of starting level
  - Now properly set to "{level}d{hitDie}" for accurate hit dice tracking
- **Class Features Population** - Class features for levels 1-N are now automatically added to Features & Feats section
  - Gathers all class features from level 1 up to starting level from LevelUpData.CLASS_DATA
  - Includes subclass features when subclass is selected
  - Features formatted as markdown with level headers for easy reference
  - Example output: "**Level 1:** - Rage (2/day) - Unarmored Defense"
- **Subclass Bonus Spells** - Subclass-granted spells are now automatically added to spell list
  - Added comprehensive SUBCLASS_SPELLS data structure in level-up-data.js with 250+ subclass spells
  - **Cleric Domains**: All 11 domains with spells at levels 1, 3, 5, 7, 9 (Knowledge, Life, Light, Nature, Tempest, Trickery, War, Forge, Grave, Order, Peace, Twilight)
  - **Druid Circles**: All 10 Land terrains + Circle of Spores + Circle of Wildfire
  - **Paladin Oaths**: All 7 oaths with spells at levels 3, 5, 9, 13, 17 (Devotion, Ancients, Vengeance, Conquest, Redemption, Glory, Watchers)
  - **Warlock Patrons**: All 6 patrons with expanded spell lists at levels 1, 3, 5, 7, 9 (Archfey, Fiend, Great Old One, Celestial, Hexblade, Fathomless)
  - Subclass spells marked as "always prepared" and automatically added during character creation
  - Helper functions: `getSubclassSpells()` and `getSubclassSpellsByLevel()`

### Notes
- See [docs/ENHANCEMENT_ROADMAP.md](docs/ENHANCEMENT_ROADMAP.md) for planned enhancements including prepared spell validation, racial features, background features, equipment, attacks, resource trackers, and Wild Shape logic
- Prepared spell foundation added (CLASS_DATA flags, helper functions) - UI implementation pending

---

## [1.11.9] - 2026-01-15
**Character Creation: ASI/Feat Support, Complete Subclass Library & Prepared Spellcaster Improvements**

### Added
- **ASI/Feat for Higher-Level Characters** - Characters created at level 4+ now properly receive all earned Ability Score Improvements or Feats
  - New "Step 6: Ability Score Improvements" in character creation wizard with interactive UI
  - ASI calculation based on class and starting level (Fighters get extras at 6, 14; Rogues at 10)
  - Choice between +2 ASI (split +2/+0 or +1/+1) or feat selection with live preview
  - Feat descriptions displayed on selection with full 40+ feat library access
  - ASI bonuses automatically applied to ability scores (respects 20 cap)
- **Complete Subclass Library** - Added 66 new subclasses from Xanathar's Guide, Tasha's Cauldron, and other official sources:
  - **Artificer** (NEW CLASS): Alchemist, Armorer, Artillerist, Battle Smith
  - **Barbarian** (+5): Ancestral Guardian, Storm Herald, Zealot, Beast, Wild Magic
  - **Bard** (+4): Glamour, Swords, Whispers, Creation, Eloquence
  - **Cleric** (+5): Forge Domain, Grave Domain, Order Domain, Peace Domain, Twilight Domain
  - **Druid** (+5): Dreams, Shepherd, Spores, **Circle of Stars**, Wildfire
  - **Fighter** (+6): Arcane Archer, Cavalier, Samurai, Psi Warrior, Rune Knight, Echo Knight
  - **Monk** (+6): Sun Soul, Long Death, Kensei, Mercy, Astral Self, Ascendant Dragon
  - **Paladin** (+5): Conquest, Redemption, Glory, Watchers, Crown
  - **Ranger** (+6): Gloom Stalker, Horizon Walker, Monster Slayer, Fey Wanderer, Swarmkeeper, Drakewarden
  - **Rogue** (+6): Inquisitive, Mastermind, Scout, Swashbuckler, Phantom, Soulknife
  - **Sorcerer** (+5): Divine Soul, Shadow Magic, Storm Sorcery, Aberrant Mind, Clockwork Soul
  - **Warlock** (+5): Celestial, Hexblade, Fathomless, Genie, Undead
  - **Wizard** (+3): Bladesinging, War Magic, Order of Scribes
- **Subclass Coverage** - System now includes 114 total subclasses (up from 48), covering ~95% of official D&D 5e content
- **Prepared Spellcaster Spell Selection** - Cleric, Druid, Paladin, and Artificer now receive full spell selection interface in character creation and level-up
  - Automatic calculation of preparable spells based on casting stat + level (WIS for Cleric/Druid, CHA for Paladin, INT for Artificer)
  - Full class spell list access with search and filter capabilities
  - Initial spell preparation during character creation
  - Re-preparation interface during level-up with updated spell counts
  - Helpful reminders that prepared spells can be changed after each long rest
  - Proper cantrip selection for each class (Cleric: 3, Druid: 2, Artificer: 2, Paladin: 0)

### Technical
- Added `getASICount()` and `getASILevels()` helper functions to [level-up-data.js:2243-2280](level-up-data.js#L2243-L2280)
- Created `renderASISelections()`, `setupASIChoiceListeners()`, and related UI functions in [character-creation-wizard.js:1700-1903](character-creation-wizard.js#L1700-L1903)
- Updated `applyRacialBonuses()` to apply ASI choices to stats in [character-creation-wizard.js:2041-2060](character-creation-wizard.js#L2041-L2060)
- Renumbered wizard steps 6-11 (previously 6-10) to accommodate new ASI step
- Added Artificer to SUBCLASS_DATA with all 4 specialist archetypes in [level-up-data.js:1583-1628](level-up-data.js#L1583-L1628)
- Expanded all class subclass options across [level-up-data.js:494-1628](level-up-data.js#L494-L1628)
- Updated prepared caster handling in [character-creation-wizard.js:1272-1339](character-creation-wizard.js#L1272-L1339) to show spell selection UI
- Modified `getSpellLearningRules()` in [level-up-data.js:2335-2408](level-up-data.js#L2335-L2408) to calculate prepared spell counts
- Enhanced `renderSpellLearningStep()` in [level-up-system.js:451-573](level-up-system.js#L451-L573) with prepared caster UI
- Updated `getLevelUpChanges()` to pass character data for spell preparation calculations

---

## [1.11.8] - 2026-01-12
**Character Sheet Export: Multi-Page PDFs & Complete Data**

### Added
- **Multi-Page PDF Export** - PDFs now automatically span multiple pages instead of cramping content onto one page
- **Full Page Width** - Exports now use full A4 page width (210mm) with proper padding for better readability
- **Structured Inventory Export** - Detailed inventory items now export with:
  - Total weight calculation
  - Items grouped by "Equipped" vs "Other Items"
  - Quantity, weight, equipped status, and attunement displayed
  - Individual item notes
- **Additional Data Fields** - Now exports previously missing fields:
  - Conditions & concentration status
  - Table notes
  - Extra notes
  - Roleplay notes
- **Write-In Spaces** - Added blank lined sections for handwritten notes when printing:
  - Additional Equipment Notes (3 lines)
  - Additional Conditions/Status Notes (2 lines)
  - Session Notes / Additional Information (5 lines)

### Changed
- PDF generation now splits content across pages when height exceeds one page
- All three export formats (PDF, Word, PNG) include comprehensive character data

### Technical
- Modified PDF generation in [js/character-sheet-export.js:49-101](js/character-sheet-export.js#L49-L101) to use canvas slicing for multi-page support
- Added `generateInventoryHTML()` helper method at [js/character-sheet-export.js:908-962](js/character-sheet-export.js#L908-L962)
- Added `generateConditionsHTML()` helper method at [js/character-sheet-export.js:980-1008](js/character-sheet-export.js#L980-L1008)
- Changed container width from `max-width: 850px` to `width: 210mm` in [js/character-sheet-export.js:466](js/character-sheet-export.js#L466)

---

## [1.11.7] - 2026-01-12
**Character Manager: Level-Up System Fixes**

### Fixed
- **Character Creation Above Level 1** - Fixed "Level-up data not loaded" error when creating characters at level 3+ through the character creation wizard
- **Hit Dice Update on Level-Up** - Total hit dice now properly updates to match character level (e.g., 5d8 for level 5 Wizard)
- **Hit Dice Remaining** - Remaining hit dice pool now increases by +1 on level-up, correctly tracking available hit dice for short rests
- **Spell Slots Replenishment** - Current spell slots now properly replenish to full when leveling up (previously only max slots were updated)
- **Pact Slots Reset** - Warlock pact magic slots now reset to 0 used when leveling up

### Technical
- Changed `LevelUpData` from local const to `window.LevelUpData` for global accessibility in [data/srd/level-up-data.js:7](data/srd/level-up-data.js#L7)
- Modified `applyLevelUp()` in [js/level-up-system.js:1657-1702](js/level-up-system.js#L1657-L1702)
- Hit dice calculation uses class data to determine proper die size (d6, d8, d10, d12)
- Spell slots now use correct data structure: `spellSlots[level] = { max: X, used: 0 }`

---

## [1.11.6] - 2026-01-07
**Journal: Comprehensive UX Improvements**

### Added
- **Last Edited Timestamp** - File list now displays both "Created" and "Last edited" timestamps, with last edited updating on every save
- **Unsaved Changes Protection** - Confirmation dialog appears when navigating away from entries with unsaved changes
- **Visual Unsaved Indicator** - Save button turns yellow/warning color with asterisk (*) when content has unsaved changes
- **Sort Options** - Dropdown selector with 6 sort modes:
  - Last Modified (Newest/Oldest)
  - Created (Newest/Oldest)
  - Name (A-Z/Z-A)
- **Always-Visible Content Preview** - All entries show first 100 characters of content; search results show context around matches with highlighting
- **Word & Character Count** - Real-time counter at bottom of editor updates as you type
- **Copy to Clipboard** - New export option to quickly copy entry content as plain text
- **Empty State Illustrations** - Visual icons and helpful messages for "no entries" and "no search results" states

### Enhanced
- **Toolbar Visual Separation** - Added border and background color to Quill toolbar for better visual hierarchy
- **Improved Hover States** - File list items have more pronounced hover effects with subtle translation animation
- **Active File Styling** - Active entries now have background color tint and increased font weight (not just border)
- **Image Resize UX** - Images automatically show resize handles immediately after insertion (no click required)
- **Export Modal Flow** - Export buttons trigger download/copy and then close modal (instead of closing first)

### Technical
- **IndexedDB Schema** - Added `lastModified` index to track edit timestamps separately from creation time
- **Change Detection** - Content tracking with `hasUnsavedChanges` flag and `lastSavedContent` comparison
- **Clipboard API** - Native clipboard support for text copy with fallback error handling

---

## [1.11.5] - 2025-12-26
**Battle Map → Initiative Tracker Integration & Journal Import**

### Added
- **Battle Map to Initiative Tracker** - Right-click context menu "Add to Initiative" option on tokens with smart data collection:
  - **Generic Name Detection** - Automatically prompts for specific names when token has generic labels (goblin, paladin, beast, etc.) with 40+ recognized generic creature types
  - **Data Collection Flow** - Sequential prompts gather missing Max HP, Current HP, AC (default 10), and Initiative roll (default 0)
  - **Smart Data Reuse** - Pulls existing name and HP values from token if already set
  - **Auto-Import & Submit** - Automatically opens Initiative Tracker (or navigates if popup blocked), populates form, and submits character
  - **Toast Feedback** - Visual confirmation with "✨ Added [Character Name] from Battle Map!" notification
- **Journal Import System** - Upload button in Journal sidebar imports previously exported files:
  - **TXT Import** - Plain text files converted to HTML with proper paragraph and line break formatting
  - **Markdown Import** - Full markdown parsing supporting headers (H1-H3), bold, italic, links, code blocks, inline code, ordered/unordered lists
  - **Smart Naming** - Imported entries automatically named from filename (extension removed)
  - **Auto-Loading** - Imported entry immediately loads in editor for review/editing
  - **Format Detection** - Automatic file type detection with user-friendly warnings for unsupported formats (DOCX/PDF)

### Enhanced
- **Battle Map Context Menu** - Streamlined integration between battlemap tokens and combat tracker
- **Initiative Tracker Auto-Import** - Works with or without `#autoimport` hash, checks localStorage on every page load for pending imports
- **Cross-Tool Workflow** - Seamless token → initiative tracker flow with automatic form population and submission

### Technical
- **battlemap.html** - Added `addTokenToInitiativeTracker()` function with generic name array and data collection prompts
- **js/initiative.js** - Enhanced `checkBattleMapImport()` to work without hash requirement, auto-submit form with toast notification
- **journal.html** - Added `handleFileImport()`, `readTextFile()`, and `convertMarkdownToHtml()` functions for file import processing
- **Import Support** - File types: .txt, .md, .markdown with plans for .docx and .pdf in future releases

---

## [1.11.4] - 2025-12-25
**Journal: Export System (Word/PDF/TXT/Markdown)**

### Added
- **Multi-Format Export** - Export individual journal entries to Word (.docx), PDF, TXT, or Markdown (.md) formats
- **Bulk Export Modal** - Select multiple entries with checkboxes, search filtering, and select all/none controls
- **Export Options:**
  - **Single Entry Export** - "Export" button on each journal entry with format selection modal
  - **Bulk Export** - Blue download icon in sidebar opens bulk selection interface with 0-N entry selection
  - **Combined File Export** - Option to merge multiple entries into single document (Word, PDF, Markdown, TXT)
  - **Separate Files Export** - Export each selected entry as individual file with 300ms delay to prevent browser blocking
- **Format-Specific Features:**
  - **TXT Export** - Plain text with entry title underlines and clean formatting
  - **Markdown Export** - Converts Quill HTML to Markdown syntax (headers, bold, italic, strikethrough, links, lists, images)
  - **Word Export** - Uses docx.js library to create .docx files with formatted text, headings, and paragraph structure
  - **PDF Export** - Uses jsPDF library to generate PDF documents with title and body text

### Enhanced
- **Search Integration** - Bulk export modal includes same search functionality as main sidebar (filters by entry name and content)
- **Selection Persistence** - Selected entries persist during search filtering for intuitive multi-select workflow
- **Visual Feedback** - Selection counter shows "N selected" with real-time updates

### Technical
- **New file:** `js/journal-export.js` - Separate module to avoid conflicts with Quill editor
- **External libraries:** jsPDF (2.5.1) and docx.js (8.5.0) loaded via CDN
- **Export methods:** `handleExport()` for single entries, `handleBulkExport()` for separate files, `handleBulkExportCombined()` for merged documents

---

## [1.11.3] - 2025-12-25
**Journal: Search Highlighting & Content Preview**

### Added
- **Search Text Highlighting** - Search terms are highlighted in yellow in entry names when they match
- **Content Preview Snippets** - When search terms appear in entry body, displays contextual excerpt (50 characters before and after match) with highlighted search term
- **Visual Search Feedback** - Yellow highlight badges make it easy to spot where search terms appear in titles and content

### Enhanced
- **Search Results Display** - More informative search results show both where the match occurs and surrounding context
- **User Experience** - Search functionality feels more complete with clear visual indicators of matches

---

## [1.11.2] - 2025-12-24
**Battle Map: Persistent Measurements System**

### Added
- **Persistent Measurements** - Create permanent spell areas and ranges that stay on the map across sessions
- **Flicker-Free Rendering** - Measurements display as colored shapes without text by default, preventing expensive text rendering during pan/zoom
- **Interactive Selection** - Click any measurement to select and see distance details, text, and resize handles
- **Drag & Resize** - Selected measurements can be moved by dragging or resized by dragging start/end handles
- **Color Coding** - Color picker for measurements enables visual identification of different spell effects and zones
- **Persistent Toggle** - New "Persistent" button to enable/disable persistent measurement mode
- **Auto Token Adjustment** - Circle measurements automatically add +0.5 cells (like aura) to account for token size

### Enhanced
- **Save/Load Support** - Persistent measurements saved to IndexedDB and localStorage with battle map state
- **Shape Types** - All three measurement types (line, cone, circle) supported as persistent measurements
- **Performance** - Shape-only rendering (like fog shapes) provides smooth 60fps during pan/zoom/rotate operations
- **Delete Functionality** - Press Delete key to remove selected measurements

### Technical
- **Rendering Architecture** - Combines fog shape rendering speed with measure tool's text-on-demand approach
- **Hit Detection** - Smart click detection for lines (point-to-line distance), cones (angle/distance), and circles (edge/radius)
- **State Management** - Measurements tracked separately from fog shapes with independent selection state

---

## [1.11.1] - 2025-12-24
**Navigation & Battle Map Improvements**

### Added
- **Navigation Dropdowns** - All 10 pages now use Bootstrap dropdown menus organizing tools into Combat, Generators, and Campaign categories
- **Fog Compositing** - Reveal fog shapes now cut through cover fog using `destination-out` compositing for dynamic fog of war
- **Circle Resize** - Circle fog shapes can be resized by dragging the blue edge handle (perfect for spell areas and vision ranges)
- **Help Documentation** - Updated battlemap help with fog compositing, circle resize, and practical fog of war tips

### Fixed
- **Flicker Elimination** - Removed status text element that caused layout shifts and canvas flickering during token movement
- **Mobile Navigation** - Dropdown menus automatically collapse on mobile for better responsive design
- **Persistence Measurement Removed** - Recent measure system caused flicker. Attempted fixes using SVG, and fabric.js implementation. Feature removed until permanent solution can be found

### Enhanced
- **Fog Workflow** - Three-pass rendering (cover → reveal → outlines) ensures reveal shapes always cut through cover
- **Use Cases** - Fog shapes now excellent for spell areas (Fireball, Darkness), line-of-sight windows, and persistent measurements

---

## [1.11.0] - 2025-12-22
**Journal: Rich Text Editor with Persistent Storage**

### Added
- **Rich Text Editor** - Full-featured journal powered by Quill with formatting (headers, bold, italic, lists), text/background colors, alignment, links, and local image insertion
- **Image Management** - Drag-to-resize images with 8 handles, text wrapping (float left/right), and visual resize indicators
- **File Management** - Sidebar with all saved entries, timestamp-based default names, custom naming, sort by newest first
- **Persistent Storage** - IndexedDB storage with auto-save on Ctrl+S, cross-session persistence, and toast notifications
- **User Interface** - Toolbar tooltips, active file highlighting, dark theme, responsive layout with file list and editor side-by-side

---

## [1.10.9] - 2025-12-22
**Loot Generator: Cursed Items System**

### Added
- **Cursed Items Category** - 50 new cursed items with risk/reward mechanics, 5 severity levels, visually distinguished with red borders and warning icons
- **Curse Severity Slider** - Dynamic difficulty control (1-5 scale) from minor flavor curses to serious mechanical penalties
- **Cursed Items Toggle** - Enable/disable cursed item generation, integrated with monster templates
- **Quick Bundles** - Pre-configured cursed items bundle (6 items) and magic items bundle (8 items)

### Fixed
- **Potion/Scroll Bundles** - Fixed category validation errors by changing from invalid "Minor Magic" category to proper categories

### Enhanced
- **Results Display** - Added cursed item counter to metadata pills
- **Preset System** - Cursed toggle and severity now saved/loaded with presets
- **Template Integration** - Cursed items weighted higher for lich (1.5x), demon (1.4x), undead (1.3x)

---

## [1.10.8] - 2025-12-18
**Tavern Generator: Expanded Cultural Menus**

### Enhanced
- **Cultural Tavern Menus** - Expanded all 7 cultural tavern types (Dwarven, Elven, Halfling, Orcish, Coastal, Desert, Mountain) with 4-5x more food and drink options per type
- **Menu Variety** - Each tavern type now has 16-21 food items and 17-21 drink options for unique generation results
- **Thematic Authenticity** - Culturally-appropriate food and drink names reduce repetition across multiple generations

---

## [1.10.7] - 2025-12-18
**Character Manager: Character Sheet Export System**

See [CHARACTER_MANAGER.md](docs/CHARACTER_MANAGER.md) for complete character manager feature documentation.

### Added
- **Multi-Format Export** - Print, PDF (jsPDF), PNG (html2canvas), and Word (.docx) export options
- **Complete D&D 5e Data** - All ~95 character fields exported including combat stats, abilities, skills, spells, attacks, inventory
- **Professional Formatting** - D&D-themed styling with maroon headers, clean layouts, section separators

### Technical
- New file: `js/character-sheet-export.js` with CharacterSheetExporter class
- Export methods: exportToPDF, exportToPNG, exportToWord, printSheet, generateSheetHTML

---

## [1.10.6] - 2025-12-18
**Battle Map: Performance Optimization & Persistent Measurements**

See [BATTLEMAP.md](docs/BATTLEMAP.md) for detailed battle map features.

### Added
- **Layered Canvas Architecture** - 4 separate layers (map, fog, token, UI) with dirty flag system eliminates flickering and improves performance
- **Persistent Measurement System** - Save and manipulate measurements with three shapes (Line, Cone 90°, Circle), color picker, move/resize/rename/delete functionality
- **Interactive Measurement Editing** - Drag measurements, resize with endpoint handles, right-click to rename or delete

### Changed
- Canvas rendering switched from continuous redraw to event-driven dirty flags
- All layers transform synchronously during pan/zoom operations

---

## [1.10.5] - 2025-12-18
**Tavern Generator: Full Cultural Immersion System**

See [GENERATORS.md](docs/GENERATORS.md) for generator system documentation.

### Added
- **Cultural Patron Types** - 7 patron types per culture (56 new types total) with thematic professions
- **Cultural Events** - 3-4 unique events per tavern type (28 new events)
- **Cultural Rumors** - 4 themed bartender rumors and 4 themed patron rumors per culture
- **Cultural Ambiance** - 8 atmospheric descriptors per culture for immersive generation
- **Cultural Staff Descriptors** - Complete character traits (attire, demeanor, manner, accent) per culture

### Changed
- Cultural tavern type now influences all generation aspects (menus, patrons, events, rumors, ambiance, staff)
- Patron generation heavily weighted toward cultural types for authentic atmosphere

---

## [1.10.4] - 2025-12-18
**Character Manager: Combat/DM View Toggle**

### Added
- **Combat View Toggle** - New display mode for quick combat reference with localStorage persistence
- **Compact Combat Card** - Essential stats (AC, HP, Speed, Initiative), saving throws, conditions, attacks, and spells in clean read-only format
- **Auto-Updates** - Combat card refreshes automatically when character data changes (debounced 300ms)

---

## [1.10.3] - 2025-12-17
**Character Manager: Racial Features & Help System**

### Added
- **Missing Racial Features** - Added 5 races with level-based features (Githyanki, Githzerai, Shadar-kai, Bugbear, Hobgoblin)
- **Racial Scaling Features** - Reference tables for level 1 features that scale (Dragonborn breath weapon, Goliath Stone's Endurance, Shifter temporary HP, etc.)
- **Comprehensive Help Modal** - 6 tabbed sections covering getting started, character info, stats/combat, spells, leveling up, and features with accordion subsections

---

## [1.10.2] - 2025-12-15
**Tavern Generator: Context & Metrics Update**

### Added
- **Context Influence System** - Time-of-day and tavern-type selectors with Context Influence slider to control bias strength
- **Boosted Pool Strategy** - Weight context-specific pools against base pools with optional omission at slider value 0
- **Metrics Tooling** - `simulate_tavern_metrics.py` for Monte Carlo trials measuring context share and item frequency

### Changed
- Improved seeded RNG handling for deterministic simulations
- Tightened boostedPool growth cap to prevent runaway pool sizes

---

## [1.10.1] - 2025-12-13
**Character Manager: Subclasses, Spells, and Multiclassing**

See [CHARACTER_MANAGER.md](docs/CHARACTER_MANAGER.md) for full feature documentation.

### Added
- **Complete Subclass System** - All 12 PHB classes with full subclass data in level-up-data.js
- **Spell Learning System** - Automatic spell learning UI during level-up with class-specific rules, filters, and swap support
- **Multiclassing System** - PHB-accurate multiclass calculations, prerequisite checking, spell slot preview, level allocation UI

### Changed
- Character data structure updated with multiclass fields and classes array
- Spell slot calculation detects multiclass rules and returns shared/pact slots
- Character creation wizard includes subclass selection step

### Fixed
- Character creation failure resolved with reliable character object building
- Spell slot controls now have proper event handlers
- Subclass integration edge cases resolved

---

## [1.10.0] - 2025-12-12
**Character Manager: Level-Up System**

### Added
- **Complete Level-Up Wizard** - Step-by-step wizard for leveling characters 1-20 with all 12 PHB classes
- **HP Management** - Roll or take average with automatic CON modifier calculation
- **Ability Score Improvements** - ASI options at class-appropriate levels with +2 total enforcement
- **Feat System** - 40+ official feats with prerequisite checking and automatic ability increases
- **Spell Slot Progression** - Automatic updates for all caster classes with Pact Magic tracking
- **Class Features Display** - New features shown at each level with descriptions

### Technical
- New files: `data/srd/level-up-data.js`, `js/level-up-system.js`
- Documentation: `LEVEL_UP_SYSTEM.md`, `LEVEL_UP_TESTING.md`

---

## [1.9.3.1] - 2025-12-12
**Battle Map: Canvas Flicker Revert**

### Fixed
- Reverted rendering behavior to pre-1.9.2 implementation to fix black canvas flicker during token dragging

---

## [1.9.3] - 2025-12-12
**Encounter Builder: DM Reference Export System**

### Added
- **Stat Block Text Export** - Generates comprehensive DM reference file with all enemy stat blocks from D&D 5e API
- **Export Prompt** - Optional download on "Send to Initiative Tracker" with timestamp-based filenames
- **Complete Details** - All actions, reactions, special abilities, legendary actions with attack bonuses and damage dice

---

## [1.9.2] - 2025-12-12
**Quality-of-Life Enhancements**

### Added
- **NPC Combat Stats** - 5-tier difficulty system (CR 0-15) with 17 specialties, auto-calculated HP/AC/abilities, copy functionality
- **Tavern Patron System** - Random 3-5 patrons with 27 types, 22 visual quirks, 27 activity hooks
- **Loot Quick Bundles** - 6 one-click presets (Pocket Loot, Coin Pouch, 5 Gems, Potion Bundle, Scroll Bundle, Boss Hoard)
- **Battle Map Token Stats** - AC/Initiative fields with "Add to Initiative" button that auto-populates Initiative Tracker via localStorage
- **Name Generator Favorites** - Persistence already implemented (no changes needed)

---

## [1.9.1] - 2025-12-12
**Tavern Events & Rumors**

### Added
- **Events System** - 1-2 random events per generation from 65+ unique tavern events
- **Bartender Rumors** - 2-3 rumors from trusted keeper perspective (63+ unique rumors)
- **Patron Rumors** - 2-4 overheard rumors with varying reliability (62+ unique rumors)
- **Unsaved Changes Indicator** - Visual badge with pulsing animation, comprehensive change detection, browser navigation guard

### Changed
- README version reference replaced with dynamic link to CHANGELOG.md

---

## [1.9.0] - 2025-12-11
**Shop-to-Character Integration & Battle Map Enhancements**

### Added
- **Shop to Character Inventory** - "Add to Character" button on shop items with modal interface, automatic data transfer, IndexedDB/localStorage compatibility
- **Battle Map Multi-Shape Measurements** - Line, Cone (90°), Circle shapes with semi-transparent fills, shape-specific labels
- **Aura Radius Auto-Adjustment** - Auras automatically add 0.5 cells to account for token's own space
- **Right-Click Exit** - Exit measurement mode with right-click anywhere on canvas
- **Shop UI Overhaul** - Modern card design, enhanced headers, improved tables, responsive design enhancements

---

## [1.8.9] - 2025-12-10
**Character Token Generation for Battle Map**

### Added
- **Token Generation System** - "Send to Battle Map" button generates circular tokens with portraits or initials
- **Interactive Preview Modal** - Zoom slider (0.5x-3x), drag-to-pan, reset button, real-time preview
- **Battle Map Integration** - Auto-import at center of view, preserves existing tokens, non-disruptive append mode
- **CORS Protection** - Upfront detection of URL-based portraits with clear error messages

---

## [1.8.8] - 2025-12-10
**Generator Integration & Loot Expansion**

See [GENERATORS.md](docs/GENERATORS.md) for complete generator documentation.

### Added
- **Name Generator Expansion** - 16 new races (30+ total) with culturally appropriate syllable patterns, organized dropdown with optgroups
- **NPC to Name Generator Integration** - Interactive name picker modal with 12 options, race auto-detection, regenerate button
- **Tavern to NPC Integration** - "Generate Full NPC Details" button expands staff into complete 8-field NPCs
- **Shop Negotiate Mechanic** - Haggling system with Persuasion DC based on rarity, price outcomes table
- **Initiative Bulk HP Adjust** - Mass healing/damage system with filter options (PCs/Enemies/All)
- **Loot Category Expansion** - Trade Goods (6→14), Gems & Art (5→13), Minor Magic Items (8→47)

---

## [1.8.7] - 2025-12-09
**Character Creation Wizard: Comprehensive Expansion**

### Added
- **Expanded Race Selection** - Data set grew from 9→33+ races spanning PHB, Elemental, and other books; the SRD build now shows only the SRD subset while private packs can re-enable the rest
- **Subrace Support** - Dynamic subrace dropdown for Elf, Dwarf, Halfling, Gnome, Dragonborn, Tiefling, Aasimar, Shifter; non-SRD lines stay hidden in the default build until a private pack authorizes them
- **Class Expansion** - Added Artificer (13 classes total) organized into Martial/Full Spellcasters/Half-Casters; SRD builds gate Artificer until a private pack provides the data
- **Background Selection** - 13 official backgrounds with skill proficiencies
- **Interactive Skill Selection** - Dynamic picker based on class with proper selection enforcement
- **Auto HP/AC Calculation** - Class-appropriate armor options with accurate AC calculations including Unarmored Defense
- **Racial Ability Bonuses** - All 33+ races with correct modifiers and subrace bonuses
- **Auto Saving Throws** - Class-based proficiencies automatically set

---

## [1.8.6] - 2025-12-09
**Character Manager: Mobile Optimization**

### Added
- **Mobile Toast Notifications** - Roll results as toasts on mobile (<768px) with color-coding (green/red/gray)
- **Collapsible Card Sections** - All major sections collapsible with animated chevron icons, mobile hint text
- **Mobile-Specific Enhancements** - Smooth transitions, scroll offset for fixed navbar, intelligent defaults

### Changed
- Resources & Rests buttons moved from header to body for proper collapse functionality

---

## [1.8.5] - 2025-12-09
**Character Manager: Structured Inventory System**

### Added
- **Structured Inventory Management** - Full table system tracking name, quantity, weight, equipped status, attunement
- **Automatic Encumbrance** - Real-time weight tracking with D&D 5e rules (STR × 15), color-coded status indicators
- **NPC Secrets System** - 42 unique secrets automatically generated per NPC
- **NPC Height Field** - 12 height variations integrated into descriptions
- **Shopkeeper NPCs** - Auto-generated names and personalities (Fitting 70%, Ironic 20%, Wrong Field 10%)
- **Limited Stock Quantities** - Stock varies by rarity and settlement size

---

## [1.8.4] - 2025-12-08
**Loot Generator: Complete Feature Overhaul**

See [GENERATORS.md](docs/GENERATORS.md) for complete loot generator documentation.

### Added
- **Hoard vs Individual Loot** - Toggle between large treasure piles and pocket loot (10% scaling)
- **Mundane Items Category** - 20 essential adventuring items (rope, torches, rations, tools)
- **Monster-Specific Templates** - 9 monster types (Dragon, Lich, Vampire, Beholder, Giant, Demon/Devil, Fey Noble, Aberration, Undead) with category weights and flavor text
- **Custom Loot Table Import** - Import custom JSON loot tables with dropdown selector
- **Save/Load Preset System** - Save settings with custom names, localStorage persistence

---

## [1.8.3] - 2025-12-08
**Battle Map Enhancement: Persistent Measurement Tools & Token Features**

### Added
- **Token Enhancement Features** - Labels, HP tracking, status conditions, aura effects, vision cones, compact context menu
- **Full Persistence** - All token features save/load with map

### Changed
- Context menu uses fixed positioning with overflow detection
- Token rendering optimized with three-pass system (auras → tokens → overlays)

---

## [1.8.1] - 2025-12-05
**Complete D&D 5e Spell Database Expansion**

See [SPELLS.md](docs/SPELLS.md) for complete spell database details.

### Added
- **Comprehensive Spell Expansion** - Historical release added 120+ missing spells from PHB, Xanathar's, and Tasha's (312→432 spells); the SRD build now exposes only SRD-legal spells while private packs can re-enable the rest
- **Complete Class Coverage** - All Paladin Smites (6/6), Tasha's Summons (10/10), and Xanathar's Cantrips (17) live in the data set even though the public bundle filters to SRD IDs
- **Modern D&D Content** - Post-PHB spells remain available to players who load their own packs

### Changed
- Database completeness improved from ~70% to ~95% for PHB/Xanathar's/Tasha's content; SRD gating now dictates which entries appear in the default UI

### Database Statistics
- **By Source**: PHB 100%, Xanathar's ~90%, Tasha's ~85% (stats describe the underlying data; SRD builds surface only SRD spells)
- **By Level**: 41 Cantrips, 60+ Level 1, 65+ Level 2, 57+ Level 3, 42+ Level 4, 45+ Level 5, 38+ Level 6, 25+ Level 7, 19+ Level 8, 16+ Level 9
- **By Class**: Wizard 240+, Sorcerer 145+, Bard 120+, Cleric 118+, Druid 115+, Warlock 84+, Paladin 49+, Ranger 50+, Artificer 42+

---

## [1.8.0] - 2025-12-05
**Battle Map Fog Shapes Enhancement**

### Added
- **Interactive Resize Handles** - Rectangles/squares have 8 drag handles (4 corners + 4 edges) with minimum size constraints
- **Improved Fog Rendering** - Shapes render on top of tokens with filled display in world-space
- **Manual Save System** - "Save Session" button with Ctrl+S shortcut replaces auto-save to prevent performance issues

### Fixed
- Fog shapes visibility issue resolved by rendering directly on main canvas in world-space
- Performance during grid adjustments improved by removing excessive save() calls

---

## [1.7.1] - 2025-12-04
**Character Wizard Memory Leak Fix**

### Fixed
- Event listeners no longer accumulate on repeated wizard navigation by storing references and removing old listeners

---

## [1.7.0] - 2025-12-04
**IndexedDB Storage Implementation**

### Added
- **IndexedDB Storage System** - Replaced localStorage with IndexedDB (50MB-1GB+ capacity vs 5-10MB limit)
- **Automatic Migration** - From localStorage to IndexedDB on first load with dual storage redundancy
- **Import Fallback Logic** - Smart error handling when quota exceeded with option to import without portraits
- **Battle Map IndexedDB** - Sessions use IndexedDB with backward compatibility

### Fixed
- Storage quota exceeded errors resolved with IndexedDB capacity
- Large portraits and fog-of-war data no longer risk quota errors

---

## [1.6.3] - 2025-12-04
**Initiative Roller Addition**

### Added
- Initiative Roll Button next to Initiative Modifier in Combat Snapshot (rolls 1d20 + modifier)

---

## [1.6.2] - 2025-12-04
**Character Save Bug Fixes**

### Fixed
- Portrait data now properly saves when clicking "Save Character" button
- Wizard integration fixed with correct function name `recalcDerivedFromForm()`
- Save Throws pill spacing fixed for column visibility

---

## [1.6.1] - 2025-12-04
**Advantage/Disadvantage Button Improvements**

### Added
- **Explicit A/D Buttons** - Three-button layout for skill rolls and saving throws (Green/White/Red for Advantage/Normal/Disadvantage)
- **Mobile Optimization** - Touch-friendly sizing, responsive font sizes, compact button groups

---

## [1.6.0] - 2025-12-04
**Enhanced Attack & Damage Roll System**

### Added
- **Separate Damage Controls** - Independent buttons for to-hit and damage (no auto-roll)
- **Damage Type Labels** - Separate fields for primary and secondary damage types
- **Advanced Damage Options** - Critical hit button doubles dice, half damage button for resistance
- **Attack Roll Enhancements** - Three-button system with visual feedback (Green/White/Red)

### Changed
- Attack rolls no longer auto-roll damage, must be triggered separately
- Roll history displays damage type labels

---

## [1.5.7] - 2025-12-03
**Character Creation Wizard & Mobile Optimization**

### Added
- **Character Creation Wizard** - 7-step guided walkthrough with 4d6-drop-lowest roller, race/class selection, skill guidance
- **Mobile-Responsive Design** - Comprehensive mobile CSS for phones/tablets/desktop with collapsible roll history, horizontal scrolling tabs, touch-optimized buttons

---

## [1.5.6] - 2025-12-03
**Player-Facing Features & Interactive Character Sheets**

### Added
- **Comprehensive Dice Roller** - Full dice notation parsing with advantage/disadvantage, critical hit/fumble detection, roll history panel
- **Interactive Roll Buttons** - Skill rolls, save rolls, attack rolls, death save rolls with automatic tracking
- **Combat Features** - HP adjustment buttons, inspiration checkbox, concentration tracker, death save automation
- **Skill System Enhancements** - Expertise support with auto-enable proficiency

---

## [1.5.5] - 2025-12-03
**Character Sheet Refinements & Spell/Attack Systems**

### Added
- Full spell slot tracking (1-9 plus pact slots) with long rest reset
- Attack list management with modal editor for various attack types
- Short/Long Rest helpers restoring HP, resources, spell slots
- Exhaustion tracker with rules text for each level
- Condition toggle buttons with synced text field

### Changed
- Character spell lists persist normalized spell objects instead of plain strings
- Spell search upgraded to global library with top 25 results
- "Send to Initiative Tracker" uses mode: "append" to preserve existing list

---

## [1.5.4] - 2025-11-29
**Character Manager + Full Integration**

### Added
- Character Manager (characters.html) with full character sheet system
- Portrait system with upload, URL input, zoom/pan framing
- Spell list support with filtering and custom builder
- Send to Initiative Tracker with one-click export
- DM-specific fields, tabbed interface, passive scores
- Multi-character management with import/export

---

## [1.5.0] - 2025-11-25
**Stability & Version Tracking**

### Added
- Unique character ID generation
- Console build stamps for version tracking
- MIT License and repository metadata
- Load guards for improved stability

### Changed
- Refactored initiative.js with extracted rules/spells
- Improved active-turn behavior persistence

### Fixed
- Player View security with properly hidden AC column
- Cross-page sync issues for Player View toggle

---

## [1.4.0] - 2025-11-03 to 2025-11-21
**Battle Map & Encounter Builder**

### Added
- **Battle Map MVP** - Token placement, fog-of-war, scale controls, LocalStorage saving, pinch-zoom
- **Encounter Builder** - Quick assembly with export to Initiative Tracker
- Ko-fi footer link
- Editable character names with smart duplicate numbering

---

## [1.3.0] - 2025-10-22 to 2025-10-30
**Spells & Rules Integration**

### Added
- Spells and Rules reference integrated into Initiative Tracker
- Saved Characters modal
- Character type color-coding
- site.js for centralized page logic

---

## [1.2.0] - 2025-10-10 to 2025-10-16
**Death Saves & Temp HP**

### Added
- Death Saves tracking system
- Temp HP Undo support
- Dice roller upgrades
- Help menu refinements

### Changed
- Improved Concentration checks timing

---

## [1.1.0] - 2025-09-03 to 2025-10-09
**Generators Expansion**

### Added
- Generator tools across multiple pages
- Loot bundles and preset controls
- Improved name generator

### Changed
- Enhanced initiative tracker with editable fields
- Mobile-friendly improvements

---

## [1.0.0] - 2025-08-27 to 2025-09-02
**Initial Release**

### Added
- Name Generator (name.html)
- Loot Generator (loot.html)
- Shop Generator (shop.html)
- Initial global layout and navbar
- Initiative tracker integration foundation
- Netlify auto-deploy pipeline

---

## [0.9.0] - 2025-02 to 2025-10
**Legacy Project (Pre-Toolbox)**

Note: This represents the original Initiative Tracker + Wiki project that served as the foundation for The DM's Toolbox 1.0 rewrite.

### Added
- Early Initiative Tracker prototype
- Session Notes with save/load
- Import/export features
- Saved characters and mobile-friendly management
- Concentration logic and dice rolls

### Fixed
- Delete character bugs
- Hamburger menu issues
- Turn progression bugs
- Navbar unification

---

## Legend

- **Added** for new features
- **Changed** for changes in existing functionality
- **Deprecated** for soon-to-be removed features
- **Removed** for now removed features
- **Fixed** for any bug fixes
- **Security** for vulnerability fixes

