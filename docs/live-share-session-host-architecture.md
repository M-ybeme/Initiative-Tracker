# Live Share: session ownership across Toolbox pages (architecture decision)

*Decided 2026-10-02, before Milestone 5. This record governs Milestones 5 and 7 and the future Initiative Tracker surface. Linked from `DMS_Toolbox_Live_Share_Planning.md` §4, §5, §24 and §27. Implemented: the session host page (5A.2), the surface boundary with the host publication store (5A.3, §6.1), and the Battle Map as a surface publisher (5A.4, §6.2). Milestone 5A is complete; Safari's hidden-host check is still pending (§9).*

## 1. The problem

**The product goal** (planning doc §1, §27): one Live Share room, joined once per player, used by the Battle Map and later the Initiative Tracker. That means:
- one room, one seat/admission model and one password/lock state;
- one temporary credential per admitted seat;
- one WebRTC connection per player.

**What makes this hard:**
- The Battle Map (`battlemap.html`) and the Initiative Tracker (`initiative.html`) are separate pages, often in separate tabs or windows.
- An `RTCPeerConnection` and its data channels belong to the page (browsing context) that created them.
- Two pages cannot both drive one connection.
- Milestone 5 is about to build the long-lived session owner (seats, password, admission, lock, kick/reset, credentials, connection status, session end). Building it into `battlemap.html` would make the Battle Map the permanent owner of Live Share by accident.

## 2. How Milestones 0–4 actually own things (as built)

Traced from the call paths, not the file names:

- **One module does all of it.** `js/battlemap-live-share.js` runs inside `battlemap.html?liveshare=1` and composes:
  - the room: `HostSession`, which wraps `SignalingClient` and one `PeerLink` per player;
  - the snapshot sender and the asset sender;
  - the player message handling;
  - the development panel (Start / Copy link / End / peer list / diagnostics);
  - the session's life: `pagehide` ends it.
- **What it reads from the Battle Map.** Only the seam, `window.BattleMapLiveShare`:
  - `getPlayerSafeState`, `onShareableStateChanged`;
  - `getAsset` / `hasAsset`;
  - `hasPublishedState`, `savedMapProblem`;
  - `getAssetDiagnostics`.
- **Where the published assets live.** Only in the Battle Map page's memory: `BattleMapShareAssets.createShareAssets`, retained by `BattleMapPublication`.
- **Revisions are per page load.**
  - The structured snapshot revision (`createShareStateSeam`) starts at 1 when `battlemap.html` loads.
  - So does the background revision (`createShareAssets`).
  - The player accepts only revisions newer than its last.
- **The relay** (`relay/room-core.mjs`, the same code locally and on Cloudflare):
  - one host socket per room; a second host is refused with `HOST_EXISTS`;
  - when the host's socket closes, every peer is closed with `HOST_LEFT`, so the room ends at once;
  - `maxPeersPerRoom: 1`, the Milestone 0 limit, still in force.
- **The player** (`liveshare-dev.html` + `js/live-share-dev.js`):
  - one page, which is both the Milestone 0 "hello" host (no `#room`) and the player (`#room=…`);
  - it routes `battlemap-snapshot` and `asset-*` messages;
  - it keeps nothing in `sessionStorage` or `localStorage`.
- **Nothing in Live Share uses `sessionStorage`**, so a reload of either side ends the session.

Classification:

| Code | A: generic Live Share infrastructure | B: Battle Map-specific | C: tied to `battlemap.html` only because it was a prototype |
|---|---|---|---|
| `relay/*` (room core, Node relay, Worker, TURN credentials) | A (`maxPeersPerRoom: 1` is a Milestone 0 limit) | | |
| `live-share/signaling-client.js`, `peer-link.js`, `ice-config.js`, `room-id.js`, `config.js` | A | | |
| `live-share/host-session.js` (room + one link per player) | A | | |
| `live-share/snapshot-sender.js` | A (throttle, backpressure, latest wins) | imports `encodeBattleMapSnapshot` | |
| `live-share/protocol.js` | A (envelope, size limit) | routes `battlemap-snapshot` to its validator | |
| `live-share/asset-protocol.js`, `asset-sender.js`, `asset-cache.js` | A (ids, chunks, pacing, cache) | asset kinds and limits (`background`, `token`) | |
| `battle-map-share-state.js`, `battle-map-publication.js`, `battle-map-share-assets.js`, `battle-map-token-presets.js` | | B (projection, save gating, composition) | |
| `live-share/battlemap-snapshot.js`, `battlemap-view.js`, `player-view.js` | | B (player side of the Battle Map) | |
| `js/battlemap-live-share.js` | | B: the seam bridge (about 10 lines) | **C: the whole session owner (room, peers, senders, panel, lifetime)** |
| `js/live-share-dev.js` / `liveshare-dev.html` | | | player: prototype page; host mode: Milestone 0 harness, to retire |

So the generic layers are already generic. What is in the wrong place is the composition: session ownership lives in one Battle Map file. Moving it is a relocation of about 300 lines, not a rewrite.

## 3. The browser constraint, checked

A probe (2026-10-02, Playwright, Chromium 143 and Firefox 144):

| Question | Chromium | Firefox |
|---|---|---|
| `structuredClone(RTCPeerConnection)` / `BroadcastChannel.postMessage(pc)` | DataCloneError | DataCloneError |
| transfer an `RTCDataChannel` | DataCloneError | DataCloneError |
| `RTCPeerConnection` in a dedicated worker / a shared worker | no / no | no / no |
| BroadcastChannel transfer list | none (always copies) | none (always copies) |
| 16 MiB `ArrayBuffer` through BroadcastChannel (copy) | 43 ms | 44 ms |
| Web Locks (`navigator.locks`) | yes | yes |

- Playwright's Windows WebKit build has no WebRTC, so Safari wasn't probed.
- The WebRTC spec exposes `RTCPeerConnection` to `Window` only. Transferable data channels are a spec extension, which these engines refused.
- Service workers have no WebRTC.
- The design therefore assumes no worker of any kind can own a connection.

**Consequence.** "The same WebRTC connections" can only mean this: **one browsing context owns the room and all player connections, and every shared Toolbox surface publishes through it.** No page manipulates another page's connection objects.

## 4. Options considered

**Option A: the Battle Map stays the session owner, and the Initiative Tracker talks to it over BroadcastChannel.**
- *For:* least change from today.
- *Against:*
  - The Battle Map becomes a special root page. Closing it, or reloading it after a crash, ends all sharing, Initiative Tracker included.
  - The Initiative Tracker can't share unless a Battle Map tab is open.
  - Milestone 5's seats, password and admission would be built into the wrong owner, and moving them later is exactly the extraction this decision avoids.
  - Every Battle Map reload already ends the room today (`pagehide` → `end()`), so a Battle Map crash costs the whole table its connection.
- It also doesn't escape the hidden-tab issue (§9): when the DM works in the Initiative Tracker, the Battle Map owner is the hidden tab.
- **Rejected.**

**Option B: each surface hosts its own room and connections.**
- *Cost:*
  - two rooms and two join links per player (or a player page juggling two rooms);
  - two seat tables, which kick, reset and lock must keep in step;
  - two passwords and two credentials per seat;
  - two WebRTC and TURN connections per player, doubling TURN use;
  - reconnect handled twice;
  - per-surface seats that can disagree ("Caleb" admitted to the map but not the tracker).
- It directly contradicts "players join once" and "one seat model".
- **Rejected.**

**Option C: a dedicated Live Share session host page.**
- A same-origin, visible page owns the room, signaling, peer connections, data channels, seats, admission, password, lock, credentials, kick/reset, status, session life and protocol routing.
- The Battle Map and the Initiative Tracker are **surface publishers** that talk to it over same-origin messaging.
- *For:*
  - the session's life is independent of any one surface;
  - one obvious owner for the DM to keep open;
  - it matches the existing layering: the generic modules move with the owner, and the surfaces keep their seams.
- *Costs:*
  - one more tab;
  - published assets must be copied to the host;
  - new failure modes: surface liveness, duplicate surface tabs, version skew between tabs;
  - the session host is often a hidden tab.

**Option D, also considered: one "Live Share shell" page that hosts the Battle Map and the Initiative Tracker in same-origin iframes.**
- *For:* one browsing-context tree, direct calls, no copies, and the shell stays visible.
- *Against:*
  - the surfaces would have to work inside an iframe (navigation, Bootstrap modals, keyboard shortcuts, the Battle Map's full-window canvas sizing);
  - the DM couldn't use separate windows or monitors for the map and the tracker;
  - a large UX change.
- **Not chosen for V1.** It stays the fallback if §9's hidden-tab spike shows a hidden host tab can't keep sessions alive. *(The spike, 2026-10-02, showed that a hidden host does keep sessions alive in desktop Chrome and Firefox; Safari is pending, §9.)*

## 5. Decision

**Option C. A dedicated, visible Live Share session host page owns the session; Toolbox surfaces publish to it.**

### 5.1 What the session host is

- **A normal, visible Toolbox page:** `live-share.html` (served as `/live-share`; decided and built in 5A.2, with its module `js/live-share-host.js`). The DM starts Live Share there and keeps the tab open while the session runs. Its header says plainly that this page keeps Live Share running, and that closing it ends the session for everyone. *(7C.2: a reload is recovered; closing it keeps the session for the relay's grace, then it expires. §6.13.)*
- **How it's opened:**
  - from a "Live Share" entry in a surface: Battle Map, later the Initiative Tracker;
  - or directly.
  - Surfaces open it with `window.open(url, 'dmtoolbox-live-share')`, a fixed window name, so a second click focuses the same tab instead of opening another.
  - The host links to the surfaces with fixed window names too (`dmtoolbox-battle-map`, `dmtoolbox-initiative`).
- **Only one per browser profile:** it takes an exclusive Web Lock (`navigator.locks`, for example `dmtoolbox.live-share.session-host`). A second host tab finds the lock held and shows "Live Share is already running in another tab" instead of starting a second room.
- **What lives only in its memory:**
  - the room's signaling socket and every `RTCPeerConnection` / data channel;
  - the seat table, password verifier, lock state and issued credentials (Milestone 5);
  - the current committed publication of each surface, with its assets;
  - the registry of open surfaces;
  - per-player send state.
- **What goes in `sessionStorage`:** nothing in Milestone 5. Milestone 7 adds what host-refresh recovery needs (§10).
- **What never goes to the relay or any server:** seats, passwords, credentials, game state, assets. Unchanged (§2.4, §20).

### 5.2 Invariant: one room, one connection

For one DM Live Share session:
1. exactly one browser-side session owner: the session host page, made exclusive by the Web Lock;
2. exactly one logical room on the relay, with one host socket (the relay already refuses a second host, `HOST_EXISTS`);
3. one seat/admission namespace (seats, password, lock, credentials), owned by the session host;
4. one active peer connection per connected player, created by the session host;
5. every enabled shared surface is multiplexed over that one connection;
6. a surface never creates signaling or WebRTC objects, and never sees seats, passwords or credentials.

The host keeps the per-surface rules intact:
- each surface has its own player-safe projection, schema, validator and revision stream;
- the Battle Map stays save-gated, and the Initiative Tracker will publish immediately;
- there is no global "game revision".

### 5.3 Lifecycle

| Event | Milestone 5 behavior | Milestone 7 and later |
|---|---|---|
| DM opens the session host and starts a room | Takes the lock. Registers the room on the relay. Shows the join link and seats. Asks any open surfaces to announce themselves | — |
| A surface opens (or was already open) | Registers with the host: surface type, instance id, protocol version. If it has a published state it offers it (the Battle Map offers its last save; publishSavedRecord exists already) | — |
| Battle Map Save | Builds the publication on the Battle Map side (as today). Offers it to the host, which takes it only once all its assets have arrived, then sends it to players | — |
| Battle Map closes | It sends `unregister` on `pagehide`. The host marks the surface "not open" for the DM. **The committed publication and its assets stay**: players keep the map, late joiners still get the map and its assets, and nothing new arrives until it reopens | — |
| Battle Map reloads | Unregisters, then registers again and offers its saved state. The host compares by content, so an unchanged map is not a new revision and no assets move | — |
| Initiative Tracker opens or closes (future) | The same generic availability rule. How players see a closed tracker is the tracker's decision, made when it is designed (§12) | — |
| A surface crashes or hangs (no `unregister`) | A heartbeat with a generous timeout eventually marks it "not responding". **Liveness only affects the DM-facing status, never the committed publication** | — |
| Player disconnects | Its link closes and its seat shows "Disconnected" (seat stays claimed). No automatic re-admission | Reconnect with the seat credential |
| Session host reloads | Today's behavior, made explicit: the host socket closes, the relay ends the room (`HOST_LEFT`), players are told the session ended | Grace period and resume (§10) |
| Session host closes (End, tab closed, crash) | The session ends: players get session-ended, connections close, credentials are discarded, surfaces show "Live Share not running" and keep working locally. A `beforeunload` warning protects the host tab (as built in 5C, §6.6: whenever a session is live, players joined or not, since its link may already be out). **As built (5A.4):** End and closing the tab are told to surfaces (`session-status { running: false }`); a **crash is not detected yet**: there is no host heartbeat, so a surface keeps showing "running" (and the Battle Map keeps preparing assets) until the next session page says otherwise. A host heartbeat with a surface-side timeout is a follow-up | — |

## 6. The surface ↔ session host boundary

**Transport:** `BroadcastChannel`, same-origin, between same-profile tabs.
- One **control channel** (`dmtoolbox.live-share.control`) carries registration, discovery, liveness and publication negotiation.
- Each surface type has a **data channel** (for example `dmtoolbox.live-share.surface.battle-map`) for asset bytes, so 16 MiB backgrounds are copied only to the host and to other tabs of the same surface, never to the Initiative Tracker.
- BroadcastChannel copies (no transfer list); measured at about 44 ms for 16 MiB, and paid only for assets the host doesn't hold yet.
- It has no delivery acknowledgement or disconnect event, so the protocol adds acknowledgements and liveness.

**Envelope:**

```text
{ ch: 'dmtoolbox.live-share', v: <boundary protocol version>, type, from: <instanceId | 'host'>, to?: <instanceId>, ...payload }
```

Every message is validated against its type's schema; unknown types and versions are ignored.
- The host validates surface messages as strictly as players validate host messages: the same `validateBattleMapSnapshot`, asset metadata, size limits and hash check.
- Same-origin doesn't mean well-formed: an old cached tab, a bug or an injected script could post anything.

**Surface → host:**
- `surface-hello { surface: 'battle-map' | 'initiative', surfaceVersion, hasPublication }`, on load and in answer to `host-hello`. The instance id travels in the envelope's `from`.
- `surface-heartbeat`: about every 5 s. Browsers throttle it in hidden tabs, to about once a minute, so the timeout is long and only affects status.
- `publication-offer { publicationSeq, structured, assets: [{ assetId, kind, mime, width, height, byteLength }] }`
  - `structured` is the player-safe snapshot content, without a revision.
  - `publicationSeq` increases per instance.
- `publication-asset { publicationSeq, assetId, meta, bytes: ArrayBuffer }`, on the surface data channel, answering `publication-need`.
- `surface-bye`, on `pagehide`.

**Host → surface:**
- `host-hello { sessionActive }`: on start and reload, so every open surface announces itself again.
- `publication-need { publicationSeq, assetIds }`: the content-addressed ids the host doesn't already hold.
- `publication-committed { publicationSeq }` / `publication-rejected { publicationSeq, reason }`, so the surface can show "players updated" or the problem.
- `surface-role { active: true | false }`: the duplicate-tab rule below.
- `session-status { running, players: <count only> }`, for the surface's small status indicator.
- Never seats, names, passwords or credentials.

**Committing a publication**, which keeps 2.3.27's "structured state and background together" rule across pages:
1. The surface offers the structured state and its asset list.
2. The host requests the missing assets; usually none for a token-only save.
3. When every asset has arrived and verified (SHA-256 equals its id, limits respected), the host commits atomically:
   - it replaces that surface's current publication;
   - it assigns the next **host-side** revision for the surface;
   - it releases assets no longer referenced;
   - it sends the snapshot to admitted players.
4. A newer offer from the same instance supersedes an unfinished older one (latest saved state wins).
5. An offer whose instance leaves before completing is dropped; the committed publication is untouched.

**Revisions:**
- The surface's own counters start at 1 on every page load, so the host must not forward them.
- It keeps a per-surface session revision that rises only when the committed content changes (compared by value, like the seam today).
- For the Battle Map it also keeps the background revision monotonic within the session.

**Duplicate surface tabs** (two Battle Map tabs):
- One instance per surface type is the **active publisher**: the most recently registered one, or the one where the DM presses "Publish from this tab".
- The others get `surface-role { active: false }`, show "Live Share is using another Battle Map tab", and their offers are ignored.
- Both edit the same stored map anyway, since the Battle Map persists to one IndexedDB record.

**Version skew:**
- `surfaceVersion` and the boundary `v` must match what the host understands.
- On a mismatch the host ignores the surface and tells the DM to reload that tab; a cached old Battle Map never feeds a new host malformed state.

### 6.1 As implemented in 5A.3 (2026-10-03)

**Modules** (all in `js/modules/live-share/`):
- `surface-boundary.js`: the protocol. Constants, envelope, and the checks of every message in both directions.
- `session-host-boundary.js`: the host side. Registry, roles, liveness and session gating; it relays the store's answers.
- `publication-store.js`: the host publication store. Offer, need, asset, atomic commit, host revisions, asset retention.
- `battlemap-publication.js`: the Battle Map's boundary format. Validation reuses the players' `validateBattleMapSnapshot`; also the conversion to the player wire snapshot.
- `surface-publisher.js`: the surface side. The Battle Map uses it since 5A.4 (§6.2), and so does the boundary's test publisher (`tests/fixtures/live-share-test-publisher.*`, which works only on localhost).
- `live-share.html` / `js/live-share-host.js` run the host side only while the tab owns the Web Lock. A waiting tab never answers surfaces.

**Protocol:**
- **Version and channels:** boundary protocol `v: 1`, marker `ch: 'dmtoolbox.live-share'`. The control channel is `dmtoolbox.live-share.control`; each surface type has a data channel, `dmtoolbox.live-share.surface.<surface>`.
- **Surface types:** `battle-map`, and `initiative` reserved. An Initiative Tracker may register, but the host supports no version of it, so it can't publish.
- **Messages:** as listed above, with these additions:
  - `surface-claim {}`, the "publish from this tab" request. The protocol only: no UI before 5A.4.
  - `surface-role` carries a `reason`: `registered`, `claimed`, `promoted`, `superseded` or `incompatible`.
  - `publication-committed` carries the host `revision`.
  - Rejection reasons are a fixed set: `no-session`, `inactive`, `incompatible`, `stale`, `invalid`, `limit`, `asset-invalid`, `superseded`. Never raw error text.
- **Checks on every message:**
  - The envelope: marker, version, type, sender id format, and the recipient (`to: 'host'` for surface messages; host messages are either broadcast or addressed to one instance).
  - Exactly the fields of the message's type: an unknown field refuses the message. Asset bytes go only on a data channel, as an `ArrayBuffer`.
  - Instance ids identify, they don't authenticate.

**Registration and roles:** one active publisher per surface type. Other tabs stay registered but inactive, and their offers are refused (`inactive`). The host decides with one rule (`takesRole` in `session-host-boundary.js`), checked in this order whenever a tab says hello, whether a new registration or a re-hello:
1. **An active tab that stopped responding** (or is gone) yields to any responding tab.
2. **An active tab with nothing to publish** yields to a tab that has something. An empty tab (still loading, or without a map) never freezes players on old content.
3. **A tab with nothing to publish never takes the role** from a tab that has something.
4. **A manual claim** ("publish from this tab": the `surface-claim` message; the Battle Map's button is 5A.4):
   - It remains authoritative while the claimed tab has a publication to offer. It outranks ordinary registration recency: neither a newly opened tab nor a re-announcing one takes the role from it.
   - An empty claimed tab does not block a publication-bearing tab from becoming active (rule 2). When the claimed tab later has something, its next hello takes the role back.
   - A claim stays with its tab until another tab is claimed. Losing and regaining liveness doesn't erase it: a claimed tab that was replaced while not responding takes the role back with its next publication.
5. **Otherwise, the most recent registration wins:**
   - A newly registered tab takes the role, and every older tab loses any "held back" standing.
   - A re-hello changes nothing, except for a tab **held back** at registration only for being empty. That tab takes the role once it has something, but only while it is still newer than the active tab (an order check, not just the flag).

**What triggers a hello:**
- A tab says hello on load and in answer to `host-hello`.
- A tab that is not the publisher but has something to publish also says hello once, at its next `publish()`, when it hasn't yet told the host. A tab that just lost the role re-arms that: at most one hello per role lost, never one per publish, and heartbeats never trigger it.
- So a publisher that stopped responding while an empty tab was promoted recovers with its next publication, without waiting for a `host-hello`.

**Within one host's lifetime only:**
- A new host (a host page reload, or a waiting tab taking over the Web Lock) starts with an empty registry, so the last tab to answer its `host-hello` wins, as for newly opened tabs.
- Keeping the DM's chosen tab across a host restart, for example with a "was active" hint in `surface-hello`, is a follow-up for 5A.4 / Milestone 7.

**Takeover on bye or silence:** when the active tab says bye or stops responding, the most recently registered other compatible tab that is still responding takes over, preferring one with something to publish. A deactivated tab's pending offer is dropped.

**Registry bound:**
- At most 32 records. A new registration evicts, in order: a closed tab, then a not-responding one, then the oldest open inactive one. Never the active publisher.
- An evicted tab that is still open is ignored (its messages are refused as unregistered) until it says hello again: at the next `host-hello`, or when it has something new to announce.
- There is deliberately no host → surface "please say hello again" request. One would need rate limiting against spoofed ids.

**Liveness (status only):**
- A heartbeat about every 5 s; any message counts as a sign of life.
- After 150 s of silence an instance is "not responding". After a bye it is "closed". A later message brings it back (for example a bfcache restore).
- Either way, only its pending offer is dropped. The committed publication and its assets stay: players keep them and late joiners get them.

**Session gating:**
- Offers are taken only while a room is open (`no-session` otherwise). An offer refused for that reason doesn't count against the tab's `publicationSeq`.
- Opening the room broadcasts `host-hello { sessionActive: true }`. Surfaces announce themselves again, and the active one offers its current state once.
- Ending the session clears the store, revisions included: a new session is a new room with new players.
- Surfaces get `session-status { running, players }`, a count only.

**Offers and the store:**
- **Validation:**
  - `structured` is the player snapshot content without revisions: no top-level `revision`, and the background as `{ assetId }` only.
  - The host checks it with the players' own validator. It also refuses any revision field and any field beyond the allowlist (refused, not dropped), and content too large to send.
  - The asset list must name exactly the assets the content references, each with the right kind, within the Milestone 3 per-kind limits.
  - The total token art of one publication must stay within 64 MiB, a host memory bound. Each token image is at most 1 MiB as before.
- **Assets:**
  - Only missing ids are requested.
  - An asset is taken only:
    - for the pending offer's seq, from its instance, on its surface's data channel;
    - for an id still missing, with exactly the offered metadata and byte length;
    - with the claimed PNG/WebP signature, and a SHA-256 equal to the id.
  - Wrong bytes reject the pending offer. Stale or unrequested ones are ignored.
  - A hash that finishes after its offer was superseded is discarded.
- **Commit:**
  - Once every referenced asset is held, one assignment replaces the committed publication: content, revisions and asset references together.
  - Pending state is never served: the senders read only the committed snapshot and committed assets.
- **Retention:** committed assets stay until the replacement commits. Then anything neither the committed nor the pending publication references is released. A newer offer supersedes an unfinished one (latest wins), and keeps any assets it shares with it.
- **Revisions:**
  - **Snapshot revision:** per surface, +1 only when the committed content changes by value. An identical re-offer, including one from a reloaded tab, commits nothing new.
  - **Background revision:** +1 only when the committed background asset changes. A token-only save keeps it.
  - Both only rise within a session: A → B → A is three revisions.

**Serving players:**
- The host page's `SnapshotSender` reads the committed Battle Map snapshot from the store. A commit calls `sendNow()` from the commit event (outcome B), so a hidden host's timers aren't on the path.
- The `AssetSender` reads `getAsset` / `hasAsset` from the store, and is told `assetsChanged()` on commit, so a replaced background's transfer ends `superseded`.
- The player wire format is the unchanged Milestone 0–4 one, so the Battle Map is the only surface players can be sent until protocol v1 (5B).

**Tests:** `tests/unit/live-share-publication-store.test.js` and `tests/unit/live-share-surface-boundary.test.js`, with an in-memory BroadcastChannel; and `tests/e2e/live-share-surface-boundary.spec.js`, with real browsers, the real host page and the real player page.

**Mutation checks:** each invariant was broken on purpose and a test failed:
- offers from an inactive tab;
- commit before the assets;
- a surface revision trusted;
- a new revision for identical content;
- the background revision bumped on every commit;
- assets released on offer instead of commit;
- no SHA-256 check;
- no byte-length check;
- a late superseded asset accepted;
- an asset for another seq;
- a stale seq accepted;
- a heartbeat timeout or bye clearing the publication;
- a re-hello stealing the role;
- unknown fields dropped instead of refused;
- an asset accepted on another surface's channel;
- any boundary version or recipient accepted;
- the host page using the timer path instead of `sendNow()`;
- after the review: a hash still running at session end committing into the cleared store;
- surfaces counting each other's messages as protocol errors;
- after the second review, the role rule, each change caught by a named test:
  - no hello after a lost role: the silence → return case;
  - a hello on every publish of an inactive tab;
  - stale "held back" standing kept after a newer registration: the A / B / C case;
  - no order check on a held-back takeover: the ordering case;
  - an empty tab taking the role from one with something;
  - an empty active tab freezing sharing;
  - a claim not outranking recency;
  - a claimed tab unable to take the role back;
  - a re-hello stealing the role;
  - a claim not recorded;
- registry eviction preferring open tabs over closed ones, or evicting the active publisher.

The boundary's own "assets only from the active instance" check survives its mutation, because the store's instance check (itself mutation-tested) refuses the same bytes. It is kept as a second guard.

### 6.2 The Battle Map as a surface publisher (5A.4, 2026-10-03)

**What changed:** `js/battlemap-live-share.js` is now the Battle Map's publisher adapter, built on `createSurfacePublisher`. The Battle Map no longer owns a room. It creates no `HostSession`, signaling socket, `RTCPeerConnection`, data channel, TURN request or sender, and it sends nothing to players. All of that is the session page's. The prototype's room code, panel and join link are gone from the Battle Map; nothing in the Battle Map imports a networking module.

**What stays in the Battle Map:**
- the Save gating (2.3.27);
- the saved-record vs draft semantics;
- the player-safe projection and hidden-token filtering;
- the fog-baked background composite;
- custom token art preparation;
- the content-derived asset ids;
- built-in token presets by id;
- its own Live Share status.

**The adapter:**
- **Registration:** it registers as `battle-map` (surface version 1). It says it has a publication when there is a readable saved map (`hasPublishedState`), so the role rule (§6.1) sees a saved map even while its assets are still being prepared.
- **Readiness:** it offers only a publication made with its assets during the current session (`isLiveShareReady`, signalled by `onLiveShareReady`). A state published before the session, without assets, is never offered, nor one whose saved image turns out unreadable when prepared; the panel says why.
- **Offers:**
  - It offers the saved projection, minus the Battle Map's local revisions (`fromProjection`), with the metadata of every asset it references.
  - It never offers a publication whose assets it doesn't hold.
  - It answers `publication-need` with bytes from the seam's `getAsset`.
- **When it offers:**
  - when a save publishes (the seam's change signal);
  - when the session starts;
  - when this tab becomes the publisher (after a takeover or a claim).
- **Never:** the working draft, raw state, the original map, fog sources, hidden tokens, HP, or image URLs.

**Assets follow the session, not a URL flag:**
- **No session:** the Battle Map composes, encodes and hashes nothing, and its projection has no asset references.
- **When the adapter hears a session is running** (`host-hello` / `session-status`), it calls `setLiveShareActive(true)`. The Battle Map then publishes its saved record again from storage, now with its assets, and the adapter offers it. A map saved before the session started is shared without a new save, and an unsaved draft is never part of it.
- **When the session ends,** asset work stops. Saves keep working locally, and the next session prepares the current saved map again.
- **Races:** a reload's own publication and a session-start publication can't overwrite each other; the one made for the current Live Share state wins.

**UI** (minimal; the polished version is 5C):
- **When it appears:** a small "Live Share" panel shows up once a session page is open in this browser (or with `?liveshare=1`, kept only as a development shortcut to show the panel before one is open). The Battle Map without Live Share looks and behaves as before.
- **States:**
  - not running;
  - this tab shares its saved map (with the player count);
  - another Battle Map tab is publishing, so saving here doesn't update players;
  - a different version.
- **Publication line:**
  - nothing saved yet;
  - the saved map is loading;
  - the saved map is unreadable;
  - preparing;
  - sending;
  - players updated;
  - rejected, with the reason.
- **Open Live Share:** focuses the session page through its window name (`dmtoolbox-live-share`) and never reloads it; if none is open in this window group, it opens one. The Web Lock still decides the owner. *Replaced in 2.4.1 (§6.16): the Battle Map's Live Share button opens a panel holding the Live Share page; nothing opens a tab.*
- **Publish from this tab:** shown on an inactive tab of a running session. It sends the claim; the claimed tab then offers its last saved map, never unsaved edits.

**Lifetime:**
- **Closing the Battle Map** sends a bye, which is status only. The room, the players and the committed publication with its assets stay on the session page, and late players are still served.
- **A reload** registers a new instance, which offers the same saved map. The content is identical, so there is no new revision and no asset is copied again.

**Tests:**
- **The production topology:** `tests/helpers/battlemap-live-share.js` now opens the session page (room started), the Battle Map without a flag in the same profile, and the player. Specs keep calling the Battle Map page `host`; helpers about the room, the senders and what players are sent act on its session page. `hostSnapshot` reads the session page's committed snapshot through a read-only inspection accessor (`window.LiveShareSessionHost.committedSnapshot()`).
- **The Battle Map specs** moved to that topology with minimal assertion churn; none still tests a Battle Map-owned room.
- **`tests/e2e/live-share-battlemap-session.spec.js`** adds:
  - the 5A exit test;
  - a session started after the save;
  - the save boundary across reloads;
  - two Battle Map tabs with a claim;
  - session end and restart;
  - the real-path large-background re-check.
- **The profiling harness** (`tests/perf/`, outside CI) uses the same topology.

### 6.3 Admission model and player protocol v1 (5B.1, 2026-10-03; the foundation, wired to real peers in 5B.2: §6.4)

Milestone 5B is built in three reviewable stages:
- **5B.1:** the admission model and the protocol-v1 foundation. Pure modules and unit tests.
- **5B.2:** host enforcement on real peers, and multi-player relay and concurrency.
- **5B.3:** the real player join flow, end to end (§6.5).

**As built in 5B.1, nothing below was in the product path.** 5B.2 wired it to real peers: see §6.4.

**Modules** (`js/modules/live-share/`):
- `admission.js`: the room/admission model;
- `admission-throttle.js`: a bounded attempt limiter;
- `protocol-v1.js`: the v1 codec and the surface validator registry;
- `admission-gate.js`: the pre-admission send policy.

**The model** (one per session, in the session page's memory only; nothing persisted, host refresh is Milestone 7):
- **Seats:**
  - A seat is `{ id, name, enabled, claim }`; `claim` is `{ peerId, credential, connected }` or null. **Since 7C.1 (§6.12)** the claim holds the credential's verifier, `{ peerId, verifier, connected }`, never the credential.
  - Seat ids (`s1`, `s2`…) are stable and not secret; they are never authentication.
  - Names are 1–40 characters. At most 32 seats: a generous table, and a bound on memory and on the admission-state message.
  - **States**, derived, not stored:
    - `available`: enabled, no claim;
    - `claimed`: a connected player holds it;
    - `claimed-disconnected`: the player's connection closed; the credential still holds it;
    - `disabled`: never claimed.
- **Operations:**
  - create, rename (the label only; the credential is unchanged), enable, disable, kick, reset;
  - `peerDisconnected` (the seat stays claimed);
  - `peerLeft` (a leave releases the seat);
  - `endSession`.
  - Anything that removes a player returns `{ disconnect: [{ peerId, reason }] }` for 5B.2 to enforce. `endSession`'s list covers the admitted peers; 5B.2 also sends `session-ended` to every unadmitted open link, which the model doesn't track.
- **Decisions where the planning doc leaves the choice open** (for review):
  - **Kick and reset** leave the seat in the same state: available, credential invalidated. They differ only in the reason the player is told (`kicked` / `seat-reset`). §8 leaves "the appropriate post-kick state" open.
    - **A kick is not a ban:** the kicked player may join again at once, unless the DM also locks the room, sets a password or disables the seat.
  - **Disabling a claimed seat** releases it like a reset (`seat-disabled`).
  - **A player who leaves** releases its seat (`left`).
  - **A peer holds one seat at a time** (`already-admitted`).
  - **Reclaim, Milestone 5 rule** (decided after the 5B.1 review; a current-stage safety rule, not necessarily the final reconnect policy). **Superseded by Milestone 7A.1 (§6.8):** a valid credential now also takes over a seat whose old transport still looks connected; rotation is unchanged.
    - **Only a `claimed-disconnected` seat can be reclaimed.** A seat whose player is still connected rejects a reclaim with `seat-unavailable`: nobody is disconnected, nothing about the seat changes, the credential isn't rotated and no failure is counted.
      - Nothing in Milestone 5 needs a live seat taken over: there is no reconnecting client yet.
      - Replacing a live connection, with liveness evidence and a grace period, is for Milestone 7 to decide.
    - **Every successful reclaim rotates the credential:** the presented one is invalid at once, and the `join-result` carries a fresh random one, the only valid credential for that seat from then on.
      - A copied credential works at most once, and an old one never comes back.
      - It also suits Milestone 7's host-refresh plan, which keeps credential verifiers, not the credentials themselves.
      - The cost: a player whose `join-result` is lost is stranded. That matters once a reconnecting client exists, and Milestone 7 must handle it (for example by accepting the previous credential until the new one is first used).

**Credentials:**
- 32 bytes from `crypto.getRandomValues`, base64url (43 characters): an opaque capability for one seat in one session.
- Derived from nothing: not the seat id or name, the password, a counter or the time.
- Live only while that seat's claim holds it: kick, reset, disable and session end invalidate it, and every successful reclaim replaces it. Another session (another model) doesn't know it.
- Compared without an early exit.
- Never in admission state, the DM seat list or diagnostics; only the admitted peer's `join-result` carries it.
- `credentialValid` exists for tests only (the DM never holds credentials). It skips throttling, so peer input must never reach it; peers reclaim through `requestAdmission`.

**Password:**
- Optional and held by the session page only.
- 1–128 UTF-16 code units, compared exactly: no trimming, case-folding or Unicode normalization.
- Checked before any seat is claimed, so a wrong one claims nothing.
- Changing or removing it affects new admissions only. It never appears in admission state or diagnostics.

**Room lock:** separate from the password.
- A locked room refuses new claims (`room-locked`), even with the right password; admitted players stay.
- A valid credential still reclaims its disconnected seat (`rejoin-request`). The model supports this; a reconnecting client is Milestone 7.

**Admission decision:** one synchronous function, `requestAdmission(peerId, request)`, so two requests can never both win a seat.
- **Every request first:** the peer id is well formed → the peer is not throttled (its request and failure limits) → the request is well formed → the session is running.
- **New claim:** room failure limit not tripped → not locked → password → seat exists → enabled → available → the peer holds no seat → claim, then a credential. This is the order in planning doc §7.
  - The lock comes before the password, so a locked room answers `room-locked` to any password and is never a password oracle.
- **Reclaim:** the peer holds no seat (`already-admitted`, checked first, so it reveals nothing about the credential) → the credential is that seat's, in this session (`invalid-credential`) → the seat is `claimed-disconnected` (else `seat-unavailable`, nothing changes) → re-admit with a new credential.
  - No password is needed, and the room failure limit doesn't apply.
- **The peer id** is an ephemeral transport id, never authentication.
- **For 5B.2:** derive a peer's gate state from `admittedSeat(peerId)` at every send, asset chunks included, never from a cached flag. Kick, disable and a reclaim change it without notice.

**Throttling** (fixed windows on a monotonic clock, no timers; a clock that went backwards ends a window rather than stretching it):
- **Per peer:** 5 failures a minute, and 20 requests of any kind per 10 s. Failures are wrong passwords, invalid credentials and malformed requests.
- **Room-wide:** 20 **wrong passwords** a minute, so rotating peer ids gets no more password guesses.
  - Only wrong passwords count. Credential guesses against 256 bits are pointless, and counting them, or malformed spam, would let anyone with the room link block every join and reconnect.
  - So a room without a password is never room-throttled.
  - While the room limit is tripped, new claims wait. A sustained flood of wrong passwords keeps it tripped as long as the flood lasts: the cost of limiting guesses. Reclaims with a valid credential still get in.
- **Effects:** a throttled request is refused before it is evaluated and changes nothing.
- **Memory:** the limiter tracks at most 64 peers, forgetting the oldest window first; the room limit backs that up for wrong passwords.

**Admission state** (to an unadmitted peer), `{ locked, passwordRequired, seats: [{ id, name, available }] }`:
- enabled seats only;
- never the password, a credential, a peer id, claim details or anything about surfaces.

**Protocol v1:** JSON `{ v: 1, type, ...fields }` up to 240 KB, with an exact field list per type for the envelope; a surface payload is its validator's (the Battle Map's drops unknown fields, as for v0 players). Unknown or missing fields, unknown types, other versions and messages sent in the wrong direction are refused, with fixed error strings (never echoed input). Binary asset chunks are unchanged.
- **host → player:**
  - `admission-state`;
  - `join-result { accepted: true, seat, credential } | { accepted: false, reason }`;
  - `session-state { surfaces: [{ surface, available }] }`;
  - `session-ended { reason }`;
  - `surface-snapshot { surface, revision, payload }`;
  - `asset-meta`, `asset-abort`, binary chunks.
- **player → host:** `join-request { seatId, password? }`, `rejoin-request { seatId, credential }`, `leave`, `asset-request`.
- **Rejection reasons:** `malformed-request`, `throttled`, `session-ended`, `room-locked`, `bad-password`, `unknown-seat`, `seat-disabled`, `seat-unavailable`, `already-admitted`, `invalid-credential`. A protocol-version mismatch has no reason code yet; 5B.2 decides how a mismatched peer is told.
- **Session-end reasons:** `ended`, `kicked`, `seat-reset`, `seat-disabled`, `left`.
- **`surface-snapshot`:**
  - The surface name must be in `SURFACE_VALIDATORS`, which has only `battle-map`. `initiative` is refused until it gets a validator; there is no plugin mechanism.
  - The revision is the envelope's, a positive integer.
  - The Battle Map payload is today's player snapshot without its top-level revision, checked by the players' own `validateBattleMapSnapshot`.

**Pre-admission send gate** (`admission-gate.js`):
- **Unadmitted peers** may be sent only `admission-state`, `join-result` and `session-ended`. They may send only `join-request`, `rejoin-request` and `leave`.
- **Admitted peers** may be sent `join-result`, `session-state`, `session-ended`, `surface-snapshot`, `asset-meta`, `asset-abort` and asset chunks. They may send `asset-request` and `leave`.
- **Deny by default:** pings are unlisted until Milestone 6, and anything else nobody placed in the policy is refused for everyone. *(Milestone 6 lists `map-ping` both ways, for admitted peers only: §6.7.)*
- **5B.2** routes every send through `maySend` and every received message through `mayAccept`.

### 6.4 Admission enforced on real peers (5B.2, 2026-10-09)

5B.2 makes the 5B.1 model the security boundary of the real session. **A WebRTC connection is not authorization:** a player sees the map only after joining a seat.

**Modules:**
- `js/modules/live-share/session-players.js` (new): the session's players. One instance per started session, created by the session page (`js/live-share-host.js`), which owns it. Never the Battle Map, the relay, the player or a PeerLink.
- `js/live-share-host.js`: wires it to HostSession links, the publication store's commits and the seat controls.
- `js/live-share-dev.js` / `liveshare-dev.html`: the player speaks protocol v1 and has minimal join controls.
- `snapshot-sender.js`: sends v1 `surface-snapshot`. Both senders name every message's type on send, so a gate can judge it.
- `relay/room-core.mjs`: rooms of 8.

**Lifecycle:**
- Session start creates a fresh admission model.
- **The DM ends the session (End):**
  - every open link is sent `session-ended { reason: 'ended' }`, admitted or not;
  - every seat, credential, the password and the throttle state are discarded;
  - the senders stop, and the page shows the session ended at once.
  - **Ordering:** the connections are torn down (relay, then links) only after every player link has closed, which a player does on receiving `session-ended`, or after `CLOSE_GRACE_MS` (1 s) for one that doesn't. Closing them in the same call could drop a `session-ended` still queued on a channel, or let the relay's "host left" reach a player first.
  - The diagnostics record which trigger finished the teardown (`lastTeardown`: `players-closed`, `grace`, `immediate`, `restart`). Browser tests cover the first two without a later Start, which would force it.
  - Until it finishes, nothing reports the session as running, a relay error changes nothing, and a peer arriving at the old room isn't listed (its link is refused and closed, counted in `linksRefused`).
  - Pressing Start meanwhile finishes the old teardown first.
- **The session page closes or reloads:** the same, except the teardown can't wait. It happens at once, so `session-ended` may not get out; players learn it from the relay's "host left".
- **The relay connection fails:** no `session-ended` can be sent.
  - HostSession drops every player link as part of handling the failure, before the page hears of it, so by the time the session's players are ended there is no link left to send on.
  - Players learn of it from their link closing, and their page keeps the last map, marked disconnected.
  - The model is discarded as for End.
- A new session is a new model, so no credential crosses sessions. Nothing is persisted: no localStorage, IndexedDB or sessionStorage (host refresh is Milestone 7).

**Per-peer state** (`peerId → { link, closing, closeTimer, lastAdmissionText }`):
- Transport state is the link's.
- Admission state is **derived from the model at every use** (`admittedSeat(peerId)`), never cached. Kick, reset, disable and leave change it without anyone updating a flag.
- At most `MAX_PLAYER_LINKS` (8, the relay's room size; a unit test checks they agree). The host enforces it too, so a misconfigured relay can't make it keep more.

**A new connection** (its data channel opens):
- It is registered unadmitted and sent the sanitized admission state, nothing else.
- It is not added to the snapshot or asset sender. That is the structural barrier: a sender can only send to a peer it knows.

**Outbound, one decision point:**
- Every message to a player goes through `send(peer, type, data)`, which asks `maySend(state, type)`.
- The senders never get the link. They get a gated stand-in whose `send(data, type)` goes through the same function. A send with no or an unknown type is refused (deny by default).
- So the map, its assets and aborts reach a peer only if it is in a sender (added on admission, removed at once on kick, reset, disable, leave or disconnect) **and** the gate agrees at that moment.
  - Mutation checks confirm each layer is caught by a test on its own.
  - In production, membership is the first layer and the send-time gate the second, so the gate never has to refuse: `sendsBlocked` stays 0 and is asserted.
  - The gate is still tested on its own. Unit tests keep a player in the senders while a wrapped model stops admitting it. The gate then refuses both the next structured snapshot and the next chunk of an asset transfer already under way (`sendsBlocked` rises, nothing is sent).

**Inbound:**
- At most 100 messages per peer per 10 s; the rest are dropped unread.
- Everything else is parsed as protocol v1 (`parsePlayerMessage`). v0, binary, malformed, unknown, wrong-direction or oversized messages are counted with a fixed error string and ignored, never echoed.
- A valid message is acted on only if `mayAccept(state, type)`:
  - **unadmitted:** `join-request`, `rejoin-request`, `leave`;
  - **admitted:** `asset-request`, `leave`.
  - Anything else is ignored without an answer: an admitted peer's second join or a reclaim of another seat; an unadmitted peer's asset request, so asset ids are never a pre-admission oracle.
- A peer being removed (`closing`) is ignored entirely.

**Join and reclaim:** `requestAdmission` decides, unchanged. The host only carries out the result:
- **On success:** `join-result` with that peer's own credential, then the peer is added to both senders. The snapshot sender sends the current committed publication at once, behind the join result on the same ordered channel.
  - The store is the source: the Battle Map isn't asked to republish, and may be closed.
  - Waiting peers get the new admission state.
- **On refusal:** `join-result { accepted: false, reason }`. The peer stays connected and unadmitted; nothing else changes.
- **Reclaim** follows the Milestone 5 rule: disconnected seats only, with the credential rotated. A player keeps no credential and doesn't reconnect by itself (Milestone 7); the path exists at protocol level and is tested. (Since 7A.1 a connected seat can be taken over too: §6.8.)

**Leave versus losing the connection:**
- **`leave` (admitted):**
  - `peerLeft` releases the seat;
  - the player is told `session-ended 'left'` and its link closes;
  - waiting peers see the seat available again.
- **An unexpected close** (link close or relay `peer-left`): `peerDisconnected`.
  - The seat stays `claimed-disconnected` and nobody else can claim it.
  - Its credential stays valid for a reclaim.
  - No timer, grace period or automatic reconnect (Milestone 7).
  - The player page's close or reload is this case, not a leave.

**DM actions:**
- The seat controls on the session page (create, rename, enable, disable, kick, reset, password, lock) call the model.
- Every peer in its `disconnect` list is:
  - removed from the senders at once;
  - sent `session-ended` with the model's reason;
  - closed after `CLOSE_GRACE_MS` (1 s). The player closes on the message; the timer covers one that doesn't.
- Waiting peers get the new admission state whenever it changes: seats, availability, lock, password required.
- The controls are functional, not the product design (5B.3).

**Relay:**
- 8 player connections per room, a tabletop group with room to spare.
- The host sends each player its own copy of the map and assets (a 16 MiB background is 128 MiB of upload for 8), so the bound stays small.
- The host's token bucket is scaled by the room size: 8 players connecting at once must not get the host ejected for signaling them.
- The relay counts connections and knows nothing about seats, passwords or admission.

**Isolation:**
- One snapshot sender and one asset sender per session, with independent per-peer state: a backpressure flag, an asset queue, a transfer and a send count each.
- A slow player's buffered channel holds back only its own sends (tested).
- One peer's malformed traffic, failed joins or disconnect touch no other peer, except through legitimately shared seat and room state:
  - a seat it took;
  - the room-wide wrong-password limit.

**Player count:** the Battle Map's "shares its saved map with N players" and the session page's count are admitted players only; connected-but-not-joined links are shown apart.

**v0 disposition:**
- The session host speaks only v1 and accepts only v1, so a v0 message can't reach the senders or the model.
- The player page accepts v1, plus one legacy message: the Milestone 0 networking harness's v0 `hello`, which carries no game state. That harness (`liveshare-dev.html` without `#room`) is development-only and retires when the networking specs move to the session host.
- An old v0 player page connecting to a v1 host sees only "Connected to host" and nothing else. There is no version-mismatch reason code (decided here: not needed while the player page is served with the host).

**Known limits (deliberately not solved in 5B.2):**
- **Room slots:** anyone with the room link can hold up to the 8 relay slots with connections that never join, and a removed player's relay socket keeps its slot until its page closes.
  - The room link is the capability, as before; the relay is not authoritative.
  - An idle-unadmitted timeout or a host-requested relay eviction belongs with the product UX (5B.3) or hardening (Milestone 8).
- **Room-wide password limit:** a sustained wrong-password flood keeps new claims waiting for its minute, while valid reclaims still get in (5B.1 trade-off, now shown on real peers).
- **Large transfers:** the 5A.1 transport delay applies per player: a save during a large background transfer still arrives; each player's transfer is independent. Deferred to Milestone 8, which located it in the transport on the loopback direct path (§6.15).

**Tests:**
- `tests/unit/live-share-session-players.test.js` (24): the real model, gate, protocol and senders with fake links.
- `tests/e2e/live-share-admission.spec.js` (9): real players over WebRTC through the local relay:
  - no pre-admission leakage;
  - three players plus a late joiner with the Battle Map closed;
  - the same-seat race;
  - password, throttle, lock and reclaim;
  - hostile clients before and after admission;
  - disconnect and kick isolation;
  - session end;
  - leave;
  - a large background to two players.
- The existing Battle Map browser specs join a seat through the shared helpers.
- 20 deliberate breakages were each caught by a test.

### 6.5 The player join flow (5B.3, 2026-10-16)

5B.3 turns the player page (`liveshare-dev.html` with `#room=…`, `js/live-share-dev.js`) into the product join experience. Admission and security are unchanged (§6.3, §6.4): the host decides, and nothing of the map reaches or is drawn on a page before the host's accepted `join-result`.

**Presentation state** (`data-state` on the player section; it decides only what is shown, never what the player may receive):

| State | Shown |
|---|---|
| `connecting` | "Connecting to the host…" |
| `waiting-for-room` | connected; "Waiting for the room…" |
| `ready-to-join` | the join form |
| `joining` | "Joining…"; the form held (one request in flight) |
| `join-rejected` | the join form, with the reason |
| `joined-loading` | "Joined as …", "Loading map…" |
| `connected` | the Battle Map, or "The DM isn't sharing a map yet…" |
| `session-ended` | why it ended (host End, kick, reset, disable, or the player left) |
| `host-disconnected` | "Connection to the host was lost." |
| `unable-to-connect` | why the session couldn't be reached, where the network layer can tell |

**The join form** (planning doc §11):
- A labelled **Seat** list, a **Password** field only while the host says one is required, and **Join Room**.
- Taken seats are listed, disabled, as "… — taken". Join Room is enabled only for an available seat, in an unlocked room, with a password typed when one is required. Enter submits.
- **Choosing a seat reserves nothing.** The one join request goes only on Join Room, and the form is held until the host answers, so a second click or Enter sends nothing.
- **Updated in place** from each admission state, never rebuilt:
  - focus, the typed password and the chosen seat survive updates about other seats, renames, other players joining and lock changes;
  - a chosen seat that is taken or removed meanwhile is cleared, with "The seat you chose was just taken. Choose another seat.";
  - the password field is emptied when the host stops requiring one.
- **No seats yet:** "No seats are available yet. Waiting for the host…". The page stays connected and updates when the DM adds one. 5B.3 adds no default seats: the DM creates them (planning doc §7).
- **Locked:** "The room is locked. The DM isn't letting new players join right now."; Join Room is disabled. Unlocking re-enables it without a reload.

**Refusals stay on the form**, with fixed copy per protocol-v1 reason code. Never exception text, parser messages or anything a peer controls:
- `bad-password`: "That password is incorrect." The typed password is kept to correct, and focused.
- `room-locked`: as above.
- `seat-unavailable`: "That seat is no longer available. Choose another seat. If it was your seat, ask the DM to reset it."
- `seat-disabled` and `unknown-seat`: the seat is gone; choose another.
- `throttled`: "Too many attempts. Try again shortly."
- `malformed-request`, `session-ended`, `already-admitted`, `invalid-credential`: short generic messages, with no credential jargon.
- **The same-seat race:** the host admits one. The other player is told `seat-unavailable`, stays on the form with no map, sees the seat taken, and can choose another. If the host's update reaches it before it presses Join Room, it is told "just taken" instead.

**Admitted:**
- The password is cleared at once, the form goes, and "Joined as …" is focused.
- The host sends `session-state` right after the `join-result` (and again when it changes): whether a Battle Map is shared. Admitted players only, through the gate. So the page shows "Loading map…" until the map arrives, or "The DM isn't sharing a map yet. It will appear here when they do."
- The existing map, assets, pan, zoom and Fit are unchanged.
- The seat credential in the `join-result` is not kept (Milestone 7).

**Leaving, ending and losing the connection:**
- **Leave Session** sends `leave`: the host releases the seat, and the page says "You left the session." (session-ended `left`).
- **Closing or reloading the page is not a leave:** no `leave` is sent, and the seat stays `claimed-disconnected`.
  - The admission state only says available or not, so a reloaded page shows its old seat as taken, and the hint under the list says to ask the DM to reset it.
  - There is no reconnect, no stored credential and no automatic `rejoin-request` (Milestone 7).
- **The host's reason is shown:**
  - `ended`: "The host ended the session."
  - `kicked`: "You were removed from the session."
  - `seat-reset`: "Your seat was reset by the host."
  - `seat-disabled`: "Your seat was disabled by the host."
  - A connection lost without a reason: "Connection to the host was lost."
- **Connection failures**, as far as the network layer can tell them apart:
  - the session isn't running (no host);
  - the room is full;
  - WebRTC blocked in this browser;
  - no network path to the host;
  - otherwise "Unable to connect to this Live Share session."
  - The technical text is kept in the collapsed **Troubleshooting details**, with the diagnostics.
- **Another protocol version:** "The host is using a different version of The DM's Toolbox. Reload this page and try again." Strict rejection is unchanged; there is no negotiation.

**Not applicable / unchanged:**
- The player page has no Toolbox navigation, so nothing on it can navigate the session away (planning doc §11).
- The host page is changed only by the `session-state` message. Seat, password and lock controls stay the functional 5B.2 ones; polishing them is 5C.
- The page name and URL are unchanged (planning doc §30: a 5A/5C decision).
- The Milestone 0 networking test host on the same page is now labelled a development tool. Its v0 `hello` shows only in the troubleshooting details.

**Tests:** `tests/e2e/live-share-join-flow.spec.js` drives the visible controls. It covers:
- the happy path through every state;
- no seats;
- password, including the requirement changing while a player waits;
- lock;
- the same-seat race;
- a reload leaving the seat reserved, then a reset;
- Leave;
- the four removal reasons;
- live updates keeping focus and form contents;
- no map yet;
- a version mismatch.

Nine deliberate breakages of the product guarantees were each caught. The wire-level guarantees stay in `live-share-admission.spec.js`.

### 6.6 The DM's session UX (5C, 2026-10-16)

5C turns the session host page (`live-share.html`, `js/live-share-host.js`) into a session-management page for a nontechnical DM, and polishes the Battle Map's Live Share panel (`js/battlemap-live-share.js`). Admission, protocol v1, the relay and the player page are unchanged. Every control calls the session players (`session-players.js`), so the admission model decides. The page only shows the model's state, and it never reads Battle Map state: what it says about sharing comes from the boundary's registry and the committed publication.

**The page**, top to bottom:
- **Session.** The status, with what it means for the DM:

  | State | Shown |
  |---|---|
  | `idle` | "Not running", with Start Session |
  | `starting` | "Starting…" (Start held: one session per click) |
  | `live` | "Live", with End Session and the join link |
  | `ended` | "Session ended": players disconnected, seats, password and link discarded, the Battle Map unchanged |
  | `failed` | "Could not start Live Share", and why, where the network layer can tell (server unreachable, no relay configured, no WebRTC) |
  | `lost` | "Connection problem": the relay connection failed after the session was live |

  Raw errors go only to the troubleshooting details.
- **Join link.** Hidden by default.
  - Copy Join Link confirms "Join link copied." When the clipboard is refused, it shows the link, selected, to copy by hand.
  - Show / Hide Join Link.
  - The link never carries the password.
- **Players.** Add Seat, the seat cards, and the counts:
  - "N players joined · N waiting to join · N disconnected seats", or "No players yet";
  - a link being closed (kicked, reset, disabled) counts as neither (`counts().closing`).
- **Room access.**
  - The password: Off / Required, with Set, Change and Remove Password.
  - The lock: Lock Room / Unlock Room, with what each means.
- **Sharing.** What players see, from the boundary:
  - "Sharing your saved Battle Map…";
  - "Preparing…";
  - "The Battle Map has no saved map yet";
  - "The Battle Map is closed (or isn't responding). Players still see the last map you shared.";
  - a different version.

  Also the open Battle Map tabs (the closed ones only while none is open), and Open Battle Map.
- **Troubleshooting details** (collapsed): the last connection problem and the diagnostics, with Copy diagnostics.
  - Counts and states only: no join link, password, seat names, credentials or IP addresses.
  - It now also records `hostState` and `leaveWarning`.

**Default seats: none (decided in 5C).** A session starts empty, and setup is made unmissable instead:
- "No seats yet" shows next to the join link and in the seat list;
- the seat-name field suggests the next free "Player N", so an empty Add Seat adds one.

Pre-made seats were rejected for three reasons:
- the best seat name is the character's;
- the model has no "delete seat", so unused pre-made seats could only be disabled;
- the 5B.3 player's "no seats yet" waiting state stays meaningful.

**Seats**, each a card created once and then updated in place:
- **States:** Available, Joined, Disconnected — seat reserved, Disabled.
  - Only the actions that apply are shown: Rename and Disable (available); Rename, Disable, Reset Seat and Kick (joined); Rename, Disable and Reset Seat (reserved); Rename and Enable (disabled).
  - **The buttons never move.** One fixed order, on their own left-aligned row under the name: Rename and Enable / Disable (one button whose label follows the state) first, since every state has them; then Reset Seat and Kick, which only a claimed seat has. A button shown, hidden or relabelled by a live update moves none of the others, so a press can't end on a different action than it started on.
  - On a reserved seat, Reset Seat is highlighted in its usual place. Its hint says to reset it if the player needs to join again, and that Live Share doesn't reconnect players by itself yet.
- **Add Seat:** a double click adds one seat. The `MAX_SEATS` limit (32, the model's) is said in words.
- **Rename** edits in place: Save / Cancel, Enter saves, Escape cancels. The model's rule (1–40 characters, not only spaces) is reported in place.
- **Confirmation first** (one `<dialog>`; Escape or Cancel keeps everything as it was):
  - Kick: disconnected, seat available, "This isn't a ban".
  - Reset Seat and Disable of a joined seat.
  - Disable of a reserved seat: it releases the reservation.

  The dialog is about the seat as it was when it opened: its state and the player connected to it. When the DM confirms, both are checked again; if either changed (the player left and someone else took the seat, or the seat was reset meanwhile), nothing is done and the page says "That seat changed while this confirmation was open. Review it and try again." A new occupant is never removed by a confirmation about the previous one. Status updates never close the dialog; it closes by itself only if the session ends. Afterwards focus returns to the seat's card.
- Reset Seat on a reserved seat and Disable / Enable of an available seat act at once. The semantics are the model's, unchanged: kick and reset release the seat (`kicked` / `seat-reset`); disable releases it and disables it (`seat-disabled`).

**Password and lock.**
- The editor is hidden until Set / Change Password. The field is a password input (Show password while editing). The value is saved exactly as typed: 1–128 characters, checked here so it is never cut short silently; no trimming or case change.
- Once saved, it is cleared from the page. It is never shown, logged or put in the diagnostics. Changing or removing it affects only new joins.
- The lock is a separate button: a locked room refuses even the right password. Joined players stay.

**Render stability.** The page gets frequent events: snapshot and asset sends, counts, heartbeats, and a 1 s diagnostics refresh. These are kept from disturbing the DM:
- the seat cards and the Battle Map tab rows are keyed and updated in place (before 5C both lists were rebuilt, the tab list every second);
- a rename being typed, a password being typed, a focused button and an open confirmation survive those updates.

**Leaving the page (`beforeunload`).**
- The browser's own leave dialog is armed only while the session is live in the owning tab. It disarms at End (and on a lost or failed session).
- Not before Start, not in a second Live Share tab, never from the Battle Map. The Battle Map keeps only its own unsaved-changes warning.
- End Session itself navigates nowhere, so it never triggers the dialog.
- `pagehide` still ends the session at once (no recovery: Milestone 7).

**A second Live Share tab** shows only "Live Share is already open in another tab of this browser. Switch to that tab… This tab takes over by itself if you close the other one." It has no session controls and starts no networking (the 5A.2 Web Lock rule is unchanged). A browser can't reliably focus an unrelated tab, so it gives directions, not a Focus button.

**Open Battle Map / Open Live Share.**
- Each page opens the other under a fixed window name (`dmtoolbox-battlemap`, `dmtoolbox-live-share`). An open page is focused, never reloaded.
- A tab reaches the other by name only when one opened the other. Otherwise the browser gives a new blank window. The Battle Map then asks the Web Lock registry (`navigator.locks.query()`) whether a Live Share page holds the session host lock.
  - If one does, it closes the blank window and says "Live Share is already open in another tab of this browser: switch to that tab." There is no second Live Share tab.
  - If none does, it opens the Live Share page there.
- Open Battle Map does the same the other way, with the boundary instead of a lock: if the Battle Map tab can't be reached by name and the boundary already had an open Battle Map when the button was pressed, the blank window is closed and the page says "The Battle Map is already open in another tab." There is no second editor of the same saved map. Only what was registered before the click counts, so a Battle Map the click itself opens (it registers later) is never closed. A Battle Map opened elsewhere that hasn't registered yet when the button is pressed can't be known, and a second one opens.
- Their messages (already open, pop-up blocked) go to each button's own note, which the status refreshes never rewrite.

**The Battle Map panel** stays small. It has no seat, password, lock or end controls; those are on the Live Share page. It says:
- whether Live Share runs;
- how many players joined;
- whether this tab is the one sharing, or another Battle Map tab is ("Publish from this tab", as before);
- whether players have the last save, with a separate note while there are unsaved edits: "they stay private until you save".

**Decided in 5C: the player page keeps its name.** `liveshare-dev.html` stays the player page through Milestone 5. Renaming it changes only the join link's path, so the public names of both pages are set with Live Share's entry in the site navigation, at the experimental release (Milestone 9).

**Not in 5C:**
- reconnect, credential storage, host-refresh recovery (Milestone 7);
- pings (6);
- relay eviction or rate limits, and the large-transfer delay (8);
- the Initiative Tracker.

**Tests:** `tests/e2e/live-share-host-ux.spec.js` drives the visible controls, with real player pages for what players see:
- the DM happy path (start, a seat renamed, a password, Show / Copy link, a player, lock, leave, End with Cancel and confirm);
- the copy fallback;
- seats: add, rename, disable / enable; kick and disable of a joined player, asked first, only that player removed;
- a dropped player's reserved seat and Reset Seat;
- password set, change and remove, never shown or sent;
- the lock;
- `beforeunload`, observed as the browser's real dialog through `page.close({ runBeforeUnload: true })`: armed only while live, disarmed at End, never in a second tab or from a saved Battle Map;
- Open Battle Map / Open Live Share: the same window handed back (no new one created), a separately opened Battle Map or Live Share tab not duplicated, the pop-up-blocked note surviving the refreshes; new pages counted from the browser's page events, of any URL;
- a confirmation not acting once its seat changed hands (Kick, Reset Seat, Disable);
- seat buttons keeping their elements, order and position through every state, with a press and the keyboard focus on Rename across a state change still giving Rename;
- the Battle Map panel;
- live updates not disturbing a rename, a password or a confirmation;
- a 360 px wide page without horizontal scroll.

The session-host spec now accepts the leave dialog on reload, and checks that it is `beforeunload`. The other specs use the new helpers (`seatAction`, `renameSeat`, `setRoomPassword`, `setRoomLocked`, `endSession`). 17 deliberate breakages were each caught.

### 6.7 Player map pings (Milestone 6, 2026-12-02)

The first thing a player does rather than watches: a player points at a spot on the shared Battle Map and every joined player sees it for a moment. Players are otherwise still read-only.

**Modules:**
- `protocol-v1.js`: `map-ping` both ways, `encodeMapPing`, `isPingCoord`, `PING_SURFACES`.
- `admission-gate.js`: `map-ping` listed for admitted peers, in and out.
- `session-players.js`: validation, the ping limit and the broadcast (`handlePing`).
- `ping-layer.js` (new): the player's temporary markers.
- `live-share-dev.js`: the player's tap wired to a request; accepted pings drawn.
- `admission-throttle.js`: `clear(key)` forgets one key. Before, the inbound limiter's `clear(peerId)` on one player's disconnect cleared every player's window (the argument was ignored).

**Protocol v1** (exact field lists, as for every v1 type):
- **player → host:** `map-ping { surface: 'battle-map', x, y }`. Nothing else: no seat, name, peer id, color, time, recipients, token id or text. Any other field refuses the message.
- **host → player:** `map-ping { surface, id, x, y, seat: { id, name } }`.
  - `id` is the host's, a positive integer counting accepted pings in this session.
  - `seat` is the seat the admission model says the sending peer holds (its current name), never anything from the message.
- **Surfaces:** `PING_SURFACES` is `['battle-map']`; any other surface is refused.

**Coordinates:** a point in the Battle Map's world space, the coordinates of the player-safe snapshot (the SVG viewBox the player draws in), never screen pixels.
- The player converts its press with `player-view.js` `clientToWorld` (the tested helper the pan and zoom use), through its own view. So the point is the same map spot whatever that player's pan, zoom or window size, and every player draws it there in its own view.
- **On the wire:** finite numbers with |v| ≤ `MAX_COORD` (1e7, the snapshot validator's own bound), checked on both sides. JSON can't carry NaN; an overflowing literal (`1e999`) parses as Infinity and is refused.
- **On the host:** also inside the committed snapshot's fitted rectangle (`computeViewBox`: the map surface and everything on it, padded by a cell), the area every player's view is built around. A ping off it, or with no map shared, is refused. The host reads only the publication store's player-safe snapshot, never the Battle Map's own state. The player checks the same area before sending.
- The player rounds to 0.01 world units. A tap on a token is a ping at that point: no token id is involved.

**Host handling** (inbound, after the existing checks: the 100 messages / 10 s inbound limit, the v1 parse, `mayAccept` in the peer's current state, closing peers ignored):
1. **The ping limit**, `PING_LIMIT`: 4 pings per player per 4 s.
   - A fixed window per player, from the existing `createAttemptLimiter` (no timers; a clock that went backwards starts a new window), one limiter per session.
   - At most 16 tracked players; a player's window is forgotten on disconnect, removal and session end.
   - Enough to point at a few spots in a row at human speed; a held-down auto-clicker gets 4 through every 4 s.
   - It's a second limit on top of the inbound one, not a replacement: a flood past 100 messages is still dropped unread, and counted there.
   - Per player, so one player's spam limits nobody else.
2. **The map check** (above).
3. **Broadcast:** one encoded event to every peer that is admitted and not closing, the sender included, each through `send()` and the gate. A waiting peer is skipped by the loop and would be refused by the gate (`sendsBlocked` stays 0, asserted).

**Refusals get no answer** and close nothing: not admitted (the gate: `messagesRefused`), malformed (`protocolErrors`), over the limit (`pings.limited`), no map or off the map (`pings.refused`). A player clicking fast isn't told off per click; a later ping works once the window ends.

**An event, never state:**
- No publication, revision, save, draft, background work or snapshot is touched. The ping path never reaches the publication store or the senders.
- Nothing keeps a ping: no history on the host or the player. A late joiner, a Battle Map reload or a reconnect gets none.
- A ping isn't news to the DM's page: it doesn't refresh the seat list (as for asset requests).

**Who sees it:** every admitted player, the sender included. **The DM's Battle Map doesn't (decided).** *Superseded in 2.4.1 (§6.16): an accepted ping also reaches the DM's active Battle Map.*
- The planning doc (§17) says the host broadcasts the accepted ping and "all connected clients" render it; the connected clients are the players.
- Nothing in the roadmap or this ADR puts player input on the DM's Battle Map. The surface boundary (§6.1) is surface → host publication, with no host → surface event channel.
- So Milestone 6 adds no boundary extension. Showing pings on the DM's map (to the publishing Battle Map tab only) is a possible later addition, through the boundary.

**Player:**
- **Input:** the existing tap seam. A press released within 5 px (`TAP_SLOP_PX`) with no pinch is a tap.
  - A drag beyond that pans.
  - Two pointers pinch; never a tap, even if they barely move.
  - The wheel zooms. Fit, Leave Session and everything outside the map SVG are not the map.
  - Only the main mouse button.
- **Sends only while it can matter:** joined, showing a map (`connected`), the link open, no version mismatch. Not while joining, loading, after the session ended, after removal or leaving, or after the connection was lost.
  - The background image still loading doesn't matter: a ping is a point on the structured map, which is drawn first.
- **No local echo:** a tap draws nothing. Only the host's event is drawn, for the sender as for everyone, so what a player sees is what the host accepted and everyone saw.
- **The marker** (`ping-layer.js`): a ring with a dot and a short pulse (no pulse with reduced motion), in the map's own coordinates, sized by the grid cell, with the seat name above it as text (never markup).
  - It is in a layer with `pointer-events: none` that is put back on top after every redraw. So it never catches a press, and it stays on its map spot through pan, zoom, Fit, resizes and new snapshots.
  - Shown for 3 s (`PING_LIFETIME_MS`). Several can be on screen at once, at most 16 (the oldest goes first). The same event twice is drawn once.
  - Every marker and its timer go at once when the session ends, the player is removed or leaves, or the connection is lost.
- **Diagnostics:** counts only. The host has `pings { accepted, limited, refused }`; the player has `pings { sent, received, showing, shown, expired, replaced }`. No point, seat or payload.

**Room lock and password** concern new joins only. Joined players keep pinging; no ping code reads either.

**Tests:**
- `tests/unit/live-share-map-ping.test.js` (29): the protocol both ways, the limiter, the host with the real model, gate and senders over fake links, and the ping layer.
- `tests/e2e/live-share-map-ping.spec.js` (6), real players over WebRTC through the local relay:
  - three players with different views (fitted, panned, zoomed; different window sizes) see the same event drawn at the same map point, staying there while their views change; a waiting player gets nothing; it expires; the map, its publication and the Battle Map are untouched; a late joiner gets no old ping;
  - the rate limit, another player unaffected, recovery;
  - hostile and removed players (waiting, malformed, forged, off-map, a kicked client that keeps its channel open), with lock and password;
  - input (click, sub-slop press, drag, wheel, Fit, controls, right-click, touch tap, touch pan, pinches, a real touchscreen tap, Leave);
  - lifecycle (Battle Map closed and reopened, session end clearing markers at once, no local echo, a lost host).
- `live-share-player-view.spec.js`: its tap now pings (the one ping, a point only); pan and zoom still send nothing.
- 12 deliberate breakages were each caught: the gate (accept and send), the admission check in the host, coordinate validation, the ping limit, the broadcast leaving out the sender, the broadcast's admission filter, tap/drag separation, expiry, clearing on session end, a ping becoming news to the DM's page, and the map bounds.

### 6.8 Connected-seat takeover (Milestone 7A.1, 2026-12-03)

The foundation for ordinary mobile reconnect. It replaces the Milestone 5 reclaim rule (§6.3). Milestone 7 is not complete. Since 7A.2 (§6.9) the player page sends the `rejoin-request` itself, after a reload or a lost connection.

**The rule:** the credential is the authority.
- A valid current credential reclaims its seat whether the old claim is `claimed-disconnected` or still `claimed`.
- There is no liveness signal between host and player, so the host often learns of a dead mobile connection (ICE or SCTP failure, or the relay's `peer-left`) only after the reconnect has already arrived.
- The first valid reclaim wins and rotates the credential. Anyone presenting the old credential afterwards, the old transport included, gets `invalid-credential`. Never `seat-unavailable`, never last-writer-wins: the model decides one request at a time.
- Unchanged:
  - a reclaim needs no password, works while the room is locked, and is not held back by the room-wide wrong-password limit;
  - a wrong credential, or one for another seat, is `invalid-credential` and counts towards that peer's own failure limit, with no hint whether the seat exists, is connected or who holds it;
  - a peer already holding a seat is `already-admitted`;
  - leave, kick, reset, disable and session end make the credential useless at once, so a credential from before them takes nothing over.

**The handoff** (admission.js, then session-players.js):
1. In the one admission decision, the model stops admitting the old peer, rotates the credential and gives the claim to the new peer. A successful result carries `effects.replaced`, the old peer id (at most one). It is host-internal: `encodeJoinResult` copies only the seat and the credential, so no peer id reaches a player.
2. The new peer gets the normal admission path: `join-result` with its new credential, `session-state`, then the snapshot and asset senders, which send it the current publication.
3. The old peer is closed through the usual removal path, `disconnect`. It leaves both senders and the ping limiter, and its link is closed **at once and quietly**. No `session-ended` is sent: being replaced by your own reconnect is not a removal, so there is no fake kick, reset or end reason. Its page (7A.2, §6.9) tries to reconnect with the credential it holds, which the takeover spent: the host answers `invalid-credential`, and the page stops on "Your previous seat can no longer be restored." with its record cleared.
4. This happens before waiting peers are sent the new admission state, so the old link is never treated as a waiting peer.

**Old-transport safety:**
- Authorization follows the model, not the transport. From the model's decision on, the old peer is unadmitted: the gate refuses its pings, asset requests and anything else a seat allows, and refuses any game state to it, even before its link has closed and while it is still a sender member.
- Its later close (`detach` → `peerDisconnected`) finds no admission for it, and the claim checks its peer id, so it changes nothing for the new owner.
- The host page's `PeerLink.close()` reports the close synchronously, inside the takeover. That is handled and tested.
- DM actions on the seat (kick, reset, disable) reach the new owner. The new owner's own leave releases the seat as before.

**Diagnostics:** `players.replaced` counts transports closed this way. Counts only.

**Tests:**
- `tests/unit/live-share-admission.test.js`:
  - A–G: takeover, old credential, concurrent reclaims, the old peer's late disconnect or leave, wrong seat with no oracle, locked room, invalidation by leave, kick, reset and disable;
  - repeated rotation.
- `tests/unit/live-share-seat-takeover.test.js` (session-players over fake links):
  - sender membership and the current map and assets;
  - no transport identity on the wire;
  - the quiet close;
  - the late and the synchronous re-entrant `detach`;
  - concurrent reclaims;
  - the handoff race (a ping, an asset request and a commit between the model's decision and the old link's cleanup);
  - DM actions after a takeover;
  - lock and password.
- `tests/e2e/live-share-admission.spec.js`: the takeover on real peers over WebRTC.

### 6.9 Player recovery store and automatic rejoin (Milestone 7A.2, 2026-12-05)

The player page now takes its seat back by itself after a page reload or a lost connection, using 7A.1's reclaim. **Only while the DM's Live Share page stays open:** today's relay destroys the room when the host's socket leaves (no grace, no resume token), so host refresh is 7B/7C. Milestone 7 is not complete.

**Before 7A.2** the page kept no credential. A reload showed the join form with the player's own seat "taken" (reserved for a reconnect that couldn't come) until the DM reset it. A lost connection showed "Connection to the host was lost." and ended.

**The record** (`js/modules/live-share/seat-recovery-store.js`):
- `sessionStorage` only, key `dmtoolbox.liveShare.seat.v1:<roomId>`, value `{"v":1,"seatId":"s3","credential":"<43 base64url>","savedAt":<ms>}`. Never localStorage, IndexedDB, BroadcastChannel or a cookie: a seat credential is a temporary capability of one session, not a login. It dies with the tab. A browser that restores or duplicates a tab may copy it; that is best effort, not promised.
- One record at a time: saving removes every other key under the prefix, and nothing else in `sessionStorage`.
- Strict parse: exactly the four fields, `v` 1, a well-formed seat id and credential (admission.js's own checks), a finite non-negative `savedAt`, at most 512 characters. Anything else is removed and treated as no record. Only `seatId` and `credential` are ever used; nothing read back reaches the page's text. The record never expires locally: the host decides.
- Written only from the host's accepted `join-result` (its seat id and credential), never from the form's choice, the password or an optimistic state. A reclaim's rotated credential replaces the old one before the page shows the player as joined again.
- Storage that throws never breaks the page: a failed read is "no record" (the normal join form); a failed write after a join keeps the player joined (a later loss or reload can't reconnect; `recovery.saveFailed` counts it); a failed removal leaves the page in an in-memory terminal mode, so nothing in that page reconnects. `storageErrors` counts failures.

**When the record is cleared** (definitive): Leave (before `leave` is sent); every `session-ended` reason (`ended`, `kicked`, `seat-reset`, `seat-disabled`, `left`); a rejoin refused as definitive (below); the relay saying the room has no host (`no-host`) or the host left (`host-left`) during a reconnect. **Never** for a transient failure: a WebRTC, ICE or relay drop, `room-full`, a timeout, the browser being offline, or running out of retry time. A page being unloaded (`pagehide`, a reload) is not a leave: no `leave` is sent and the record stays.

**A protocol version mismatch** during a reconnect stops it for good in that page (in-memory terminal mode) and shows the usual message, "Reload this page and try again." The record is kept: the host still honors the credential, and a reload with a matching build reclaims the seat.

**The reconnect** (`player-recovery.js`, `reconnect-scheduler.js`; the page owns transports and the screen):
- **Reload:** a valid record for this room → the page starts in `reconnecting` ("Reconnecting to your seat…"), never showing the join form first.
- **Lost connection** (only while admitted, and only with a record): the last map stays on screen marked "Disconnected — showing the last map received (revision N)", pings are cleared, the page shows `reconnecting` ("Connection lost. Reconnecting…").
- **Each attempt** is a fresh transport: relay socket, peer connection and data channel, with a generation number. Opening one retires the previous one first. The old peer may still look connected to the host; 7A.1 takes it over.
- **Two stale-work guards, with different jobs:**
  - The page's **transport generation** decides whether a continuation or callback may create a relay socket or peer link, install it as the page's current one, or change the screen. It is the only guard on one real path: `openTransport()` awaits the TURN credentials before anything else, so an attempt retired during that await (by its 25 s deadline) resumes later on its own, before any transport callback exists for the controller to check. Without the generation check it would open a second relay socket and replace the current attempt's. Proven by a deterministic browser test (the page's fake clock fires the deadline; the TURN requests are held until the test answers them) that fails when the check is removed.
  - The controller's **attempt token** decides recovery: whether a `rejoin-request` is sent, whether a `join-result` is acted on (credential saved, seat restored, record cleared), and whether a failure is counted and retried. A token that isn't the running attempt's does nothing.
- **Exactly one `rejoin-request` per attempt**, sent only after that attempt's connection has received the host's `admission-state` (proof a current host session answered), however many admission states arrive. Never a `join-request` as well; no password.
- **Success** (accepted `join-result`): the rotated credential is saved, retries stop, the page goes through `joined-loading` / `connected`. The player's pan and zoom are kept. Pings are not replayed.
- **Every refusal and relay close is classified by an explicit table**, not prose:

| Rejoin refusal | Kind | Why |
| --- | --- | --- |
| `invalid-credential` | definitive: seat not restored | rotated (another tab or device won), kicked, reset, disabled, left, another session. No hint which. |
| `malformed-request`, `unknown-seat`, `seat-disabled`, `room-locked`, `bad-password`, any unknown reason | definitive: seat not restored | the host can't or won't restore this record; never loop on it. (A reclaim is allowed while locked and needs no password, so the last two only come from a different host.) |
| `session-ended` | definitive: ended | |
| `throttled` | transient | too many requests from this connection; a later connection may pass. |
| `already-admitted` | transient | impossible from a fresh connection; a new one (new peer id) is the deterministic way out. |
| `seat-unavailable` | transient | only a host older than 7A.1, while it still sees the old connection; that frees up. |

| Relay close during an attempt | Kind |
| --- | --- |
| `host-left` | definitive: ended |
| `no-host` | definitive: the session isn't running. Today's relay has no room without a host. **7B refines this** for opt-in recovery rooms. |
| `room-full` | transient. The replaced connection can still hold one of the relay's 8 player places while the new one starts (7A.1). Relay capacity is unchanged. |
| anything else, or a network failure without a code | transient |

- **Seat not restored** (definitive refusal): the record is cleared, retries stop, and the page shows the normal join form on the same connection with "Your previous seat can no longer be restored." An empty password field, if one is required.
- **The retry schedule:** 0.5 s, 1 s, 2 s, 4 s, 8 s, 15 s, then 15 s steady, each ±20 % jitter (`Math.random`; injectable for tests). One attempt at a time. Each attempt has a 25 s deadline (`ATTEMPT_TIMEOUT_MS`: PeerLink's own 20 s connection timeout bounds ICE and the data channel; this covers the whole attempt, admission included). After 120 s of retrying while the page is visible the next failure ends the cycle: `reconnect-failed`, "Couldn't reconnect. Check your connection and try again.", with **Try again** (a fresh budget, at once). The record is kept: running out of time isn't proof the credential is bad, and a reload tries again.
- **Hidden page:** no attempt is scheduled while `document.hidden` (an attempt already running may finish); hidden time doesn't count against the budget. Shown again, an attempt starts at once and the backoff starts over.
- **`online`:** while reconnecting, an attempt now (unless one is running or the page is hidden); after giving up, a fresh cycle. Never treated as proof the relay is reachable. `offline` changes nothing.
- **Leave while reconnecting:** the record goes, the scheduler stops, the running attempt is dead; nothing later reconnects.
- The `online` and `visibilitychange` listeners are registered once per page; each transport's listeners die with it.

**Two tabs holding the same record** (a duplicated tab): no cross-tab lock. Host authority and rotation decide. The first valid reclaim wins and rotates; the other tab's link is closed (7A.1), it tries its spent credential once, gets `invalid-credential`, clears its record and stops on the join form. No ping-pong.

**7A.3 (§6.10)** resets the player's snapshot revision floor and the asset cache's transfer state on each new admission.

### 6.10 Player receive state across connections (Milestone 7A.3, 2026-12-05)

7A.2 gives the player a fresh connection and its seat back. 7A.3 makes what the player receives converge on that connection. **With 7A.1–7A.3, 7A (player reconnect) is complete.** Milestone 7 is not: host refresh needs 7B (relay grace and resume, opt-in per host: §10) and 7C.

**Before 7A.3:**
- The snapshot receiver (`battlemap-snapshot.js`, one per surface; the player page has one, for the Battle Map) kept one revision floor, `lastApplied`, for the life of the page. A recovered host (7C) restarts its revisions at 1, so the player would ignore every snapshot it sent as stale and keep the old map forever.
- The asset cache (`asset-cache.js`) kept the dead connection's transfer state. An id asked for on that connection stayed "asked for" (its answer can never come) and was never asked for again: its image stayed "Loading…" for good. Partial transfers, used-up retry budgets and "not delivered" failures carried over too. A hash check still running when the connection died could also finish into the new connection's transfer of the same asset.

**The trigger:** the host's accepted `join-result`, normal join or reclaim (`joinAccepted` on the player page). Never when a reconnect attempt starts, the relay or data channel opens, `admission-state` arrives or an attempt fails: until the host admits the player there is nothing authoritative to converge on, so a failed attempt, or "Couldn't reconnect", keeps the last map, the verified images and the revision floor exactly as they were.

**The order,** all inside the handler of the accepted `join-result`, before it returns:
1. The old connection is already retired: its transport generation was replaced when this connection opened, and the page drops all its messages and callbacks (7A.2).
2. `receiver.resetForAdmission()`: the revision floor goes to 0.
3. `assets.resetTransport()`: the old connection's transfer state goes (below).
4. The seat and status are updated. A reclaim's rotated credential was already saved by the recovery controller.

The host sends its snapshot and asset answers only after the `join-result`, each as its own data-channel message, and the page handles one message completely before the next. So the first post-admission message always finds the reset done. No timers.

**Revision floor:**
- After the reset the host's current snapshot is applied whatever its revision (1 after a host recovery; the same or a higher one from today's host, which keeps counting).
- It opens a new revision epoch, not a hole: from the first snapshot applied in it, repeated and older revisions are ignored again.
- Nothing else changes: the reset applies, clears and replays nothing. The map on screen stays until the host's snapshot replaces it, and the player's pan and zoom stay by the usual rule (kept unless the map itself changed size or transform). No blank or loading flash.
- One receiver per surface, so a future second surface (Initiative) gets its own receiver and its own reset at the same point. Nothing here assumes the Battle Map is the only one.
- 7A.2's special case ("mark live when the same revision arrives again") is gone: the same revision is now simply applied.

**Asset cache, KEEP vs RESET** (`resetTransport()`; content-addressed, so a verified asset is the same asset on any connection):

| State | | Why |
| --- | --- | --- |
| `cache` (bytes that hashed to their id; kind, MIME, size; the object URL) | keep | verified, immutable |
| `displayedBackground`, `latest` | keep | what is on screen; the host's next snapshot replaces `latest` |
| `waiting` | reset | asked on the old connection: the answer can never come |
| `transfers` | reset | partial bytes from the old connection |
| `verifying` | reset | the hash check belongs to the old connection (below) |
| `tries` | reset | a fresh retry budget (`MAX_REQUESTS_PER_ASSET`, 3) per admission |
| `failed` | reset | every reason is a conclusion about the old connection's transfers (not delivered, refused, bad or conflicting chunks, hash mismatch). The fresh budget bounds a retry. |
| `superseded` | reset | the host's next snapshot says what is current |

- Idempotent. It requests nothing: the host's next snapshot does. A verified asset that snapshot still references is not transferred again.
- **Async hash checks:** the cache has a transport epoch, bumped by the reset. A check that started before the reset changes nothing when it finishes (no cache entry, no object URL, no failure, no change to a new transfer of the same id), even if its bytes were correct. Counted as `staleVerifications`.
- **Late messages from the old connection** (an `asset-abort` that would cancel the new transfer, a snapshot that would raise the new floor, a removal) carry no connection identity, so the cache can't tell them apart. The page's transport generation check drops them before they reach the cache or the receiver.
- **Terminal paths are unchanged:** Leave, kick, reset, disable, End and page teardown still call `dispose()`, which revokes every object URL. A transport reset revokes nothing.
- **Memory:** the reset drops the only references to partial buffers. There are no timers or AbortControllers in the cache. A stale hash check keeps its buffer until it finishes, then drops it.

**Page reload:** all memory is gone, so the receiver and cache start empty and every asset is requested again. Nothing is persisted for reload: no persistent asset cache (deferred).

**Host side:** no change. A reconnect makes no new revision, recomposes no background, saves nothing and touches no draft. The reclaimed peer is sent the current snapshot, as any newly admitted peer is. Pings are unchanged: cleared on a lost connection, never replayed, working again after the new admission.

**Diagnostics** (counts only): `snapshots.revisionFloorResets`, `assets.transportResets`, `assets.staleVerifications`. The player's troubleshooting panel now reads the snapshot and asset counts at each render.

**Tests:**
- `tests/unit/live-share-transport-reset.test.js`:
  - receiver: stale before a reset, revision 1 after, protection back, nothing else changed, twice, one surface per receiver;
  - cache: verified assets kept (no request, the same URL), a waiting id asked again, a partial transfer replaced byte-exact, a used-up retry budget renewed but still bounded, other failures forgotten, superseded, a changed asset, twice, after dispose;
  - two held-hash races: a correct stale check installs nothing; a failing stale check can't fail or cut off the new transfer.
- `tests/e2e/live-share-reconnect.spec.js`:
  - a dropped link: the image is shown from the cache (requested and received once), the zoom kept, no new host revision;
  - a lower revision after the reconnect (the host's revisions shifted down on the player's side, as a recovered host would send them) is applied, then stale and repeated ones are ignored again;
  - an image asked for on a connection that died is asked again and arrives;
  - late messages handed to the old channel's own handler (an abort, a revision 999 snapshot, a removal) change nothing;
  - the held-TURN test: a failed attempt resets nothing; the admission back resets once.
- **Retry exhaustion is unit-tested, not in a browser:** making a real host fail the same transfer exactly three times isn't deterministic. The browser test of the dead connection's asset state is the waiting case above.

**Diagnostics** (`recovery` in the player's troubleshooting details): mode, `reconnectAttempts`, `reconnectSucceeded`, `reconnectFailed`, `automaticRejoinSent`, `saveFailed`, `recoveryRecordPresent`, `storageErrors`, the scheduler's state and counts. Never a credential, seat id, room id or storage contents; no history.

**Tests:**
- `tests/unit/live-share-seat-recovery-store.test.js`: save, load, replace, one record, unrelated keys untouched, every malformed shape, storage throwing on read, write and remove, no secrets in stats.
- `tests/unit/live-share-reconnect-scheduler.test.js` (manual clock): the delays and jitter bounds, one attempt at a time, stale tokens, hidden pause and wake, the visible budget, restart, cancel.
- `tests/unit/live-share-player-recovery.test.js`: one rejoin per attempt, rotation, every refusal and close in the tables, the attempt deadline, stale attempts, version mismatch, terminal with failing storage, save failure, Try again and `online`, hidden.
- `tests/e2e/live-share-reconnect.spec.js` (real peers): an attempt retired while its TURN request is in flight (fake clock, held request: it opens nothing when the request answers late, and the next attempt reconnects); a dropped link (last map kept and marked, one rejoin, two peer connections in all, updates and a ping to every player afterwards); the mobile case (the host still sees the old link: a takeover); Leave, including one that never reaches the host; Leave while reconnecting; kick, reset, disable and End; a lost removal message; two tabs with one record; hidden and `online`; the host page closing; an unknown record; storage that throws.
- `tests/e2e/live-share-join-flow.spec.js`: reload reclaims the seat with a new credential and never shows the join form.
- `tests/e2e/live-share-admission.spec.js`: the 7A.1 takeover's old page now ends on "can no longer be restored".
- **Not tested in a browser:** `room-full` during a reconnect. Filling all 8 relay places with an old link still holding one isn't deterministic in the harness; the classification is unit-tested.

### 6.11 Relay host recovery primitives (Milestone 7B, 2026-12-05)

7B adds a second relay lifecycle, the generic part of host refresh: a room can outlive its host's socket for a short grace period, and the host can take the same room back. **The production Live Share host does not use it yet:** `live-share-host.js` still creates `new HostSession({ relayUrl, linkOptions })`, registers a legacy room, and a refresh or close still ends the session at once (pagehide is unchanged). 7C will opt in, together with the host's `sessionStorage`, seat restore and the product UI.

**Before 7B (the legacy lifecycle, unchanged):** `?role=host` registers (`registered {version}`); a second host gets 4409; a peer needs a host (4404), up to 8 (4503), gets `welcome {peerId, version}` and the host `peer-joined`; when the host's socket closes every peer gets `host-left` and 4410 at once, and the room id is free again. The Node relay forgets an empty room; the Durable Object kept nothing.

**Opt-in, per room, at registration.** `?role=host&recover=1` (a generic, non-secret capability; the value is a version, only `1` exists). A room's mode is fixed by its first host registration: a peer can't ask for a mode (400), and no later socket can turn a legacy room into a recovery room. A relay without 7B ignores the parameter and registers a legacy room, and the client sees no token (`resumeToken` null). So every deployment order is safe: an old host or `recovery: false` gets the legacy lifecycle from a new relay; a new host gets the legacy lifecycle from an old relay.

**Room lifecycle** (room-core.mjs `PHASE`): `idle` → `legacy-active` → `idle` for legacy rooms; `idle` → `recovery-active` ⇄ `recovery-host-away` → `ended` (tombstone) → `idle` for recovery rooms. The room logic stays synchronous (SHA-256 is a small synchronous implementation, `relay/sha256.mjs`, checked against `node:crypto`), so every race has exactly one winner in arrival order.

| Event | Legacy room | Recovery room |
| --- | --- | --- |
| registration | `registered {version}` | `registered {version, resumeToken, graceMs}` |
| host socket closes, no `end` | peers `host-left` + 4410, room gone | **host away**: peers stay, get `host-away {graceMs}`; deadline `now + hostGraceMs` |
| host sends `{type:'end'}` | same as a close (peers `host-left` + 4410), no tombstone | at once: peers `host-left` + 4410, token forgotten, tombstone; no grace |
| new peer | `welcome {peerId, version}` | `welcome {peerId, version, hostAway}`; counts toward the 8 |
| peer signal, host away | (no such state) | dropped; never queued |
| ordinary host registration | 4409 while a host is there | 4409 while active, away or ended (no hijack) |
| grace deadline | | peers closed 4408 (no `host-left`), token forgotten, tombstone |

**Resume capability:** 32 random bytes, base64url (43 characters). The relay keeps only its SHA-256 (hex) and compares digests without an early exit. The token is sent only to the host, in `registered` and `resumed`; never in a URL, a peer message, a log, the counters or storage. It is scoped to one room and means nothing about seats or admission.

**Resume handshake:** `?role=host&resume=1`, then the first frame must be exactly `{type:'resume', token}` (strict: two keys, a 43-character base64url string; anything else, oversized, binary or malformed is refused). Until then the socket is not the host: it gets no peer signals or `peer-joined`, can't signal, can't end. A socket that sends nothing is refused after `resumeHandshakeMs` (5 s); at most 4 wait per room. On a valid current token, while the room is active or away and before the deadline:
1. grace is cancelled; the socket becomes the host;
2. a new token is issued and only its verifier kept: the presented token is dead at once (a second, concurrent attempt with it loses; there is no last-writer-wins);
3. `resumed {version, resumeToken, graceMs}`, then `peer-joined` once for every peer connected **now** (peers that joined during the grace included, those that left excluded). No `host-back`: the host's fresh offers are the signal.

Every refusal (wrong, old or foreign token, unknown, legacy, ended or expired room, a malformed frame, the handshake timeout) is the same close, **4403 `resume refused`**: no oracle beyond what the join URL already reveals.

**Half-open old host:** a valid resume may replace a host socket that still looks attached. The old socket is retired first (its ownership entry removed) and closed 4411 `host replaced`; peers hear nothing. Its later close callback finds no ownership and changes nothing, so the room never falls back into grace. The same holds for a host that sent `end`.

**Deadline vs resume:** every room operation first runs what is due by the clock, so the clock decides, not timer order. A resume before `graceUntil` wins and the old timer or alarm then finds nothing due; at or after `graceUntil` the expiry wins, even if the timer hasn't fired yet, and the resume is refused.

**Tombstone** (15 min, `tombstoneMs`): after an explicit `end` or an expired grace of a recovery room, the id refuses hosts (4409), peers (4410) and resumes (4403), so nobody can take over a room whose players may still hold the join link. Product rooms always get a new random id; there is no room-id reuse feature. Legacy rooms get no tombstone (their behavior is unchanged).

**Configuration** (`RELAY_RECOVERY` in room-core.mjs, injectable for tests): `hostGraceMs` 60 s (the relay tells clients the authoritative value), `resumeHandshakeMs` 5 s, `tombstoneMs` 15 min, `maxPendingResumes` 4.

**Node relay:** one timer per room, re-armed to `room.nextDeadline()` after every event; a room in grace or tombstone is kept with no sockets and forgotten once idle and empty; tombstones are bounded (`maxTombstones`, default 10 000, oldest dropped first). Timers are cleared on shutdown.

**Cloudflare Durable Object:** active sockets keep the object alive (plain, non-hibernating WebSockets), but a recovery room with zero peers during its grace may be evicted. So the room's durable record is stored under `room` (`{v:1, phase:'active', verifier}`, `{…'away', verifier, graceUntil}` or `{…'ended', endedUntil}`; never the token, sockets or game state) and the next deadline is the object's alarm. The constructor restores the record inside `blockConcurrencyWhile` (an `active` record means the runtime lost the host without a close: grace starts then), and runs what is already due. The alarm handler only runs what is due by the stored deadlines, so a stale alarm after a resume does nothing. Legacy rooms store nothing and set no alarm. Durable Object output gates hold outgoing messages until pending writes are confirmed, so a host can't receive a token whose verifier wasn't stored. Tested two ways. The automated tests use a fake context (storage, alarms, a new instance over the same storage for eviction); there is no workerd/Miniflare in the repository. **Validated once on the real runtime (2026-12-05, `npx wrangler@4 dev`, Wrangler 4.171.0, this `wrangler.toml` unchanged, storage persisted to a temporary directory):** recovery registration (60 s), `host-away` with the peer kept, hijack refused, a new peer during grace, resume with rotation, replay of the current peer only, signaling after resume, the old token refused, expiry by the real alarm (peer 4408, 67 ms after the deadline, then a tombstone), explicit End (immediate 4410, token dead, tombstone), and a legacy room unchanged (4410 at once, id free again). Then workerd itself was stopped and started again over the same storage: a zero-peer away room resumed from its stored record, and the persisted alarm of an untouched away room fired in the new process with no request and expired it. The stored records held only `{v, phase, verifier, graceUntil}` or `{v, phase, endedUntil}` and no token bytes; legacy rooms stored nothing; the logs held no token, verifier or query string. Not forced: eviction of a live object while the process keeps running (`wrangler dev` offers no switch for it); a process restart is the stronger re-instantiation. That run found one bug the fake context could not: workerd refuses an entrypoint module that exports anything but handlers and Durable Object classes, so the storage key constant moved to room-core.mjs (`DURABLE_RECORD_KEY`), and a unit test now pins the entrypoint's exports.

**Client primitives (for 7C):**
- `SignalingClient({recover: true})` keeps `resumeToken` and `graceMs` in memory; `SignalingClient({resumeToken})` resumes (token in the first frame, rotated token replaces it; a `registered` answer means an old relay made a new room: refused). `end()` sends `{type:'end'}`, then closes. Peers get `host-away {graceMs}` and `ready {hostAway}`. New close codes: 4403 `resume-refused`, 4408 `host-expired`, 4411 `host-replaced`.
- `HostSession({recovery})`, default false; `resume({roomId, resumeToken})`; `resumeToken` and `graceMs` getters (never in events); `end()` uses the explicit end. `ready` carries `{resumed}`. The resumed session knows only peer ids; links are prepared through the normal `peer-joined` path.
- Nothing is written to `sessionStorage`; no protocol-v1 message is added; no product copy or state handles `host-away` yet.

**Counters** (aggregate only, `createRelayStats`, the Node relay's `stats`): `recoveryRoomsRegistered`, `hostAwayTransitions`, `resumesAccepted`, `resumesRefused`, `graceExpired`, `explicitEnds`, `signalsDroppedHostAway`.

**Known limits:** grace and tombstone rooms are bounded by time (and tombstones by count on Node), not by a per-client creation limit (connection-attempt limits are Milestone 8). A recovery host ejected for a protocol violation (rate, size, malformed frame) enters grace like any other unexpected loss.

**Tests:** `live-share-relay-recovery.test.js` (room logic, A–T, races, restore), `live-share-relay-worker.test.js` (the Durable Object with fake storage and eviction), `live-share-relay-recovery.test.js` in `tests/integration` (real WebSockets: the Node relay with a shortened grace, SignalingClient and HostSession), `live-share-signaling-recovery.test.js` (client primitives and a source check that the production pages don't opt in), and the session-host spec's 7B boundary test (the production host's relay URL and frames, and a close ending the room with no `host-away`).

### 6.12 Admission export/restore and credential/password verifiers (Milestone 7C.1, 2026-12-05)

7C.1 makes the session host's admission state (admission.js) exportable and restorable, so 7C.2 can keep it across a host page refresh. **7C.1 stores nothing and recovers nothing:** no `sessionStorage`, `localStorage` or IndexedDB, no `pagehide` change, no relay resume orchestration, no product UI. Closing or reloading the Live Share tab still ends the session, as before. No relay file and no protocol-v1 message changed: the player still sends its plaintext password inside the encrypted data channel, and the host checks it locally.

**Credential verifier** (`credential-verifier.js`). A seat credential is still 32 random bytes, base64url (43 characters), issued on every claim and reclaim. The host keeps only `SHA-256(credential text)`, 64 lowercase hex characters (WebCrypto). With 256 bits of entropy there is nothing to guess, so no salt or slow KDF. The raw credential exists only in the decision that issues it and in the `join-result` that carries it to the player. A presented credential is hashed and compared without an early exit. **The live model stores verifiers only** (option A): rotation is `generate B → verifier(B) → claim keeps verifier(B) → B sent to the player`, and `verifier(A)` is replaced at once. 7A.1 single-winner takeover is unchanged.

**Password verifier** (`password-verifier.js`). PBKDF2-HMAC-SHA-256, 600 000 iterations, a fresh 16-byte random salt on every Set or Change, 32-byte output, stored as `{ salt, iterations, hash }` (base64url). The derived bytes are the password's UTF-16LE code units, not UTF-8: TextEncoder maps every lone surrogate to U+FFFD, which would make different passwords equal. So the comparison stays exact, with no trim and no normalization, 1–128 code units. The plaintext is not kept after Set. Change replaces the verifier entirely; Remove clears it. A stored verifier must have exactly these three keys, a 22-character salt, a 43-character hash and 10 000–5 000 000 iterations. Tests inject 10 000; production is 600 000. Measured in Chromium 143 on a desktop: 100 000 iterations ≈ 10 ms, 600 000 ≈ 58 ms per derivation; one SHA-256 of a credential ≈ 0.003 ms. A join with a password costs the DM's machine one derivation; a reclaim costs none.

**Async edge, synchronous decision.** WebCrypto is asynchronous; the decision is not:
- `prepareAdmission(peerId, request, { attempt })` is async and makes no decision. It issues the next credential and its verifier, hashes a presented credential (rejoin), and, for a join while a password is set, runs PBKDF2 against the current verifier. The result is tagged with the password's **generation**, a counter bumped on every change. A peer or room already throttled derives nothing.
- `decideAdmission(peerId, request, proof)` is the one synchronous decision, in the original order (throttles, session, kind, room limit, **lock now**, password, seat now, already admitted). If a password is set and the proof's check is for another generation (changed, or set after the check began), it returns `{ retry: true }` and counts nothing. After 3 tries it refuses `bad-password` without counting a guess. A password removed meanwhile just isn't checked. A request is counted once (`peerRequests` on attempt 0); a wrong password counts once toward the peer and room failure limits, exactly as before.
- `requestAdmission` runs both until decided; `setPassword` is async (null applies at once; the last call wins) and `credentialValid` is async (tests only).

**Per-peer ordering** (session-players.js). A join-request or rejoin-request goes on that peer's own promise queue. So does every later message from the peer (leave, ping, asset request) while one is pending, so the channel's order holds: request B never overtakes request A, and a leave never overtakes a join. At most `ADMISSION_QUEUE_LIMIT` (8) wait; more are dropped unread (`admissionQueueFull`). With nothing pending, messages are handled at once as before. There is no global queue: one peer's PBKDF2 holds back nobody else. After every await the peer must still be the same open, not-closing link of a session that hasn't ended. If not, the request is dropped undecided (`admissionAbandoned`): no claim, no `join-result`, no sender membership, even if a new link reuses the transport id. `idle()` resolves when every queue is empty (tests). The host page awaits `setPassword`: the editor closes once the verifier is in place, a second Save meanwhile is ignored, and a failure shows "That didn't work. Try again." with the old password still in place.

**Recovery record** (`exportRecoveryState()`). Plain, JSON-safe and detached (mutating it changes nothing live); `null` once the session has ended:

```
{ v: 1, nextSeat, locked,
  passwordVerifier: null | { salt, iterations, hash },
  seats: [ { id, name, enabled, claim: null | { credentialVerifier } } ] }
```

Never a peer id, a connection state, a raw credential, the plaintext password, links, sender membership, throttles or counts.

**Restore** (`createAdmissionModel({ recoveryState })`): the whole record or an exception (`invalid recovery state: <fixed reason>`), never a partial model. `parseRecoveryState()` checks:
- exact keys at every level and version 1;
- `nextSeat` an integer from 1 to 1 000 000, greater than every seat number;
- at most 32 seats, with valid unique ids and names of 1–40 characters;
- booleans for `enabled` and `locked`;
- a claim of exactly `{ credentialVerifier }` with 64 lowercase hex characters, and no claim on a disabled seat;
- the password verifier as above.

Every restored claim is `{ peerId: null, verifier, connected: false }`, so claimed-disconnected: reserved, refused to new joins (`seat-unavailable`), reclaimable by its player's credential (no password, even while locked), and rotated on reclaim as usual. Kick, reset, disable and leave behave exactly as before; nothing in the model is recovery-specific after the restore. `nextSeat` is kept as stored, so no old id is reissued.

**Tests:**
- `live-share-credential-verifier.test.js` and `live-share-password-verifier.test.js`;
- `live-share-admission-recovery.test.js`: A–K; the central proof: join A → export → restore → reclaim A → B, A dead → takeover B → C, stale detach harmless; kick/reset/disable/leave after a restore; the record follows every change;
- `live-share-admission-async.test.js`: real WebCrypto with PBKDF2 held and released in any order. It covers ordering, other peers, disconnect, session end, password change, set, removal and churn, lock and seat changes, the exact throttle counts, the queue limit, and a session-players export → end → restore seam;
- an e2e Change/Remove password test.

Ten mutations, each caught and restored byte for byte, are listed in the 7C.1 report.

**Done in 7C.2** (§6.13): storing the record in the host tab's `sessionStorage`, opting the host into relay recovery (§6.11) and resuming, and the refresh UX.

### 6.13 Host refresh recovery (Milestone 7C.2, 2026-12-05)

7C.2 makes the DM's Live Share page (`live-share.html`, `js/live-share-host.js`) survive a reload of its own tab. **The production host now registers 7B recovery rooms** (`new HostSession({ relayUrl, linkOptions, recovery: true })`; the legacy path stays for `recovery: false`, which the development page still uses). Explicit **End** is the only terminal intent: closing, reloading or navigating away from the page is a recoverable absence that the relay holds for its grace (60 s), then expires.

**The record** (`host-recovery-store.js`). One `sessionStorage` key, `dmtoolbox.liveShare.hostRecovery.v1`, rewritten whole every time:

```
{ v: 1, roomId, resumeToken, graceMs, savedAt,
  admissionState: <7C.1 exportRecoveryState(): verifiers only> }
```

- `sessionStorage` only: tab-scoped, survives a reload, dies with the tab. Never `localStorage` or IndexedDB: the resume token is a capability over the room. A second Live Share tab can't read it, on purpose.
- Never in it: a raw seat credential, the plaintext password, peer ids, links, sockets, publications, assets, revisions, surface roles, pings, limiter state or diagnostics.
- Read strictly (`parseHostRecoveryRecord`): exact keys, version 1, a valid room id, a 43-character base64url token, `graceMs` an integer in 1–600 000, `savedAt` a non-negative safe integer, the admission state accepted by 7C.1's `parseRecoveryState`, at most 32 KB. Anything else is removed and reported `corrupt`; nothing of it is used. A write is validated the same way, so a record carrying a raw credential or a password can't be written.
- Storage can throw: no call throws. A failed read is `unavailable` (nothing guessed, nothing started); a failed write or removal returns false.

**Keeping it current** (`host-recovery.js` `persist`, called from one place, `persistRecovery()`): after every session-players `onChange` (seat added, renamed, enabled or disabled; join; reclaim with its rotated credential; leave; kick; reset; lock; password set, changed or removed), right after a successful resume (the rotated token, at once), every `HEARTBEAT_MS` (15 s, refreshing `savedAt`) and once more at `pagehide`. Identical writes are skipped. The first record is written before the new session is shown Live.

**A failed write** leaves the live session running and makes it unrecoverable, honestly: the old record is removed (it would restore a dead token or stale verifiers), the page shows "Refresh recovery unavailable: this browser didn't let Live Share save the session, so reloading or closing this tab ends it for everyone.", and `pagehide` then Ends the session as before 7C.2. A later successful write restores recovery. Writes are not retried in a loop.

**pagehide.** A live session whose record is current: a final forced save, then the coordination marker (below); no `session-ended`, no relay `end`, nothing cleared. The sockets and peer connections simply die and the relay enters grace (7B). A session that can't be recovered, or one already ending, is Ended as before. Whether it was a reload or a navigation can't be known reliably, so it isn't guessed. The `beforeunload` question stays while a session is live or recovering: a reload is recoverable but disruptive, and a close that isn't reopened ends the session after the grace.

**Explicit End** (`recovery.end(teardown)`): the record and the marker are removed **first**, `recovery-finished` is announced, then the existing teardown runs (`session-ended` to every link, relay `end`, links closed). A crash halfway can't come back as a recovery. After End, nothing writes a record or a marker again (a `pagehide` racing the End finds the ending flag). Start clears any older record first: a new session never reuses a room id, token or admission state.

**Startup.** Once this tab owns Live Share (Web Lock), `inspect()`:
- no record: idle, as before;
- a record past `savedAt + graceMs + LOCAL_EXPIRY_SLACK_MS` (20 s, more than a heartbeat): removed, "Could not recover the previous Live Share session.", no resume attempt;
- a corrupt record: removed, the same failure state, no resume attempt, no room;
- unreadable storage: idle, nothing started;
- otherwise: **recovery**. Anything younger is tried; the relay decides.

Nothing at startup ever creates a room by itself.

**Resume orchestration** (`recovery.resume`):
1. "Recovering Live Share session…" with the join link already known (same room).
2. The admission model is restored (`createAdmissionModel({ recoveryState })`) and the session players are built around it **before** the resume socket opens. So every `peer-joined` the relay replays meets the restored model, never an empty one; no delay is involved.
3. `HostSession.resume({ roomId, resumeToken })`.
4. On `resumed`: the rotated token is saved at once (the old one is dead), the marker is cleared, `recovery-finished` is announced, the state is Live, and `host-hello { sessionActive: true }` goes to surfaces.

Failures:
- **Definitive** (`resume-refused` 4403, `host-expired`, `host-left`, `no-host`, `host-exists`, `bad-request`): the record and the marker are removed, the half-open session is closed, "Could not recover the previous Live Share session." with Start Session, and never a replacement room.
- **Network failures** (no relay answer) are retried with 250 ms → 5 s steps, at most 7 tries, and only while `savedAt + graceMs + slack` hasn't passed.

**After the resume.** Claimed seats are Disconnected (reserved), available ones Available, disabled ones Disabled; names, lock, password verifier and `nextSeat` are as they were. Counts are admitted players only. As each player reclaims (7A), its credential rotates and the record follows. So a second and a third reload work, each rotating the relay token (A→B→C) and each player's credential, in the same room.

**Players** (`live-share-dev.js`, `player-recovery.js`):
- **Host away.** On `host-away`, or `welcome.hostAway` for a page that connects during the grace (a player reload, or a new player), the page shows "The DM's Live Share page is reconnecting…" (`host-reconnecting`). It drops the dead peer link, clears pings, keeps the last map dimmed, keeps its seat record and **keeps its relay socket**. No 7A retry loop runs (`hostAway()` cancels any).
- **Host back.** The resumed host's first signal on that same socket starts one recovery attempt (`hostReturned()`, at once even in a hidden tab). It adopts the socket with a fresh peer link, takes the held signals (at most 64), and then the ordinary 7A rejoin follows: admission state, one `rejoin-request`, rotated credential, the 7A.3 resets. No new message: the fresh offer is the signal. A player without a seat gets the normal join form, and nothing of the map before it joins.
- **Expiry.** 4408 `host-expired` is definitive: the seat record is cleared, "The DM's Live Share page didn't come back, so the session ended." (`session-expired`), no retry.
- If the kept socket itself is lost for a network reason, the ordinary reconnect cycle takes over.
- `transportsOpened` in the diagnostics counts relay sockets: a recovery the player waited through opens none.

**Web Lock handoff** (`host-recovery-marker.js`). The lock is FIFO, so a second Live Share tab queued behind the owner would get it during the owner's reload. On `pagehide` of a live recoverable session, the owner writes `localStorage` `dmtoolbox.liveShare.recovering` = `{"v":1,"until":<ms>}` (now + grace), and nothing else: no room id, token or verifier. A tab that gets the lock with no record of its own while a fresh marker exists gives the lock back at once and shows "Live Share is recovering in another tab. This tab waits and starts nothing." It tries again when the marker runs out or when a `recovery-finished` arrives on the BroadcastChannel `dmtoolbox.liveShare.hostRecovery` (`{ type: 'recovery-finished' }` only). The reloaded owner has its own `sessionStorage` record, so it doesn't step aside. Malformed or expired markers are removed; a marker can't ask for more than 10 minutes.

**Surfaces.** Publications, assets and surface roles are not persisted. After the resume the page has a fresh publication store; `host-hello { sessionActive: true }` makes every open Battle Map re-hello, take its role back and offer its **saved** publication again (drafts stay private; hidden tokens stay out). Players accept the restarted revisions because their re-admission reset the floor (7A.3). A player that stayed on its page keeps its verified images; a reloaded player requests them again. `surfaceRepublishCount` counts commits since the recovery. **A Battle Map closed before the reload is not restored:** the room and the players recover, Sharing says "Nothing is being shared. Open the Battle Map to share your saved map again.", and opening the Battle Map republishes its saved map. Pings are never replayed.

**Diagnostics** (`diag.recovery`, counts and fixed codes only): `recoveryRecordPresent`, `recoverySaveFailures`, `recoveryUnavailable`, `hostResumeAttempts`, `hostResumeSuccess`, `hostResumeFailure`, `lastResumeFailure`, `recovered`, `surfaceRepublishCount`, storage and marker counters. Never the room id, the token or the admission state.

**Known limitations:**
- A second Live Share tab can't take over the owner's session: it has no access to the owner's `sessionStorage` token, on purpose. If the owner crashes (no `pagehide`, so no marker), the lock frees, a waiting tab becomes the owner with nothing to resume, the old room expires at the relay, and the DM starts a new session.
- Closing the Live Share tab (or navigating away) without End now keeps the room for about a minute, then players see it expire.
- No publications or assets survive a host reload: the open surfaces rebuild them.
- No session epoch: the room id is the session identity, the rotating resume token authenticates its continuation, and the record is scoped to that room.

**Tests:**
- `live-share-host-recovery.test.js`: the store (schema, every corruption, storage faults, secret absence, detached data, local expiry, token rotation), the marker (fresh, expired, malformed, storage faults, no secrets) and controller cases A–I (no record; resume, not register; rotated token saved; players before the socket; 4403 definitive; End clears first; failed write degrades; pagehide; after End);
- new host-away/expiry cases in `live-share-player-recovery.test.js`;
- `live-share-host-recovery.spec.js` on real peers: the central reload with three players and the Battle Map; two more reloads with token and credential rotation, mixed seats, `nextSeat`, kick/reset/disable and a stale credential; password and lock; a closed Battle Map; a player reload and a new player during the grace; a second Live Share tab, and a stale marker; End after a recovery; `sessionStorage` that throws; corrupt records; expiry on a shortened-grace relay;
- `live-share-session-host.spec.js` and the 7B boundary test (`live-share-signaling-recovery.test.js`) now expect the recovery-capable host.

### 6.14 Recovery hardening and Milestone 7 exit validation (Milestone 7D, 2026-12-05)

7D hardened 7A–7C together, on real peers. No new architecture, no relay or protocol change.

**Hardening spec** (`live-share-recovery-hardening.spec.js`, 25 tests). Each test targets one invariant that the feature specs touch only once:
- **Repeated recoveries.** One player through six recoveries in one tab (four lost links, two reloads), and three host reloads with two players and the Battle Map. Each time: the same seat, a new credential and the old one dead at the host (verifier), one relay socket, one peer connection, no growth in `online`/`offline`/`visibilitychange` listeners or pending timers, the map current and pings working. One `rejoin-request` per player per reload, one republication, no repeated background transfer, a new resume token each time, and every earlier token refused (4403).
- **Races.** A host reload against a player's lost link, in both orders: one reclaim, no second retry loop. Three players across two grace periods: one stays, one reloads, one is new and receives nothing before it joins.
- **Deadline and network.** On a short-grace relay, back with time to spare, back near the deadline, and after it (refused, with the player told). A host page reloading while the relay is unreachable: bounded retries inside the grace, then the same room, or a terminal failure once the grace has passed, never a new room. A player offline: bounded attempts, the record kept, then a reclaim when back online.
- **End and ownership.** End racing a reload: End wins, and nothing resumes. An owner crash without `pagehide`: no marker, and the waiting tab owns but recovers and registers nothing. A queued second tab across three owner reloads never owns, registers or reads the record.
- **Stale state.** A duplicated player tab and stale credentials after several rotations: the first reclaim wins, the loser stops with its record cleared, no back-and-forth.
- **Storage.** Host storage failing mid-session, or right after a resume rotated the token: the old record is removed, the page says recovery is unavailable, and a reload ends the session. Player storage failing; malformed, wrong-version and other-room player records; an expired host record or one with an impossible next seat.
- **Admission churn.** Password, lock and seat changes across reloads.
- **Privacy and assets.** Saved versus draft, hidden token and fog pixels across republication and reconnects. A large background with a reload during the transfer.
- **Pings and leaks.** No ping replayed and none reaching a kicked or waiting player. After End: no relay socket, peer connection, object URL or retry timer left.

**Code breaks.** 11 deliberate breaks were run against this spec, with every file restored byte-for-byte afterwards. Eight were caught: no rotation at the host, an unsaved rotated token, a retry loop while the host is away, a marker left after a resume, a stale tab looping, unbounded resume retries, a stale record kept after a failed save, and pings reaching peers that haven't joined. Three were not, and each is blocked by another check: the old peer link left open on reconnect (PeerLink closes itself when its channel closes or fails), End not stopping the `pagehide` save (`isLive()` is false after End), and pings broadcast to peers that haven't joined (the send gate `maySend` refuses them).

**Defects found and fixed (both in Firefox, both pre-existing):**
1. **`PeerLink.close()` threw in Firefox.** `diagnostics()` read `pc.remoteDescription` after `pc.close()`. Firefox throws `InvalidStateError` for that read on a closed connection; Chromium doesn't. So `close()` threw before emitting `close`, and a player never left "connected" when the DM's page went away (`hostWentAway` threw before `recovery.hostAway()`). Fix: keep the last value known. Firefox-like cases in `live-share-peer-link.test.js` fail without it.
2. **Leaving the DM's page in Firefox ended the session.** Firefox closes a leaving page's WebSockets with 1001 "going away" after `beforeunload` and *before* `pagehide`. The page took that close for a lost relay and ended the session, which deleted the record; only a plain reload escaped. Fix: neither relay ever sends 1001, so on a 1001 close of a live, recoverable session the page does nothing and lets `pagehide` leave the room to the relay's grace. Were the page to stay after all, the session is lost once the grace has run out. `HostSession`'s `closed` now carries the close code. A spec that replays Firefox's order in Chromium fails without the fix, and in Firefox, leaving by URL, Back, another site or a blank page and coming back now resumes the same room.

**Other browsers and runtimes:**
- **Chromium:** the full suites.
- **Cloudflare runtime (`wrangler dev`, workerd):** the hardening, host-recovery and reconnect specs (46 tests) passed against it, except the short-grace tests, which start their own Node relay.
- **Firefox (Playwright's build):** after the fixes, the hardening, host-recovery and reconnect specs still mostly fail here. The players need roughly 8 to 20+ seconds to connect, past the specs' 20 s waits. That is connection setup in this environment, not recovery: with time to connect, DM recovery and player host-away were checked directly.
- **WebKit on Windows** has no WebRTC (§5A.1), and **Safari hidden-host manual validation remains unavailable**.
- **No real mobile devices or real network changes were tested.**

**Milestone 7's exit is therefore not claimed.** "Common mobile/browser disconnects recover without restarting the room" holds in Chromium and on both relay runtimes. It still needs real mobile devices (a phone sleeping, switching networks, backgrounding), Safari, and a Firefox run without the slow connection setup.

### 6.15 Production networking hardening (Milestone 8, 2026-12-11)

Milestone 8 traced every remotely influenced input to a bound, then profiled the real asset path under shaped networks before changing anything. No new architecture: the measurements did not call for resumable transfers, tiled or delta backgrounds, extra data channels, a server-hosted asset store, server-authoritative state or a WebSocket fallback (see "Decisions not taken").

**New bounds** (everything else was already bounded; `live-share-m8-limits.test.js` checks each one at its boundary):
- **Relay, peer joins per room:** a token bucket, 32 at once, then one every 2 s (`RELAY_LIMITS.joinBurst`, `joinRefillPerSecond`). Every accepted join costs the host a TURN credential fetch, a peer connection and an offer. A refused join closes with 4429 `too many joins`, which players treat as transient. Counted as `joinsRateLimited`.
- **Relay, waiting resumes:** when all 4 handshake slots are taken, the *oldest* waiting socket is refused instead of the newcomer, so sockets that never send a token can't keep the real host out (`resumesEvicted`).
- **`/turn-credentials`:** 60 requests a minute per client address (`TURN_REQUEST_LIMIT`, at most 4096 addresses tracked), one limiter per Node process or Worker isolate, keyed by `CF-Connecting-IP` on Cloudflare. Over it: `429 rate-limited`, `retry-after: 60`. Both runtimes read `LIVE_SHARE_TURN_REQUESTS_PER_MINUTE` (the test suites raise it, since every browser there shares 127.0.0.1). It is per instance, not an account quota.
- **Node relay, browser origin:** a WebSocket upgrade with a disallowed `Origin` gets 403, as on the Worker. One documented difference: an upgrade with no `Origin` at all (a non-browser client) is accepted by Node and refused by the Worker.
- **Peer link, remote ICE candidates:** at most 128 per link are queued or applied (`MAX_REMOTE_CANDIDATES`); the rest are dropped and counted (`remoteDropped`), not fatal.
- **Admission:** a flood of password guesses runs at most 24 PBKDF2 derivations per throttle window (bound checked at 28), unchanged code, now pinned by a test.

**The test TURN server was wrong, and its earlier numbers were discarded.** Every relayed browser link in the test environment died about 40 s after it was set up, with or without shaping and with no traffic at all, while a direct link stayed up. A trace of the TURN control messages (in the profiling shaper, headers only) showed Chrome retransmitting each ChannelBind on the STUN backoff (0.25, 0.5, 1, 2, 4, then every 8 s) even though the server answered "ok", until the transaction timed out (about 39.75 s) and Chrome dropped the relayed connection. Three `node-turn` 0.0.6 defects, none shared by real TURN servers, are now corrected in `tests/helpers/live-share-turn-server.js`:
1. The ChannelBind success response had no MESSAGE-INTEGRITY (its other authenticated responses do), so Chrome ignored it.
2. ChannelData sent by the client was never relayed (only Send indications were), so fixing (1) alone broke TURN completely: once a ChannelBind succeeds, Chrome switches to ChannelData.
3. A Refresh that keeps the allocation read two fields the server never sets, computed a NaN lifetime and deleted the allocation at once (Chrome refreshes after about 9 minutes, so this had not bitten yet).

After the fix an idle forced-TURN link stayed on one transport for 90 s, shaped and unshaped, with one ChannelBind per client. `live-share-test-turn-server.test.js` drives the helper with a minimal TURN client (ChannelBind with a verified MESSAGE-INTEGRITY, ChannelData both ways, Refresh with and without a lifetime; removing each correction fails it), and the M8 spec holds an idle forced-TURN link for 95 s. No production relay code changed. Every TURN measurement below was taken after the fix.

**Product thresholds.** The original M8 brief asked for thresholds "from product behavior" before any design decision, without numbers. No numbered thresholds existed when the profiling started: T1–T5 were first written on 2026-12-11, after the corrected-harness measurements had been taken, and T2 and T3 were then corrected in review the same day (chronology below). "Faster" alone is not a reason to change anything.
- **T1 map before background:** the structured map (grid, tokens) reaches the player as soon as it is sent, whatever the background is doing.
- **T2(a) application queueing:** the app hands a structured message (a save's snapshot, an accepted ping) to `RTCDataChannel.send()` within **10 ms** of receiving or creating it, on the host and on the player, and the asset sender never makes it wait; asset data already ahead of it in a player's channel is bounded by one asset budget plus one chunk (40 KiB + 16 KiB). Measured: player tap → `send()` 2–4 ms; host ping received → accepted ping sent 0–1 ms (one synchronous task; the message event waited 0 ms in the page's queue); session page snapshot received → `send()` 0 ms; host `bufferedAmount` at a ping's send at most 49,263 bytes (budget plus one chunk).
- **T2(b) healthy links:** on the paths actually measured, a save sent during an 11.2 MiB transfer reached the player, and a ping round trip completed, within about a second: forced TURN unshaped (6 ms, 45 ms), 50 Mbit/s with 20 ms one-way (87 ms, 177 ms) and 10 Mbit/s with 40 ms one-way (210 ms, 229 ms), shaping applied to each browser's TURN leg, all on one Windows 11 machine through the test TURN server. A same-machine direct (loopback) connection showed 1.8–3.8 s of transport delay, together with packets discarded on send (see below). No direct connection between two machines, and no real network, has been measured.
- **T2(c) degraded reference link (case 6), descriptive:** forced TURN through the corrected test harness; each browser's TURN leg shaped to 10 Mbit/s, 40 ms one-way, seeded random 1% loss. Both browsers relay through the shaper, so the end-to-end path is about 80–90 ms one-way with roughly 2% loss per direction. Ten pings while the 11.2 MiB background transferred and ten after, per seed (1, 2, 3): round trip during the transfer median 553–829 ms per seed, worst 1336 ms (6 of 30 above 1 s); idle median about 183 ms; every ping delivered and shown. App-side queueing stayed at 0–4 ms (T2(a)); the extra time was all on the host → player leg, the ordered SCTP stream delivering the 1–5 chunks already in flight ahead of the ping (the bounded backlog) through loss recovery. T2(c) has no numeric limit: none was set before these measurements, and the latency is the transport's on an intentionally lossy link.
- **T3 completion:** a near-maximum background completes on one transport, with no spontaneous reconnect, no duplicate or restarted chunk and no indefinite stall, on direct WebRTC and on TURN, including 10 Mbit/s with 40 ms one-way delay. **Case 6 (the degraded reference link above):** the structured map usable within **10 s**, the full background within **300 s** of the DM's save, no spontaneous reconnect, no duplicate chunk, no indefinite stall, gameplay usable (saves and pings delivered, T2(a) met). These case-6 bounds were agreed on 2026-12-11 after the first case-6 measurements (chronology below), not before.
- **T4 interruption:** a player reconnect or a DM page reload during a transfer converges on the verified background, at a cost of at most one more background per interruption.
- **T5 resources:** the host holds at most one budget plus one chunk per player; heap stays flat.

**Threshold chronology** (2026-12-11, all after the corrected TURN harness):
1. The profiling spec's 240 s wait per case was a test timeout, not a product threshold. Case 6 (then periodic loss) first hit it with 693 of 715 chunks received; the timeout was raised to 600 s and the case completed in 255 s.
2. T1–T5 were then written into this section, labelled at the time as "defined before deciding", which was not true; T3 asked only for convergence with loss.
3. In review the case-6 bounds above (10 s, 300 s, no reconnect, no duplicate, no stall, about 1 s for saves and pings) were agreed, and case 6 was rerun three times with seeded random loss (seeds 1–3): map usable 6.3 / 5.7 / 7.0 s; background shown 241.6 / 240.8 / 229.0 s after the import; save sent → player 464 / 125 / 146 ms; no reconnect; 715/715 chunks, none twice; longest gap between chunks 0.75–0.91 s. A strict 1000 ms end-to-end ping limit failed in two runs (1041 and 1038 ms).
4. A ping-latency split (below) showed that time to be transport, not the app; the strict end-to-end ping limit was replaced by T2(a)–(c). Against T2(a) and the case-6 bounds, all three runs pass.

**Profiling** (`tests/perf/live-share-m8-transfer.perf.js`: real pages and real WebRTC, Chromium 143.0.7499.4 (Playwright 1.57's build) on one Windows 11 machine (Windows 11 Home 10.0.26300); direct cases are unshaped loopback; TURN cases go through `tests/perf/udp-shaper.mjs`, a deterministic rate/delay/queue/loss UDP proxy with a 256 KiB queue per direction, in front of the corrected test TURN server; one run per case, the final corrected run):

| Case | Path | Background | Link | Background shown after send | Save during transfer: sent → player | Ping round trip during transfer | Longest gap between chunks | Reconnects | Chunks sent again | Packets discarded on send (host) | T1–T5 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| small direct | direct | 4 KB | loopback | 0.3 s | 0 ms | 3 ms | 0 ms | 0 | 0 | 0 | pass |
| medium direct, 3 custom tokens | direct | 2.8 MiB | loopback | 4.6 s | 3300 ms² | 3284 ms² | 873 ms | 0 | 0 | 354 | pass |
| large direct | direct | 11.2 MiB | loopback | 4.3 s | 1770 ms² | 1762 ms² | 888 ms | 0 | 0 | 341 | pass |
| large TURN, unshaped | TURN | 11.2 MiB | unshaped | 5.3 s | 6 ms | 45 ms | 63 ms | 0 | 0 | 0 | pass |
| large TURN, 50 Mbit/s, 20 ms one-way | TURN | 11.2 MiB | 50 Mbit/s, 20 ms one-way | 13.5 s | 87 ms | 177 ms | 203 ms | 0 | 0 | 0 | pass |
| large TURN, 10 Mbit/s, 40 ms one-way | TURN | 11.2 MiB | 10 Mbit/s, 40 ms one-way | 20.5 s | 210 ms | 229 ms | 466 ms | 0 | 0 | 0 | pass |
| large TURN, 10 Mbit/s, 40 ms, 1% loss | TURN | 11.2 MiB | 10 Mbit/s, 40 ms one-way, 1% periodic loss³ | 255.1 s | 495 ms | 698 ms | 913 ms | 0 | 0 | 0 | pass (T3 converged; superseded by the case-6 runs³) |
| large direct, player transport cut mid-transfer | direct | 11.2 MiB | loopback | 11.5 s | — | — | 838 ms | 1 (forced) | 251 (3.9 MiB) | — | pass (T4) |
| large direct, DM session page reloaded mid-transfer | direct | 11.2 MiB | loopback | 4.8 s | — | — | 821 ms | host page reload (forced) | 255 (4.0 MiB) | — | pass (T4) |

² Same-machine direct (loopback) connection; explained below (the app adds nothing: session page to `send()` 0 ms, at most 49 KB held). The TURN paths measured meet T2; a direct connection between two machines has not been measured.

³ Periodic loss (every 100th packet per lane), measured before the case-6 bounds were agreed. The case-6 validation uses seeded random loss, three runs (chronology above); those runs are the case-6 result.

First usable map (structured snapshot on the player): 0–93 ms after the session page sent it on every case (T1), 6.0–6.4 s after the import, almost all of it the Battle Map composing and encoding the 4096×4096 background before its save is published. Interrupted cases: the player's transport was cut, or the DM's Live Share page reloaded, after a third of the chunks; both resumed from chunk 0 once and converged on the verified background.

"Sent" is the session page handing the snapshot to the channel; "save→sent" is mostly the Battle Map's own save of a 4096×4096 map (0.5–0.9 s, the same with no transfer running), not networking. No case reconnected (except where a reconnect was forced), no chunk was received twice, the host never held more than one budget plus one chunk, and both pages' JS heaps stayed at 10 MB. SHA-256 of 11 MiB on the player: about 50–60 ms.

**What the numbers decided:**
- **The direct-path delay (carried from 5A) is the loopback transport, not the app.** Timestamps on both pages split a save sent during the 11 MiB direct transfer: Battle Map save to publication posted 0.5–0.7 s; post to session page 0 ms; session page to `send()` 0 ms; **`send()` to the player's message event 1.8–3.8 s**; message to rendered 4–5 ms. At the moment of `send()` the host's wire had sent exactly what the player's wire had received (no loss in flight), but the player's data channel had been handed about 0.7–0.8 MB less: those bytes sat in the player's SCTP reassembly behind missing packets. The host's selected candidate pair counted **341–358 packets discarded on send** per run: the operating system refused Chrome's loopback `sendto`, SCTP recovered those packets only by retransmission timeout, and the one ordered channel held everything behind them. The player's event loop never lagged (0 ms), the app held at most 49 KB, and the same save on the same map after the transfer arrived 1 ms after it was sent. On TURN, with the same browsers and code, nothing was discarded on send and a save during the transfer arrived 6–210 ms after it was sent. Timestamps come from in-page listeners (message event, MutationObserver), not Playwright polling. So the delay is in the transport, not the app, and it came with the operating system discarding Chrome's sends on a same-machine direct connection (Chromium 143 on Windows 11). Whether a direct connection between two machines shows it is not known: that has not been measured. What is known to be affected is a player view on the DM's own computer, where saves and pings can arrive a few seconds late while a large background is still loading. A second data channel for structured messages would probably avoid it (SCTP orders per stream), but it is not justified until the delay is reproduced between two machines.
- **The 40 KiB asset budget stays.** On TURN the shaper's queue overflowed in every rate-limited case (the sender already exceeded the bottleneck), so the link and SCTP's congestion control set the pace. A 4× budget (160 KiB, with the snapshot "busy" level raised to match) made the 50 Mbit/s case *slower* (15.5 s against 11.4 s) and roughly doubled save and ping latency during the transfer; that experiment finished well inside the 40 s harness defect, so it stands. Both constants were restored byte-for-byte.
- **Completion time on a lossy link is SCTP's.** On the case-6 link the 11.2 MiB background took 229–242 s (seeded random loss, three runs; 255 s with periodic loss), at about 50 KB/s, on one transport with no reconnect and no stall (longest gap between chunks under 1 s). That rate is what loss-based congestion control gives at about 2% loss per direction and a ~190 ms round trip; the app's budget is not the limit (above). The structured map was usable after 5.7–7.0 s; only the background image was slow. A lossy link with a near-maximum background is therefore a known limitation within the case-6 bounds, not a defect.
- **Pings on the lossy link: the delay is the ordered transport, not the app** (test-only instrumentation in `tests/perf/live-share-m8-transfer.perf.js`, "M8P"). Six timestamps per ping: the player's tap, its `RTCDataChannel.send()`, the host's message event (a listener added before the app's), the host's `send()` of the accepted ping, the player's message event and the marker appearing. Each page's clock was mapped to the test process's by bracketed round trips (the narrowest of 40; error ±0.8–0.9 ms per cross-page leg, drift ≤ 0.1 ms per run). Per seed, idle / during the transfer (median, p90, max): seed 1 182/190/192 and 721/1048/1110 ms; seed 2 183/194/591 and 553/1144/1295 ms; seed 3 183/192/616 and 829/1277/1336 ms. Player → host stayed 86–102 ms during the transfer; host handling 0–1 ms; tap → `send()` 2–4 ms; marker drawn 0–1 ms after the message. The extra time was host → player: at every ping the host's channel already held 49,263 bytes and 1–5 chunks were in flight, all delivered before the ping (one ordered stream); that leg rose with the chunks ahead (1 chunk: median 202 ms; 2: 607 ms; 3: 960 ms) and with the longest delivery stall while the ping was in flight (r = 0.74; stalls of about 370 and 550 ms recur, SCTP's retransmission timers), and 29 of 30 pings arrived within 3 ms of a chunk, released together. The two slow idle pings (591, 616 ms) lost their own packet player → host. No production change: the app does not wait (T2(a)); shortening the backlog would mean a smaller budget, which the healthy-link measurements argue against, or a separate stream, a redesign not justified by this link.
- **Run-to-run variance is large on a shaped link.** The 10 Mbit/s, 40 ms case took 20.5 s in the final run (2159 queue drops, longest gap between chunks 0.47 s) and 60.7 s in the run before (179 queue drops, but gaps of up to 2.4 s: retransmission timeouts). Both completed on one transport; the variance is the transport's.
- **Defect fixed: a dead transport was never declared.** Chromium can report a dead relayed connection only as `connectionState: "failed"` while `iceConnectionState` stays `"disconnected"` and the data channel still reads `"open"`. `PeerLink` failed only on ICE `"failed"`, so the player sat on "Connected" and "Loading the map image…" forever. It was first seen when the defective test TURN server dropped connections, but anything that loses a relayed path the same way (a lost TURN allocation, a relay restart) produced the same stuck player. `PeerLink` now also fails on `connectionState === "failed"` (unit test; mutation-checked).
- **Defect fixed: host recovery recomposed the background.** When the DM's Live Share page reloaded, the Battle Map republished its saved record by decoding the map image again, which changed the background's cache key: a full compose and encode (about 2.2 s for a 4096×4096 map), producing identical bytes. The Battle Map now keeps the background inputs of its last save by `saveId` (the detached image and fog copy that save used) and reuses them when it republishes that same record. Any other record is decoded and composed as before, so fog privacy is unchanged (the reuse is keyed by the save, not by the image). Scenario 10 checks no rebuild across recovery; mutation-checked.
- **Resumable transfer is not needed.** With the corrected TURN server no transfer reconnected on its own, on any link, including 1% loss. A forced reconnect or a DM page reload restarts the background once (T4), which the interrupted cases above show converging. The earlier pressure for resumable transfers came entirely from the harness defect (a reconnect every 40 s, each restarting an 11 MiB transfer).

**TURN and network reliability:**
- Each new peer link fetches its own credentials: the host on every `addPeer` (join or rejoin, including after its own recovery), the player on every new transport. One gap was fixed: when the relay reports the host away, the player keeps its relay connection and attaches a new peer link when the host returns, and that link reused the credentials fetched when the transport opened (possibly beyond their 4 h lifetime). The player now fetches fresh ones while the host is away; they replace the old ones only if they include TURN, so a failed fetch never turns a working relay path into STUN-only.
- A 429 from `/turn-credentials` gets its own message ("too many credential requests from this network"); the page continues STUN-only.
- With direct paths made unreachable (test-only: both sides drop the other's host and server-reflexive candidates) and the normal `iceTransportPolicy: "all"`, WebRTC's own ICE selected a relay pair. No manual transport switching.
- No credential, password, resume token or asset content appears in diagnostics (checked by the TURN spec against the test credential).

**Diagnostics** (bounded numbers only): per peer link `connectMs` (start to channel open, one number); per asset sender `cancelled` (transfers dropped because the player left) and `peakBuffered` (highest `bufferedAmount` right after a chunk); relay `joinsRateLimited`, `resumesEvicted`; peer link `remoteDropped`. The player's diagnostics panel is rendered on state events, not on every chunk, so its asset byte count can lag during a transfer.

**Integrated spec** (`live-share-m8-hardening.spec.js`, 13 tests, real peers): the supported maximum of 8 players join and get the map, and a kicked and a disconnected player leave no link, sender or transfer behind; an unadmitted peer's flood of malformed, oversized, binary, asset, ping and stale-credential messages does no gameplay work while two players keep playing; a large transfer with the player's transport cut, and with the DM's page reloaded, converges on the verified background; End during a large transfer stops it at once; a private draft, pan/zoom, cursor moves and a ping during host recovery recompose nothing; 10 player reconnects and 5 host refreshes return to the same counts; three TURN tests (fresh credentials per link, direct→TURN fallback, a 429); and the 95 s idle forced-TURN link. Unit-level, with deterministic channel fakes (`live-share-m8-resources.test.js`): one player whose channel never drains holds back none of the other 7 and costs the host at most one budget; an unadmitted peer's flood does no asset, snapshot or ping work; End leaves no transfer, queue, timer or listener.

**Code breaks.** 21 deliberate breaks, each restored byte-for-byte (SHA-256 checked): 20 caught by a specific test. The survivor removes the send-side stale-peer check (`peers.get(peer.id) !== peer` in `send`). It is unreachable because no path keeps a stale peer object after `detach`: asynchronous admission re-checks `current(peer)` after every await, the inbound listener is removed on detach and `receive` checks identity itself, the snapshot and asset senders drop the peer (and its timers and drain listeners) on detach, broadcasts iterate only live peers, and a link with the same id can only attach after the old one is detached. Removing `current(peer)` alone is caught, and removing both guards is caught. The three test-server corrections were broken the same way, and each is caught.

**Runtimes and browsers:** On the Cloudflare runtime (`wrangler dev` 4.173.1, workerd with SQLite-backed Durable Objects, final source): the M8, networking and mDNS specs (22 tests) and the recovery-hardening, host-recovery and reconnect specs (51 tests) passed against it. One recovery-hardening run logged a single `ERR_CONNECTION_FAILED` for `/turn-credentials` (a refused TCP connection to the local dev server, every functional check passed); it did not recur in three repeats or a full rerun. A direct probe at production defaults also passed: the TURN limiter (60 requests, then `429` with `retry-after: 60`), 8 players per room (the 9th `room-full`), the join bucket (the 33rd immediate join `rate-limited`), resume-handshake eviction (the oldest of 5 waiting sockets closed 4403), End and its tombstone (`resume-refused`, `host-exists`), and grace expiry through the Durable Object alarm at the real 60 s, with a peer attached (`host-expired` after 60.0 s) and with none. Tombstone expiry (15 minutes) was not waited out on workerd; the Durable Object unit tests and the Node runtime cover it. Firefox, Safari, Android, iOS and real mobile networks were not tested in this milestone; the Milestone 7 Safari and mobile manual validation remains open (§6.14) and is not an M8 exit criterion.

**Decisions not taken** (each would need a measured failure first): resumable or ranged transfers (no transfer reconnected on its own once the harness was fixed); tiled or progressive backgrounds and delta transfers (every case completed, with gameplay responsive, on the links measured); a second data channel for structured messages (the delays it would remove are the loopback transport delay and ordered-stream head-of-line blocking on a deliberately lossy link, neither a product failure under T2(a)–(c)); a server-hosted asset store, server-authoritative state, a WebSocket gameplay fallback, an adaptive asset budget, and an application-level flow-control window.

### 6.16 The Live Share panel on the Battle Map, and pings on the DM's map (2.4.1, 2026-12-11)

Real production use showed two problems. The DM works from the Battle Map, but managing the session meant a second visible tab. And a player's ping usually means "DM, look here", yet the DM's Battle Map showed none (§6.7, decided then). 2.4.1 changes where the controls are shown and who sees an accepted ping. It does not move session authority.

**The panel (presentation only):**
- The Battle Map's **Live Share** button toggles a panel holding the real session host page, `live-share.html?embedded=1`, in a same-origin iframe (`js/modules/live-share/live-share-panel.js`). The iframe is made on first open, once per page load.
- The embedded page is the session host exactly as in its own tab: the Web Lock (§5.1), the room, signaling, every PeerLink, the publication store, the admission model and its sessionStorage recovery record (§6.13). The Battle Map still talks to it only over the surface boundary; it creates no room, socket or peer connection and holds no seat, password or credential.
- **Embedded mode** (`?embedded=1` *and* inside a frame, `isEmbedded()`) changes presentation only: no page background or heading, no Open Battle Map (the DM is on it), copy that says "keep the Battle Map open" instead of "keep this tab open", Escape that the page didn't use asks the panel to close (`{ type: 'dmtoolbox.live-share.panel', action: 'close' }`, same origin, accepted only from the panel's own frame), and no window name (a frame must not be reachable, or navigable, by `dmtoolbox-live-share`). Relay URL handling, recovery, room semantics, admission, WebRTC, seat credentials, passwords and publication are unchanged.
- **Closing never unloads.** The drawer is moved out of view, `visibility: hidden` and `inert`; the iframe is never removed, re-sourced, navigated or set to `display: none`. Measured in Chromium: closed for 62 s with two players, the embedded page's 1 s timer fired ≥ 60 times with no gap over 2.5 s, no relay socket was reopened on either side, the room, seats and join link were unchanged, a save reached both players and pings reached the DM's map. (As an experiment, `display: none` also passed that test in Chromium; it was not adopted, because nothing was gained and other engines treat undisplayed frames differently. Not measured outside Chromium.)
- **Opening starts nothing:** the embedded page shows its idle state; the DM presses Start Session. End Session is unchanged.
- **Battle Map reload:** the iframe goes with it, which for the session is a host-page reload (§6.13): the relay keeps the room for its grace. If this tab has a host recovery record (presence only; it is never read here), the reloaded Battle Map makes the iframe at once, closed, so the session comes back without the DM opening the panel. The players reclaim their seats, and the Battle Map offers its saved map again. No second recovery mechanism. Closing the Battle Map now ends a panel-hosted session after the grace, as closing the Live Share tab always did.
- **`/live-share` stays** a standalone page (debugging, fallback, other surfaces later). Whichever page gets the Web Lock hosts; the other shows the existing "already open in another tab" state and waits in the lock queue. Neither steals the lock, and no secret passes in a URL.
- **One Live Share widget:** the old floating corner card is gone. Its lines (what players get from this tab, unsaved edits private, Publish from this tab) are above the embedded page, and the button itself shows the short state when the panel is closed ("Not running", "2 players · Sharing", "Another tab shares").
- **Layout:** a 440 px side panel below the navbar on screens 768 px and wider. The page makes room for it (`html.ls-panel-open`: the map area's right margin), so the map, Save and the Live Share button stay usable beside the panel, not under it; the map re-fits through its ResizeObserver. (The first build overlaid the page; at 1280 px the panel covered Save and the Live Share button. Found by the full suite, fixed, and now asserted at 768 and 1280 px.) a bottom sheet of 85% of the height on narrower screens, with Close at its top. Non-modal: focus moves to Close on open, back to the button on Close or Escape, and the closed panel is inert.

**Pings on the DM's map (supersedes "The DM's Battle Map doesn't" in §6.7):**
- After `handlePing` accepts a ping (admitted seat, on the map, within the limit) and sends it to players, `session-players.js` calls `onPing({ surface, id, x, y, seat: { id, name } })` with the seat from the admission model. Refused, limited, waiting, removed, stale-link and after-the-end pings never reach it; an exception there never affects players.
- The host page passes it to `boundary.ping()`, which sends one targeted `player-ping { surface, id, x, y, seat }` to the **active, responding, compatible** publisher of that surface, and nothing otherwise (counted `pings.sent / dropped`, counts only). No active Battle Map: the DM-side event is dropped; players still get the ping.
- **Boundary change:** `player-ping` is the first host → surface event that carries a seat name. It is the seat's id and the name the DM gave it, for the DM's own map: no credentials, password, admission state or seat list, and no player-supplied text. `parseHostMessage` checks it field by field (surface, positive id, coordinates as for players, seat id format, 1–40 character name, exactly two seat fields), targeted only, from the host only.
- The publisher shows it only while it is the active tab of a running session. The Battle Map draws it in an SVG over its canvases (above map, fog and tokens, `pointer-events: none`), in world coordinates through the Battle Map's current view (`getView()` / `onViewChange()` on the seam), with the player's ping layer (`ping-layer.js`): ring, dot and seat name, 3 s, at most 16 at once, the pulse off under reduced motion. It numbers pings locally, so a host reload's restarted ids are never mistaken for an older one.
- **Still an event:** never in a publication, snapshot, save, recovery record, localStorage or IndexedDB, and never replayed (host reload, Battle Map reload, a surface reconnect or a player reconnect). The session ending clears the DM's markers at once, as for players.
- The panel's state has no effect on any of this: closed or open, the ping reaches the active Battle Map.

**Tests:** `live-share-panel.test.js` (embedded detection, the frame made once and never removed or navigated while closed, focus, Escape, message origin), the boundary and session-players ping tests (accepted only, active tab only, nothing kept, never from a transport a seat reclaim replaced), `live-share-entry.spec.js` (cold start, the host controls embedded, 62 s closed with two players, the DM view's zoom and resize, Battle Map reload recovery, the Web Lock both ways, 375 / 768 / 1280 px), and DM-side checks added to `live-share-map-ping.spec.js` (names and points for two players; nothing from waiting, junk, off-map, locked-out or kicked-stale pings; no replay on a reopened Battle Map; cleared at End). Three deliberate breaks (refused pings handed to the DM; the iframe removed on close; the page not making room for the open panel) were each caught, and restored byte-for-byte (SHA-256 checked).

**Not validated:** Safari, Firefox, iOS and Android for the panel and DM pings; two machines.

## 7. Assets when the Battle Map isn't the WebRTC owner

- **What's sent to the host:** only player-safe output, the same bytes players get today.
  - The Battle Map still composes the player-visible background (map + fog baked in) and prepares custom token art on its own side (§15).
  - The original map image, the fog canvas and token image sources never leave the Battle Map.
- **What the host holds:** a **publication asset store** keeping exactly the assets referenced by each surface's current committed publication, plus any pending offer's. That is about one background of at most 16 MiB plus token art of at most 1 MiB each, per surface.
- **Retention rule, preserved:** assets stay until the replacing publication commits.
- **No history, no persistence:** in memory only, discarded when the session ends.
- **The players' side is unchanged:** players request assets from the host and the host answers from its store, so the existing asset protocol, pacing and limits apply unchanged.
- **The Battle Map may close after publishing;** players and late joiners keep getting its last published map and assets from the host.
- **Copy cost:** BroadcastChannel copies; a new background costs one copy into the host (about 44 ms for 16 MiB) plus the host's hash check. Unchanged assets are never sent again, since ids are content-derived.
- **Only one place keeps it, deliberately:** while it's open, the Battle Map keeps its own publication store as it does today (it still drives composition and dedup). Its copy and the host's are the same bytes. The Battle Map needs no separate asset-store abstraction beyond its existing `getAsset(id)`.

## 8. One connection, several surfaces: the player protocol

What the player receives over its one data channel is routed by **type** and, for surface traffic, by **surface**. The generic layer knows no D&D semantics.

```text
session-level   admission-state, join-result, session-state { surfaces: [{ surface, available }] }, session-ended
surface-level   surface-snapshot { surface: 'battle-map', revision, payload }   → that surface's validator + renderer
assets          asset-request / asset-meta / chunks / asset-abort   (content-addressed ids; kinds per surface)
interactions    map-ping { surface: 'battle-map', x, y } → host → map-ping { surface, id, x, y, seat }   (Milestone 6, §6.7)
```

- Each surface registers `{ surface, validate(payload), onSnapshot }` with the player's router. Validators stay explicit schemas (the Battle Map keeps its versioned `dmtoolbox.battlemap.player-safe` payload).
- Revisions are per surface: the Battle Map has its snapshot and background revisions; the Initiative Tracker will have its own stream.
- **Wire change:** the move from today's `{ v: 0, type: 'battlemap-snapshot', payload }` to a `surface-snapshot` envelope is one protocol version bump.
  - It comes with Milestone 5B's admission messages, since the player page changes then anyway.
  - Milestone 5A keeps today's wire format, so moving the session owner changes nothing players see.

## 9. Hidden-tab behavior (Milestone 5A.1 spike, 2026-10-02)

**Result: outcome B, a narrow event-driven adjustment.**
- The dedicated session host stands, in desktop Chrome and Firefox.
- A hidden owner tab stayed connected and correct for more than 10 minutes behind another tab, and then for 1 minute minimized.
- Every event arrived promptly. Only the snapshot sender's timers were throttled.
- **Safari: manual validation required** (below). The spike could not run it here.

### What was tested

- **Harness:** `tests/perf/hidden-host/` (test only; `node tests/perf/hidden-host/run-spike.mjs --browser chrome|firefox`).
- **The future topology, with the real modules:**
  - a visible **publisher** tab (Battle Map-like; the real `projectPlayerSafeState`);
  - BroadcastChannel to a **hidden owner** tab, which runs the real `HostSession`, `SignalingClient`, `PeerLink`, `SnapshotSender` and `AssetSender`;
  - WebRTC to the real `liveshare-dev.html` **player** page, with the local relay for signaling.
- **Measurements:**
  - structured publications (5–10 per phase);
  - a burst of 3 (latest wins);
  - 5 player → owner messages;
  - a 16 MiB background, publisher → owner → player (hash-checked);
  - a newer structured publication sent while that background was in flight.
- **Phases:** owner visible; owner just hidden; owner hidden for 1, 5 and 10 minutes; window minimized for 1 minute after that.

**How the owner was genuinely hidden.** Playwright couldn't be used for the owner: it keeps pages focused and visible, and its Chromium launch disables background throttling.
- Tabs opened through Chrome's CDP stayed "visible" too, which was checked.
- So the owner and publisher ran in the **installed** Chrome 154 and Firefox 157, with throwaway profiles and **no** automation or remote-debugging protocol.
- Tabs were opened the way the OS opens a link: a URL handed to the running browser.
- The owner was hidden by a newer tab in front of it, as when the DM switches to the Battle Map, and later by minimizing the window.
- **Proof that it was hidden:**
  - the owner's own `document.visibilityState` and `visibilitychange` events;
  - a **control tab** with no WebRTC beside it, which reported `hidden` and throttled timers;
  - the owner's own timers dropping to about 1 s.
- **One environment setting, not a throttling setting:** each browser's native "window covered by other windows" detection was turned off (Chrome `--disable-features=CalculateNativeWinOcclusion`, Firefox `widget.windows.window_occlusion_tracking.enabled=false`).
  - On this automated desktop it misjudged windows: a front tab reported hidden, and later tabs never hid. This was checked by experiment.
  - Tab switching and minimizing still hide pages exactly as for a user.
  - Timer throttling and background-tab policies stayed at the browser defaults.

### Results (medians, with ranges, in ms)

**Chrome 154:**

| Owner | Structured publish → player applied | BroadcastChannel (16 MiB) | 16 MiB save → visible | Newer structured state during the 16 MiB transfer | Player → owner | Owner timer (100 ms asked) | Connection |
|---|---|---|---|---|---|---|---|
| visible | 3 (3–6) | 28 | 4790 ¹ | 4292 (snapshot sent after 77; delivery delayed with the transfer ¹) | 0 | ~95 | connected/open |
| hidden, just | 3 (3–18) | 27 | 534 | 622 (all of it the sender's throttle timer) | 0 | ~1000 | connected/open |
| hidden 1 min | 3 (3–3) | — | — | — | 0 | ~1000 | connected/open |
| hidden 5 min (10 publications) | 3 (3–3) | 38 | 480 | 808 (throttle timer 805) | 0 | ~1000 | connected/open |
| hidden 10 min | 3 (3–4) | 28 | 536 | 127 (timer 123) | 0 | ~1000 | connected/open |
| minimized 1 min | 3 (2–3) | 27 | 471 | 591 (timer 587) | 0 | ~1000 | connected/open |

**Firefox 157** (visible baseline from a separate run with the owner as the first tab):

| Owner | Structured publish → player applied | BroadcastChannel (16 MiB) | 16 MiB save → visible | Newer structured state during the 16 MiB transfer | Player → owner | Owner timer (100 ms asked) | Connection |
|---|---|---|---|---|---|---|---|
| visible | 2 (2–5) | 43 | 440 | 89 (timer 60) | 0 | ~100 | connected/open |
| hidden, just | 497 (489–608) | 40 | 600 | 998 (timer 995) | 0 | ~1000 | connected/open |
| hidden 1 min | 499 (142–516) | — | — | — | 0 | ~1000 | connected/open |
| hidden 5 min (10 publications) | 490 (481–702) | 39 | 689 | 977 (timer 974) | 0 | ~1000 | connected/open |
| hidden 10 min | 500 (483–684) | 42 | 681 | 983 (timer 980) | 0 | ~1000 | connected/open |
| minimized 1 min | 499 (441–501) | 39 | 745 | 998 (timer 993) | 0 | ~1000 | connected/open |

**In every phase of both browsers:**
- BroadcastChannel delivery of structured publications took 0–2 ms.
- Bursts of 3 always ended on the latest state, in order.
- Asset hashes matched.
- No freeze, discard or `pagehide` was seen.
- The peer connection and data channel stayed `connected/open` throughout.

¹ **Chrome, owner visible only:**
- The 16 MiB transfer took 4.6 s instead of about 0.4 s. The asset sender's 100 ms fallback timer fired 38 times, so `bufferedamountlow` arrived late.
- The newer structured snapshot left the owner after 77 ms but reached the player 4.3 s later, behind that slow transfer.
- It happened in every Chrome run with the owner in front, and never when it was hidden, nor in Firefox.
- It is below the thresholds and not part of the hidden-tab question. **Re-check it once assets flow through the real session host page** (5A.3 / 5A.4), which is normally *not* the front tab. In 5A.2 no assets reach that page yet, so it couldn't be re-checked there.
- **Re-checked in 5A.3 (2026-10-03)**, on the real path: test publisher → BroadcastChannel → real session host page → production `AssetSender` → real player page. This was in Playwright Chromium with every page visible; the spec is `live-share-surface-boundary.spec.js`, the 16 MiB test.
  - **It reproduces in every run,** and it is not the boundary:
    - publish → the player's committed snapshot took 0.1–0.4 s for a 16 MiB background, copy and hash included;
    - the host sent a structured save made during the transfer within the commit event (sent revision checked in the same panel update).
  - **The stall:**
    - A few dozen milliseconds into the transfer, after about 100 chunks (1.6 MB), the data channel delivered **nothing** to the player for about 4 s.
    - Meanwhile the host's `bufferedAmount` sat near 49 KiB without draining, and the asset sender's 100 ms fallback timer fired 38 times, the same count as in 5A.1.
    - Then it resumed at full speed (chunks 200–900 in 0.5 s).
    - The save's snapshot, on the same ordered channel, arrived with that burst: 3.9–5.9 s after the save, against about 4.3 s in 5A.1.
  - **What it is:** a transport-level stall below both senders, not starvation by them. That it is an SCTP retransmission timeout after the opening burst on loopback is inferred, not proven.
  - **Not a correctness problem:** every byte arrives and verifies, and the latest state wins.
  - **Not fixed in 5A.3** (no optimization without a correctness blocker). It is a follow-up for 5A.4, where the real Battle Map exercises this path, or Milestone 8, networking hardening. Options to evaluate:
    - pacing a transfer's first chunks;
    - a separate channel for structured state;
    - confirming the cause with a non-loopback network or installed Chrome.
- **Re-checked on the real path in 5A.4 (2026-10-03):** Battle Map Save → surface publisher → BroadcastChannel → session page → production `AssetSender` → player. This was in Playwright Chromium, with an incompressible 4096 × 4096 map; the spec is `live-share-battlemap-session.spec.js`, the large-background test.
  - **The run:**
    - The background was 11.7 MB (715 chunks; the encoder kept it under the 16 MiB cap).
    - The import and save reached the session page's commit in 7.4–8.5 s, almost all of it the Battle Map's own save and encoding.
    - The transfer took 4.7–6.7 s, slowly throughout, with at most 0.45–0.87 s between chunks: no single 4 s gap. (Three runs.)
  - **A token save made during the transfer:**
    - committed and sent by the session page 0.6–0.8 s after the save;
    - reached the player 3.7–5.6 s after the save, behind the queued transfer, as in 5A.1 and 5A.3.
  - **Correctness:** every byte verified, the background id matched, and the latest revision was applied. Nothing was lost or applied out of order.
  - **Verdict:** the same transport-level delay; delay only, no data loss or misordering, and the senders and the boundary behave correctly. **Deferred to Milestone 8** (networking hardening), with the options above. No 5A.4 change. *Resolved in Milestone 8 (§6.15): measured on both pages, the delay is between `send()` and the player's message event, on the loopback direct path only. Chrome's sends are refused by the operating system (`packetsDiscardedOnSend`), SCTP recovers them by retransmission, and the one ordered channel holds everything sent after them. None of the options above was adopted.*

### What the numbers mean

- **Events are not the problem.** BroadcastChannel, the relay socket, data-channel messages and `bufferedamountlow` all kept arriving promptly in hidden owners, at 5 and 10 minutes too.
  - The 16 MiB background moved as fast as when visible (0.3–0.4 s on loopback), with no fallback timers needed.
  - Player → owner messages arrived in about 0 ms, which is what admission, pings and reconnect will rely on.
- **Timers are, mildly.** Hidden tabs ran a 100 ms timer about every 1 s.
  - The snapshot sender sends a publication after a quiet spell on a 0 ms timer. Chrome still ran that promptly (3 ms); **Firefox delayed it to about 0.5 s.**
  - A publication arriving within 100 ms of the previous send waits for the 100 ms throttle timer, which became **0.6–1.0 s** in both browsers.
  - That was all the delay of the "newer state during a transfer" case: in every hidden run, its extra wait beyond the timer was 0–2 ms, so the asset never starved it.
- **Chrome's stricter throttling of long-hidden tabs didn't reach the owner.** Its timer still ran about every 1 s after 10 minutes. The WebRTC-free control tab stopped reporting after 5–10 minutes, which is consistent with that throttling applying to ordinary tabs only. This last point is inferred from missing reports.
- **Nothing failed the UX:** at worst a publication reached players about 1 s later. Even so, that delay is avoidable, which is what outcome B is for.

### Consequence for 5A.2 / 5A.3 (outcome B)

The architecture is unchanged. One narrow sending change in the session host:

1. **When the host commits a publication** (the BroadcastChannel `publication-offer` handler, 5A.3), send the snapshot **in that event handler** if nothing was sent in the last 100 ms. That is a synchronous leading-edge send.
   - **Implemented in 5A.2 as `SnapshotSender.sendNow()`:**
     - it sends at once when the throttle allows;
     - otherwise it coalesces into the trailing timer, exactly like `notifyChanged()`;
     - a throttle timer that is already late (a hidden tab) is cancelled, and the event flushes instead.
     It returns nothing. A flush follows the sender's usual rules, so it doesn't mean bytes went out: with no players nothing is sent, a busy channel is only marked pending, and a revision a player already has isn't resent. `diagnostics()` shows what was actually sent.
   - `notifyChanged()` is unchanged, for callers that signal from a render (the Battle Map prototype).
   - Its first production caller is the 5A.3 commit handler (`js/live-share-host.js`, on every commit that changes what players see).
   - Timers stay only for coalescing a burst into its trailing send.
   - This removes Firefox's 0.5 s and Chrome's scheduling dependence for ordinary saves.
   - Keep the existing rule that sends never run inside a surface's render. The host has no render loop, so the rule holds by construction.
2. **The asset sender:** no change. It was event-driven already (`bufferedamountlow`), and its fallback timer was never needed while hidden.
3. **Trailing coalesced sends** may still take about 1 s in a hidden host. That is acceptable, because the latest state always wins. Revisit only if the Initiative Tracker's immediate publishing shows a need.
4. **Re-check the Chrome visible-owner transfer anomaly** (¹) once assets flow through the real host page (5A.3 / 5A.4). *Done in 5A.3: it reproduces, as a transport stall below the senders, with no correctness impact. It remains a follow-up (¹).*

Not needed: a keep-visible requirement (C) or the iframe shell (D). DM hosting from a phone or tablet stays a separate, known limitation.

### Mutation checks (the harness is not false-green)

Test-only fault switches in the owner fixture (`?fault=`), each run quickly in Chrome with 20 s step limits:

| Fault | Result |
|---|---|
| BroadcastChannel delivery stopped (`no-bc`) | 21 failures (every publication timed out at the owner) |
| SnapshotSender never sending a newer revision (`no-flush`) | 20 failures (the player never applied the newer revisions) |
| AssetSender stalled (`stall-assets`) | 3 failures (no first chunk) |
| Structured state starved behind the asset (`starve`) | 3 failures (+2.0–4.0 s beyond its sender timer) |
| Data channel closed (`close-dc`) | 25 failures (everything after the close) |

A clean run reports 0 failures.

### Safari: manual validation required

- Playwright's Windows WebKit build has no WebRTC, so nothing here says anything about Safari.
- The same harness has a manual mode for a Mac: it starts the relay, page server, collector and player itself, and prints instructions.

**On a Mac, with Safari as the browser under test:**
1. `npm ci` and `npx playwright install chromium` in the repository (the player is Playwright Chromium).
2. Run `node tests/perf/hidden-host/run-spike.mjs --manual`. It prints each URL to open, in order:
   1. the first publisher, in a new Safari window;
   2. the control tab;
   3. the owner (session host), each in a new tab of that window, so the owner becomes the front tab;
   4. later, a second publisher in a new tab, which hides the owner.
   It then says when to minimize the window (Cmd+M). It runs the same phases: visible, hidden 0 / 1 / 5 / 10 minutes, minimized. That takes about 13 minutes; keep the Mac awake.
3. If the Mac can't run Node, skip it: the procedure needs the local servers.
4. **Send back:**
   - the console output;
   - `perf-results/hidden-host/manual.json`, which includes the Safari version from the owner's user agent, every phase's numbers and the failure list.
   - Note whether Safari showed anything unusual: a tab reload, a "this webpage is using significant energy" banner, or a disconnect.

**Until then,** the hidden-host decision holds for desktop Chrome and Firefox and is **conditional for Safari.** 5A.2 can proceed. A Safari result showing a frozen or discarded hidden owner would reopen the C/D question for Safari only.

## 10. Milestone 7 implications (host refresh)

Refreshing the session host is the only refresh that threatens the room; a surface reload is ordinary in Milestone 5. Recovery has to restore:

| State | Where it comes from after a host reload |
|---|---|
| Room id and a host-resume secret | Host tab `sessionStorage`. The relay's **host grace period and resume** (7B, §6.11); **7C.2** keeps the token in the host recovery record (§6.13) |
| Seats, lock, password verifier, issued credential verifiers, active surface instance per type | Host tab `sessionStorage` (ephemeral and tab-scoped; never `localStorage`). **7C.1:** the admission part exists as `exportRecoveryState()` / `createAdmissionModel({ recoveryState })` (§6.12); **7C.2** stores it (§6.13). Active surface instances are not stored: surfaces re-hello and reclaim their roles |
| Player connections | Rebuilt: players reconnect through the relay and present their seat credentials (the §18 player flow) |
| Current publications and assets | Rebuilt from open surfaces: the host broadcasts `host-hello`, surfaces offer again, and only missing assets move |
| A publication whose surface is closed during the refresh | **Not recoverable in V1:** that surface shows "not available" until it reopens. Persisting publications in IndexedDB is an open decision, not in Milestone 5 or 7 by default |

**Design correction (2026-12-03, before 7B): relay recovery is opt-in.** The relay and the static site are deployed and cached independently. An older host sends no explicit `end` frame, and an older player doesn't understand `host-away`. So a newer relay must not quietly change an ordinary host disconnect from immediate teardown to a recovery grace period:
- a host registering the ordinary (legacy) way keeps today's behavior: when its socket closes, players get `host-left` / 4410 and the room is gone;
- only a host that explicitly advertises recovery capability opts its room into grace and resume. Only those rooms get resume tokens, `host-away` and the `hostAway` welcome;
- so 7B can deploy relay support safely before 7C opts sessions into recovery;
- the exact generic signaling capability or version mechanism is decided in 7B: `?role=host&recover=1` at registration (§6.11).

This replaces the Milestone 7 design pass's proposal that any host close without an `end` frame enters grace.

## 11. Player and DM UX across surfaces

**Player:**
- One page, one join. The Battle Map is the primary panel.
- When the tracker exists it appears as a second panel or tab, only while the DM shares it.
- Each panel shows its own availability ("The DM's map is not open right now — showing the last shared map"); the room stays up regardless.
- DM tabs opening or closing never navigates the player.

**DM, on the session host page:**
- seats (add, rename, enable / disable), password, lock;
- connected players, kick, reset;
- join link;
- which surfaces are shared, with per-surface enable / disable;
- session diagnostics;
- End Session.

**DM, on each surface page:**
- a small Live Share indicator (not running / running · N players / "this tab is not the publisher");
- an "Open Live Share" button that focuses the session host;
- surface-specific controls:
  - the Battle Map: Save gating, Visible to Players, Save button text;
  - later the tracker's sharing options.
- Surfaces may show read-only status, and send *commands* to the host (for example "publish from this tab"). They never keep their own copy of seats or room state.

## 12. Security and privacy boundary

- **What a surface sends the host:** only what its player-safe projection produces, plus player-safe assets and routing metadata. That is the same data players receive, so the host widens nothing.
- **What it never sends:** drafts, the original map, fog sources, hidden tokens, HP, DM notes or any other application state. The Initiative Tracker will need its own projection before it publishes anything.
- **What other same-origin tabs can see:** anything on the BroadcastChannel. That is acceptable only because that content is player-safe already.
  - **Seats, passwords and credentials never go on a BroadcastChannel.** They live only inside the session host page.
- **The host checks surface messages as untrusted input:** schema, size limits, asset hash and version.
- **The host is a router and session authority, not a store of DM state.** It never asks a surface for raw state.

## 13. Adversarial review of the design

| Scenario | Behavior | Where |
|---|---|---|
| Battle Map closes while players are connected | Committed publication and assets stay; players keep the map; late joiners are served from the host | Milestone 5A |
| Initiative Tracker opens after the room exists | Registers; its offer becomes a new surface stream; players get `session-state` with a new available surface | Generic in 5A; the tracker itself is future |
| Battle Map reloads | Re-registers, offers its saved state; a by-value compare means no new revision; assets dedupe by id | 5A |
| Two Battle Map tabs | One active publisher (latest registration, or explicit "publish from this tab"); the other is told it's inactive | 5A |
| Two tabs both claim "battle-map", one an old cached build | The version check rejects the old one, and the DM is told to reload it | 5A |
| An older offer arrives after a newer one | Per-instance `publicationSeq`; older or superseded offers are dropped | 5A |
| A surface disappears mid-publication | The pending offer is dropped; the committed publication is unchanged | 5A |
| A 16 MiB background over BroadcastChannel | One copy to the host (about 44 ms); per-surface data channels keep it away from other surfaces; size limits enforced before hashing | 5A |
| A late player joins while the Battle Map is closed | Served the committed snapshot and assets from the host store | 5A |
| Session host refreshes | Milestone 5: the session ends, clearly, for everyone. Milestone 7: grace period and resume | 5A (explicit end) / 7 |
| Session host closed by accident | `beforeunload` warning while a session is live (5C, §6.6); otherwise the session ends | 5C (warning) |
| A surface tab crashes | No `bye`; the heartbeat timeout marks it "not responding"; the publication is kept | 5A |
| Stale BroadcastChannel publishers | Instance ids plus heartbeats; a silent instance loses its "active" role only for status, never data | 5A |
| A malformed or hostile same-origin message | Validated like player input; unknown types ignored; never forwarded unvalidated | 5A |
| Surface or host version mismatch | Boundary `v` and `surfaceVersion` checked; mismatched tabs are ignored and named to the DM | 5A |
| Two session-host tabs | The Web Lock lets only one run; the second shows "already running in another tab" | 5A |
| Hidden host tab throttled or frozen | **Measured (§9):** desktop Chrome and Firefox keep a hidden host connected and responsive (10+ minutes hidden, then minimized); only timers slow to about 1 s. Remedy: event-driven leading-edge sends. Safari: manual check pending | 5A.1 done (Chrome/Firefox); 5A.3 sending change |
| Player behind TURN when the Battle Map closes | Unaffected: the connection belongs to the host | — |
| More than one player | Done in 5B.2: `maxPeersPerRoom: 8`, the host's relay bucket scaled with it, per-peer sender state on the host (§6.4) | 5B.2 |

## 14. Migration path from the prototype (least churn)

| Current | Becomes |
|---|---|
| `relay/*` | Unchanged in 5A. 5B: raise `maxPeersPerRoom` and scale the host's rate allowance. 7: host grace and resume |
| `signaling-client.js`, `peer-link.js`, `ice-config.js`, `room-id.js`, `config.js`, `host-session.js` | Reused as is, by the session host page |
| `snapshot-sender.js` | Reused; the encoder is injected per surface instead of importing `encodeBattleMapSnapshot`. Throttle reviewed after the §9 spike |
| `asset-sender.js` | Reused; `getAsset/hasAsset` come from the host's publication store instead of the Battle Map seam |
| `protocol.js` | 5A: unchanged. 5B: generic envelope plus a surface validator registry (protocol v1) |
| `asset-protocol.js`, `asset-cache.js` | Reused (kinds stay per surface) |
| `js/battlemap-live-share.js` | **Split:** session ownership (room, peers, senders, panel, lifetime) moves into the new session-host page module; what stays is a thin Battle Map **publisher adapter** (seam → BroadcastChannel offers, status indicator, "Open Live Share") |
| `battle-map-share-state.js`, `-publication.js`, `-share-assets.js`, `-token-presets.js` | Unchanged (Battle Map side). The local save never waits for the host; the host's commit acknowledgement is only shown as status |
| `battlemap.html` wiring (`?liveshare=1` gate) | **What changes:** today the Battle Map prepares player-safe assets (composition, encoding, hashing) only when opened with `?liveshare=1`. From 5A it prepares them while a session host is running (`host-hello` / `session-status`), and stops when the session ends. A plain Battle Map without Live Share still does no extra work. **When a session starts after the DM saved,** the adapter builds the publication from the saved record on `host-hello` (the `publishSavedRecord` path exists already) |
| `battlemap-snapshot.js`, `battlemap-view.js`, `player-view.js` | Unchanged; registered with the player's surface router in 5B |
| `js/live-share-dev.js` / `liveshare-dev.html` | Player part becomes the product player page in 5B/5C. Host "hello" mode stays only as long as the networking tests need it, then retires |
| Browser tests that start rooms from `battlemap?liveshare=1` | 5A moves the helpers to "open the session host + open the Battle Map". Expected churn: the helpers in `tests/helpers/battlemap-live-share.js`, not the assertions |

**Sequence:**
1. **5A.1, the hidden-tab spike** (§9). Done for Chrome and Firefox; outcome B. Safari: manual check pending.
2. **5A.2, the session host page:** reuses the generic modules; Web Lock; same panel functions as the prototype. **Implemented on 2026-10-02:**
   - `live-share.html` + `js/live-share-host.js`;
   - `js/modules/live-share/session-host-lock.js`: Web Lock `dmtoolbox.live-share.session-host`. A second tab waits and takes over only when the owner closes. Without Web Locks the page fails closed;
   - `SnapshotSender.sendNow()`;
   - the window name `dmtoolbox-live-share`.
   - No surface data reaches it yet, so players connect but see no map.
   - **Transitional until 5A.4:** the Milestone 0–4 Battle Map prototype host (`battlemap.html?liveshare=1`) ran its own room. 5A.4 removed it, with the duplicated per-player wiring.
3. **5A.3, the boundary:** the BroadcastChannel boundary and the host publication store with atomic commit and host-side revisions. **Implemented on 2026-10-03** (§6.1), proven with a test publisher.
4. **5A.4, the Battle Map adapter:** `battlemap-live-share.js` becomes the publisher adapter. Same player wire format; existing browser tests pass through the new helpers. **Implemented on 2026-10-03** (§6.2). **Milestone 5A is complete:** the session page owns the session, and closing or reloading the Battle Map leaves the room and the players' map intact.
5. **5B:** admission and protocol v1, in three stages:
   - **5B.1:** the admission model and protocol-v1 foundation. Implemented on 2026-10-03 (§6.3), released in 2.3.35; in production since 5B.2.
   - **5B.2:** host enforcement on real peers, multi-player relay and concurrency. Implemented and released in 2.3.36 (2026-10-16; §6.4): admission is enforced, players speak v1, rooms take 8.
   - **5B.3:** the player join flow. Implemented and released in 2.3.37 (2026-10-16; §6.5). **Milestone 5B is complete.**
6. **5C:** product UX: polished host controls, connection status, session-host UX, the Battle Map indicator and "Open Live Share", and the `beforeunload` warning. Implemented on 2026-10-16 (§6.6). **Milestone 5 is complete.**

## 15. Decisions still to make

**Before 5A starts:**
- ~~**The hidden-tab spike result (§9).** It picks event-driven sending, a warning, or the Option D fallback. It's the only open question that could change the architecture.~~
  - Settled for desktop Chrome and Firefox (2026-10-02): outcome B, with the architecture unchanged.
  - Sending becomes event-driven at commit in 5A.3.
- **Safari's hidden-tab result:** a manual check on a Mac (§9). It doesn't block 5A.2, but a frozen or discarded hidden owner in Safari would reopen C/D for Safari.

**During 5A, not blocking it:**
- ~~the page name and URL of the session host~~ (decided in 5A.2: `live-share.html`, `/live-share`), ~~and the product player page~~ (decided in 5C, §6.6: `liveshare-dev.html` through Milestone 5; the public names come with the site navigation entry in Milestone 9);
- ~~the duplicate-tab rule~~ (decided and implemented in 5A.3, §6.1: the latest registration wins, except that an empty tab never displaces one with a publication, and a manual claim holds while the claimed tab has a publication. The Battle Map's "Publish from this tab" button came in 5A.4);
- ~~whether the Battle Map's `?liveshare=1` flag disappears in 5A~~ (decided in 5A.4: it stays only as a development shortcut that shows the Battle Map's Live Share panel before a session page is open. Nothing in the product depends on it; asset preparation follows whether a session is running, §6.2).

**Deferred, not needed for Milestone 5:**
- how players see a closed Initiative Tracker (the tracker's design);
- persisting publications across a host refresh (Milestone 7, default no);
- DM hosting on mobile.
