# DM's Toolbox — Live Share Planning Document

## Status

**Proposed feature:** Live Share  
**Initial target:** Battle Map  
**Future target:** Initiative Tracker  
**Architecture direction:** WebRTC host-and-spoke with a small, game-agnostic signaling relay  
**Authority:** The DM's browser owns all session, seat, admission and game state  
**Synchronization (V1):** Throttled whole-state player-safe snapshots of each surface's published state; the Battle Map publishes only on an explicit Save (§14)  
**Product philosophy:** Temporary shared tactical state without moving persistent campaign data into centralized cloud storage.
**Progress:** Milestones 0–4 are complete and validated in production:
- Milestone 0, networking proof of concept: 2.3.22–2.3.23, validated 2026-09-28, direct and TURN.
- Milestone 1, share-state seam: 2.3.24.
- Milestone 2, remote structured rendering: 2.3.25, validated in production.
- Milestone 3, player-visible background and asset transfer: 2.3.26, validated in production on 2026-09-30 together with 2.3.27 (§24). The production check covered the real player-visible background with fog baked into the transferred raster, custom token art, default tokens staying marker-only, staged publication, Visible to Players, and fog/background replacement, over direct WebRTC. TURN had already been validated in Milestones 0 and 2. Milestone 3's asset and fog design was revised on 2026-09-29 (see below).
- Milestone 4, player presentation completeness and performance profiling: 2.3.29–2.3.31, validated in production on 2026-10-01 (§24).
  - The real-device check used a desktop host and player, and a phone on 5G.
  - Whole-background transfer was kept, and no part C optimization pass is required.

**2.3.27 (Battle Map staged publishing, validated in production 2026-09-30):**
- Live Share publishes only the Battle Map's last explicit save, never the working state.
- Drafts are stored separately and stay private.
- Tokens can be hidden from players (Visible to Players): a hidden token is omitted entirely.
- After a reload, the saved record is published, not the restored draft.
- The published map's assets stay available until the next save is published.

This is the Battle Map's policy, because it has an explicit save workflow. It is not a property of the generic Live Share modules. A follow-up fix (commit bd1ba05, released with 2.3.28) stops the player asking again for a background the host has just superseded, before the update naming its replacement arrives.

**2.3.28 (Battle Map interaction stabilization, 2026-09-30):** supporting Battle Map fixes, not a Live Share milestone.
- Turning Measure off through its button no longer leaves a stray persistent measurement.
- A right-click no longer starts a token drag, which used to snap an off-grid token and mark the map unsaved.

No Live Share behavior changed.

**2.3.29 (Live Share presentation overlays, 2026-10-01): Milestone 4 part A, presentation completeness, is done (§24).**
- Players see the saved aura and vision cone of every token they can see, drawn as structured overlays under the tokens.
- The snapshot is version 3: each token carries `aura` and `visionCone`, as `null` or small validated primitives (§13.1, §13.4).
- Hidden tokens send none of it. Overlay, rotation and grid saves never recompose or resend the background.
- ~~Not yet validated on real devices (Milestone 4's exit requires that).~~ Validated in production on 2026-10-01 together with 2.3.30 (Milestone 4 real-device check, §24).

**2.3.30 (Live Share player view polish, 2026-10-01): more of Milestone 4 part A, found in the manual player check after 2.3.29 (§24).**
- Built-in token images reach players by a stable preset id (`presetId`, snapshot version 4). The player resolves the id against its own built-in list, and no URL or path is ever sent (§13.1, §15.3).
- Players can pan and zoom locally. That view is never published, and saves don't reset it (§11).
- The grid already followed the DM's saved grid style; browser tests now cover it. The player draws it over the fog baked into the background, while the DM draws it under the fog. That difference stays, because drawing the grid under the fog would mean baking it into the background.

**Backlog from the 2.3.30 review (player view; not yet fixed):**
- Zoomed out to 0.5x on a large map, the player's backdrop and grid cover area can exceed `MAX_GRID_LINES`, so the minor grid lines drop. The grid is also rebuilt on every view frame. Base the cover area on the visible screen area and skip unchanged rebuilds.
- "A different map resets the view" compares map size and map transform only. Two different maps of the same size keep the player's pan and zoom. Fix with a map identity or epoch in the snapshot the next time the projection changes.
- A player on an older cached build (any snapshot version mismatch) sees an empty map with no message. Show "the host is on a different version — reload". This was already on the 2.3.29 list.

**Milestone 4 part B, profiling (2.3.31, 2026-10-01, measured on 2.3.30; no product behavior change):** measured on the real pages over loopback WebRTC (direct and TURN). Full report: [live-share-m4-profiling.md](live-share-m4-profiling.md).
- Live Share's pipeline fits the whole-background design:
  - composition 23–139 ms on the main thread;
  - WebP encoding and hashing asynchronous;
  - typical backgrounds 40 KiB–1.2 MiB, the largest 3.6 MiB;
  - structured saves about 0.6–40 KB.
- In the synthetic runs, the Battle Map's own save persistence (a synchronous `toDataURL` of the fog canvas) took 0.23–1.9 s depending on map size, and publication waits for it. Profiling identified some cost inside the Battle Map's own Save path, but real-device production testing did not reveal a meaningful user-visible delay. No optimization is justified without an observable UX problem.
- ~~Pending the real-device check: keep whole-background transfer. A small part C pass on the fog persistence is proposed, not implemented.~~ Decided after the real-device check: whole-background transfer stays, and there is no part C pass.

**Milestone 4 complete (2026-10-01).** Real-device validation in production:
- Setup: a desktop host and player, and a phone player on 5G.
- Confirmed:
  - Live Share updates appear promptly in real use;
  - aura and vision cone presentation work;
  - built-in and custom token images behave correctly;
  - player pan/zoom works;
  - fog/background publication works;
  - Save-gated publication behaves correctly;
  - no stale or stuck background was seen;
  - no meaningful user-visible Save or sync delay was seen.
- Profiling found no bottleneck in the Live Share pipeline, and justified none of these:
  - tiled backgrounds;
  - dirty-region transfer;
  - deltas;
  - more data channels;
  - persistent asset caching;
  - patch/event synchronization.
- The whole-background architecture stays. No Milestone 4 part C optimization pass is required.
- The measurements stay recorded in [live-share-m4-profiling.md](live-share-m4-profiling.md).

**Session ownership decided before Milestone 5 (2026-10-02, documentation only):** full decision in [live-share-session-host-architecture.md](live-share-session-host-architecture.md).
- **The constraint:** WebRTC connections belong to the page that created them. A probe in Chromium and Firefox confirmed that they cannot be passed to another tab or a worker.
- **What M0–M4 did:** the Battle Map page owned the room and every player connection (`js/battlemap-live-share.js`).
- **From Milestone 5:** a dedicated, visible **Live Share session host page** owns the room, the connections, seats, admission and the session's lifetime. The Battle Map, and later the Initiative Tracker, are **surface publishers** that send it their player-safe publications over same-origin messaging.
- **One room, one join and one connection per player** carry every shared surface (§4, §5).

**Milestone 5A.1, the hidden session-host spike (2026-10-02, test-only, no product change):** details in [live-share-session-host-architecture.md](live-share-session-host-architecture.md) §9.
- **Setup:**
  - a real hidden owner tab with the production `HostSession`, `PeerLink`, `SnapshotSender` and `AssetSender`;
  - fed by a visible publisher over BroadcastChannel;
  - serving the real player page.
- **Results in desktop Chrome 154 and Firefox 157:**
  - it stayed connected and correct for more than 10 minutes hidden behind another tab, then for 1 minute minimized;
  - events (BroadcastChannel, relay, data channel, `bufferedamountlow`) stayed prompt;
  - 16 MiB backgrounds moved as fast as when visible;
  - player → host messages arrived in about 0 ms.
- **What slowed:** only timers, to about 1 s. Structured publications took about 3 ms (Chrome) or about 0.5 s (Firefox), and coalesced follow-ups about 1 s.
- **Outcome B:** the architecture stays. 5A.3 sends a committed publication directly from the BroadcastChannel event, with timers only for coalescing.
- **Safari:** manual check on a Mac still required (the procedure is in the ADR).

**Milestone 5A.2, the session host page (implemented 2026-10-02; not yet a product flow):**
- **The page:** `live-share.html` (`/live-share`, module `js/live-share-host.js`). It owns the room, the signaling socket, every player's peer connection, the senders and the session's lifetime, reusing the generic modules unchanged.
- **One per browser profile:** an exclusive Web Lock (`js/modules/live-share/session-host-lock.js`). A second tab says Live Share is already running and starts nothing; it takes over if the owner closes. Without Web Locks the page cannot host.
- **Outcome B's scheduling change:** `SnapshotSender.sendNow()` sends a published change from the event when the throttle allows, rather than waiting for a timer a hidden tab may delay. Nothing calls it in production until 5A.3.
- **No surface publishes to it yet** (5A.3). Players connect with the existing player page and wire format but see no map.
- **Unchanged:** the Battle Map prototype host (`battlemap.html?liveshare=1`) keeps its own room until 5A.4. Closing or reloading the session page ends its room (recovery is Milestone 7). *(Superseded in 7C.2: a reload of the session page is recoverable within the relay's grace; only End ends the session at once.)*

**Milestone 5A.3, the surface ↔ session host boundary (implemented 2026-10-03, released in 2.3.33; exercised only by a test publisher):** details in [live-share-session-host-architecture.md](live-share-session-host-architecture.md) §6.1.
- **The boundary:**
  - BroadcastChannel protocol `v: 1`: a control channel `dmtoolbox.live-share.control`, plus one data channel per surface type for asset bytes;
  - every message validated, field by field;
  - registration, a 5 s heartbeat with 150 s "not responding" (status only), and a version check;
  - one active publisher per surface type: the latest registration, or a claim.
- **The host publication store:**
  - offer → only missing assets requested → each verified (metadata, length, signature, SHA-256) → atomic commit;
  - structured state and assets commit together; pending state is never served;
  - committed assets are kept until the replacement commits;
  - cleared at session end.
- **Host-assigned revisions:** per surface and by value. A reloaded tab offering the same map is not a new revision. The background revision moves only with the background.
- **Serving players:** the session host page serves the committed Battle Map publication through the existing senders, sending each commit from its event (`sendNow()`). The player wire format is unchanged.
- **Not yet:** the real Battle Map does not publish through it (5A.4).
- **The Chrome transfer stall** from 5A.1 reproduces on this path. It is a transport stall below the senders, with no correctness impact: follow-up in ADR §9.

**Milestone 5A.4, the Battle Map as a surface publisher (implemented 2026-10-03, released in 2.3.34; Milestone 5A complete):** details in [live-share-session-host-architecture.md](live-share-session-host-architecture.md) §6.2.
- **Ownership:** the Battle Map no longer owns a room, a connection or a sender. `js/battlemap-live-share.js` is its publisher to the session page, over the 5A.3 boundary.
- **Save-gated, as before:** only a successful Save publishes (Save button, Ctrl+S, Save Session). Unsaved edits, a failed save and the working draft never reach players.
- **A map saved before a session starts** is shared when it starts, without saving again.
- **Assets follow the session, not a URL flag:** without a running session the Battle Map composes, encodes and hashes nothing.
- **Closing or reloading the Battle Map** leaves the room, the players and the published map intact. Reopening it offers the same saved map: no new revision, no asset copied again.
- **Duplicate tabs:** two Battle Map tabs follow the 5A.3 role rule, and an inactive tab's save doesn't reach players. "Publish from this tab" claims the role and shares that tab's saved map.
- **Unchanged:** the player wire format (v0) and the relay (one player).
- **Large transfers:** the transfer delay seen in 5A.1 / 5A.3 also shows on the real path (a token save during an 11.7 MB transfer reached the player after 3.7–5.6 s), with no data loss. It was deferred to Milestone 8, which located it (session-host ADR §6.15): the delay is entirely in the WebRTC transport on the same-machine (loopback) direct path, where Chrome's sends are refused by the operating system and SCTP waits for retransmissions; the app adds nothing, and on every TURN path measured the same save arrived 4–250 ms after it was sent.

**Milestone 5B.1, the admission model and player protocol-v1 foundation (implemented 2026-10-03, released in 2.3.35; in the product path since 5B.2, 2.3.36):** details in [live-share-session-host-architecture.md](live-share-session-host-architecture.md) §6.3.
- **The admission model:** the host-authoritative room model, in the session page's memory only.
  - seats with stable ids and derived states;
  - the password (exact, 1–128 characters) and the room lock;
  - 256-bit random seat-session credentials, scoped to one seat and one session. In Milestone 5 a credential reclaims only a disconnected seat (a still-connected one answers `seat-unavailable`), and every successful reclaim rotates it. Taking over a live seat is left to Milestone 7's reconnect design *(done in 7A.1: a valid current credential replaces a connected transport)*;
  - per-peer and room-wide admission throttling;
  - one synchronous admission decision;
  - a sanitized admission state.
- **Player protocol v1:** a strict codec with fixed reason codes and `surface-snapshot { surface, revision, payload }`. A small validator registry (Battle Map only) reuses the players' Battle Map validator.
- **A deny-by-default send policy:** an unadmitted peer may be sent only admission state, its join result and session-ended.
- **As released in 2.3.35 the product was unchanged** (v0, one player, no admission step). 5B.2 wired it in (2.3.36).

**Milestone 5B.2, admission enforced on real peers and multi-player rooms (released in 2.3.36, 2026-10-16):** details in [live-share-session-host-architecture.md](live-share-session-host-architecture.md) §6.4.
- **One admission model per session**, owned by the session page (`session-players.js`), in memory only.
- **A connection is not a player:** a new link is unadmitted and receives only the sanitized admission state.
  - The map, its assets and asset ids reach a player only after it joins a seat.
  - Enforced twice: the senders only know admitted peers, and every send passes the admission gate.
- **Players speak protocol v1:** join / rejoin / leave, `surface-snapshot`, and asset requests only once admitted. v0 is refused by the host.
- **Real seat behavior:** the same-seat race has one winner. A wrong password or a lock claims nothing. Leave releases the seat; a dropped connection keeps it claimed-disconnected. Kick, reset and disable remove only that player.
- **Rooms of 8 players** on the relay, with the host's signaling allowance scaled; per-player sender state, so one slow or hostile player affects no other.
- **Functional seat, password and lock controls** on the session page, and minimal join controls on the player page. The product join and room-management UX is 5B.3.
- **No reconnect, credential storage, grace timer or pings** (Milestones 7 and 6).

**Milestone 5B.3, the player join flow (released in 2.3.37, 2026-10-16):** details in [live-share-session-host-architecture.md](live-share-session-host-architecture.md) §6.5.
- **The product join screen** (§11): a labelled seat list (taken seats shown, disabled), the password field only when the host requires one, and an explicit **Join Room**.
  - Choosing a seat reserves nothing; one request per Join Room.
  - The form keeps focus, the typed password and the chosen seat through live room changes.
  - A seat taken meanwhile is cleared, with an explanation.
- **Clear progress and outcomes:** connecting, waiting for the room, joining, loading the map (or "the DM isn't sharing a map yet", from the host's new `session-state`), then the map.
  - Refusals stay on the form, with fixed copy per reason.
  - Removal and ending messages are reason-specific; a lost connection is "Connection to the host was lost."
  - A host speaking another protocol version gets a "different version" message.
- **No seats yet:** the player waits, connected, until the DM adds one (no default seats).
- **Leave vs reload:** Leave Session releases the seat. Closing or reloading the page doesn't: the seat stays reserved and the player is told to ask the DM to reset it. No reconnect yet (Milestone 7). *(Superseded in 7A.2: a reload or lost connection reclaims the seat automatically.)*
- **Diagnostics demoted** to a collapsed troubleshooting section; raw connection errors are no longer the main text.
- **Host controls unchanged** (5C polishes them).
- **Milestone 5B is complete** (5B.1-5B.3).

**Milestone 5C, product UX on the DM's side (implemented 2026-10-16; not yet released):** details in [live-share-session-host-architecture.md](live-share-session-host-architecture.md) §6.6.
- **The Live Share page** (`live-share.html`) is now a session-management page in plain words:
  - **Session:** Not running / Starting… / Live / Session ended / Could not start / Connection problem, with Start Session and End Session;
  - **Join link:** hidden by default, Copy Join Link (with a fallback that selects the link when the clipboard is refused), Show / Hide Join Link;
  - **Players:** seat cards with each seat's state and only the actions that apply; counts of joined players, players waiting to join and disconnected seats;
  - **Room access:** the password and the room lock, as separate controls;
  - **Sharing:** what players see from the Battle Map, which Battle Map tabs are open, and Open Battle Map;
  - **Troubleshooting details:** the diagnostics, collapsed.
- **Default seats: none.** A session starts empty, but setup can't be missed: "No seats yet" shows next to the join link and in the seat list, and Add Seat suggests "Player 1", "Player 2"… so one click adds a seat. Reasons:
  - the best seat name is the character's;
  - the admission model has no "delete seat", so pre-made seats could only be disabled;
  - an empty room keeps the 5B.3 player's "no seats yet" waiting state meaningful.
- **Seat states for the DM:** Available, Joined, Disconnected — seat reserved (with "Reset this seat if the player needs to join again"; Reset Seat is highlighted), Disabled.
  - The seat buttons keep one order and position whatever the state, so a live update never puts another action under the DM's pointer.
  - Rename edits in place (Enter saves, Escape cancels; 1–40 characters, as the model rules).
  - Kick, and Reset or Disable of a joined seat, ask first in one confirmation dialog. Kick says it isn't a ban. If the seat changed hands while the dialog was open, confirming does nothing and says so.
  - Resetting or disabling a disconnected seat says what happens to the reservation.
- **Password:** Off / Required; Set, Change and Remove Password. Typed hidden (Show password while editing), saved exactly as typed (1–128 characters, never trimmed or cut short), cleared from the page once saved, and never in the diagnostics.
- **Lock:** Lock Room / Unlock Room, with "New players cannot join. Players already in the session stay connected."
- **End Session asks first**, then shows "Session ended" at once; the graceful teardown is unchanged.
- **Leaving the page warns** (the browser's own `beforeunload` dialog), only while a session is live in the tab that owns it. Not before Start, not after End, not in a second Live Share tab, and never from the Battle Map.
- **A second Live Share tab** shows only "Live Share is already open in another tab of this browser. Switch to that tab…". Browsers can't reliably focus an unrelated tab, so it gives directions rather than a Focus button.
- **The Battle Map panel** stays small: whether Live Share runs, how many players joined, whether this tab shares, whether players have the last save, and a note when there are unsaved edits ("they stay private until you save"). It has no room controls. **Open Live Share** focuses the Live Share tab when it can reach it. When it can't (tabs opened separately) and the session host's Web Lock says one is open, it opens no second tab and says where Live Share is.
- **Unchanged:** admission, protocol v1, the relay, the player page and its URL (decided: the public page names come with the site navigation entry in Milestone 9, §30).
- **Milestone 5 is complete** (5A, 5B, 5C): its exit holds. The Safari hidden-tab check is still pending (ADR §9). Live Share was not linked from the site until 2.4.0, when the Battle Map gained a **Live Share** button (pulled forward from Milestone 9; see the Milestone 8 outcome).

**Milestone 6, player map pings (implemented 2026-12-02; not yet released):** details in [live-share-session-host-architecture.md](live-share-session-host-architecture.md) §6.7.
- **A click or tap on the map** (a press that doesn't pan or pinch: the 5 px tap seam) asks the host to ping that point. Players stay otherwise read-only.
- **Protocol v1:** `map-ping { surface: 'battle-map', x, y }` from a player; the host sends `map-ping { surface, id, x, y, seat: { id, name } }`, with its own event id and the seat the model says the sender holds. The player supplies only the point.
- **The point is in Battle Map world coordinates,** never screen pixels, so it is the same map spot for every player whatever their pan, zoom or window size. Finite, within the snapshot's coordinate bound (1e7), and on the shared map (the committed snapshot's fitted rectangle), checked by the host.
- **The host decides:** only an admitted player (the same gate as everything else), only with a map shared, and at most 4 pings per player per 4 s (a second limit on top of the 100 messages / 10 s inbound one). Refusals get no answer and close nothing.
- **Every admitted player sees it, the sender too;** waiting players never do (a ping point is map information). **The DM's Battle Map doesn't** (decided: §17). *Changed in 2.4.1: accepted pings also show on the DM's active Battle Map (ADR §6.16).*
- **No local echo:** the player draws only the host's accepted event.
- **A marker for 3 s** (a ring and a dot, with the seat name), on the map's own coordinates so it stays put through pan, zoom and resizes, never catching a press. Several at once, at most 16. Cleared at once when the session ends, the player is removed or leaves, or the connection is lost.
- **An event, not state:** no publication, revision, save, draft or background work; nothing kept, so late joiners and reloads get no old ping.
- **Room lock and password** affect new joins only; joined players keep pinging.
- **Milestone 6 is complete.**

**Next:** Milestone 7, reconnect / recovery (§24).

**Backlog (Battle Map, found during the 2.3.27 and 2.3.28 reviews; not yet fixed):**
- Pre-existing: a touch long-press (and Ctrl+click on a Mac, which is a primary-button press) starts a token drag before its menu opens, so on release an off-grid token snaps and the map is marked unsaved (the 2.3.28 right-click fix does not cover a primary-button press).
- Pre-existing: pressing Alt during a left-drag of a token leaves the drag active after release; the next pointerup anywhere (e.g. a tab click) snaps the token and marks the map unsaved.
- Pre-existing: the middle mouse button pans only outside Measure / Brush / calibration modes; in those modes a middle-drag measures, paints fog or picks a grid point.
- Docs: docs/BATTLEMAP.md describes a right-click menu on persistent measurements (Rename / Delete) that the code does not have.
- Pre-existing: Reset clears only the localStorage copy of the map (not IndexedDB or the draft) and does not mark the map unsaved.
- Cleanup: `check()`/debounce in battle-map-share-assets.js and `schedule()` in battle-map-share-state.js have no production caller since 2.3.27 (documented as such); delete them with their unit tests.
- Cleanup: the Save button's tooltip wording is written both by battlemap.html and js/battlemap-live-share.js; make the page the only writer.
- Pre-existing: if IndexedDB never answers (e.g. blocked by another tab), loading never finishes and saves wait on "Saving…" with no message; add a timeout with a localStorage fallback or a save error.
- Pre-existing: loading a map image or importing while the stored map is still loading can be overwritten by the stored map's image and fog when they finish decoding (no privacy effect: the old fog stays with the old map).
- Pre-existing, rarer since drafts: if the IndexedDB write of a save fails but its localStorage copy succeeds, a reload reads the older IndexedDB record (and discards the newer draft as stale); read the newer of the two copies.
- Cleanup: the saved-record normalization in publishSavedRecord repeats load()'s; share one normalizeRecord(). Test the TOKEN_WAIT_MS path (slow custom art must not hold back publication) and a background build that never settles.

**Revision note:** This plan was revised after an architecture review against the current codebase. Compared with the first draft, seats, passwords and room admission moved from the signaling service to the DM's browser; synchronization starts as whole snapshots instead of snapshots plus patches; a Battle Map state boundary and the player-safe projection are now the first Battle Map milestone; ~~fog is explicitly a trusted-player feature~~ (superseded by the second revision below); and the roadmap proves networking and remote rendering before building room UX.

**Third revision (2026-09-30, after Milestone 3 production validation and 2.3.27/2.3.28):** the plan was reconciled with what exists.
- Battle Map publication is save-gated (§5.4, §6, §14, §16), and generic Live Share is not.
- Per-token Visible to Players exists (§3, §6, §13, §26).
- Fog no longer streams to players while the DM paints, so Milestone 4 no longer aims to make continuous fog painting reach players efficiently.
- Milestone 4 is redefined as player presentation completeness (auras and vision cones as structured overlays) and performance profiling, with optimization only on evidence (§24).
- Settled decisions are marked in §30.

Superseded text is kept, struck through or marked historical.

**Second revision (2026-09-29, after Milestone 2 was validated in production):** the map and fog asset design changed. Players no longer receive the original map image plus a separate fog overlay. Instead the DM's browser composites a **player-visible background** (the map with the current fog baked in) and transfers only that raster. Tokens, names, conditions, auras, measurements and other dynamic overlays stay structured state drawn on top of it. Token images are transferred only for custom art, identified by content-derived asset ids, and sent once per session. §2.3, §3, §5.4, §6, §13, §14, §15, §16, §22–§26 and §30 were updated and Milestones 3 and 4 were replaced. The original design is kept, marked superseded, in §32 and in §24.

---

# 1. Goal

Add a lightweight, temporary sharing layer to The DM's Toolbox so a Dungeon Master can show selected tactical pages to players without turning the application into a full virtual tabletop platform.

The target experience (reached incrementally — see §24):

1. The DM opens Live Share, from the Battle Map or directly. This is a dedicated session page that keeps the session running while the DM works in the Battle Map (and later the Initiative Tracker) (§4, §5).
2. The DM starts a Live Share session there.
3. The DM creates player seats by name and optionally sets a room password.
4. The application generates a single share URL.
5. Players open the URL, their browser connects to the DM's browser, and they see the room's seats.
6. A player selects a seat, enters the password if one is set, and clicks **Join Room**.
7. The DM's browser validates the request and admits (or refuses) the player.
8. Admitted players see the Battle Map as the DM last saved it (§14), and later the Initiative Tracker, over the same connection. The DM remains the authoritative host.
9. The DM can lock the room, kick players, reset seats, and end the session.

The feature must preserve the current local-first design of The DM's Toolbox.

---

# 2. Product Principles

## 2.1 Keep persistent data local

Live Share must not require campaign data, saved encounters, journals, characters, or other persistent application state to be stored on a central server.

~~Only data explicitly required for the active shared session leaves the host browser, and it goes to the players' browsers, not to a server.~~

Only data explicitly required for the active shared session leaves the host browser, and it is sent to the players' browsers. No server stores it. More precisely:

- The **signaling relay** (§20) carries only connection setup: room registration and WebRTC offers, answers and ICE candidates. It never receives Battle Map or other game state, and it keeps only ephemeral room bookkeeping.
- On a **direct WebRTC connection**, session data goes browser to browser.
- Where ICE selects a **TURN relay** (§21), the same WebRTC packets pass through the TURN server, still DTLS-encrypted between the two browsers. TURN forwards packets; it cannot read them.
- **No persistent campaign or game state** is stored on the relay, the TURN service or any other server.

## 2.2 The DM's browser is authoritative

The DM's browser is the canonical source of truth for:

- game state (the Battle Map, later the Initiative Tracker),
- the room's seats, their names and enabled state,
- seat claims,
- the room password and locked/unlocked state,
- player permissions,
- kick and reset decisions,
- which player holds which seat, including after a reconnect where practical.

Within the DM's browser, the room, seats, password, lock and credentials belong to **one page**: the Live Share session host, from Milestone 5 (§5.1). Game state stays in its own pages (the Battle Map, later the Initiative Tracker). Those pages hand the session host only player-safe publications. *(In Milestones 0–4 the Battle Map page itself was the host.)*

Players receive a filtered representation of host state and, in later versions, may request approved interactions. Player clients are never treated as authoritative. The signaling service is never authoritative for anything beyond its own relay bookkeeping.

## 2.3 Share only what players are allowed to know

Information shared with players falls into two categories with different guarantees (see §13):

- **Structured secrets** — hidden entity data (for example tokens the DM hid with Visible to Players, §13.3), exact HP, DM notes, private metadata. These are **never transmitted** when hidden. The guarantee is enforced by the player-safe projection and proven by tests that the fields are absent, not merely hidden in the player UI.
- ~~**Fog of war over the map image** — a **trusted-player** feature. The whole map image is transferred and fog is drawn over it in the player client. This hides the map from normal viewing, not from a player who inspects the transferred data.~~ *(Superseded on 2026-09-29; see §13.2 and §32.)*
- **Fog of war over the map image** — the DM's browser composites the map with the current fog and transfers only that player-visible raster (§13.2, §15). The player receives only the current player-visible raster rather than the original unobscured map asset, so hidden terrain is not intentionally transmitted as part of the Live Share view. This is a stronger boundary than the original trusted-player overlay, but it is not absolute secrecy (§13.2).

## 2.4 No accounts required

Players should not need:

- DM's Toolbox accounts
- email addresses
- campaign membership
- permanent identities
- cloud saves

A temporary room link, a seat, an optional password and a temporary session credential are enough.

## 2.5 Keep the feature narrow

Live Share is not intended to become:

- a full Roll20 or Foundry replacement, or an attempt to match their feature breadth
- a campaign hosting service
- a chat platform
- voice/video software
- a player-character hosting system
- a general multiplayer framework for every Toolbox page

The intended shared surfaces are:

1. Battle Map
2. Initiative Tracker (future)

## 2.6 Keep the backend generic

The only server-side component is a small realtime signaling relay. It connects browsers; it does not understand rooms' seats, passwords, the Battle Map, or any D&D state.

---

# 3. Scope

## Stable V1 (the end state, reached through §24's milestones)

- Battle Map Live Share
- DM-created player seats, owned by the DM's browser
- Optional room password, validated by the DM's browser
- Single room URL
- Explicit **Join Room** confirmation
- Seat claims decided by the DM's browser (one decision point, so no races)
- Occupied/available/disabled seat state
- Temporary seat-session credentials
- Host-authoritative WebRTC session
- Player-safe Battle Map projection
- Throttled whole-state structured snapshots
- ~~Map image and token image transfer~~ A host-composited player-visible background (map with fog baked in) and selective transfer of custom token images (§15)
- ~~Fog-of-war synchronization (trusted-player model)~~ Fog-of-war synchronization through the composited background (§13.2, §16)
- Token-position, condition and public-measurement synchronization, plus the public presentation overlays chosen in Milestone 4 (auras and vision cones as structured state, §13.4)
- Battle Map publication of the last explicit save: unsaved edits stay private (2.3.27, §14)
- Per-token **Visible to Players**: hidden tokens are omitted from everything players receive (2.3.27, §13.3)
- Player map pings
- Connection status
- Player reconnect support
- DM kick, seat reset, seat disable, room lock
- Explicit session termination
- Dedicated player Live Share page
- Navigation protection for active Live Share sessions
- Normal Toolbox pages open in separate tabs from the player client
- Diagnostics sufficient to troubleshoot connection failures

## Explicitly deferred (not required for V1)

- Incremental patch/event synchronization (only if profiling shows a need)
- Tiled, dirty-region or delta background transfer (only if Milestone 4 profiling shows a concrete problem, §24)
- ~~Token visibility controls ("Visible to Players")~~ Implemented in 2.3.27 (§13.3).
- Enemy health visibility options
- ~~Asset hash/caching across reconnects or sessions~~ Asset caching beyond the current session. Content-derived asset ids and a session-scoped player cache are now part of Milestone 3 (§15.4).
- Player token movement
- Player HP editing
- Initiative editing by players
- Initiative Tracker sharing
- Persistent online rooms

## Non-goals (not planned)

- User accounts
- Cloud campaign storage or any persistent server-side campaign state
- Shared character sheets / character-sheet hosting
- Journal synchronization
- Compendium synchronization
- Encounter Builder synchronization
- Generator synchronization
- Shared dice history
- Text chat
- Voice/video
- Full VTT automation

---

# 4. High-Level Architecture

```text
                       Signaling relay
                (small, generic, ephemeral)
                     ▲               ▲
                     │  connection   │
                     │  setup only   │

Player A  ◀─────────── DM host page ──────────▶  Player B
                           │
                           │ WebRTC DataChannel
                           ▼
                        Player C
```

**Inside the DM's browser (from Milestone 5):**

```text
 Battle Map tab            Initiative Tracker tab (future)
   player-safe publication     player-safe publication
   + player-safe assets        (no Save gate)
        │                            │
        └──── same-origin messaging (BroadcastChannel) ────┐
                                                          ▼
                                      Live Share session host tab
                                      room · seats · admission · password · lock
                                      credentials · peer connections · routing
                                      current publication of each surface + its assets
                                                          │  one WebRTC connection per player,
                                                          ▼  every shared surface multiplexed
                                                    Players A, B, C
```

- **One host page.** An `RTCPeerConnection` belongs to the page that created it and cannot be passed to another tab or a worker; this was checked in Chromium and Firefox. So exactly one page, the **session host**, owns the room and all player connections.
- **Surfaces publish through it.** The Battle Map and the future Initiative Tracker never touch WebRTC.
- **Closing a surface doesn't end the room:** its last publication stays with the host.
- **Closing the session host ends the session,** until Milestone 7's host-refresh recovery. *(7C.2: closing, reloading or leaving it is now a recoverable absence for the relay's grace; End is the only immediate end.)*
- **History:** in Milestones 0–4 the Battle Map page was the host itself (`js/battlemap-live-share.js`).
- **Full decision, options and lifecycle:** [live-share-session-host-architecture.md](live-share-session-host-architecture.md).

- The DM and the players use the existing static application hosted on Netlify. Normal hosting does not change.
- The signaling relay exists only to let a joining browser find the room's host and to exchange WebRTC negotiation messages (offers, answers, ICE candidates).
- Once a peer connection is established, all session traffic — admission, snapshots, assets, pings — moves between the DM's browser and each player's browser over WebRTC DataChannels.
- Direct peer-to-peer connection is attempted first. Where a network prevents it, a TURN relay forwards the (still encrypted) traffic.
- Players connect only to the host. Players never connect to each other.

---

# 5. Core Components

## 5.1 Live Share Session Manager (DM browser: the session host page)

*From Milestone 5:*
- This is the dedicated **Live Share session host page**.
  - The DM keeps it open while sharing.
  - A Web Lock keeps it to one per browser profile.
- It owns everything in this section and §5.2–§5.3, for every shared surface.
- In Milestones 0–4, `js/battlemap-live-share.js` played this role inside the Battle Map page (prototype).
- Details: [live-share-session-host-architecture.md](live-share-session-host-architecture.md).


- create and end sessions
- own the room's seats, password, lock state and permissions
- decide seat claims, kicks and resets
- track connected players and their seats
- ~~maintain the session revision counter~~
- carry the seam's revisions to players without owning them: the structured snapshot revision and, from Milestone 3, the background revision both come from the Battle Map side (§5.4, §14)
- drive snapshot sending and resync
- hold each surface's current committed publication and its player-safe assets, so players and late joiners are served while that surface's page is closed (§15.4)
- assign the per-surface revisions players see (a surface's own counters restart when its page reloads, §14)

## 5.2 Signaling Client

- register the host's room with the relay
- connect a joining player to the host
- exchange WebRTC offers, answers and ICE candidates
- report signaling failures
- support host and player re-registration after a reload where practical

## 5.3 Peer Manager (DM browser: the session host page)

- one peer connection per player
- create/manage RTCDataChannels
- track connection state
- close stale connections
- enforce one active connection per seat in V1

## 5.4 Battle Map Share-State Seam (DM browser: the Battle Map page)

The single boundary between Battle Map internals and Live Share (see §6 and Milestone 1):

- produce the player-safe structured state on demand,
- ~~signal that shareable state has changed,~~ signal that the **published** state changed. As built in Milestone 1, the seam signalled live edits. Since 2.3.27 it reads the Battle Map's last explicitly saved state, so it signals when a successful Save publishes a change, never on an unsaved edit (§14).
- ~~expose the fog and asset data Live Share transfers.~~
- produce the player-visible background composite (the map image with the fog baked in) and the bytes of custom token images, each with its own identity (§15). Composition happens on the Battle Map side of the seam, so networking code receives encoded bytes and ids, never the original map image or the fog canvas. Since 2.3.27 the composite is built from the inputs captured at save time, not from the DM's working map.
- own the structured snapshot revision (Milestone 1) and, from Milestone 3, the separate background revision (§14).
- **apply the Battle Map's publication policy** (2.3.27, `js/modules/battle-map-publication.js`):
  - working edits are a private draft;
  - only a successful explicit Save (the Save button, Ctrl+S or Save Session) captures the saved state and publishes it;
  - structured state and the finished background are committed together;
  - the published state's assets stay retrievable until a newer publication commits;
  - after a reload, the publication is built from the saved record alone.

  This gate belongs to the Battle Map. The generic Live Share modules send whatever a surface publishes (§14).

Live Share code talks only to this seam, never to Battle Map internals directly.

*From Milestone 5, the seam stays in the Battle Map page. A thin Battle Map **publisher adapter** forwards its publications (structured state plus player-safe asset bytes) to the session host (§5.8). The original map, fog, drafts and hidden tokens never leave the page.*

## 5.5 Player-Safe Projection (DM browser)

- convert DM Battle Map state into player-safe state
- include only allowlisted fields
- apply visibility rules: tokens hidden with Visible to Players are omitted entirely (2.3.27, §13.3); any further rule (enemy health, for example) is added deliberately

This is the primary security/privacy boundary for structured data.

## 5.6 Protocol Layer (both sides)

- define message types
- version the protocol
- validate every incoming message against its schema
- enforce payload and rate limits
- reject unknown or malformed messages

## 5.7 Player Live Share Client

- connect to the room through the relay
- receive the room's admission state (seats, password required, locked)
- request a seat with the optional password
- receive and reconstruct assets
- render the latest snapshot
- send permitted messages such as pings
- reconnect after temporary connection loss
- remain isolated from DM-only application state

## 5.8 Surface Publishers and the Surface ↔ Session Host Boundary (DM browser, from Milestone 5)

- **Surfaces:** the Battle Map, and later the Initiative Tracker. These are the only intended shared surfaces, not a plugin framework.
- **The boundary:** each surface talks to the session host over same-origin `BroadcastChannel` messages:
  - register / announce (surface type, instance id, version);
  - offer a publication (player-safe structured state plus asset metadata);
  - send only the assets the host asks for;
  - report leaving.
- **The host:**
  - commits a publication atomically, only once all its assets have arrived and verified;
  - keeps it until a newer one commits;
  - validates every surface message like player input;
  - tolerates closed, crashed, duplicate and outdated surface tabs.
- **No seats, passwords or credentials ever cross this boundary.**
- Message design, the duplicate-tab rule and liveness: [live-share-session-host-architecture.md](live-share-session-host-architecture.md) §6.

---

# 6. Current Battle Map Architecture (Codebase Constraints)

Live Share has to be designed around how the Battle Map works today:

- **One large page with page-internal state.** `battlemap.html` is a single page (~3,500 lines) with its logic inline. State is held inside the page's script scope rather than in a separate state module: the main state object (map, transform, grid, view, tokens, UI), the fog canvas, the fog shapes, and the persistent measurements.
- **No central change point.** Changes are made in place throughout the page and marked with a dirty flag (around 40 scattered call sites) and a render request. There is no single place that says "shareable state changed". Since 2.3.27 Live Share does not depend on one: for the Battle Map, the publication point is the explicit Save.
- **Fog is pixels plus shapes.** Painted fog lives on a canvas (a bitmap aligned with the map image, saved as an image data URL), with separate structured fog shapes on top. Brush painting changes pixels, not objects.
- **Tokens carry HP.** The token model includes `hp` and `maxHp`, a label flag, conditions, aura and vision cone, and an image source.
- ~~**No token visibility concept.** Tokens have no "hidden" or "visible to players" flag. Hidden tokens would be a new DM feature.~~
- **Per-token visibility (2.3.27).**
  - Tokens have a `visibleToPlayers` flag, set from the token's right-click menu.
  - A missing flag means visible, so maps and exports from before 2.3.27 are unchanged.
  - `false` omits the token from everything players receive (§13.3).
  - The DM still sees a hidden token, dimmed and with a crossed-eye badge.
  - The flag is saved and kept by Export/Import.
- **Token images vary in origin.** A token's image may be a data URL or an external URL. The host can read and re-send data URLs and locally stored images directly. For an external URL, the host browser's ability to fetch and read the image data is subject to browser CORS rules: same-origin or CORS-enabled images can be fetched and relayed, but many arbitrary third-party images will block host-side reading. So "the host transfers every external token image" cannot be guaranteed for all URLs (§15).
- **Persistence is local, with an explicit save (2.3.27).** The map is saved to IndexedDB (with a localStorage copy) as two records:
  - **the explicitly saved map** (`current-session`), which is what Live Share publishes;
  - **an autosaved private working draft** (`current-draft`), written by actions that store the map straight away.

  A draft never replaces the saved record. After a reload the DM gets the draft back as an unsaved working map, while Live Share continues from the saved map.

Consequences for the plan:

1. **Do not wire WebRTC into the existing dirty/render call sites.** Establish one explicit share-state seam first (Milestone 1): conceptually a `getPlayerSafeBattleMapState()` and a single observable "shareable state changed" notification. The exact mechanism is an implementation decision.
2. **Unit-test the seam heavily**, before any networking uses it.
3. ~~**Fog needs its own transfer channel** (§16), separate from structured snapshots.~~ **Fog is baked into the player-visible background on the host** (§15.2, §16), not transferred separately. The fog bitmap is already aligned with the map image (it is sized to the image's natural pixels, and fog shapes are stored in image coordinates), so the composite is built in map image space and placed by the map transform. That background is separate from structured snapshots.
4. ~~**Token visibility and HP visibility are product features to be designed later**, not filters that already exist (§13).~~ **Token visibility exists since 2.3.27 (§13.3); HP visibility remains a product feature to be designed later** (§13).
5. **Battle Map publication is save-gated (2.3.27).**
   - The Battle Map has an explicit save workflow, so players see the last explicitly saved map, never the working state (§5.4, §14).
   - This keeps unfinished preparation private, and fog painted but not saved never reaches players.
   - It also means fog and background work happens once per save, not per brush stroke (§16).

---

# 7. Room Lifecycle

## Room Creation

1. DM selects **Live Share**: from Milestone 5 this opens, or focuses, the session host page.
2. DM (optionally, from Milestone 5) adds seats and a password.
3. DM selects **Start Session**.
4. The session host page registers an ephemeral room with the signaling relay.
5. A high-entropy room invitation is generated.
6. The application displays a share URL.
7. The DM sends the URL to players.

## Join Flow

1. Player opens the room URL.
2. The signaling relay connects the player's browser to the DM's browser.
3. The WebRTC DataChannel opens.
4. The DM's browser sends the room's current admission state:
   - available seats,
   - whether a password is required,
   - whether the room is locked.
5. The player selects a seat, enters the password if required, and presses **Join Room**.
6. The DM's browser validates the request locally, in this order:
   1. the room is accepting new joins (not locked),
   2. the password is correct, if one is set,
   3. the seat exists and is enabled,
   4. the seat is available.
7. The DM's browser accepts or rejects the claim. On acceptance it records the seat as claimed and issues a temporary seat-session credential.
8. The accepted player enters the session and receives the current structured snapshot (for the Battle Map: the last explicitly saved map, §14), then the player-visible background and any custom token assets it needs (§15.5).

Seat selection is provisional: choosing a seat in the join screen reserves nothing. A seat is claimed only when the DM's browser accepts an explicit **Join Room** request. Because every claim is decided in one place (the DM's browser, one decision at a time), two players cannot both win the same seat.

This join flow is product behavior, from Milestone 5 onward (§24). From then on, admission is mandatory: a connected but not-yet-admitted player receives only admission state (seats, whether a password is required, whether the room is locked) — never map state, background, other assets or pings — until the DM's browser accepts its join request. The development prototypes of Milestones 0–4 have no admission step (§11).

## Room Lock

When the DM locks the room:

- existing players remain connected,
- players holding a valid seat-session credential may reconnect to their seat,
- new seat claims are rejected, even with the correct password.

This is useful for streamed games where the join URL may become visible.

## Room End

When the DM selects **End Session**:

- players receive a session-ended message,
- peer connections close,
- the room is removed from the signaling relay,
- all seat-session credentials are discarded,
- players discard their temporary assets,
- the session host discards the publications and assets it held,
- the DM's local Battle Map remains unchanged, and open surface pages keep working locally.

**What ends a session (from Milestone 5):** only the session host: End Session, closing or reloading its tab, or a crash. *(Milestone 7C.2: closing, reloading or leaving the tab is now a recoverable absence: the same tab can take the session back within the relay's grace, about a minute, after which it expires. End Session is the only immediate end. ADR §6.13.)*
- Closing or reloading a surface page (Battle Map, Initiative Tracker) does not end the room.
  - Its last publication stays with the host, and players keep seeing it.
  - Nothing new from it arrives until it reopens.
- Recovering from a session host reload is Milestone 7 (§18). *(Done in 7C.2.)*

The relay also expires rooms on its own (§20), so a DM who closes the browser without ending the session does not leave a room behind.

---

# 8. Seat Model

Each seat has a stable internal identifier independent of its visible name. Seats exist only in the DM's browser (and, while a session is active, in the host's session-scoped `sessionStorage` for host-refresh recovery, §18).

```text
Seat
- ID
- Display Name
- Enabled
- Claimed
- Connected
- Temporary Session Credential
- Future Permissions
```

## Temporary Seat-Session Credentials

When the DM's browser admits a player to a seat, it issues a temporary seat-session credential. The player presents it to reconnect and reclaim the same seat.

These credentials are **high-entropy, random, opaque capability tokens**:

- issued by the DM's browser,
- validated by the DM's browser,
- scoped to the active Live Share session and to one seat,
- invalidated on kick, seat reset and session end.

They must not be:

- derived from seat names,
- derived from seat IDs,
- derived from the room password,
- predictable counters,
- reusable across sessions.

The player client may keep its credential in `sessionStorage` so a reload or temporary disconnect can reconnect. Any host-side persistence for host-refresh recovery (§18) is likewise ephemeral and session-scoped, never long-lived storage.

The token-generation library and format are an implementation decision.

## Seat Reset

A DM seat reset:

- disconnects the active client,
- invalidates the seat's session credential,
- clears the claimed state,
- returns the seat to available.

## Kick

A kick:

- disconnects the active client,
- invalidates the active session credential,
- returns the seat to the appropriate post-kick state.

## Disable Seat

A disabled seat:

- remains configured,
- cannot be claimed,
- can be re-enabled later.

---

# 9. Password Model

The password is optional. Its purpose is room admission control, especially when the room URL may be visible to unintended viewers.

- The password is DM-controlled local room state, held by the DM's browser.
- The signaling relay never receives, stores or verifies it.
- The player sends the password to the DM's browser over the established DataChannel, as part of the **Join Room** request.
- The DM's browser validates it before any seat is claimed.
- Failed admission attempts do not claim seats.
- The DM's browser throttles repeated failures (per connection, and overall).
- The DM may change or remove the password during the session. A change affects new admissions; already-admitted players stay admitted.
- The password is never shown to other players, and is hidden in the DM UI unless explicitly revealed.
- Room locking is separate from the password: a locked room rejects new claims even with the correct password.

**Transport security.** DataChannel traffic is encrypted by WebRTC's DTLS transport between the two browsers, including when relayed through TURN. That is transport encryption between the DM's browser and the player's browser; there is no additional application-level encryption layer, and the plan does not claim more than WebRTC itself provides.

---

# 10. Join URL Model

The join URL acts as a capability-style invitation.

- It contains a room identifier with enough entropy that rooms cannot realistically be guessed or enumerated.
- Secret material is placed in the URL fragment where practical, so it is not sent as part of the page's HTTP request. The player client reads it and presents it to the relay (to reach the room) and to the host.
- The displayed join URL is hidden by default once created.

Host controls:

- Copy Join Link
- Reveal Join Link
- Change Password
- Lock Room
- Manage Seats
- End Session

---

# 11. Player User Experience

## Join Screen

Shown after the DataChannel opens and the host has sent the admission state:

```text
Join Live Share

Seat
[ Select seat ]

Password
[ ******** ]   <- only when enabled

[ Join Room ]
```

## Join Progress

```text
Connecting to host...
Waiting for the room...
Joining...
Loading map...
```

## Connected State

The player enters a dedicated Live Share client showing:

- session status
- selected seat
- host connection state
- the Battle Map
- permitted player controls
- an option to leave the session

The normal Toolbox navigation does not replace the Live Share page; other Toolbox features open in a new tab.

**Several shared surfaces (from the Initiative Tracker on).**
- The player joins once. The one player page shows a panel or tab per surface the DM shares: the Battle Map first, the Initiative Tracker when it exists.
- Each panel shows its own availability. For example: "The DM's map is not open right now — showing the last shared map".
- A DM page opening or closing never navigates the player away, and never ends the room.
- The Initiative Tracker's player UI is designed with the tracker (§27).

**Player view (2.3.30).** Each player can pan and zoom the Battle Map on their own screen: drag, mouse wheel, one-finger pan, pinch, and **Fit** to reset.
- This *player view* is separate from the *map transform*: the map transform is the DM's, saved and published, and places the map in world space.
- The player view is local. It is never sent, never changes the DM's map or view, and doesn't count as an edit.
- Saved updates keep the player's view; a different map (another image size or map transform) starts fitted.
- A press that moves less than 5 px is a tap, kept apart from a pan, for player pings (Milestone 6).

## Development prototypes (Milestones 0–4) vs product behavior (Milestone 5 onward)

**Milestones 0–4 are engineering validation stages, not production room behavior.** They exist only to validate networking, the player-safe projection, remote rendering, asset transfer and fog, and (Milestone 4) presentation completeness and performance. During these milestones:

- there may be no formal seat or admission model yet,
- possession of the temporary development room link may be enough to receive prototype state,
- these builds must not be described or exposed as production-ready public rooms.

No temporary seat logic is added to these milestones just to imitate the later model.

**From Milestone 5 onward**, the join screen, seats and optional password above are the product behavior, and admission is mandatory: an unadmitted peer receives only admission-related state, and no map state, background, other assets or pings are available to it until the DM's browser accepts its join request.

---

# 12. DM User Experience

*Revised for Milestone 5:*
- Authoritative room controls live in **one place, the session host page**: seats, password, lock, players, kick/reset, join link, which surfaces are shared, diagnostics, End.
- Each surface page (the Battle Map, later the Initiative Tracker) adds only:
  - a compact Live Share indicator;
  - an "Open Live Share" button that focuses the session host;
  - its own publication controls (the Battle Map's Save and Visible to Players).
- Convenience controls on a surface, if any are added, send commands to the session host. They never keep a second copy of room state.
- The panel sketched below describes the session host page. *(Milestones 0–4: a development panel on the Battle Map page.)*

~~The DM remains on the normal Battle Map. Live Share adds a compact session panel.~~

```text
LIVE SHARE

3 / 4 players connected

Caleb    Connected
Sarah    Connected
Jake     Available
Emily    Disabled

[ Copy Link ]
[ Lock Room ]
[ Manage ]
[ End ]
```

The DM can:

- add, rename, enable and disable seats
- kick players
- reset seats
- set, change or remove the password
- lock/unlock the room
- see connection status
- end the session

---

# 13. What Players May See

## 13.1 Structured state (strict guarantee)

Structured data is included in the player snapshot only if it is explicitly allowlisted by the player-safe projection. Everything else is absent from what is transmitted.

Initial player-safe structured state:

- map dimensions and transform
- grid configuration
- token IDs, positions, sizes, rotation
- token presentation overlays (Milestone 4, 2.3.29): `aura` and `visionCone`, each `null` or a few validated primitives (§13.4)
- ~~token image references (resolved through asset transfer, §15)~~ token asset ids: `null` for ordinary tokens, and an id only for tokens with custom art, resolved through asset transfer (§15.3)
- token preset ids (2.3.30): `null`, or the id of one of the Battle Map's built-in token images (`js/modules/battle-map-token-presets.js`). The player draws its own copy of that image. Never a URL or path (§15.3)
- the background reference: the player-visible background's asset id and background revision (§15.2)
- public token names, where the token's label is shown
- public conditions
- public persistent measurements
- the structured snapshot revision (§14)

Only tokens whose `visibleToPlayers` is not `false` appear at all (2.3.27, §13.3). For the Battle Map, all of the above describe the last explicitly saved map, never unsaved edits (§14).

Never transmitted (unless a future DM feature deliberately shares it):

- exact HP and max HP (omitted entirely in the first snapshots)
- DM notes and private metadata
- ~~future hidden tokens~~ tokens hidden with Visible to Players: nothing of them is sent, not their id, name, position, size, rotation, conditions or asset id, not their custom art, and none of their aura or vision-cone fields (2.3.27, §13.3; overlays since 2.3.29)
- the Battle Map's unsaved working state (the private draft, §14)
- UI/editor state (selection, drag state, tool state)
- unrelated saved map/session data
- unrelated LocalStorage and IndexedDB data
- any other application state

The first Battle Map milestone treated **all currently placed tokens as visible** and **omits HP entirely**. *(Milestone 1 as built. Since 2.3.27 the DM can hide a token from players (§13.3); HP is still omitted entirely.)*

**Milestone 3 deliberately extends the Milestone 1 allowlist** with exactly two references: `background: { assetId, revision }` on the snapshot, and `assetId: null | id` on each token. They are added to `projectPlayerSafeState()` like every other field. Networking still consumes only the seam's output and never reaches into canonical Battle Map state; the bytes those ids name also come from the seam (§5.4). Presentation-only overlays such as auras and vision cones also belong to the structured layer (§13.4). ~~They are not in the projection yet. Adding them is a deliberate allowlist change, planned for Milestone 4 (§13.4, §24, §30).~~ Milestone 4 added them as a second deliberate extension (2.3.29, snapshot version 3, §13.4).

## 13.2 Fog of war (host-composited background)

*Revised on 2026-09-29. The original trusted-player model is preserved in §32.1.*

The DM's browser composites the original map image with the current fog state (painted cover and reveal, plus fog shapes) into one player-visible raster, and only that raster is transferred (§15.2). In it, areas hidden from players are opaque fog, whatever see-through fog display the DM uses for themselves.

- The player receives only the current player-visible raster rather than the original unobscured map asset, so hidden terrain is not intentionally transmitted as part of the Live Share view.
- The original map image is never sent to players, and the player client never needs it.
- Revealing an area and saving sends a new background that includes the newly visible pixels. Nothing still hidden is sent ahead of time, and fog changed but not saved is not sent at all (2.3.27, §16).
- A saved fog layer that cannot be decoded covers the whole map (fails closed), and nothing is shared while saved fog is still decoding.

This is a **stronger privacy boundary** than the original model, in which the player's browser held the whole unobscured map under a client-side overlay that a technically motivated player could remove. It is still not absolute secrecy or cryptographic protection, and the documentation must not claim otherwise:

- a player keeps whatever it has already received, so covering a revealed area again hides it from the live view but does not retract earlier backgrounds,
- the fog only covers map pixels. Tokens and other structured overlays are sent as structured state (§13.1), so a token standing in a fogged area is still visible to players unless the DM hides it with Visible to Players (§13.3). Fog and token visibility are separate concepts: fog controls map pixels, Visible to Players controls whether a token exists in player-visible state. Fog never hides tokens automatically, and none is planned (§13.4),
- the guarantee depends on the host composing correctly, so it is tested as part of Milestone 3 (§25).

## 13.3 Visibility features

~~Later visibility features (not required for early milestones): a per-token **Visible to Players** toggle (hidden tokens are then omitted from the structured snapshot, under the strict guarantee above); enemy health visibility: hidden / health bar or state / exact HP. These are new DM-side features. Neither is required for the networking proof of concept or the first remote rendering.~~ *(Visible to Players shipped in 2.3.27.)*

**Visible to Players (implemented in 2.3.27).** A per-token flag the DM sets from the token's right-click menu:

```text
token.visibleToPlayers !== false   → the token may appear in player-safe state
token.visibleToPlayers === false   → the token is omitted entirely
```

- **Omitted means nothing of the token is sent:** no id, name, position, size, rotation or conditions, no asset id, and no custom art.
  - Its art is not even prepared for transfer.
  - A hidden token contributes no aura or vision-cone fields either (2.3.29). The projection filters hidden tokens before projecting any field.
  - The projection filters hidden tokens before anything else, under the strict guarantee of §13.1.
- **Older maps are unchanged.** A token without the flag (maps and exports from before 2.3.27) is visible. Export/Import keeps the flag; exports always write it explicitly.
- **The DM still sees the token**, dimmed and with a crossed-eye badge.
- **It follows Battle Map save gating.** Hiding or showing a token is an edit like any other: it reaches players when the DM saves.
- **It is separate from fog** (§13.2). Fog never hides tokens, and no automatic "hidden by fog" behavior is planned.

**Still future:** enemy health visibility (hidden / health bar or state / exact HP), a new DM-side feature, not required for V1's early milestones.

## 13.4 Presentation overlays vs. visibility

Two different things must not be confused:

- **Presentation-only overlays** — an aura radius, a vision-radius circle or cone, and similar indicators. They are structured state drawn on top of the background (Layer 2, §15.1), and are never baked into the raster.
- **Actual visibility logic** — if a future vision system decides which map pixels a player is allowed to see, that visibility mask becomes an input to host-side background composition, alongside fog (and likely to filtering of structured state too).

**Presentation overlays in Milestone 4.** The Battle Map ~~already draws~~ draws two presentation-only token overlays for the DM, ~~and players don't see them yet~~ and since 2.3.29 players see both:
- an **aura**: the canonical token field `aura: { radius, color }`, a circle of `radius` grid cells around the token;
- a **vision cone**: `visionCone: { range, angle, color }`, a wedge of `range` grid cells and `angle` degrees, pointing along the token's rotation, which the snapshot already carries.

Milestone 4 adds the ones chosen as public to the player-safe projection.
- The extension is deliberate: small primitive fields, coerced and range-checked, with colors validated against a strict format, and validated again by the player.
- ~~The exact wire form is decided in Milestone 4 from these canonical fields.~~ Decided in 2.3.29, below.
- They are drawn as structured overlays, never baked into the background.

These overlays follow the same rules as the rest of the token:
- **Visible to Players:** a hidden token contributes no aura or vision information at all.
- **Battle Map save gating:** changing an aura is a private draft until Save. Save produces a new structured snapshot, and the background is neither recomposited nor retransmitted.

**Wire form (2.3.29, snapshot version 3).** Every token carries both keys:

```text
aura:        null | { radius, color }          radius: cells, 0 < r ≤ 1000
visionCone:  null | { range, angle, color }    range: cells, 0 < r ≤ 1000; angle: degrees, 0 < a ≤ 360
color:       "#rrggbb", lowercase
```

- **The host (projection)** copies only these primitives, never the token's objects. A radius or range that is not a positive finite number means no overlay (`null`), as on the DM's map. A larger one is capped at 1000 cells. A missing, zero or invalid angle becomes 90°, the DM map's default, and more than 360° becomes 360°. A negative angle also becomes 90°. Since 2.3.29 the Vision dialog stores only 10–360°, so a negative angle can come only from older or hand-edited data. The DM's canvas draws such an angle as a backward wedge; players get 90°. A color that is not `#rrggbb` (or `#rgb`, expanded) becomes the overlay's default.
- **The player** requires both keys. It rejects the whole snapshot when a value is out of range, when a value is of the wrong type, or when a color is anything but lowercase `#rrggbb`. It copies only the listed fields.
- **The player draws** the aura as a circle of `(radius + 0.5) × grid.size` about the token's centre, and the cone as a wedge of `range × grid.size` and `angle`°, centred on the token's rotation. That is the DM's geometry, in world units, beneath every token. The overlays don't affect the player's framing.
- **Not shared:** the HP bar (HP stays private), the DM-only hidden-token badge and the selection outline. No other presentation overlay was found in the inventory.

A vision cone shown to players is an **indicator, not visibility authorization.** It does not decide what players can see, does not feed fog or composition, and does not hide or reveal tokens.

No vision-based visibility or line-of-sight system is planned for Milestones 3 or 4. Milestone 3 was not expanded into a vision system, and Milestone 4 is not one either.

---

# 14. State Synchronization Model

## V1: throttled whole-state snapshots of the published state

Generic Live Share does not know about saving. Each shared surface decides when a new player-safe version of its state is **published**, and networking sends whatever is published:

```text
GENERIC LIVE SHARE
  a surface publishes a new player-safe authoritative version
    → its seam signals the change
    → Live Share sends the new snapshot (throttled), and the player requests any assets it references

BATTLE MAP (since 2.3.27)
  the DM edits the working state
    → the map is dirty; the edit is a private draft; no player update
  a successful explicit Save (Save button, Ctrl+S, Save Session)
    → the Battle Map captures the saved state and builds its background
    → structured state and background are committed together as the new publication
    → Live Share sends the new player-safe snapshot; players request the assets it references
  a failed save publishes nothing; a player joining mid-draft gets the last saved map

INITIATIVE TRACKER (future, §27)
  no explicit Save workflow
    → publishes its player-safe state as soon as its authoritative tracking state changes
```

Battle Map save gating is the Battle Map's policy. It must not move into the generic modules (`js/modules/live-share/*`), and the Initiative Tracker must stay free to publish immediately.

**Path from Milestone 5.** A surface publishes to the session host. The host then:
1. commits the publication once its assets are complete;
2. assigns the surface's revision for players;
3. sends the snapshot to every admitted player.

Each surface keeps its own revision stream over the one connection; there is no global game revision. Save gating stays on the Battle Map side of that boundary (§5.8).

The sending mechanics are the same for every surface:

1. The surface's seam reports that its published, player-safe state changed.
2. Live Share reads the player-safe snapshot at send time.
3. Sending is throttled (at most one send per 100 ms, the latest state wins), so a burst of changes costs one send.
4. The entire small structured snapshot is sent to each admitted player.
5. The player replaces its current rendered state with the snapshot.

*History: as built in Milestones 1–2, the Battle Map's seam published live edits (step 1 ran on every edit and send throttling absorbed drags). That changed in 2.3.27.*

Each snapshot carries ~~a monotonically increasing session revision~~ the structured snapshot revision (below). A player ignores any snapshot that is not newer than the one it has already applied. A newly connected or reconnected player simply receives the current snapshot.

V1 does not use:

- replay logs,
- incremental patches,
- revision-gap detection and recovery,
- ordered event reconstruction.

## Revisions

Three different things are called "revision". No single counter controls all of them:

- **Structured snapshot revision** — `revision` in each `battlemap-snapshot` (Milestones 1–2). The share-state seam owns it, and it increases only when player-visible structured content changes. For the Battle Map that means when a Save publishes changed content (2.3.27). It restarts at 1 when the host's Battle Map page loads. A player's receiver lives for one connection to one host page load, and applies only revisions newer than the last one it applied.
- **Background revision** — `background.revision` (Milestone 3). It is produced with the player-visible composite and increases only when that background changes, independently of the snapshot revision. A background change also changes the snapshot's background reference, so the snapshot revision moves then too; the reverse never happens (a saved token move does not touch the background revision).
- **Who assigns revisions from Milestone 5.** The surface's own counters restart at 1 when its page loads. The session host therefore assigns the revisions players see: per surface, increasing only when the committed content changes (compared by value).
  - A Battle Map reload with an unchanged map is not a new revision.
  - The background revision is kept monotonic within the session in the same way.
- **Room/session revision (future; none exists today)** — if host-refresh resumption (Milestone 7) needs players to tell a reloaded host page's revisions from the previous page's, that will be a separate session identifier or epoch paired with the revisions above, not a reuse of either counter. *(7A.3/7C.2: not needed. A player lowers its revision floor on each new admission, so a recovered host restarting at revision 1 is accepted; no epoch was added.)*

The structured Battle Map state is small (a table's worth of tokens and measurements), so whole snapshots are expected to be cheap. Incremental updates should be introduced only if profiling demonstrates a real need.

~~Fog and binary assets are not part of the structured snapshot; they use their own channels (§15, §16).~~ Raster data (the player-visible background and custom token images) is not part of the structured snapshot. The snapshot carries only asset ids and the background revision, and the bytes travel through asset transfer (§15). A saved token move (or, since 2.3.29, a saved aura, vision-cone or rotation change) changes only the snapshot revision; it never recomposites or retransmits the background.

---

# 15. Asset Transfer

*Revised on 2026-09-29. The original design (the map image transferred as is, with fog on its own channel) is preserved in §32.2.*

Two kinds of raster data go to players, both over the WebRTC DataChannel and never through the relay:

1. **The player-visible background**, one raster the host composites from the map image and the current fog (§15.2).
2. **Custom token images**, only for tokens that actually use custom art (§15.3).

Everything else players see stays structured state (§14), drawn on top.

## 15.1 Layers

```text
Layer 1  player-visible raster background   map + fog / cover / reveal, composited on the host
Layer 2  structured dynamic overlays        tokens, names, conditions, auras, measurements,
                                            other player-safe structured state
```

Frequently changing game objects are never baked into the raster. Moving a token or an aura must not force a recomposite and a new image transfer.

## 15.2 Player-visible background

```text
DM Battle Map
  original map image + fog bitmap (painted cover / reveal) + fog shapes
      ↓   host-side canvas composition, in map image space
  player-visible composite
      ↓   encode: WebP where supported and effective, PNG fallback
  background asset (asset id, metadata, bytes)
      ↓   chunked DataChannel transfer
  player: drawn as Layer 1, placed in the world by the snapshot's map transform
```

- **Where it is made.** Composition happens on the Battle Map side of the share-state seam (§5.4). Networking code receives encoded bytes and their identity; it never reads the original map image, the fog bitmap or any other canonical state.
- **Coordinates.** The composite is in the map image's own pixel space, the same space as the fog bitmap and fog shapes. Changing the map's scale or offset (the map transform, already structured state) moves the background on the player without recompositing it.
- **Hidden means opaque.** Areas hidden from players are opaque in the composite (§13.2). The unobscured source map is never sent.
- **Background revision and identity, separate from the snapshot revision.** The background has its own revision and asset id. The structured snapshot only refers to it:

  ```text
  snapshot revision 195
    background: { assetId: "…", revision: 7 }
  ```

  - *Moving a token and saving:* the snapshot revision changes; the background revision does not; no image is transferred.
  - *Changing fog and saving:* the snapshot revision changes (its background reference changes); the background revision changes; a new background is composited and transferred. For the Battle Map, painting fog without saving changes only the DM's view (§16).
- **Whole backgrounds in V1.** A new, complete composite is sent whenever a published background changes. Dirty-region updates, tiling and differential background transfer are possible later optimizations, only if Milestone 4 profiling shows a concrete problem (§24).
- **Encoding.** Canvas-based composition; WebP where the browser can encode it and it is effective, otherwise PNG. ~~Quality and compression settings are to be chosen from benchmarks on real battle maps, not fixed in advance. The maximum composite resolution and byte size are a Milestone 3 decision (§30).~~ Decided in Milestone 3 from benchmarks: WebP quality 0.85 with PNG fallback; 8192 px per side, 16.7 M pixels (larger maps are composed at a reduced scale), 16 MiB per background (§24, §30).
- **Latest wins.** If a newer save publishes a different background before a transfer finishes, the host aborts the older transfer as `superseded`.
  - The player does not ask for a superseded background again until a newer snapshot references it (bd1ba05).
  - Since 2.3.27, the background and token art of the state still published stay available until the newer publication has committed. A player joining in between still gets every image the published state names.
- **When no composite can be made** (no map loaded, or encoding fails), players keep the neutral placeholder surface from Milestone 2. The structured map keeps working.

## 15.3 Selective token images

- **Ordinary tokens need no image.** Default and generic tokens keep the lightweight structured marker and label that players already see in Milestone 2, and their `assetId` is `null`. Not every token needs an asset.
- **Built-in token images by id (2.3.30).** A token whose image is exactly one of the Battle Map's built-in Player/Enemy images is sent with that image's preset id (`presetId`, for example `player-bard`).
  - The player validates the id's format (lowercase words joined by hyphens, at most 40 characters).
  - It draws its own copy of the image only for an id in its built-in list, and an unknown id draws the marker. The renderer also only ever draws paths of the built-in shape.
  - No URL or path is sent or accepted, so the id can't make the player fetch anything else.
  - Other same-origin images stay markers.
- **Custom art is transferred.** A token image is sent only when the token uses a meaningful custom asset: user-uploaded token art, a character portrait or token from the Character Manager, or another explicitly attached special image. How the host tells custom art from generic art is an implementation decision for Milestone 3 (§30).
- **Shared images are sent once.** Tokens that use the same custom image share one asset id, and the image is transferred once and reused.
- **Failure degrades gracefully.** If an image is unavailable, can't be read, or fails to transfer, the player shows the structured marker and name. A missing image never breaks the map.
- **External URLs.** Players never fetch external token URLs themselves; that would make each player's browser contact third-party hosts. The host transfers an external image only if its browser can read it (same-origin or CORS-enabled). Otherwise the token falls back to its marker (§30).

## 15.4 Asset identity, cache and deduplication

```text
snapshot:
  background: { assetId: "…", revision: 7 }
  tokens[i].assetId: null | "…"

asset transfer:
  assetId
  metadata (kind, MIME type, byte length, pixel size)
  chunked bytes
```

- **Stable, content-derived ids** where practical, for example a hash of the encoded bytes (SHA-256 through Web Crypto), so identical bytes deduplicate naturally. The player can also check that reassembled bytes match the id before using them.
- **Session-scoped cache on the player**, keyed by asset id. If an asset id is already present, it is not retransmitted: the host tracks what each player already holds.
- **Nothing persists beyond the session.** Assets live in memory as Blobs and temporary object URLs.
  - The player releases them when superseded (an older background) and when the session ends.
  - The host keeps the published state's assets until a newer publication commits, then releases the ones no longer referenced (2.3.27). It never builds a history of old backgrounds.
  - Persisting Live Share assets is not planned unless Milestone 4 measurements justify revisiting it (§30).
- **Transfer mechanics.** Metadata is sent before the data, and large assets are split into chunks. Size limits are enforced on both sides. Each asset is validated (MIME allowlist, declared size, chunk count, id match), and anything oversized or malformed is rejected. Asset chunks respect channel backpressure like snapshots do, and must not starve structured snapshots. ~~whether that needs interleaving or a second DataChannel is decided in Milestone 3 (§30).~~ Decided in Milestone 3: one DataChannel, with chunks sent only within a buffer budget below the snapshot sender's "busy" level (§24, §30).

## 15.5 Progressive rendering

The player never waits for rasters before showing the map:

```text
connect
  ↓
structured state renders immediately
  ↓
placeholder map surface + placeholder token markers visible
  ↓
background asset arrives → background fills in
  ↓
custom token assets arrive → token art fills in
  ↓
normal structured state updates continue independently throughout
```

A failed or slow asset transfer leaves the placeholder in place; it never blocks structured updates.

The signaling relay never receives or stores assets.

---

# 16. Fog Synchronization

*Revised on 2026-09-29. The original separate fog channel is preserved in §32.3.*

Fog has no channel of its own. It is baked into the player-visible background (§15.2): a published fog change produces a new background revision, a new composite and a new background transfer, while structured snapshots continue independently.

For the Battle Map, fog follows save gating (2.3.27):

```text
the DM paints or changes fog
  → the DM's view changes locally; the map is marked unsaved
  → players stay on the previous saved background; nothing is composited or sent for them

Save
  → the saved fog state is composited (map + fog, in map image space)
  → a new background revision and asset id if the pixels changed (identical pixels keep both)
  → the new published snapshot references it
  → players request and receive it; the previous one stays until the new one is shown
```

- Composition and encoding happen once per save, not per brush stroke. They still have to be fast enough when the DM saves; Milestone 4 measures that (§24). Real-time brush streaming to players is not a goal.
- V1 sends the whole background. Dirty-region, tile or delta updates are considered only if Milestone 4 profiling shows a concrete problem.
- The privacy guarantees do not depend on timing:
  - the source map is never transferred;
  - hidden pixels are masked to opaque fog before encoding;
  - pixels a player has already received cannot be "unseen" by covering them again (§13.2);
  - a saved fog layer that cannot be decoded covers the whole map (fails closed).
- The fog encoding question is now the background encoding question (§15.2, §30).
- Presentation-only vision indicators stay structured. A future visibility mask would join fog as an input to composition (§13.4).

*History: as originally implemented in Milestone 3 (2.3.26), the host recomposited after live fog changes, debounced 250 ms after the last change and at most 1 s apart. ~~Making frequent fog edits efficient (recomposition scheduling, background transfer throttling, and dirty-region or tile updates only if measurements justify them) is Milestone 4.~~ Changed in 2.3.27: the Battle Map composites at publication only.*

---

# 17. Map Ping

Map pinging is the first player-originated interaction.

1. The player uses a dedicated ping interaction.
2. The player client sends a ping message.
3. The host validates it (admitted seat, valid coordinates, rate limit).
4. The host broadcasts the accepted ping.
5. All connected clients render a temporary indicator.

This keeps players effectively read-only while giving them a useful way to point at the map.

*As implemented in Milestone 6 (2026-12-02; ADR §6.7):*
- **Interaction:** a click or tap on the shared map, the press that doesn't pan (under 5 px of movement) or pinch.
- **Message:** `map-ping { surface: 'battle-map', x, y }`, a point in Battle Map world coordinates. The player sends nothing else; who pinged is the host's to say.
- **Validation:** admitted seat (the admission gate), coordinates finite, within 1e7 and on the shared map (the committed snapshot's fitted rectangle), and 4 pings per player per 4 s.
- **Broadcast:** the accepted ping, with a host event id and the pinging seat, to every admitted player, the sender included; never to a waiting peer.
- **"All connected clients" are the players.** *(Changed in 2.4.1: the DM's active Battle Map shows accepted pings too, through a host → surface event; ADR §6.16.)* The DM's Battle Map shows no pings in Milestone 6: nothing in this plan routes player input to a surface, and the surface boundary carries publications from surfaces to the session host only. Showing them there (on the publishing Battle Map tab) can come later, through the boundary.
- **Indicator:** a marker for 3 s at that map point, with the seat name. Pings are events: never saved, published or replayed.

---

# 18. Connection and Reconnection

## Temporary Disconnect

Examples: a phone locks, a browser briefly loses network, a mobile device switches networks.

Expected behavior:

1. detect the disconnect,
2. reconnect through the signaling relay,
3. re-establish the WebRTC connection,
4. present the existing temporary seat-session credential (kept in the player's `sessionStorage`, §8) to the DM's browser,
5. the DM's browser validates the credential and re-admits the player to the same seat,
6. receive the current structured snapshot, the current player-visible background (fog is part of it, §16) and any custom token assets it is missing,
7. resume the session.

## Host Refresh

**From Milestone 5, "host" means the session host page**, not a surface. A Battle Map or Initiative Tracker reload is ordinary: the surface re-registers and offers its state again, and the room is unaffected.

Session host refresh (Milestone 7):
- **Storage:** the session host page keeps enough ephemeral, session-scoped information in its tab's `sessionStorage` to attempt room resumption after a reload:
  - room registration and a host-resume secret;
  - seats, lock state and the password verifier;
  - issued seat credential verifiers;
  - ~~the active surface instance of each type.~~ *(Superseded in 7C.2: not stored. Surfaces still open learn the session runs again and offer their saved state; a closed one must be reopened. The record holds only the room id, resume token, grace, `savedAt` and the verifier-only admission state.)*
- Nothing from the session is kept in long-lived storage.
- **The relay** keeps the room registered for a short host grace period (7B: 60 s, opt-in per host, with a 15-minute tombstone). If the host does not return within that period, the room ends.
- **Rebuilt rather than stored:**
  - player connections: players reconnect with their credentials;
  - publications and assets: open surfaces offer them again.
- A surface that is closed during the host's refresh is unavailable until it reopens. Details: [live-share-session-host-architecture.md](live-share-session-host-architecture.md) §10.

---

# 19. Navigation Behavior

While a player is connected:

- do not replace the Live Share page with normal Toolbox navigation,
- open normal Toolbox destinations in a new tab,
- warn before accidental page unload where supported,
- reconnect gracefully after a refresh when possible.

The browser cannot and should not be forcibly prevented from leaving the page.

**DM side (from Milestone 5):**
- **The session host page:**
  - warns before unload while players are connected;
  - says plainly that it keeps Live Share running.
- **Surface pages** navigate freely. Leaving or reloading the Battle Map never ends the session.
- Surfaces open the session host in a fixed named window (`window.open(url, 'dmtoolbox-live-share')`), so "Open Live Share" focuses it instead of starting a second one.

---

# 20. Signaling Relay

Live Share needs a small realtime component alongside the existing static site. The normal application stays a static Netlify site; ordinary request/response serverless functions are not a fit for holding WebSocket connections and relaying messages between browsers in real time.

~~Realistic implementation categories: Cloudflare Workers + Durable Objects, PartyKit, another small hosted WebSocket relay. No provider is chosen yet (§30).~~

**Chosen in Milestone 0 and running in production:** Cloudflare Workers + Durable Objects, one Durable Object per room (`relay/cloudflare/`). A local Node relay (`relay/node-relay.mjs`) speaks the same protocol and is used for development and automated tests. Deployment and operation are documented in `relay/README.md`.

## Responsibilities (deliberately limited)

- create/identify an ephemeral room, registered by its host,
- connect joining peers with the room's host,
- relay WebRTC signaling messages (offers, answers, ICE candidates),
- expire rooms (host grace period, maximum lifetime, idle timeout),
- basic abuse and rate limits appropriate to a relay (connection attempts, message rate, message size),
- issue short-lived TURN credentials: implemented as the Worker's `GET /turn-credentials` route (§21).

## Not the relay's job

- seats, seat claims or seat names,
- passwords,
- room lock, kick or reset,
- player permissions,
- Battle Map, Initiative Tracker or any D&D state,
- assets,
- campaign data of any kind.

**Architectural rule:** the signaling backend remains generic and unaware of Battle Map or game state. It could relay for any WebRTC application.

---

# 21. WebRTC Networking

The implementation requires:

- WebRTC PeerConnection
- RTCDataChannel
- the signaling relay (§20)
- ICE negotiation
- STUN
- TURN as a fallback for networks that block direct connections

Approach:

- direct peer-to-peer connection is attempted first, and stays preferred: ICE transport policy remains `all`, so a direct path wins whenever one works,
- STUN helps browsers discover how to reach each other across home routers,
- some network environments (certain corporate, school, mobile and strict NAT setups) cannot connect directly; there the connection goes through TURN,
- ~~production reliability will likely require TURN support,~~
- ~~STUN-only is acceptable for the earliest experiments.~~

**Status: implemented and validated in production (Milestone 0, 2.3.23).** Cloudflare Realtime TURN is the fallback. A desktop-to-5G-phone path that could not connect STUN-only connected through it, while a direct desktop pair did not use it. Whether TURN is in use is reported from the selected candidate pair, not from configuration. If credentials can't be fetched, the page says so and connects STUN-only; rooms are never blocked.

TURN credentials:

- the long-lived TURN key stays server-side, in Wrangler secrets, and is never embedded in the public static application,
- the relay Worker's `GET /turn-credentials` route (origin-restricted, not cached) issues short-lived credentials (4 hours) for each connection attempt; pages hold them in memory only and never show them in diagnostics,
- Milestone 8 rate-limits that route per client address (60 a minute; relay README "Limits"). Monitoring TURN usage is still to do.

~~This is not designed in detail until after the networking proof of concept.~~ Details: `relay/README.md`.

Topology is host-and-spoke: each player connects only to the DM's browser.

---

# 22. Security Requirements

## Mandatory

These apply to product behavior (Milestone 5 onward). The development prototypes of Milestones 0–4 have no admission model and must not be exposed as production rooms (§11); the projection, validation, limits and injection rules below apply to them as soon as the corresponding pieces exist.

- high-entropy room invitations
- DM-browser-side admission: password check, lock check, seat validation
- seat claims decided in one place (the DM's browser)
- one active connection per seat in V1
- admission is mandatory: an unadmitted peer receives only admission-related state, and no map state, background, other assets or pings until the DM's browser accepts its join request
- temporary seat-session credentials are high-entropy, random, opaque capability tokens issued and validated by the DM's browser, scoped to one session and one seat, and never derived from seat names, seat IDs, the password or a counter (§8)
- explicit message schema validation on both sides
- reject unknown message types
- reject malformed payloads
- payload-size limits
- map and asset size limits
- rate limiting (relay: connections and signaling messages; host: join attempts, password attempts, pings, all player messages)
- structured-secret omission via the allowlisted projection, proven by tests
- host authority over shared state
- seat credential invalidation after reset/kick
- all credentials discarded at session end, and never reusable in a later session
- short-lived ephemeral rooms
- no DOM injection from player-supplied or relayed data (render as text)
- dependency security review
- ~~no false claims about fog secrecy (§13.2)~~ the fog model is documented accurately: players receive only the player-visible composite, which is stronger than an overlay but claims no absolute secrecy (§13.2)
- the original unobscured map asset is never transmitted to players (§15.2)
- tokens hidden with Visible to Players contribute nothing to what is transmitted: no structured fields, no asset ids, no custom art (§13.3)
- the Battle Map's unsaved working state is never transmitted; only the last explicitly saved map is published (§14)
- **(from Milestone 5) surface ↔ session host messaging is a privacy boundary too:**
  - surfaces post only player-safe publications, player-safe asset bytes and routing metadata. Never drafts, the original map, fog sources, hidden tokens, HP or DM notes;
  - other same-origin tabs can read BroadcastChannel traffic, so seats, passwords and credentials never go on it. They stay inside the session host page;
  - the session host validates every surface message like untrusted input: schema, limits, asset hash and version.
- one session host per browser profile (Web Lock); one room, one seat namespace and one connection per player for all shared surfaces (§4)

## Threat Scenarios to Test

- leaked room URL
- leaked room URL during a livestream
- wrong password attempts
- two users requesting the same seat at the same time
- a malicious client impersonating another seat
- an unadmitted client sending game messages
- malformed WebRTC messages
- oversized payloads
- repeated ping spam
- stale reconnect credentials
- a player attempting unsupported commands
- guessed or forged seat-session credentials
- a player referencing tokens it was not sent
- room access after session end
- structured secrets appearing in any transmitted snapshot
- the original map image, or pixels hidden under fog, appearing in any transmitted background
- a hidden token's data or custom art appearing in any transmitted snapshot or asset
- unsaved Battle Map edits (structured or fog) appearing in anything transmitted
- malformed, oversized or out-of-order asset chunks; bytes that don't match their asset id; references to asset ids that were never sent

---

# 23. Diagnostics

Live Share should expose enough diagnostics to troubleshoot connection failures without exposing sensitive data (no passwords, credentials or invitation secrets in diagnostics).

Useful diagnostics:

- session state
- signaling connected/disconnected
- peer connection state
- ICE connection state
- DataChannel state
- whether a TURN relay is in use
- reconnect attempts
- last protocol error
- structured snapshot revision (last sent / last applied)
- background revision and asset transfer state (assets sent, cached, failed, bytes; counts and ids only, never image content)
- connected seat count
- (from Milestone 5) on the session host: open and active surface publishers per type, their versions, the last committed publication per surface, and the held asset count and bytes
- (from Milestone 5) on each surface: whether a session is running, whether this tab is the active publisher, and the last publication committed by the host

Integrate with the existing DM's Toolbox diagnostics panel where appropriate.

---

# 24. Development Milestones

The order is deliberately thin: prove the network, then prove remote rendering of real state, then build the product UX. Security of the player-safe projection starts in Milestone 1, not at the end.

Milestones 0–4 are development prototypes: they have no seat/admission model, possession of the temporary development room link may be enough to receive prototype state, and they must not be exposed as production-ready public rooms (§11). Admission becomes mandatory with the product room UX in Milestone 5 (5B). In Milestones 0–4 the Battle Map page hosted the room; from Milestone 5 the session host page does (§4, §5.1).

## Milestone 0 — Networking Proof of Concept

No Battle Map integration.

- create room
- join room
- WebRTC offer/answer/ICE
- open an RTCDataChannel
- host sends `"hello"`
- player receives and displays `"hello"`
- clean disconnect

Test manually across the same network, a separate home or network where practical, and mobile data where practical. STUN-only is acceptable.

Exit:

- host and player establish an RTCDataChannel,
- `"hello"` is sent and received,
- this works across at least one real remote-network scenario, not only localhost or the same machine,
- connection failures expose enough diagnostics to tell a signaling failure from an ICE/connectivity failure.

Universal remote-network reliability is not required before TURN exists. Failure on a particular remote network during the STUN-only milestone does not by itself invalidate the architecture; it may indicate that TURN is required.

**Status: complete (2.3.22 and 2.3.23, validated in production on 2026-09-28).** The prototype is `liveshare-dev.html`; the relay, TURN setup and diagnostics are documented in `relay/README.md`.

- Signaling: the Cloudflare Worker + Durable Object relay was deployed and worked in production (room creation, discovery, offer/answer and ICE candidate relay).
- Direct path: a clean Chrome host and a Brave desktop player connected directly (ICE connected, data channel open, `"hello"` received, `usingTurnRelay: false`).
- Remote path: a clean Chrome host and an Android phone on 5G connected through TURN (connection and ICE `connected`, data channel open, `"hello"` received, `usingTurnRelay: true`; the phone's selected pair was `prflx` locally and `relay` remotely over UDP, with all 16 received ICE candidates applied and none pending). The STUN-only build could not connect on that path.
- TURN was pulled forward from Milestone 8 because the real 5G path needed it. It is a fallback only: ICE keeps transport policy "all", a direct path wins whenever one works, and TURN is used only when none does.
- Diagnostics separate signaling, ICE, data-channel and negotiation failures, count every ICE candidate step, and report a browser that gathers no candidates at all. During testing the developer's normal Chrome profile gathered zero candidates (WebRTC blocked in that profile by an extension or setting); that was an environment issue, not an application defect, and is now reported as "WebRTC blocked in this browser".

Remaining networking work stays in its milestones: connection-attempt and credential rate limits (Milestone 8, done: session-host ADR §6.15), room lifetime and reconnect (Milestone 7), and admission (Milestone 5).

## Milestone 1 — Battle Map Share-State Seam

No sharing UI required.

- establish one Battle Map share-state boundary (§6),
- implement the player-safe projection (allowlist),
- unit-test it heavily, including tests that excluded fields are **absent** from the output (HP, max HP, UI/selection state, unrelated saved data),
- emit a small structured snapshot on a single "shareable state changed" signal.

Initially omit: map asset, fog, HP, and any permissions.

Exit: every Battle Map change that players should see produces a new snapshot through the seam, and the projection tests prove what is excluded. *(Milestone 1 as built. Since 2.3.27 such a change produces a new snapshot when the DM saves it (§14).)*

**Status: complete (2.3.24).** The seam is `js/modules/battle-map-share-state.js`, wired into `battlemap.html`:

- `projectPlayerSafeState({ state, persistentMeasurements })` is a pure allowlist projection: schema/version, map size (no image), map transform, grid, and per token only id, position, size, rotation, name (only where its label is shown) and conditions; plus persistent measurements. Every value is coerced to a primitive, so a field added to the Battle Map later is not shared unless it is added to the projection.
- One change detector: after every rendered frame, every `setDirty()` and every `save()`, the seam recomputes the projection and, only if its content differs from the last one, increases `revision` and signals `onChange({ revision })`. Editor-only changes (selection, drag, the DM's pan/zoom, HP, fog, aura, vision cone, token images) never move the revision.
- `window.BattleMapLiveShare` exposes `getPlayerSafeState()` (content plus revision) and `onShareableStateChanged(fn)` for later milestones. Nothing is sent anywhere yet.
- *Superseded in part by 2.3.27:* the seam's source is now the Battle Map's published (last saved) state, checked when a save is published, not after every frame or `setDirty()`. The projection also omits tokens hidden with Visible to Players (§13.3).
- Revisions restart at each page load; Milestone 2 pairs them with its session when it rejects stale snapshots. *(As built in Milestone 2: each player's receiver is scoped to one connection to one host page load; this is the structured snapshot revision, see §14 Revisions.)*

## Milestone 2 — Remote Structured Rendering

- send throttled whole-state snapshots over WebRTC,
- the player renders grid, tokens, conditions and measurements,
- stale revisions are ignored.

No patch/event protocol.

Exit: a player watches the DM manipulate tokens and measurements in near real time. *(Milestone 2 as built. Since 2.3.27 the player sees the DM's changes when the DM saves them (§14).)*

**Status: complete (2.3.25), validated in production.** Beyond the automated tests on localhost, a real-device check over the deployed relay confirmed it: the host Battle Map sends structured state, the player renders it read-only, snapshots arrive and apply correctly, direct WebRTC works, and the TURN fallback works when needed.

- Host: `battlemap.html?liveshare=1` adds a development panel (`js/battlemap-live-share.js`); without the parameter the page is unchanged. It uses only `window.BattleMapLiveShare` (the Milestone 1 seam): Live Share never reads Battle Map state and never reshapes the snapshot. Room and peer handling is `js/modules/live-share/host-session.js`, shared with `liveshare-dev.html`.
- Message: `{v:0, type:'battlemap-snapshot', payload:<seam snapshot>}`, at most 240 KB (`protocol.js`).
- Sending (`snapshot-sender.js`): the current snapshot as soon as a player's channel opens; then, on the seam's change signal, at most one send per 100 ms, reading the seam at send time (latest state wins; the last state of a burst is always sent; never inside the Battle Map's redraw). While a channel has more than 64 KB buffered the player is only marked pending, and gets the then-current snapshot on `bufferedamountlow`.
- Player (`liveshare-dev.html`): `battlemap-snapshot.js` validates each payload and copies only allowlisted fields; a snapshot is applied only if its revision is newer than the last one applied (the seam's revision; a receiver lives for one connection to one host page load). `battlemap-view.js` draws it as SVG in the Battle Map's world coordinates, fitted to the map surface and content (the DM's pan/zoom is not shared). On disconnect the last map stays, marked disconnected.
- Not shared yet: ~~map and token images (Milestone 3), fog (Milestone 4)~~ the player-visible background with fog, and custom token images (both revised Milestone 3); HP.

## ~~Milestone 3 — Asset Transfer~~ (superseded)

> **Superseded after Milestone 2 production validation (2026-09-29)** by the revised Milestone 3 below. Kept for history. The reasons are listed in §32.

- ~~map image transfer~~
- ~~token image transfer: data URLs and locally stored images, plus external images the host browser can fetch and read (same-origin or CORS-enabled)~~
- ~~a decided fallback policy for external token images the host cannot read (§15, §30)~~
- ~~chunking of large binary data, with size limits~~
- ~~temporary player-side asset reconstruction and cleanup~~

~~Exit: a player joining the room sees the current map and every token image the host can transfer, without contacting any other host, and external images the host cannot read are handled by the chosen fallback policy.~~

## ~~Milestone 4 — Fog Synchronization~~ (superseded)

> **Superseded after Milestone 2 production validation (2026-09-29)** by the revised Milestone 4 below. Kept for history.

- ~~trusted-player fog model (§13.2)~~
- ~~fog transferred and rendered on its own channel~~
- ~~throttled fog snapshots~~
- ~~documentation that makes no claim the underlying map is hidden from the player's device~~

~~Exit: fog changes appear for players within an acceptable delay.~~

## Milestone 3 (revised) — Player-Visible Background & Asset Transfer

- host-side composition of the player-visible background: map + fog (painted cover and reveal, fog shapes), in map image space (§15.2)
- a background revision and asset id, separate from the structured snapshot revision
- WebP/PNG encoding, with settings chosen from real battle-map benchmarks
- chunked DataChannel transfer with metadata first, size limits and validation
- content-derived asset ids, a session-scoped player asset cache and deduplication: an asset the player holds is never re-sent (§15.4)
- progressive display: structured map first, background and token art fill in as they arrive (§15.5)
- selective custom token image transfer: user-uploaded art, Character Manager portraits/tokens and other explicitly attached images only; one transfer per distinct image (§15.3)
- fallback to the structured token marker and name whenever an image is unavailable or fails
- a deliberate extension of the Milestone 1 allowlist with exactly two references, `background: { assetId, revision }` and token `assetId: null | id` (§13.1); networking still consumes only the seam's output and never reaches into canonical Battle Map state
- no fog editing optimization yet: frequent fog edits simply recomposite and resend the whole background, throttled ~~(Milestone 4 improves this)~~ *(since 2.3.27 the Battle Map composites only when a save is published, §16)*

Not in scope: a vision or visibility system (§13.4), dirty-region/tiled/delta backgrounds, persistent asset caching, product room UX.

Exit:

- the player sees the actual map background,
- the current fog/reveal state is baked into what the player receives,
- the unobscured source map is not sent to the player,
- structured tokens remain independently rendered and updated on top of the background,
- custom token assets transfer only when required,
- repeated assets are not retransmitted,
- ordinary token movement does not trigger background retransmission,
- a real-device test succeeds.

**Status: complete. Implemented in 2.3.26, validated by automated tests, and validated in production on 2026-09-30.**

The production check ran over the deployed relay, direct WebRTC, with the 2.3.27 staged publishing in place. It confirmed:
- the real player-visible background, with the fog baked into the transferred raster;
- custom token art transferred, and default tokens staying marker-only;
- background replacement when saved fog changes;
- staged publication and Visible to Players.

TURN had already been validated in Milestones 0 and 2. A race found by CI after 2.3.27 was fixed in commit bd1ba05: the player asked again for a background the host had just superseded, before the snapshot naming its replacement arrived.

The notes below describe Milestone 3 as originally implemented. Where 2.3.27 changed its runtime trigger, that is marked.

- *Changed in 2.3.27:* the Battle Map no longer drives this preparer from live fog changes. Its inputs are those of the save being published; the publisher calls `flush()` and then `retain()`s what it committed, and the change detector/debounce below (`check()`) has no production caller (§16). As originally implemented:
- Battle Map side (`js/modules/battle-map-share-assets.js`, wired into `battlemap.html` at the seam's three funnels, and only created in Live Share mode, `?liveshare=1`: an ordinary Battle Map composes, encodes and hashes nothing): its own change detector keys only on the background inputs (map image identity and size, fog on/off, a fog-bitmap version bumped wherever the bitmap's pixels change, fog shapes). Token moves, grid, map transform, the DM's view and the structured revision never trigger it. Rebuilds are debounced (250 ms after the last change, at most 1 s apart). A composite whose inputs changed while it was encoding is discarded and rebuilt, so nothing the DM has just covered is published. A failure (an unreadable map, or too large even when scaled down) publishes no background rather than a stale one. While a saved fog bitmap is still decoding, nothing is published; a saved fog bitmap that cannot be decoded fills the fog completely (fail closed) instead of leaving it cleared.
- Composition mirrors the DM's fog (painted bitmap, then cover shapes, then reveal shapes cutting through both). Every pixel with any fog alpha becomes opaque fog, so soft edges and see-through colours never let the map show through. It is done in map image space and placed by the map transform, so moving or scaling the map needs no new bytes.
- Encoding: WebP at quality 0.85, falling back to PNG where the browser cannot encode WebP. Benchmark (`scripts/bench-live-share-background.mjs`, Chromium): a 3072×2048 painted map is 488 KiB (PNG 11.2 MiB) in 0.38 s; a 70%-fogged version 119 KiB; a flat 3000×2000 dungeon 23 KiB (PNG 136 KiB). Limits: 8192 px per side and 16.7 M pixels (larger maps are composed at a reduced scale), 16 MiB per background (retried smaller up to three times), 512 px and 1 MiB per token image.
- Asset ids are the hex SHA-256 of the encoded bytes. Background revision: +1 whenever the published background asset changes (identical pixels keep the revision).
- Custom art: `data:` and `blob:` images (uploads and Character Manager tokens) are re-encoded (which also drops metadata) and transferred. Same-origin URLs (built-in presets) are not. Other origins are read with CORS; anything unreadable keeps the marker. Players never fetch token URLs.
- Protocol (`asset-protocol.js`): player → host `asset-request {assetIds}`; host → player `asset-meta`, then binary chunk frames (1-byte type, 32-byte id, uint32 index, ≤16 KiB payload), and `asset-abort {superseded|unavailable|limit}`. Everything is validated: ids, kind, MIME allowlist, byte length, dimensions, chunk count and index, exact chunk lengths, image signature and hash.
- Possession: the player's session cache (`asset-cache.js`) requests only ids it neither holds nor is receiving, at most 64 outstanding at a time (the rest follow as answers arrive), accepts metadata only for ids it asked for, and makes object URLs only from verified bytes. Only unfinished attempts count towards its retry limit, so a background that comes back later (the same fog state: identical bytes, the same id) is requested and shown again. It keeps the previous background up only while the new one is loading, never once the new one has failed, revokes replaced backgrounds, and releases everything on Leave or session end. Nothing is persisted.
- Priority on the one existing data channel (`asset-sender.js`): chunks are sent only while the channel holds less than 40 KiB, so it never reaches the snapshot sender's 64 KiB "busy" level; snapshots go out at once and queue behind at most ~56 KiB. Transfers resume on `bufferedamountlow` (16 KiB) with a 100 ms timer fallback, one transfer per player at a time. A replaced background is aborted as `superseded`. Each player gets at most 3 full sends of an asset while it stays on the host; the count is dropped when the asset leaves (a replaced background), so its later return is served.
- Not yet (as of 2.3.26): ~~efficient continuous fog painting (a long stroke publishes only after it settles, or at the 1 s maximum wait, and any composite made stale by further strokes is discarded),~~ *(moot since 2.3.27: unsaved strokes are never published)* tiled or dirty-region backgrounds ~~(Milestone 4)~~ *(now only if Milestone 4 profiling shows a need)*, persistent caching.

**Lessons that shaped what came next:**
- Live fog streaming was the wrong trigger for a DM-prepared map. Publishing on explicit Save (2.3.27) keeps unfinished preparation private, and it reduces background work to once per save.
- Asset lifetime has to follow publication, not preparation. Since 2.3.27, published assets stay available until the replacing publication commits.
- Recurring content-derived background ids, and supersession while a transfer is in progress, need explicit handling and tests. Both were found and fixed in review and CI.

## Between Milestones 3 and 4: Battle Map releases (not Live Share milestones)

**2.3.27 — Battle Map staged publishing and Visible to Players (complete, validated in production on 2026-09-30).**
- Save-gated publication: the Save button, Ctrl+S or Save Session publishes; edits stay private until then.
- The saved record is separate from the private working draft, and a reload publishes the saved record, never the draft.
- Per-token Visible to Players, kept by Export/Import.
- Published assets are retained until the replacing publication commits.
- Saves and drafts wait for the map image and fog to finish decoding, so a map is never stored without them.

See §5.4, §6, §13.3, §14 and §16. A follow-up fix (commit bd1ba05) hardened superseded-background handling.

**2.3.28 — Battle Map interaction stabilization (complete).** Supporting fixes with no change to Live Share behavior. Only a measurement gesture that began on the map can store a persistent measurement, and a right-click no longer starts a token drag.

## ~~Milestone 4 (revised) — Live Fog/Visibility Performance & Advanced Synchronization~~ (superseded)

> **Superseded on 2026-09-30**, after Milestone 3 production validation and 2.3.27, by the Milestone 4 below. Kept for history. Its premise was that frequent fog edits must reach players efficiently. That no longer holds: the Battle Map publishes only on explicit Save, so fog is not streamed while the DM paints (§16).

- ~~efficient response to frequent fog edits (continuous brush painting, shape dragging),~~
- ~~recomposition scheduling so fog work does not stall the DM's Battle Map,~~
- ~~background transfer throttling,~~
- ~~dirty-region or tile updates, **only if profiling justifies them**; they are not pre-committed,~~
- ~~integration points for a future visibility mask (§13.4), without building a vision system,~~
- ~~fog-specific UX and performance hardening.~~

~~Exit: frequent fog edits reach players within an acceptable delay without overloading the DM's browser or the data channel, as measured on real maps and devices.~~

## Milestone 4 (redefined 2026-09-30) — Player Presentation Completeness & Performance Profiling

**Status: complete (2026-10-01).**
- **Part A, presentation completeness:** 2.3.29 and 2.3.30.
- **Part B, profiling:** 2.3.31. Report: [live-share-m4-profiling.md](live-share-m4-profiling.md).
- **Real-device validation in production:** desktop host and player, and a phone on 5G.
- **Part C, optimization on evidence:** not required. Whole-background transfer is kept.

*Earlier status, kept for history: "part A … is not yet validated on real devices. Parts B and C are still open, so Milestone 4 is not complete."*

**Objective.** Make the player's Battle Map show the presentation state the DM deliberately makes public, and measure the existing Milestone 3 background and asset pipeline on representative maps and devices before adding any optimization complexity.

**Context.** Since 2.3.27 the Battle Map publishes only on explicit Save (§14, §16). Fog is no longer streamed while the DM paints, so the cost of composing, encoding and transferring a background is paid once per save. Milestone 4 measures that save-to-player path. It does not optimize live brush streaming, which no longer exists for the Battle Map.

### A. Presentation completeness *(done in 2.3.29; player view polish in 2.3.30)*

*2.3.30 follow-up from the manual player check:*
- *Built-in token images by preset id (§15.3).*
- *Player-local pan/zoom, kept separate from the published map transform.*
- *The grid already matched the DM's saved style; it is now tested. It draws over the fog on the player and under it on the DM. That remaining difference is accepted, because drawing the grid under the fog would mean baking it into the background.*

*Outcome: the inventory found only the aura and the vision cone. Both are public for tokens that are Visible to Players. There are no separate share controls, and fog never hides them. Wire form and validation: §13.4.*

- **Inventory.** Inspect the canonical token model and the DM's token renderer for presentation-only overlays the DM sees and players do not. Two are known today (§13.4):
  - the aura: `aura: { radius, color }`, a circle of `radius` grid cells around the token;
  - the vision cone: `visionCone: { range, angle, color }`, a wedge of `range` grid cells and `angle` degrees, pointing along the token's rotation.

  Any other presentation-only token overlay found is evaluated the same way.
- **Decide what is public.** Each overlay is chosen deliberately for V1 or left out. Nothing is shared by default.
- **Extend the allowlist deliberately.** Each chosen overlay becomes a structured field in `projectPlayerSafeState()`:
  - small primitive fields, coerced and range-checked, with colors validated against a strict format;
  - the exact wire form is decided from the canonical fields above;
  - the snapshot version increases as it did for Milestone 3's extension (§13.1), and the player accepts only the version it knows;
  - the player validates the new fields and copies only those.
- **Render as structured overlays.** The player draws them on top of the background (Layer 2, §15.1). They are never baked into the raster.
- **Visible to Players applies.** A hidden token contributes none of these fields (§13.3).
- **Battle Map save gating applies:**

  ```text
  DM changes an aura → private draft only
  Save               → new structured snapshot → the player renderer updates the aura
                       (no background recomposition or retransmission)
  ```

- **Presentation, not visibility.** A vision cone shown to players is an indicator. It does not decide what players can see, does not feed fog or composition, and does not hide or reveal tokens. Milestone 4 does not implement vision-based visibility or line of sight (§13.4, §26).

### B. Performance profiling

Measure the existing pipeline before changing the protocol, on representative maps and devices:

- map dimensions, and composite dimensions after scaling to the limits
- composition time and encode time on the DM's browser, and whether a save makes the DM's Battle Map noticeably unresponsive
- encoded background bytes, and custom token asset counts and bytes
- transfer duration, over direct WebRTC and over TURN
- player reconstruction and apply time, where practical
- save-to-player-visible latency (from the DM's Save to the new background shown on the player)
- whether structured snapshots are delayed behind asset transfer

Representative cases:
- an ordinary dungeon map;
- a painted, high-detail map;
- a heavily fogged map;
- a large map near the practical limits;
- several custom token assets;
- a direct desktop connection;
- a TURN or mobile path where practical.

Existing diagnostics (encode time, bytes, counts) and `scripts/bench-live-share-background.mjs` are the starting point. Results are recorded in this document or a linked report.

**Results (2026-10-01, on 2.3.30): [live-share-m4-profiling.md](live-share-m4-profiling.md).**

The harness is `tests/perf/` with `playwright.perf.config.js`, outside the normal test run. It drives the real pages and times each phase from Save to player-visible. It ran on loopback WebRTC, direct and TURN.

The real-device check followed in production on 2026-10-01: a desktop host and player, and a phone on 5G. Updates appeared promptly, and no meaningful user-visible Save or sync delay was seen.

| Criterion | Observed | Result |
|---|---|---|
| direct Save → visible, about 5 s | loopback 0.47–3.6 s. Estimated on real links 0.5–2.2 s for typical maps, 4–6.3 s for about 3.5 MiB backgrounds below about 20 Mbit/s. Real devices: updates prompt, no meaningful delay seen | pass |
| TURN/mobile, about 10 s | loopback TURN 0.45–3.5 s. Real device: a phone on 5G, updates prompt, no meaningful delay seen | pass |
| main thread, about 200 ms | Synthetic: 0.23–1.9 s per save inside the Battle Map's own save persistence (fog `toDataURL`). Live Share's own synchronous work is at most 142 ms. Real devices: no meaningful user-visible delay | above the synthetic threshold, no observable UX problem; no optimization |
| typical background, about 2 MiB | 40 KiB–1.22 MiB (typical); 3.5 MiB (harsh grain / large) | pass |
| near 16 MiB | at most 3.56 MiB | pass |
| snapshots held back by assets | not reproducible on loopback; pacing design plus an existing browser test; no stale or stuck state on real devices | pass |

**Conclusion (final, after the real-device check):**
- **A. Whole-background transfer remains appropriate. No Milestone 4 part C optimization is required.** No Live Share protocol or architecture change is justified.
- Profiling identified some cost inside the Battle Map's own Save path, but real-device production testing did not reveal a meaningful user-visible delay. No optimization is justified without an observable UX problem.
- The measurement and the idea for a fix are kept in the report in case a real UX problem ever shows up. They are not a planned task.

### C. Optimization only on evidence

Not pre-committed:
- tiled, dirty-region or delta backgrounds;
- multiple asset channels;
- persistent asset caching;
- patch/event synchronization.

Each is introduced only if profiling shows a concrete problem.

**Decision criteria.** These are proposed starting thresholds, confirmed or adjusted when profiling begins. Crossing one on a representative case means investigating that path:
- save-to-player-visible latency for a changed background above about 5 s on a direct connection, or about 10 s over TURN/mobile;
- a save that blocks the DM's Battle Map main thread for more than about 200 ms;
- typical saved backgrounds above about 2 MiB, or any background approaching the 16 MiB limit;
- structured snapshots delayed beyond the existing asset buffer budget (about 56 KiB queued) during a transfer.

**Escalation order.** First tune what exists:
1. encoding quality;
2. the scale limits;
3. moving composition and encoding off the main thread.

Then, if the problem persists, consider structural changes (tiles, dirty regions, deltas, a second channel). If whole-background transfer stays acceptable under the save-gated model, it stays.

### Not in scope

- a vision or line-of-sight visibility system, and any automatic hiding of tokens by fog (§13.4)
- enemy health visibility (§13.3)
- product room UX and admission (Milestone 5), pings (Milestone 6), reconnect (Milestone 7)
- persistent asset caching, unless the measurements above justify revisiting it (§30)

### Exit

- the player renderer shows every Battle Map presentation overlay selected as public for V1;
- the overlay fields are strictly allowlisted and validated on both sides;
- hidden tokens contribute none of them;
- presentation edits stay private until Save;
- saved token, aura and vision changes never retransmit the background;
- representative performance measurements exist and are recorded;
- whole-background transfer is kept or replaced based on that evidence, not on assumption;
- a real-device validation succeeds.

## Milestone 5 — Product Room UX

Only after the underlying networking has proven useful. *(Reconciled on 2026-10-02 with the session-ownership decision, [live-share-session-host-architecture.md](live-share-session-host-architecture.md). Milestone 5 starts by moving session ownership out of the Battle Map, so seats and admission are never built into a surface page.)*

**5A — Session host foundation.** No change players can see.
1. **Spike first:** does a hidden session host tab keep snapshot and asset sending working, in Chrome, Firefox and Safari, with the tab hidden for more than 5 minutes? The result decides between event-driven sending, a keep-visible warning, and the iframe-shell fallback (ADR §9).
   - **Done, 2026-10-02, for Chrome and Firefox:** outcome B.
     - A hidden host stays connected and correct.
     - Only timers slow, to about 1 s, so 5A.3 sends committed publications from the event.
   - Safari: manual check pending.
2. **The session host page:**
   - reuses `host-session.js`, the senders and the protocol unchanged;
   - Web Lock: one per browser profile;
   - the prototype's start, link and end functions.
   - **Implemented on 2026-10-02:**
     - `live-share.html` + `js/live-share-host.js`, with `session-host-lock.js`;
     - `SnapshotSender.sendNow()`, outcome B's event-driven send, which 5A.3's commit handler will call;
     - no surface data yet;
     - the Battle Map prototype host is unchanged until 5A.4.
3. **The surface ↔ host boundary** (BroadcastChannel):
   - registration and liveness;
   - the duplicate-tab rule;
   - version check;
   - publication offer / need / asset / commit, with a host publication store and host-assigned revisions.
   - **Implemented on 2026-10-03** (ADR §6.1), proven with a test publisher; the real Battle Map is unchanged until step 4.
4. **The Battle Map side:** `js/battlemap-live-share.js` becomes a thin publisher adapter.
   - The player wire format is unchanged.
   - The existing browser tests move to "session host + Battle Map" helpers.
   - The Battle Map can close while players keep its last saved map.
   - **Implemented on 2026-10-03** (ADR §6.2). **5A is complete:** every Milestone 4 behavior holds with the session owned by the session host page, and closing or reloading the Battle Map leaves the room and the players' map intact. The Safari hidden-host check is still pending.

*Exit:* the Milestone 4 behaviors all hold with the session owned by the session host page, and closing or reloading the Battle Map leaves the room and the players' map intact.

**5B — Admission / room model** (built in three stages:
- **5B.1:** the admission model and protocol-v1 foundation. Implemented 2026-10-03, released in 2.3.35 (ADR §6.3). Pure modules at first; in production since 5B.2 wired them to real peers.
- **5B.2:** host enforcement and multi-player relay / concurrency. Released in 2.3.36 (2026-10-16; ADR §6.4).
- **5B.3:** the player join flow. Released in 2.3.37 (2026-10-16; ADR §6.5). **5B is complete.**)
- seats, optional password, room lock;
- temporary seat credentials;
- the join flow, with a mandatory admission gate;
- player protocol v1:
  - a generic envelope;
  - session messages;
  - `surface-snapshot { surface, revision, payload }`, with per-surface validators;
- **relay:** raise `maxPeersPerRoom` from the Milestone 0 limit of 1, and scale the host's rate allowance. A generic change, with no game state. (Done in 5B.2: 8 players.)

**5C — Product UX** (implemented 2026-10-16, ADR §6.6; the player join UI came in 5B.3. **Milestone 5 is complete.**)
- polished host controls on the session host page, and the player join UI;
- kick, reset and disable;
- connection status;
- session end;
- Battle Map indicator and "Open Live Share";
- the `beforeunload` warning on the session host.

Milestone 5's items, which 5B and 5C cover:

- DM-created seats
- optional password
- explicit **Join Room** button
- DM-browser seat and password validation
- room lock
- kick
- reset seat
- disabled seats
- polished join UI
- connection status

Exit: a nontechnical user can host and join a session without understanding WebRTC, and the session belongs to the Live Share session host, not to any one Toolbox page.

## Milestone 6 — Player Ping

The first meaningful player-originated interaction, with the host validating, rate-limiting and broadcasting each ping.

*Implemented 2026-12-02 (ADR §6.7; §17). **Milestone 6 is complete.***
- the tap seam sends a ping: a point in Battle Map world coordinates;
- the host checks admission, coordinates and the per-player ping limit, then broadcasts to admitted players only;
- players draw a temporary marker, anchored to the map;
- nothing is persisted or published.

Exit: players can point at the shared map, and every joined player sees it at the same spot, without any player gaining control of map state.

## Milestone 7 — Reconnect / Recovery

- player reconnect with seat reclaim
- **session host** refresh: a relay host grace period and resume token (generic); the session host's `sessionStorage` (room, seats, lock, password verifier, credential verifiers, active surfaces); publications rebuilt from the surfaces still open (§18, ADR §10)
- surface reloads need nothing here: they already work from 5A
- snapshot, ~~fog~~ background and asset resync
- stale credential handling
- clean session teardown

Exit: common mobile/browser disconnects recover without restarting the room.

Progress (Milestone 7 is in progress, not complete):
- **7A.1 (2026-12-03): connected-seat takeover.** A valid current credential now replaces an existing connected transport, not only a disconnected one. The first valid reclaim wins and rotates the credential; anyone presenting the old one gets `invalid-credential`. The old transport is closed quietly, and its later cleanup can't affect the new claim. Reachable at protocol level only until 7A.2 adds the reconnecting player client (ADR §6.8).
- **7A.2 (2026-12-05): player recovery store and automatic rejoin.** The player page keeps its seat id and the host's credential in the tab's `sessionStorage` (one record; strict parse). After a reload or a lost connection it reconnects on a fresh transport and sends one `rejoin-request` once the host's admission state arrives. The rotated credential replaces the stored one. Bounded retry: 0.5 s → 15 s backoff with ±20 % jitter, 120 s while visible, paused while hidden, Try again. Transient and definitive outcomes come from explicit tables; definitive ones (Leave, every `session-ended` reason, `invalid-credential`, no host) clear the record. Only while the DM's page stays open: host refresh is 7B/7C. Revision-floor and asset-cache reset on reconnect are 7A.3 (ADR §6.9).
- **7A.3 (2026-12-05): the player's receive state across connections.** On each new admission (the host's accepted `join-result`, normal or reclaim) the player's snapshot receiver lowers its revision floor, so the host's current snapshot is applied whatever its revision. A recovered host (7C) restarts at 1. Stale protection resumes from there. The asset cache forgets the old connection's transfer state (waiting, partial transfers, hash checks in progress, tries, failures, superseded) and keeps every verified asset and its object URL, so nothing verified is downloaded again. A failed attempt resets nothing. The map on screen and the player's view stay. A page reload still requests every asset again (no persistent asset cache). No host change (ADR §6.10).
- **7A (player reconnect) is complete** with 7A.1–7A.3. Milestone 7 is not: next is 7B, relay grace and resume, opt-in per host (the design correction below), then 7C, host refresh.
- **Design correction for 7B: relay recovery is opt-in.** A host registering the ordinary way keeps today's immediate teardown when it leaves. Only a host that advertises recovery capability gets the grace period, a resume token and `host-away`. A newer relay therefore can't change behavior for older cached hosts or players. The capability mechanism is decided in 7B (ADR §10).
- **7B (2026-12-05): relay grace and host resume, generic and opt-in.** A host registering with `?role=host&recover=1` gets a recovery room: a 256-bit resume token (the relay keeps only its SHA-256) and a 60 s grace. If that host's socket closes without the new explicit `{type:'end'}`, peers stay connected and get `host-away`, new peers may join (`welcome.hostAway`, within the usual 8), and their signals are dropped, never queued. The host takes the same room back with `?role=host&resume=1` and the token as its first frame; the token rotates on every resume (concurrent attempts: exactly one wins), a still-attached old host is replaced quietly, and `peer-joined` is replayed for the peers connected now. An explicit End is immediate. Grace expiry closes peers with 4408. Both leave a 15-minute tombstone, so the id can't be hijacked. Legacy hosts keep the old immediate teardown. Node relay (timers, bounded tombstones) and Cloudflare (Durable Object storage + alarm; survives eviction). HostSession gains `recovery` (default false), `resume()` and an explicit end. Validated once on the real Cloudflare runtime (`wrangler dev`), including a workerd restart over persisted storage; that run caught and fixed an entrypoint export workerd rejects. **The production Live Share host does not opt in yet:** closing or reloading it still ends the session. 7C owns the host's `sessionStorage`, seat restore, the product UI and actually recovering the host page (ADR §6.11).
- **7B is complete.** Milestone 7 is not: next is 7C, host page refresh recovery.
- **7C.1 (2026-12-05): admission export/restore and verifiers, no storage yet.**
  - The admission model can export a JSON-safe recovery record (`exportRecoveryState()`: the next seat number, the lock, the password verifier and the seats with each claim's credential verifier) and restore one strictly (`createAdmissionModel({ recoveryState })`, all or nothing).
  - Raw seat credentials are not kept, even in memory: the host keeps SHA-256 of each (64 hex characters), and the raw value only goes out in `join-result`.
  - The room password is not kept either: the host keeps a PBKDF2-HMAC-SHA-256 verifier (600 000 iterations, about 58 ms in Chromium 143; a fresh 16-byte salt per Set; exact UTF-16 comparison).
  - Restored claims come back claimed-disconnected and are reclaimed with the player's credential, which rotates as usual.
  - Password checks run asynchronously at the session-player edge, on a per-peer queue that keeps each peer's messages in order. The decision stays synchronous and uses the current lock, seat and password: a check made against a password that changed meanwhile is redone, and a peer gone meanwhile is never admitted.
  - No host storage, refresh orchestration, relay change or protocol change. ADR §6.12.
- **7C.1 is complete.**
- **7C.2 (2026-12-05): host refresh recovery.** The DM's Live Share page survives a reload of its own tab.
  - The production host now registers 7B recovery rooms (`HostSession({ recovery: true })`).
  - Its recovery record (room id, the relay's current resume token, grace, `savedAt` and the 7C.1 verifier-only admission state) lives in the tab's `sessionStorage` (`dmtoolbox.liveShare.hostRecovery.v1`), rewritten whole after every seat, claim, credential, lock or password change, after each resume and on a 15 s heartbeat. Strictly parsed; anything invalid is removed and never used.
  - Reload, close or navigation without End is a recoverable absence: no `session-ended`, no relay `end`. The relay holds the room for its grace. The reloaded page restores the admission model before the resume socket opens, resumes the SAME room (same join link), saves the rotated token at once and tells open surfaces the session runs, so an open Battle Map offers its saved map again (no Save needed; drafts and hidden tokens stay private). A Battle Map closed before the reload must be reopened ("Nothing is being shared…").
  - Players: "The DM's Live Share page is reconnecting…" while the host is away, on their kept relay socket (no retry loop). The resumed host's fresh offer is taken on that socket and they reclaim their seats by themselves (7A). If the page doesn't come back, the relay's expiry (4408) ends it: "The DM's Live Share page didn't come back, so the session ended."
  - Explicit End removes the record and the marker before any network teardown, and is never recoverable. A record that is expired, corrupt, refused (4403) or unreadable never starts a room by itself: "Could not recover the previous Live Share session." with Start Session.
  - A non-secret `localStorage` marker (`{v, until}` only) makes a second Live Share tab step aside while the owner reloads. A second tab can't take over the owner's session (no access to its `sessionStorage`); an owner that crashes without returning leaves the room to expire.
  - If `sessionStorage` can't be written, the session runs and the page says refresh recovery is unavailable; a reload then ends it as before.
  - Several reloads in a row work (token and credentials rotate each time). No publication, asset, revision, peer id, raw credential or password is stored. No relay or protocol change, no session epoch. ADR §6.13.
- **7C.2 is complete, and with it 7C (host refresh).** Every listed Milestone 7 item now has an implementation: player reconnect (7A), relay grace and resume (7B), host refresh (7C), resync (7A.3, surface republication), stale credentials (7A.1/7C.1), clean teardown (explicit End). Milestone 7 is not marked complete until a final hardening pass (real devices and networks against the exit criterion) is done.
- **7D (2026-12-05): recovery hardening.** A new real-peer spec attacks 7A–7C together, each test aimed at one invariant (ADR §6.14). The areas:
  - repeated player and host recoveries, with counts of sockets, peer links, listeners and timers;
  - failure races, and the grace deadline both ways;
  - an unreachable relay, for the DM page and for a player;
  - End racing a reload, a crash with no `pagehide`, a queued second tab;
  - stale credentials and tokens after several rotations;
  - storage that fails mid-session or right after a resume;
  - password, lock and seat changes across reloads;
  - privacy across republication, a large map image, pings and leaks after End.

  It also checked the specs against 11 deliberate code breaks (8 caught; the other 3 are blocked by another check) and ran the recovery specs on the Cloudflare runtime (workerd).

  **Two pre-existing Firefox defects were found and fixed,** each with a test that fails without its fix:
  - A Firefox player stayed on "connected" when the DM's page went away: `PeerLink.close()` threw on a closed connection.
  - Leaving the DM's page in Firefox ended the session: Firefox closes the page's sockets with 1001 before `pagehide`.

  No relay or protocol change.
- **Milestone 7 is not complete.** Its exit, "common mobile/browser disconnects recover without restarting the room", holds in Chromium on both relay runtimes. It has not been shown on:
  - real mobile devices and networks (none were available);
  - Safari (Safari hidden-host manual validation remains unavailable);
  - Firefox end to end: players in Playwright's Firefox here take too long to connect for the specs. The two Firefox recovery paths themselves were checked directly.

  Those checks remain before Milestone 7 can close.

## Milestone 8 — Production Networking Hardening

- ~~TURN integration and credential handling~~ (done early, in Milestone 0: §21); remaining TURN work is rate limiting `/turn-credentials` and monitoring TURN usage
- abuse and rate limiting at the relay and the host
- payload limits
- browser/network compatibility testing (§25)
- signaling deployment reliability
- diagnostics

Exit: typical home, mobile and remote-table setups connect consistently.

**Outcome (2026-12-11; session-host ADR §6.15, relay README "Limits"):**
- **Limits:** a per-room peer-join bucket (32, then one every 2 s), resume handshakes that evict their oldest waiting socket, `/turn-credentials` at 60 a minute per client address (`429`, `retry-after: 60`), the Node relay refusing disallowed browser origins like the Worker, and at most 128 remote ICE candidates per peer link. Everything else remotely influenced was already bounded; each bound is tested at its boundary.
- **Fixed:** a dead relayed connection that Chromium reports only as `connectionState: "failed"` now ends the peer link, so the player reconnects instead of waiting forever; host recovery no longer recomposes the background; a player whose DM page is away fetches fresh TURN credentials for the next link; a `429` from `/turn-credentials` is explained.
- **Measured, not changed:** an 11.2 MiB background completes over direct WebRTC and over TURN, unshaped, at 50 Mbit/s and 20 ms, and at 10 Mbit/s and 40 ms (20–60 s); a player reconnect or a DM page reload mid-transfer converges, at the cost of one more partial background. The 2–4 s delay first seen in 5A.1 was measured on a same-machine (loopback) direct connection, in the transport, together with the operating system refusing Chrome's sends; a direct connection between two machines has not been measured. Documented rather than changed.
- **Responsiveness (T2, split in review on 2026-12-11):** (a) the app hands saves and pings to the data channel within 10 ms (measured 0–4 ms on both pages), with asset data ahead of them bounded by one budget plus one chunk; (b) on the healthy TURN paths measured, saves and pings arrived within about a second during a transfer; (c) on the degraded reference link (case 6) ping round trips were 553–829 ms median and 1336 ms worst during a transfer, about 183 ms idle, every ping delivered: ordered-stream head-of-line blocking behind the bounded backlog, not app queueing. T2(c) is descriptive, with no numeric limit.
- **Degraded reference link (case 6):** forced TURN, each browser's leg at 10 Mbit/s, 40 ms and seeded random 1% loss (about 80–90 ms and 2% end to end). The bounds (map usable within 10 s, background within 300 s, no spontaneous reconnect, no duplicate chunk, no stall) were agreed in review after the first case-6 measurements, not before; three runs met them (map 5.7–7.0 s, background 229–242 s, saves 125–464 ms).
- **Chronology:** no numbered thresholds existed when profiling began. T1–T5 were first written after the corrected-harness measurements (and at first wrongly labelled "defined before deciding"), then T2 and T3 were corrected in review; ADR §6.15 records the sequence, including the 240 s test timeout that case 6 first exceeded.
- **Live Share is reachable (2.4.0, pulled forward from Milestone 9):** the Battle Map's **Live Share** button, next to Save, opens the existing Live Share page (`live-share.html`) in a new tab or focuses it, and never opens a second one while one is open. *(2.4.1: it now opens the Live Share panel on the Battle Map instead; see below.)* Milestone 9 still owns the site-wide navigation entry, the public page names and the experimental framing.
- **Exit criteria:** all 19 Milestone 8 exit criteria pass under the thresholds as corrected in review (ADR §6.15). The planning exit above ("typical home, mobile and remote-table setups connect consistently") is met only as far as it was tested: Chromium on one Windows machine over direct and TURN paths, both relay runtimes; real mobile, Safari and two-machine validation were not performed.
- **Test infrastructure:** the local `node-turn` server had three defects that killed every relayed browser link after about 40 s; they are corrected in the test helper (relay README), and all TURN measurements were retaken.
- **Not adopted** (no measurement called for them): resumable or tiled transfers, delta backgrounds, extra data channels, server-hosted assets, server-authoritative state, a WebSocket fallback.
- **Not covered:** Safari, iOS, Android and real mobile networks (the Milestone 7 manual validation is still open), Firefox beyond Milestone 7D, and any two-machine measurement. Monitoring TURN usage is still to do.

### Post-2.4.0 Live Share UX pass (2.4.1, 2026-12-11; ADR §6.16)

Real use of 2.4.0 showed two problems: running a session meant managing a second tab, and a player's ping ("DM, look here") never reached the DM.
- **The Live Share panel:** the Battle Map's **Live Share** button opens a panel (right side; a bottom sheet on phones) holding the Live Share page itself, embedded. The DM opens it, makes a change and closes it; Live Share keeps running. Session authority does not move: the embedded page is the session host exactly as in its own tab (Web Lock, room, players, recovery record), and the Battle Map still only publishes over the surface boundary. A Battle Map reload takes the session back through the Milestone 7 recovery. `/live-share` still works on its own; the Web Lock keeps one host.
- **Pings on the DM's map:** an accepted ping also goes to the DM's active Battle Map, with the seat name from the host, drawn at its map point for about 3 s, panel open or closed. Never stored or replayed.
- **Not part of it:** no relay change, no networking change, no Milestone 9 work (navigation entry, page names, experimental flag). Safari, mobile and two-machine validation are still open.

## Milestone 9 — Experimental Release

Ship behind an experimental flag with documentation (including the ~~fog trust model~~ composited-background fog privacy model (§13.2) and a privacy explanation) and a troubleshooting guide. Use it at real tables and collect failure reports before expanding scope.

Also part of it (from 5C): the entry to Live Share in the site navigation, and the public names of the Live Share pages (the player page is still `liveshare-dev.html`).

## Milestone 10 — Stable V1

Promote to supported functionality only after real session use demonstrates acceptable reliability.

---

# 25. Testing Strategy

## Unit Tests

- player-safe projection: allowlisted fields present, excluded fields absent
- share-state seam: every published change is signaled; non-shareable changes need not be. For the Battle Map, publication happens only on a successful save, and unsaved changes never signal (2.3.27)
- protocol validation and malformed message rejection
- structured snapshot revision ordering (stale and duplicate snapshots ignored)
- background revision independent of the snapshot revision (saved token moves never change it; saved fog changes always do)
- Battle Map publication: capture at save time, structured state and background committed together, newest save wins, published assets retained until the next commit
- Visible to Players: a hidden token is absent from the projection (no id, fields or asset id), and its custom art is never prepared
- player asset cache: superseded and recurring background ids, abort accounting
- background composition: hidden areas opaque; no original-map pixels under fog in the encoded output
- asset ids, chunk reassembly and validation, session cache and deduplication
- seat transitions (claim, kick, reset, disable)
- password admission and throttling
- room locking
- seat credential validation

## Integration / Browser Tests

The existing Playwright harness can run the DM and several players as separate browser contexts, with a local signaling relay started alongside the test web server.

- host creates room
- player connects and joins
- multiple players join
- two players requesting the same seat
- password failure
- locked room
- kick and reset seat
- reconnect
- host refresh
- session end
- asset transfer (background and custom token images; repeated assets not re-sent)
- progressive rendering (structured map shown before any asset arrives; failed assets fall back to markers)
- snapshot and fog synchronization: saved fog changes arrive as a new player-visible background
- Battle Map staged publishing:
  - unsaved structured changes are not transmitted;
  - unsaved fog changes produce no player-visible background update;
  - Save publishes coherent structured state and assets;
  - a failed save publishes nothing;
  - a late joiner gets the last saved map;
  - a draft restored after a reload never becomes the published state;
  - edits made while the saved map is still loading are not published.
- Visible to Players:
  - hidden tokens and their custom art are absent from everything sent;
  - Export/Import keeps the setting;
  - legacy maps without the flag stay visible.
- background recurrence (the same fog state back) and superseded backgrounds mid-transfer
- player presentation overlays (auras, vision cones), since 2.3.29: present only for visible tokens, published only on save, no background retransmission
- player pings

## Adversarial Tests

Treat every player client as untrusted:

- messages before admission
- fabricated seat IDs and token IDs
- replayed credentials
- malformed JSON
- giant messages
- rapid repeated messages
- out-of-order revisions
- malformed, oversized or mismatched asset chunks

## Environment Tests (manual)

- same Wi-Fi, separate networks, mobile data, VPN, restrictive NAT
- Chrome, Edge, Firefox, Safari
- Android, iOS, desktop
- direct connection and TURN relay fallback

---

# 26. Future Battle Map Possibilities

After read-only sharing is proven stable, each evaluated individually rather than treated as a required roadmap item:

- ~~per-token Visible to Players toggle~~ (implemented in 2.3.27, §13.3)
- enemy health visibility options
- assigned token control / DM-configurable token permissions
- player measurement tools
- player cursor indicators
- optional map-follow mode
- co-DM role
- asset caching beyond one session (session-scoped caching is part of Milestone 3)
- incremental synchronization, if profiling justifies it
- actual visibility / line-of-sight automation: a vision system that decides which map pixels and tokens players may see, feeding host-side composition and the projection (§13.4). Not part of V1 or Milestone 4.

---

# 27. Initiative Tracker Extension (Future Scope)

The Initiative Tracker is the only planned second Live Share surface. It is not designed or implemented now.

When it is, it joins the existing Live Share session rather than starting its own:

- **It doesn't own a WebRTC session.** It is a surface publisher. It publishes through the Live Share session host page (§5.1, §5.8), which already owns the room, the seats and every player's connection.
- **Players join once.** The session host multiplexes the Battle Map and the Initiative Tracker over each player's existing connection, under the same seats, password, lock and credentials. There is no second room, link, admission or TURN connection.
- **It has its own player-safe projection,** applied before anything leaves the tracker page, with its own schema, validator and revision stream.
- **It reuses the same host-authoritative, whole-snapshot synchronization.**
- *(Wording before 2026-10-02: "reuse the same room, the same WebRTC connections". That meant the session's connections, not the tracker page owning or sharing `RTCPeerConnection` objects, which browsers do not allow.)*

It does **not** reuse the Battle Map's save gating. The Initiative Tracker has no explicit Save workflow, so it publishes its player-safe state to the session host as soon as its authoritative tracking state changes (§14). Save-gated publication is a Battle Map policy, not a Live Share one.

What players see while the tracker page is closed (its last state, marked not live, or the panel hidden) is decided with the tracker's design. Live Share only provides the generic surface availability (ADR §11). Nothing here is implemented now.

The player view is a filtered, read-only projection initially.

Potential shared state:

- combat round
- active and on-deck combatant
- initiative order
- public names
- public conditions
- concentration indicator where appropriate
- player HP where appropriate
- configurable enemy health information

Possible DM options:

```text
Show turn order            Yes
Show round number          Yes
Show conditions            Yes
Show exact player HP       Yes
Show exact enemy HP        No
Show enemy health state    Optional
```

Players should not initially be able to edit initiative, change HP, apply conditions, advance turns, edit combatants, alter legendary actions, or see DM notes.

---

# 28. Pages That Remain Local

These do not justify realtime shared state:

- **Character Manager** — character ownership and state stay with the person managing the character; realtime sync adds privacy, ownership and conflict concerns without enough table benefit.
- **Journal** — contains substantial DM-private information and spoilers. If handout sharing is ever wanted, it should be deliberate one-way sharing, not Journal synchronization.
- **Encounter Builder** — DM preparation state with no need for continuous player synchronization.
- **Compendium** — players can use their own Compendium.
- **Generators** — results do not need continuous shared state; any result sharing would be a lightweight one-time share.

---

# 29. Definition of Success

## Early milestones (0–4)

Before any product UX is built, the early milestones should answer:

- Does the signaling architecture work?
- Can direct WebRTC connections succeed in representative environments?
- Are connection failures diagnosable (signaling vs ICE/connectivity)?
- Does the player-safe state and rendering model work: does a player see the DM's Battle Map (structure, then the player-visible background with fog and custom token art) promptly (for the Battle Map since 2.3.27: promptly after each Save), and does the projection provably exclude structured secrets?
- Does the feature still look viable once TURN requirements are understood?

*Answered so far:*
- *Milestones 0–2 showed that the signaling architecture works, that direct connections succeed and failures are diagnosable, that TURN (added in Milestone 0) closes the gap on networks where direct connections fail, and that structured rendering works in production.*
- *Milestone 3 showed in production that the player-visible background with fog baked in and custom token art work, together with 2.3.27's save-gated publication and Visible to Players.*
- *Milestone 4 answers whether the presentation players see is complete, and whether the background pipeline performs well enough on representative maps and devices.*

STUN-only connection failures are not automatically a failed product experiment if the evidence indicates the remaining gap is TURN traversal rather than a flaw in the application architecture. If the answers show an architectural problem, the roadmap is reconsidered before investing in room UX.

## Stable V1

Battle Map Live Share is stable when, after network hardening (Milestone 8), it shows acceptable real-world reliability, and:

- the DM can create a room in a few clicks, on one Live Share session page that clearly keeps the session running,
- closing or reloading the Battle Map page does not end the room or blank the players' map,
- players can join from one URL without accounts,
- predefined seats work, and seat claims cannot race or overwrite each other,
- optional password protection works,
- the DM can lock the room and kick/reset seats,
- players see the correct map state, ~~map and token assets, and fog~~ the player-visible background (map with fog baked in) and custom token art,
- structured hidden information is never transmitted, including tokens hidden with Visible to Players and their art,
- unsaved Battle Map edits are never transmitted; players see the last explicitly saved map,
- the public presentation overlays chosen in Milestone 4 (auras, vision cones) appear for visible tokens,
- player pings work,
- players reconnect after ordinary temporary disconnects,
- the session disappears cleanly when ended,
- the DM remains authoritative,
- the existing local-first application is unchanged outside Live Share,
- the feature works for a typical 4–8 person table,
- the experience remains substantially lighter than using a full VTT.

---

# 30. Open Decisions

Intentionally unresolved until the relevant milestone:

- ~~**Signaling provider**~~ — decided in Milestone 0: Cloudflare Workers + Durable Objects (one Durable Object per room), with a local Node relay speaking the same protocol for development and tests.
- ~~**TURN provider and credential mechanism**~~ — decided in Milestone 0 (earlier than planned, because a real mobile-data path needed it): Cloudflare Realtime TURN. The relay Worker's `/turn-credentials` route mints 4-hour credentials from a TURN key held in Wrangler secrets. Milestone 8 rate-limits that route per client address.
- ~~**Fog encoding/compression** — image format, resolution, whether painted fog and fog shapes are combined or sent separately (Milestone 4).~~ Superseded on 2026-09-29: fog is baked into the player-visible background, so painted fog and fog shapes are always combined, and the question becomes background encoding (next item).
- ~~**Background encoding and limits**~~ — decided in Milestone 3 from the benchmark: WebP quality 0.85 with PNG fallback; 8192 px per side, 16.7 M pixels, 16 MiB. ~~recomposition debounced at 250 ms with a 1 s maximum wait. Still to tune with real maps and devices (Milestone 4).~~ Since 2.3.27 the Battle Map composites once per published save, so the debounce no longer applies. The settings are revisited only if Milestone 4 profiling shows a need.
- ~~**Asset caching strategy** — whether and how to hash/cache assets across reconnects (after Milestone 3).~~ Partly decided on 2026-09-29: content-derived asset ids and a session-scoped player cache with deduplication (Milestone 3, §15.4). ~~Still open: the hash and id format~~ Decided in Milestone 3: the id is the hex SHA-256 of the encoded bytes. **Persistence beyond a session stays deferred** unless Milestone 4 measurements justify revisiting it. *(They didn't: Milestone 4 found no need, 2026-10-01.)*
- **External token-image fallback** — what happens for an external token image the host browser cannot fetch or read because of CORS: require the DM to import/store it locally before sharing, show players a placeholder, allow direct third-party loading only as an explicit privacy tradeoff, or another approach (Milestone 3). *Default since 2026-09-29: players never fetch external URLs, and such a token falls back to its structured marker and name (§15.3). Still open: whether to also offer the DM an "import locally" action.*
- ~~**What counts as a custom token image**~~ — decided in Milestone 3: `data:`/`blob:` images (uploads, Character Manager tokens) are custom; same-origin URLs (built-in presets) are generic; other origins are transferred only if CORS lets the host read them.
- ~~**Asset transfer on the data channel**~~ — decided in Milestone 3: one channel, with chunks sent only within a 40 KiB buffer budget below the snapshot sender's 64 KiB busy level, so snapshots are never held back by assets.
- ~~**Auras and vision indicators in the projection**~~ — decided in 2.3.29 (Milestone 4): both are public for visible tokens, with no separate share controls. The wire form is `aura: null | { radius, color }` and `visionCone: null | { range, angle, color }` (§13.4).
- ~~**Token visibility**~~ — decided and implemented in 2.3.27: a per-token `visibleToPlayers` flag. `false` omits the token and everything about it; a missing flag means visible; Export/Import keeps it (§13.3).
- ~~**Battle Map publication policy**~~ — decided in 2.3.27: the Battle Map publishes only its last explicit save. The draft is a separate private record, and a reload publishes the saved record. The policy is the Battle Map's; generic Live Share and the future Initiative Tracker are not save-gated (§14).
- ~~**Published-asset lifetime**~~ — decided in 2.3.27: the host keeps the assets of the published state until a newer publication commits, then releases those no longer referenced. There is no history of old backgrounds (§15.4).
- ~~**Tiled, dirty-region or delta backgrounds; multiple asset channels; patch/event synchronization** — not planned. Each is considered only if Milestone 4 profiling crosses its decision criteria (§24).~~ Decided in Milestone 4 (2026-10-01): none of these.
  - Profiling and the real-device check found no Live Share bottleneck, so whole-background transfer is kept.
  - Any of these would be reconsidered only after an observed real-world problem.
- **Snapshot throttle interval** — 100 ms in Milestone 2 (`SNAPSHOT_INTERVAL_MS`), to be tuned with real use.
- **Payload and asset size limits** — maximum ~~map image,~~ background composite, custom token image and message sizes (Milestones 3 and 8). The structured-message limit is already 240 KB (Milestone 2). The background and token-image limits were set in Milestone 3: 16 MiB per background, and 512 px and 1 MiB per token image. Milestone 8 added the remaining relay- and host-side abuse limits (relay README "Limits", session-host ADR §6.15).
- ~~**Seat-session credential generation**~~ — decided in 5B.1: 32 bytes from Web Crypto `getRandomValues`, base64url (43 characters), no dependency (ADR §6.3).
- ~~**Share-state seam mechanism**~~ — decided in Milestone 1: change detection by value. The seam recomputes the allowlisted projection at three existing funnels (each rendered frame, `setDirty()`, `save()`) and signals only when the player-visible content differs, instead of adding a notifier call to each of the ~40 mutation sites. *Changed in 2.3.27: the seam's source is the Battle Map's published (saved) state, and it is checked when a save is published.*
- ~~**Host grace period and room lifetime**~~ — decided in 7B: a 60 s host grace for opted-in recovery rooms, then expiry (players get 4408); an ended or expired room leaves a 15-minute tombstone so its id can't be reused.
- ~~**Who owns the Live Share session across Toolbox pages**~~ — decided on 2026-10-02 ([live-share-session-host-architecture.md](live-share-session-host-architecture.md)):
  - a dedicated, visible session host page owns the room, the connections, admission and the session's lifetime;
  - the Battle Map and the Initiative Tracker are surface publishers over same-origin messaging.
  - Rejected:
    - the Battle Map as permanent owner;
    - per-surface rooms;
    - an iframe shell (kept as the fallback).
- ~~**Hidden session host tab behavior** — **must be settled first in Milestone 5A, by a spike** (ADR §9). It decides between event-driven sending, a keep-visible warning, and the iframe-shell fallback.~~
  - Settled on 2026-10-02 for desktop Chrome and Firefox: outcome B, with the architecture unchanged. Committed publications are sent from the BroadcastChannel event, with timers only for coalescing.
  - **Safari still needs its manual check** (ADR §9).
- ~~**Session host page name and URL, and the product player page** — Milestone 5A/5C.~~ The session host page is `live-share.html` (5A.2). The player page stays `liveshare-dev.html` through Milestone 5 (decided in 5C): renaming it changes only the join link's path, so the public names of both pages are set together with Live Share's entry in the site navigation, at the experimental release (Milestone 9).
- **Duplicate surface tabs** — recommended: the most recent registration is the active publisher, plus an explicit "publish from this tab" (Milestone 5A).
- ~~**Persisting a closed surface's publication across a session host refresh**~~ — decided in 7C.2: no. A Battle Map closed before the reload must be reopened.
- **What players see when the Initiative Tracker page is closed** — decided with the tracker's design (§27).

---

# 31. Product Position

Live Share should not change the identity of The DM's Toolbox.

> **A local-first tabletop toolkit with an optional lightweight live tactical sharing layer.**

Battle Map (and later Initiative Tracker) Live Share lets players see — and minimally interact with — tactical state the DM is already managing. It does not turn The DM's Toolbox into a centralized cloud VTT, and it does not move campaign data off the DM's device.

---

# 32. Superseded Design — Original Asset/Fog Approach

**Superseded after Milestone 2 production validation (2026-09-29).** The sections below are the original text of §13.2, §15 and §16, kept unchanged for history. The superseded Milestones 3 and 4 remain in §24, struck through. The current design is in §13.2, §13.4, §15, §16 and the revised Milestones 3 and 4.

Why it was replaced by the host-composited player-visible background:

- **A simpler player asset model.** The player gets one background raster plus optional custom token images, instead of a map asset and a fog overlay kept in step with each other.
- **Stronger fog privacy.** The player no longer holds the unobscured map; hidden terrain is not intentionally transmitted as part of the Live Share view (§13.2).
- **Less duplication.** Map and fog are no longer transferred as two separate assets and recombined on every player.
- **Dynamic overlays stay cheap and independent.** Tokens, names, conditions, auras and measurements remain small structured state, so moving them never touches the raster.

## 32.1 Original §13.2 — Fog of war (trusted-player model)

For the initial implementation:

- the complete map image may be transferred to the player,
- fog is transferred separately and drawn over the map in the player client,
- a technically motivated player may be able to inspect the underlying transferred image.

This is a deliberate tradeoff. Fog in Live Share hides the map from normal viewing at the table; it is **not** adversarial information security, and the documentation must not claim it is.

The alternative — sending only pre-composited revealed regions of the map, and re-sending as fog is revealed — is out of scope because of its complexity and bandwidth cost.

## 32.2 Original §15 — Asset Transfer

Images used by the Battle Map exist in the DM's browser, so players need them transferred.

Assets that may need host-to-player transfer:

- the map image,
- locally stored token images,
- token images represented as data URLs,
- externally referenced token images.

Privacy goal: **player browsers should not independently fetch arbitrary external token URLs** when the host can transfer the asset instead. Fetching them directly would make each player's browser contact third-party hosts.

What the host can transfer depends on where the image comes from:

- **Data URLs and locally stored images** can be transferred directly.
- **Same-origin or CORS-enabled external images** can potentially be fetched by the host browser and relayed.
- **Arbitrary third-party images** may block the host browser from fetching or reading the image data, because host-side fetching and repackaging of external URLs is subject to browser CORS rules.

So the host cannot guarantee to transfer every external token image. The fallback for an external image the host cannot read is an open decision for Milestone 3 (§30). Possible policies include requiring the DM to import/store the image locally before sharing, showing players a placeholder, allowing direct third-party loading only as an explicit privacy tradeoff, or another approach chosen during implementation.

Transfer approach:

- transfer assets over the WebRTC DataChannel,
- send metadata before the data,
- split large files into chunks,
- enforce size limits,
- reconstruct each asset as a Blob on the player client,
- render from temporary object URLs,
- discard temporary assets when the session ends.

The signaling relay never receives or stores assets.

A later asset-hash/cache system could avoid re-sending unchanged assets (for example after a reconnect). It is not required for the earliest milestones.

## 32.3 Original §16 — Fog Synchronization

Fog is synchronized separately from the structured snapshot, because painted fog is pixel data, not small objects.

Conceptual model:

- **Structured snapshot** — grid, tokens, conditions, measurements and other small structured state (§14).
- **Fog snapshot** — a compressed/rendered representation of the current fog (painted fog and fog shapes combined, or sent side by side), sent on its own channel, throttled, and not emitted for each individual brush event.

V1 does not require an incremental fog-event protocol. The fog snapshot follows the trusted-player model (§13.2).

The exact fog encoding and compression is an open decision (§30).
