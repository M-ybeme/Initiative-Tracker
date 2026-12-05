/**
 * Live Share Milestone 7A.3: a new admission on a fresh connection starts a new receive epoch.
 *
 *   snapshot receiver  resetForAdmission(): the host's current snapshot is applied whatever its
 *                      revision (a recovered host, 7C, restarts at 1); from then on stale and repeated
 *                      revisions are ignored again. Nothing else changes.
 *   asset cache        resetTransport(): verified assets (bytes that hashed to their id, their object
 *                      URLs) are kept; everything about the old connection's transfers goes: waiting,
 *                      partial transfers, verifying, tries, failures, superseded. A hash check started
 *                      before the reset changes nothing when it finishes.
 *
 * Real modules; a fake object-URL factory; a SHA-256 that can be held to order the async race.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { createSnapshotReceiver } from '../../js/modules/live-share/battlemap-snapshot.js';
import { createAssetCache, MAX_REQUESTS_PER_ASSET } from '../../js/modules/live-share/asset-cache.js';
import { encodeAssetMeta, encodeAssetChunk, parseAssetChunk, chunkCountFor, sha256Hex } from '../../js/modules/live-share/asset-protocol.js';

const at = (revision) => ({ revision, map: { width: 100, height: 80 }, background: null, tokens: [] });

describe('snapshot receiver: revision floor reset on a new admission (7A.3)', () => {
  it('A. before a reset: an older revision is ignored', () => {
    const applied = [];
    const r = createSnapshotReceiver({ onApply: (s) => applied.push(s.revision) });
    expect(r.receive(at(20))).toBe('applied');
    expect(r.receive(at(19))).toBe('stale');
    expect(applied).toEqual([20]);
  });

  it('B, C. after a reset revision 1 is applied; then stale and repeated revisions are ignored again', () => {
    const applied = [];
    const r = createSnapshotReceiver({ onApply: (s) => applied.push(s.revision) });
    r.receive(at(20));
    r.resetForAdmission();
    expect(r.receive(at(1))).toBe('applied');
    expect(r.receive(at(1))).toBe('stale'); // repeated
    expect(r.receive(at(2))).toBe('applied');
    expect(r.receive(at(1))).toBe('stale'); // older, late
    expect(r.receive(at(20))).toBe('applied'); // newer is newer, whatever came before the reset
    expect(applied).toEqual([20, 1, 2, 20]);
    expect(r.lastAppliedRevision).toBe(20);
  });

  it('D. a reset applies, clears and replays nothing by itself; counts are kept', () => {
    const applied = [];
    const r = createSnapshotReceiver({ onApply: (s) => applied.push(s.revision) });
    r.receive(at(5));
    r.receive(at(4));
    const before = r.stats();
    r.resetForAdmission();
    expect(applied).toEqual([5]);
    expect(r.lastAppliedRevision).toBe(0);
    expect(r.stats()).toEqual({ ...before, revisionFloorResets: 1 });
  });

  it('E. resetting twice is the same as once', () => {
    const r = createSnapshotReceiver({ onApply: () => {} });
    r.receive(at(9));
    r.resetForAdmission();
    r.resetForAdmission();
    expect(r.lastAppliedRevision).toBe(0);
    expect(r.receive(at(3))).toBe('applied');
    expect(r.stats().revisionFloorResets).toBe(2);
  });

  it('F. one receiver per surface: resetting one leaves another as it was', () => {
    const map = createSnapshotReceiver({ onApply: () => {} });
    const other = createSnapshotReceiver({ onApply: () => {} });
    map.receive(at(7));
    other.receive(at(12));
    map.resetForAdmission();
    expect(other.lastAppliedRevision).toBe(12);
    expect(other.receive(at(3))).toBe('stale');
    expect(map.receive(at(3))).toBe('applied');
  });
});

// ---- Asset cache ----
const WEBP_SIG = [...'RIFF'].map((c) => c.charCodeAt(0)).concat([0, 0, 0, 0], [...'WEBP'].map((c) => c.charCodeAt(0)));
async function makeAsset(size, { kind = 'background', seed = 1 } = {}) {
  const bytes = new Uint8Array(size);
  for (let i = 0; i < size; i++) bytes[i] = (i * 31 + seed * 7) & 255;
  bytes.set(WEBP_SIG, 0);
  return { assetId: await sha256Hex(bytes), kind, mime: 'image/webp', width: 100, height: 80, bytes };
}
const metaOf = (asset) => JSON.parse(encodeAssetMeta(0, asset)).asset;
// Chunks claiming to be `asset`, carrying `bytes` (its own unless given).
const chunksOf = (asset, bytes = asset.bytes) => Array.from({ length: chunkCountFor(bytes.length) }, (_, i) => parseAssetChunk(encodeAssetChunk(asset.assetId, i, bytes)).message);
const snap = (background, tokenIds = []) => ({
  map: { width: 100, height: 80 },
  background: background ? { assetId: background, revision: 1 } : null,
  tokens: tokenIds.map((assetId, i) => ({ id: `t${i}`, assetId })),
});

describe('asset cache: transport reset on a new admission (7A.3)', () => {
  let requests;
  let urls;
  let cache;
  let gates; // held hash checks, in order (only while holdHashes is set)
  let holdHashes;
  beforeEach(() => {
    requests = [];
    urls = { created: [], revoked: [] };
    gates = [];
    holdHashes = false;
    let n = 0;
    const subtle = {
      digest: (alg, data) => {
        const real = () => globalThis.crypto.subtle.digest(alg, data);
        return holdHashes ? new Promise((resolve) => gates.push(() => resolve(real()))) : real();
      },
    };
    cache = createAssetCache({
      requestAssets: (ids) => requests.push(ids),
      subtle,
      createObjectURL: () => {
        const u = `blob:test/${++n}`;
        urls.created.push(u);
        return u;
      },
      revokeObjectURL: (u) => urls.revoked.push(u),
    });
  });
  const flush = async () => {
    for (let i = 0; i < 10; i++) await null;
  };
  async function deliver(asset, bytes) {
    cache.handleMeta(metaOf(asset));
    let done = null;
    for (const c of chunksOf(asset, bytes)) done = cache.handleChunk(c) || done;
    await done;
  }

  it('A, F, H. verified assets survive the reset: no new request, the same object URL, still ready', async () => {
    const bg = await makeAsset(40000);
    const art = await makeAsset(3000, { kind: 'token', seed: 5 });
    cache.sync(snap(bg.assetId, [art.assetId]));
    await deliver(bg);
    await deliver(art);
    const urlBg = cache.url(bg.assetId);
    expect(cache.status(bg.assetId)).toBe('ready');
    cache.resetTransport();
    expect(cache.status(bg.assetId)).toBe('ready');
    expect(cache.status(art.assetId)).toBe('ready');
    expect(cache.url(bg.assetId)).toBe(urlBg);
    // The new connection's snapshot references the same assets: satisfied locally.
    expect(cache.sync(snap(bg.assetId, [art.assetId]))).toEqual([]);
    expect(requests).toHaveLength(1);
    expect(urls.created).toHaveLength(2);
    expect(urls.revoked).toEqual([]);
    expect(cache.backgroundFor(snap(bg.assetId))).toEqual({ url: urlBg, assetId: bg.assetId, current: true });
  });

  it('C. an id asked for on the old connection (no answer will come) is asked for again on the new one', async () => {
    const bg = await makeAsset(40000);
    cache.sync(snap(bg.assetId));
    expect(requests).toEqual([[bg.assetId]]);
    expect(cache.sync(snap(bg.assetId))).toEqual([]); // still waiting: not asked twice on one connection
    cache.resetTransport();
    expect(cache.stats().waiting).toBe(0);
    expect(cache.sync(snap(bg.assetId))).toEqual([bg.assetId]);
    await deliver(bg);
    expect(cache.status(bg.assetId)).toBe('ready');
  });

  it('B. a partial transfer goes: the new connection delivers the asset from scratch, byte-exact', async () => {
    const bg = await makeAsset(100000);
    const impostor = await makeAsset(100000, { seed: 9 }); // same size, different bytes
    cache.sync(snap(bg.assetId));
    cache.handleMeta(metaOf(bg));
    // The old connection sent some chunks, with the wrong bytes, then died.
    const bad = chunksOf(bg, impostor.bytes);
    for (const c of bad.slice(0, 3)) cache.handleChunk(c);
    expect(cache.stats().activeTransfers).toBe(1);
    cache.resetTransport();
    expect(cache.stats().activeTransfers).toBe(0);
    expect(cache.handleChunk(bad[3])).toBeNull(); // a chunk for a transfer that no longer exists
    // The new connection: requested again, every chunk new.
    expect(cache.sync(snap(bg.assetId))).toEqual([bg.assetId]);
    await deliver(bg);
    expect(cache.status(bg.assetId)).toBe('ready');
    expect(cache.stats()).toMatchObject({ received: 1, failed: 0 });
  });

  it('D, E. retry budget: the old connection used every attempt ("not delivered"); the new one starts afresh', async () => {
    const bg = await makeAsset(40000);
    cache.sync(snap(bg.assetId));
    for (let i = 0; i < MAX_REQUESTS_PER_ASSET; i++) {
      cache.handleAbort({ assetId: bg.assetId, reason: 'unavailable' });
      await flush(); // the abort's resync asks again, until the limit
    }
    expect(requests).toHaveLength(MAX_REQUESTS_PER_ASSET);
    expect(cache.status(bg.assetId)).toBe('failed'); // "not delivered"
    expect(cache.sync(snap(bg.assetId))).toEqual([]);
    cache.resetTransport();
    expect(cache.status(bg.assetId)).toBe('loading');
    expect(cache.sync(snap(bg.assetId))).toEqual([bg.assetId]);
    await deliver(bg);
    expect(cache.status(bg.assetId)).toBe('ready');
    // A fresh budget, not an unlimited one: the new connection gets MAX_REQUESTS_PER_ASSET too.
    const other = await makeAsset(4000, { seed: 3 });
    cache.sync(snap(bg.assetId, [other.assetId]));
    for (let i = 0; i < MAX_REQUESTS_PER_ASSET; i++) {
      cache.handleAbort({ assetId: other.assetId, reason: 'unavailable' });
      await flush();
    }
    expect(cache.status(other.assetId)).toBe('failed');
  });

  it('E. other failures from the old connection (a refusal, a bad transfer) are forgotten too', async () => {
    const a = await makeAsset(4000, { seed: 2, kind: 'token' });
    const b = await makeAsset(4000, { seed: 4, kind: 'token' });
    cache.sync(snap(null, [a.assetId, b.assetId]));
    cache.handleAbort({ assetId: a.assetId, reason: 'limit' }); // refused by host
    await deliver(b, (await makeAsset(4000, { seed: 8 })).bytes); // hash mismatch
    expect([cache.status(a.assetId), cache.status(b.assetId)]).toEqual(['failed', 'failed']);
    cache.resetTransport();
    expect(cache.sync(snap(null, [a.assetId, b.assetId]))).toEqual([a.assetId, b.assetId]);
  });

  it('a superseded background is asked for on the new connection when its snapshot references it', async () => {
    const bg = await makeAsset(40000);
    cache.sync(snap(bg.assetId));
    cache.handleAbort({ assetId: bg.assetId, reason: 'superseded' });
    await flush();
    expect(requests).toHaveLength(1);
    cache.resetTransport();
    expect(cache.sync(snap(bg.assetId))).toEqual([bg.assetId]);
  });

  it('changed asset: the new snapshot references Y instead of X; X stays cached by the usual rules, Y is requested, no URL mix-up', async () => {
    const x = await makeAsset(40000, { seed: 1 });
    const y = await makeAsset(40000, { seed: 2 });
    cache.sync(snap(x.assetId));
    await deliver(x);
    const urlX = cache.url(x.assetId);
    cache.backgroundFor(snap(x.assetId));
    cache.resetTransport();
    expect(cache.sync(snap(y.assetId))).toEqual([y.assetId]);
    // While Y loads, X is shown, marked not current (the usual rule for a same-size map).
    expect(cache.backgroundFor(snap(y.assetId))).toEqual({ url: urlX, assetId: x.assetId, current: false });
    await deliver(y);
    const shown = cache.backgroundFor(snap(y.assetId));
    expect(shown.assetId).toBe(y.assetId);
    expect(shown.url).not.toBe(urlX);
    await flush();
    expect(urls.revoked).toEqual([urlX]); // X released once Y replaced it, as before 7A.3
  });

  it('G. resetting twice is safe: nothing verified lost, no URL made or revoked, nothing requested', async () => {
    const bg = await makeAsset(40000);
    cache.sync(snap(bg.assetId));
    await deliver(bg);
    cache.resetTransport();
    cache.resetTransport();
    expect(cache.status(bg.assetId)).toBe('ready');
    expect(urls).toEqual({ created: [urls.created[0]], revoked: [] });
    expect(requests).toHaveLength(1);
    expect(cache.stats()).toMatchObject({ transportResets: 2, waiting: 0, activeTransfers: 0, failedIds: 0 });
  });

  it('after dispose (Leave, session end) a reset does nothing; full cleanup stays full cleanup', async () => {
    const bg = await makeAsset(40000);
    cache.sync(snap(bg.assetId));
    await deliver(bg);
    cache.dispose();
    expect(urls.revoked).toHaveLength(1);
    cache.resetTransport();
    expect(cache.stats().transportResets).toBe(0);
    expect(cache.sync(snap(bg.assetId))).toEqual([]);
  });

  it('async race: a hash check from the old connection finishing after the reset installs nothing and leaves the new transfer alone', async () => {
    const bg = await makeAsset(40000);
    cache.sync(snap(bg.assetId));
    holdHashes = true;
    // Old connection: every chunk in; its hash check is held.
    cache.handleMeta(metaOf(bg));
    let oldDone = null;
    for (const c of chunksOf(bg)) oldDone = cache.handleChunk(c) || oldDone;
    expect(gates).toHaveLength(1);
    cache.resetTransport();
    // New connection: asked again, every chunk in; its hash check is held too.
    expect(cache.sync(snap(bg.assetId))).toEqual([bg.assetId]);
    cache.handleMeta(metaOf(bg));
    let newDone = null;
    for (const c of chunksOf(bg)) newDone = cache.handleChunk(c) || newDone;
    expect(gates).toHaveLength(2);
    // The old check finishes first (correct bytes, even): it counts for nothing.
    gates[0]();
    await oldDone;
    expect(urls.created).toEqual([]);
    expect(cache.status(bg.assetId)).toBe('loading');
    expect(cache.stats().staleVerifications).toBe(1);
    gates[1]();
    await newDone;
    expect(cache.status(bg.assetId)).toBe('ready');
    expect(urls.created).toHaveLength(1); // one object URL: none leaked
    expect(cache.stats()).toMatchObject({ received: 1, failed: 0 });
  });

  it('async race: a failing hash check from the old connection can not fail or cut off the new transfer', async () => {
    const bg = await makeAsset(100000);
    const impostor = await makeAsset(100000, { seed: 9 });
    cache.sync(snap(bg.assetId));
    holdHashes = true;
    cache.handleMeta(metaOf(bg));
    let oldDone = null;
    for (const c of chunksOf(bg, impostor.bytes)) oldDone = cache.handleChunk(c) || oldDone; // wrong bytes
    cache.resetTransport();
    cache.sync(snap(bg.assetId));
    cache.handleMeta(metaOf(bg));
    const fresh = chunksOf(bg);
    for (const c of fresh.slice(0, 3)) cache.handleChunk(c); // the new transfer is under way
    gates[0](); // the old check: hash mismatch
    await oldDone;
    expect(cache.status(bg.assetId)).toBe('loading');
    expect(cache.stats().activeTransfers).toBe(1);
    holdHashes = false;
    let newDone = null;
    for (const c of fresh.slice(3)) newDone = cache.handleChunk(c) || newDone;
    await newDone;
    expect(cache.status(bg.assetId)).toBe('ready');
    expect(cache.stats()).toMatchObject({ failed: 0, received: 1, staleVerifications: 1 });
  });
});
