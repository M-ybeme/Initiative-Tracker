// Live Share 2.4.1: the Battle Map's Live Share panel (live-share-panel.js). The panel holds the real
// Live Share page in an iframe; these tests check only the panel's own promises: embedded detection, the
// iframe made once and never removed, navigated or hidden with display:none, open/close with focus and
// aria-expanded, Escape, and that only the panel's own frame can ask it to close. The session itself
// (Web Lock, recovery, players) is the Live Share page's and is covered in the browser specs.
import { describe, it, expect, beforeEach } from 'vitest';
import { createLiveSharePanel, isEmbedded, forwardEscape, PANEL_MESSAGE } from '../../js/modules/live-share/live-share-panel.js';

describe('isEmbedded', () => {
  const framed = { parent: {} };
  const top = {};
  top.parent = top;
  it('needs both ?embedded=1 and a parent frame', () => {
    expect(isEmbedded('?embedded=1', framed)).toBe(true);
    expect(isEmbedded('?relay=ws://x&embedded=1', framed)).toBe(true);
    expect(isEmbedded('?embedded=1', top)).toBe(false); // opened in its own tab: the standalone page
    expect(isEmbedded('', framed)).toBe(false); // framed without the flag: standalone presentation
    for (const v of ['0', 'true', 'yes', '']) expect(isEmbedded(`?embedded=${v}`, framed)).toBe(false);
    expect(isEmbedded('?embedded=1', null)).toBe(false);
  });
});

describe('forwardEscape (in the embedded page)', () => {
  let posted;
  let win;
  beforeEach(() => {
    posted = [];
    document.body.innerHTML = '';
    win = Object.assign(new EventTarget(), { parent: { postMessage: (m, origin) => posted.push({ m, origin }) }, location: { origin: 'https://toolbox.test' } });
    forwardEscape({ doc: document, win });
  });
  const press = (key, prevented = false) => {
    const e = new Event('keydown', { cancelable: true });
    e.key = key;
    if (prevented) e.preventDefault();
    win.dispatchEvent(e);
  };
  it('asks the panel to close on an unused Escape, to its own origin only', () => {
    press('Escape');
    expect(posted).toEqual([{ m: { type: PANEL_MESSAGE, action: 'close' }, origin: 'https://toolbox.test' }]);
  });
  it('leaves Escape to the page when it used it (rename, password) or a dialog is open', () => {
    press('Escape', true);
    press('Enter');
    const dialog = document.createElement('dialog');
    dialog.setAttribute('open', '');
    document.body.append(dialog);
    press('Escape');
    expect(posted).toEqual([]);
  });
});

describe('createLiveSharePanel', () => {
  let drawer;
  let toggle;
  let closeButton;
  let outside;
  let panel;
  let srcCalls;
  beforeEach(() => {
    document.body.innerHTML = `
      <button id="toggle" aria-expanded="false">Live Share</button>
      <button id="outside">Map</button>
      <aside id="drawer" inert><button id="close">x</button></aside>`;
    drawer = document.getElementById('drawer');
    toggle = document.getElementById('toggle');
    closeButton = document.getElementById('close');
    outside = document.getElementById('outside');
    srcCalls = 0;
    panel = createLiveSharePanel({
      drawer,
      toggle,
      closeButton,
      src: () => {
        srcCalls += 1;
        return 'about:blank#live-share?embedded=1';
      },
      doc: document,
      win: window,
    });
  });
  const frames = () => drawer.querySelectorAll('iframe');

  it('makes no frame until it is opened (a cold Battle Map loads no Live Share page)', () => {
    expect(frames()).toHaveLength(0);
    expect(panel.isOpen).toBe(false);
    expect(drawer.inert).toBe(true);
  });

  it('opens on the toggle: frame made, panel shown, aria-expanded, focus on Close', () => {
    toggle.click();
    expect(panel.isOpen).toBe(true);
    expect(frames()).toHaveLength(1);
    expect(frames()[0].getAttribute('src')).toBe('about:blank#live-share?embedded=1');
    expect(frames()[0].title).toBe('Live Share session controls');
    expect(drawer.classList.contains('open')).toBe(true);
    expect(drawer.inert).toBe(false);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(closeButton);
    expect(document.documentElement.classList.contains('ls-panel-open')).toBe(true); // the page makes room
    toggle.click();
    expect(document.documentElement.classList.contains('ls-panel-open')).toBe(false);
  });

  it('closing keeps the very same frame mounted, unchanged and not display:none; reopening reuses it', () => {
    toggle.click();
    const frame = panel.frame;
    const src = frame.getAttribute('src');
    for (let i = 0; i < 5; i++) {
      toggle.click(); // close
      expect(panel.isOpen).toBe(false);
      expect(drawer.contains(frame)).toBe(true);
      expect(frame.isConnected).toBe(true);
      expect(frame.getAttribute('src')).toBe(src);
      expect(frame.style.display).not.toBe('none');
      expect(drawer.style.display).not.toBe('none');
      expect(drawer.inert).toBe(true);
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
      toggle.click(); // open again
      expect(panel.frame).toBe(frame);
    }
    expect(frames()).toHaveLength(1);
    expect(srcCalls).toBe(1);
    panel.mount();
    expect(frames()).toHaveLength(1);
  });

  it('mount() alone (a session coming back after a reload) makes the frame without opening the panel', () => {
    panel.mount();
    expect(frames()).toHaveLength(1);
    expect(panel.isOpen).toBe(false);
    expect(drawer.inert).toBe(true);
    toggle.click();
    expect(frames()).toHaveLength(1);
  });

  it('Close and Escape return focus to the toggle; closing from elsewhere leaves focus alone', () => {
    toggle.click();
    closeButton.click();
    expect(document.activeElement).toBe(toggle);
    toggle.click();
    const esc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    closeButton.dispatchEvent(esc);
    expect(panel.isOpen).toBe(false);
    expect(document.activeElement).toBe(toggle);
    toggle.click();
    outside.focus();
    panel.close();
    expect(document.activeElement).toBe(outside);
  });

  it("only its own frame, from this origin, can ask it to close", () => {
    toggle.click();
    const send = (data, source, origin = window.location.origin) => window.dispatchEvent(new MessageEvent('message', { data, source, origin }));
    send({ type: PANEL_MESSAGE, action: 'close' }, window); // another window
    send({ type: PANEL_MESSAGE, action: 'close' }, panel.frame.contentWindow, 'https://evil.example'); // another origin
    send({ type: 'something-else', action: 'close' }, panel.frame.contentWindow);
    send('close', panel.frame.contentWindow);
    expect(panel.isOpen).toBe(true);
    send({ type: PANEL_MESSAGE, action: 'close' }, panel.frame.contentWindow);
    expect(panel.isOpen).toBe(false);
    expect(panel.frame.isConnected).toBe(true);
  });
});
