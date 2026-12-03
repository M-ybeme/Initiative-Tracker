/**
 * Live Share Milestone 6: the player's map pings, drawn on the Battle Map.
 *
 * A ping is the host's accepted event (protocol-v1 map-ping): a point in Battle Map world space and
 * the seat that made it. It is drawn here, in the map SVG's own coordinates, so it stays on that spot
 * of the map through this player's pan, zoom, Fit and window resizes, and lands on the same spot for
 * every player. Nothing here is state: a ping is shown for PING_LIFETIME_MS and forgotten, never kept,
 * replayed or sent anywhere.
 *
 *   createPingLayer({ doc, onChange })   doc: the page's document (injected); onChange: a ping
 *                              appeared, expired or was cleared
 *                              one <g class="ls-pings"> layer, pointer-events none, so a ping never
 *                              catches a press: panning, zooming and pinging go on through it.
 *   .show(ping, cell)          draws one ping, `cell` world units across (a grid cell); repeated ids
 *                              are ignored; at most MAX_PINGS at once (the oldest goes first)
 *   .attach(svg)               puts the layer on top of the map again (a redraw replaces the SVG's
 *                              children; the pings and their timers carry on)
 *   .clear()                   removes every ping and timer at once (session over, player removed)
 *
 * Seat names are untrusted text and only ever set through textContent.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';
// How long one ping stays on the map.
export const PING_LIFETIME_MS = 3000;
// The most pings shown at once (several players can point at once; one player is limited by the host).
export const MAX_PINGS = 16;

const r2 = (n) => Math.round(n * 100) / 100;

function el(doc, name, attrs = {}) {
  const node = doc.createElementNS(SVG_NS, name);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  return node;
}

export function createPingLayer({ doc, lifetimeMs = PING_LIFETIME_MS, setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = (t) => clearTimeout(t), onChange = () => {} } = {}) {
  const layer = el(doc, 'g', { class: 'ls-pings', 'pointer-events': 'none', 'data-testid': 'ping-layer' });
  const live = new Map(); // ping id -> { node, timer }, oldest first
  const counts = { shown: 0, expired: 0, replaced: 0 };

  function remove(id) {
    const entry = live.get(id);
    if (!entry) return;
    live.delete(id);
    clearTimer(entry.timer);
    entry.node.remove();
  }

  return {
    /** Draws the accepted ping `{ id, x, y, seat: { id, name } }`; false if it is already shown. */
    show(ping, cell) {
      if (live.has(ping.id)) return false;
      if (live.size >= MAX_PINGS) {
        remove(live.keys().next().value);
        counts.replaced += 1;
      }
      const size = cell > 0 ? cell : 50;
      const node = el(doc, 'g', { class: 'ls-ping', 'data-testid': 'map-ping', 'data-ping-id': ping.id, 'data-x': ping.x, 'data-y': ping.y, 'data-seat-id': ping.seat.id, transform: `translate(${r2(ping.x)} ${r2(ping.y)})` });
      const stroke = { fill: 'none', 'vector-effect': 'non-scaling-stroke' };
      node.append(
        // A ring that pulses outwards, a steady ring and a centre dot: a target, not a token.
        el(doc, 'circle', { ...stroke, class: 'ls-ping-pulse', r: r2(size * 0.6), stroke: '#ffd43b', 'stroke-width': 3 }),
        el(doc, 'circle', { ...stroke, class: 'ls-ping-ring', r: r2(size * 0.45), stroke: '#111827', 'stroke-width': 5 }),
        el(doc, 'circle', { ...stroke, class: 'ls-ping-ring', r: r2(size * 0.45), stroke: '#ffd43b', 'stroke-width': 3 }),
        el(doc, 'circle', { class: 'ls-ping-dot', r: r2(size * 0.1), fill: '#ffd43b', stroke: '#111827', 'stroke-width': 1, 'vector-effect': 'non-scaling-stroke' })
      );
      const label = el(doc, 'text', { class: 'ls-ping-label', y: r2(-size * 0.7), 'font-size': r2(size * 0.32), 'font-weight': 'bold', 'text-anchor': 'middle', fill: '#ffd43b', stroke: 'rgba(0,0,0,0.85)', 'stroke-width': r2(size * 0.08), 'paint-order': 'stroke' });
      label.textContent = ping.seat.name;
      node.append(label);
      layer.append(node);
      const timer = setTimer(() => {
        if (!live.has(ping.id)) return;
        counts.expired += 1;
        remove(ping.id);
        onChange();
      }, lifetimeMs);
      live.set(ping.id, { node, timer });
      counts.shown += 1;
      onChange();
      return true;
    },
    /** The layer on top of `svg`'s current drawing. */
    attach(svg) {
      if (svg.lastChild !== layer) svg.append(layer);
    },
    /** Every ping and timer gone now. */
    clear() {
      if (live.size === 0) return;
      for (const id of [...live.keys()]) remove(id);
      onChange();
    },
    get count() {
      return live.size;
    },
    /** Counts only (no points, no names): for the diagnostics. */
    stats() {
      return { showing: live.size, ...counts };
    },
  };
}
