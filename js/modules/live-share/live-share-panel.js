/**
 * Live Share 2.4.1: the Battle Map's Live Share panel, and the embedded presentation of the Live Share
 * page inside it.
 *
 * The panel holds the real Live Share page (live-share.html?embedded=1) in a same-origin iframe, so the
 * DM runs a session from the Battle Map. The iframe IS the session host, exactly as in its own tab: it
 * holds the Web Lock, the room, every player connection and its own recovery record. This module only
 * shows and hides it:
 *
 *   createLiveSharePanel({ drawer, toggle, closeButton, src, doc, win })
 *     mount()    makes the iframe, once per page load (later calls do nothing)
 *     open()     mounts if needed, shows the panel, moves focus to its Close button
 *     close()    hides the panel and gives focus back to the toggle (when focus was in the panel)
 *     isOpen / frame
 *
 *   Closing never removes, navigates, reloads or display:none's the iframe: the drawer is moved out of
 *   view, visibility:hidden and inert (battlemap.html), so the page inside keeps running and keeps its
 *   players. Opening never starts a session; the DM presses Start Session in the page.
 *
 *   isEmbedded(search, win)   whether a Live Share page runs embedded: ?embedded=1 AND inside a frame.
 *                             Presentation only (live-share.html's styles, no window name, Escape
 *                             closes the panel); the session behaves exactly as in its own tab.
 *   forwardEscape({ doc, win })  in the embedded page: Escape that nothing in the page used (no open
 *                             dialog, not a rename or password edit) asks the panel to close.
 *
 * The one message between them: { type: PANEL_MESSAGE, action: 'close' } from the panel's own iframe,
 * same origin only. It carries nothing else.
 */

export const PANEL_MESSAGE = 'dmtoolbox.live-share.panel';

export function isEmbedded(search, win) {
  try {
    return new URLSearchParams(search).get('embedded') === '1' && !!win && win.parent !== win;
  } catch {
    return false;
  }
}

export function forwardEscape({ doc, win }) {
  win.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented || doc.querySelector('dialog[open]')) return;
    try {
      win.parent.postMessage({ type: PANEL_MESSAGE, action: 'close' }, win.location.origin);
    } catch {
      // No parent to tell.
    }
  });
}

export function createLiveSharePanel({ drawer, toggle, closeButton, src, doc, win }) {
  let frame = null;
  let isOpen = false;

  function mount() {
    if (frame) return frame;
    frame = doc.createElement('iframe');
    frame.className = 'ls-drawer-frame';
    frame.title = 'Live Share session controls';
    frame.dataset.testid = 'live-share-frame';
    frame.src = typeof src === 'function' ? src() : src;
    drawer.append(frame);
    return frame;
  }

  function open() {
    mount();
    isOpen = true;
    drawer.inert = false;
    drawer.classList.add('open');
    doc.documentElement.classList.add('ls-panel-open'); // the page makes room for it (CSS)
    toggle.setAttribute('aria-expanded', 'true');
    if (closeButton) closeButton.focus();
  }

  function close() {
    const hadFocus = drawer.contains(doc.activeElement);
    isOpen = false;
    drawer.classList.remove('open');
    doc.documentElement.classList.remove('ls-panel-open');
    drawer.inert = true;
    toggle.setAttribute('aria-expanded', 'false');
    if (hadFocus) toggle.focus();
  }

  toggle.addEventListener('click', () => (isOpen ? close() : open()));
  if (closeButton) closeButton.addEventListener('click', close);
  drawer.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isOpen && !e.defaultPrevented) {
      e.preventDefault();
      close();
    }
  });
  // Escape pressed inside the embedded page (it forwards what it didn't use).
  win.addEventListener('message', (e) => {
    if (!frame || e.source !== frame.contentWindow || e.origin !== win.location.origin) return;
    const data = e.data;
    if (data && typeof data === 'object' && data.type === PANEL_MESSAGE && data.action === 'close' && isOpen) close();
  });

  return {
    mount,
    open,
    close,
    get isOpen() {
      return isOpen;
    },
    get frame() {
      return frame;
    },
  };
}
