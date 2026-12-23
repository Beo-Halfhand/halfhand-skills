// Which presses count. A button that asks a wallet must never be pressed by accident, and a wallet is asked with ONE press. So a
// press counts only when the person can have meant that button:
//   time    after a redraw, no press counts until the new buttons have been drawn and `armMs` (half a second) has passed. They are
//           dimmed meanwhile. A press is judged by when it went down, not by when the page got round to it.
//   place   a mouse or finger press counts only if the point pressed has been inside that same visible button for the last 0.3
//           seconds: longer than it takes to see it move and hold back, short enough not to cost somebody a tap after scrolling.
//           A button that slid, scrolled or was uncovered under a still pointer is not pressed.
//   once    a held key is one press, and quick presses in a row start the wait again, so neither a double click nor a burst can
//           walk through one screen into the next.
// A press that doesn't count does nothing. The person presses again.

const doc = () => (typeof document === 'undefined' ? null : document);
const clock = () => { try { return globalThis.performance.now(); } catch { return Date.now(); } }; // a clock that never runs backwards
const LOOK_MS = 50;
const KEEP_MS = 2000; // looks kept beyond the window, for a press the page handles late

/** `el` is the door, `buttons()` the buttons drawn in it now. armMs 0 turns every rule off: for tests only. */
export function pressGuard(el, buttons, { armMs = 500 } = {}) {
  const d = doc();
  const placeMs = armMs * 0.6;
  const seen = new WeakMap(); // button → where it has been: [{ at, l, t, r, b, vis }], newest last
  let armedAt = 0; let holdNo = 0; let holdTimer = null; let gone = false;
  let dimUntil = 0; let lastIgnoredAt = -Infinity;
  const undrawn = []; let stamping = false;

  function afterPaint(fn, wanted = () => true) { // once the browser has drawn; a page whose frames never come still gets its buttons
    let done = false;
    const go = () => { if (!done) { done = true; fn(); } };
    const raf = globalThis.requestAnimationFrame;
    if (typeof raf !== 'function') { setTimeout(go, 0); return; }
    try { raf(() => setTimeout(go, 0)); } catch { /* the timer below */ }
    // No frame for 400 ms means "frames never come here" only if the page was free to draw one: three short timers must run on time.
    const late = (free = 0) => {
      if (done || gone || !wanted()) return;
      if (doc()?.visibilityState === 'hidden') { setTimeout(late, 400).unref?.(); return; } // a hidden page draws nothing
      if (free >= 3) { go(); return; }
      const asked = clock();
      setTimeout(() => late(clock() - asked < 90 ? free + 1 : 0), 40).unref?.();
    };
    setTimeout(late, 400).unref?.();
  }

  function look(b) {
    let r = null;
    try { r = b.getBoundingClientRect(); } catch { return null; } // no boxes here (a test page): no place to judge
    if (!r || !Number.isFinite(r.left)) return null;
    let vis = r.width > 0 && r.height > 0;
    try { if (vis && typeof b.checkVisibility === 'function') vis = b.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true, opacityProperty: true, visibilityProperty: true }); } catch { /* an older browser */ }
    try { // covered by something else? Asked of the button's own root, so a door inside a shadow root works too
      const root = typeof b.getRootNode === 'function' ? b.getRootNode() : null;
      const hit = root && typeof root.elementFromPoint === 'function' ? root : (b.ownerDocument ?? d);
      const top = vis ? hit.elementFromPoint?.((r.left + r.right) / 2, (r.top + r.bottom) / 2) : null;
      if (top && top !== b && !(typeof b.contains === 'function' && b.contains(top))) vis = false;
    } catch { /* no hit testing here */ }
    const s = { at: clock(), l: r.left, t: r.top, r: r.right, b: r.bottom, vis };
    // This is what the page is laid out as, not yet what is on the screen: a new place counts from when the next frame is drawn.
    const last = seen.get(b)?.at(-1);
    if (!(last && last.at !== Infinity && last.l === s.l && last.t === s.t && last.r === s.r && last.b === s.b && last.vis === s.vis)) {
      s.at = Infinity; undrawn.push(s);
      if (!stamping) { stamping = true; afterPaint(() => { stamping = false; const t = clock(); for (const u of undrawn.splice(0)) u.at = t; }); }
    }
    return s;
  }
  const downSince = new WeakMap(); // button → when the press now held on it went down
  function sample() {
    if (gone || armMs === 0) return;
    const now = clock();
    for (const b of buttons()) {
      const s = look(b);
      if (!s) continue;
      const h = seen.get(b) ?? [];
      const last = h.at(-1);
      // a button that jumped is dimmed for the wait it now needs, so a press that does nothing has a reason a person can see
      if (last && (Math.abs((s.l + s.r) - (last.l + last.r)) > 12 || Math.abs((s.t + s.b) - (last.t + last.b)) > 12)) { dimUntil = now + placeMs; showHeld(); }
      h.push(s);
      const from = Math.max(Math.min(now, downSince.get(b) ?? Infinity) - KEEP_MS, now - 30_000) - placeMs;
      while (h.length > 2 && h[1].at <= from) h.shift(); // one look from before the window stays: where the button was when it opened
      seen.set(b, h);
    }
  }
  /** Was (x, y) inside this visible button for the placeMs before `when`, and since? null: no place to judge. */
  function stoodStill(b, x, y, when) {
    const s0 = look(b);
    if (!s0) return null;
    const h = [...(seen.get(b) ?? []), s0];
    // From the newest look at or before the start of the window. If the page stalled, that look stands for the whole gap.
    let from = -1;
    for (let i = 0; i < h.length; i += 1) if (h[i].at <= when - placeMs) from = i;
    if (from < 0) return false;
    return h.slice(from).every((s) => s.vis && x >= s.l && x <= s.r && y >= s.t && y <= s.b);
  }

  function showHeld() {
    clearTimeout(holdTimer);
    if (gone) return;
    const until = Math.max(armedAt, dimUntil);
    if (clock() >= until) { delete el.dataset.held; return; }
    el.dataset.held = '1'; // the stylesheet dims held buttons
    if (until !== Infinity) holdTimer = setTimeout(showHeld, Math.max(0, until - clock()) + 15);
  }
  /** Call after every redraw. */
  function hold(times = 1) {
    if (armMs === 0 || gone) return;
    const n = holdNo += 1;
    armedAt = Infinity;
    showHeld();
    afterPaint(() => { if (n !== holdNo || gone) return; armedAt = clock() + armMs * times; sample(); showHeld(); }, () => n === holdNo && !gone);
  }

  const happened = (e) => Math.min(clock(), Number.isFinite(e?.timeStamp) && e.timeStamp > 0 ? e.timeStamp : Infinity);
  /** Wire a button: onPress runs only for a press that counts. */
  function wire(b, onPress) {
    const downs = new Map(); // pointer id, 'mouse' or 'key' → when it went down on this button, until it clicks or is let go
    const mark = (id, e) => { downs.set(id, happened(e)); downSince.set(b, Math.min(...downs.values())); };
    const drop = (id) => { const was = downs.get(id); setTimeout(() => { if (downs.get(id) === was) { downs.delete(id); if (downs.size) downSince.set(b, Math.min(...downs.values())); else downSince.delete(b); } }, 1000).unref?.(); };
    b.addEventListener('pointerdown', (e) => { if (!(e.pointerType === 'mouse' && e.button > 0)) mark(e.pointerId ?? 'mouse', e); });
    for (const k of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(k, (e) => drop(e?.pointerId ?? 'mouse'));
    b.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ' && e.key !== 'Spacebar') return;
      if (e.repeat) e.preventDefault?.(); else mark('key', e); // a held key is one press: without this, holding Enter walks through screens
    });
    b.addEventListener('keyup', () => drop('key'));
    b.addEventListener('blur', () => drop('key'));
    b.addEventListener('click', (e) => {
      if (armMs === 0) return onPress(e);
      const now = clock();
      const pointer = e?.detail >= 1 && Number.isFinite(e?.clientX) && Number.isFinite(e?.clientY); // keyboards and screen readers carry no point
      const went = Math.min(happened(e), ...downs.values()); // timed by the earliest press still down on this button
      downs.clear(); downSince.delete(b);
      if (went < armedAt || (pointer && stoodStill(b, e.clientX, e.clientY, went) === false)) {
        if (now - lastIgnoredAt < 300 && armedAt !== Infinity) { armedAt = Math.max(armedAt, now + armMs); showHeld(); } // a burst starts the wait again
        lastIgnoredAt = now;
        return undefined;
      }
      return onPress(e);
    });
    return b;
  }

  const shown = () => { if (doc()?.visibilityState === 'visible') hold(); }; // back from another tab: the person needs to see it first
  let timer = null;
  if (armMs > 0) {
    timer = setInterval(() => { if (doc()?.visibilityState !== 'hidden') sample(); }, LOOK_MS);
    timer.unref?.();
    try { d?.addEventListener?.('visibilitychange', shown); } catch { /* no events here */ }
  }
  return { wire, hold, destroy() { gone = true; clearInterval(timer); clearTimeout(holdTimer); try { d?.removeEventListener?.('visibilitychange', shown); } catch { /* nothing was listening */ } } };
}
