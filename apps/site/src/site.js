/**
 * The page's motion.
 *
 * Three jobs, no dependencies: run the demo in the hero, reveal sections as
 * they arrive, and count the numbers up once. Vanilla for the same reason the
 * page has no framework — the pitch is that this software is quick on a cheap
 * Android over a patchy line, and a landing page that stutters on one has
 * argued the other side before a word is read.
 *
 * Nothing here is load-bearing for meaning. With the script blocked, or motion
 * turned off, the markup is the finished state: the bill drawn, its totals
 * printed, every section visible. The animation is how it arrives, never
 * whether it arrives.
 */

const still = window.matchMedia('(prefers-reduced-motion: reduce)');

/**
 * The pause between steps.
 *
 * A plain timer, deliberately, after two attempts at being clever failed the
 * same way. Gating the loop on `document.hidden` deadlocked in an embedded
 * view that reports itself hidden while painting perfectly well — the hero sat
 * on an empty bill for ever. Pacing on requestAnimationFrame instead froze in
 * the same view, because frames are what such a view throttles.
 *
 * A background tab throttles setTimeout to about a second on its own, which is
 * all the battery protection a loop that adds and removes CSS classes needs,
 * and nothing can stop it resuming. Correctness first: a product demo frozen
 * mid-bill says the product freezes mid-bill.
 */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ------------------------------------------------------------------ money -- */

/**
 * Paise to rupees, the way the product writes them.
 *
 * Integers throughout: the whole argument of the software is that money is
 * never a floating-point number, and a landing page that rounds ₹9.99 to ₹10
 * while saying so would be the most expensive typo on the site.
 */
function rupees(paise) {
  const sign = paise < 0 ? '-' : '';
  const n = Math.abs(paise);
  const whole = Math.trunc(n / 100);
  const part = String(n % 100).padStart(2, '0');
  return `${sign}₹${whole.toLocaleString('en-IN')}.${part}`;
}

/** Every element carrying a target amount, printed at zero to start. */
function resetMoney(root) {
  for (const el of root.querySelectorAll('[data-money]')) el.textContent = rupees(0);
}

function printMoney(root) {
  for (const el of root.querySelectorAll('[data-money]')) {
    el.textContent = rupees(Number(el.dataset.money));
  }
}

/**
 * Count one element up to its amount.
 *
 * Eased, and always landing exactly on the target — a counter that stops at
 * ₹1,059.98 because the last frame ran early is worse than no counter.
 *
 * The frames do the counting; a timer guarantees the ending. Where frames are
 * throttled the number simply appears, which is the right answer there, and
 * the promise always settles — the demo awaits this, and a count that never
 * finished would take the whole loop down with it.
 */
function countUp(el, ms = 620) {
  const target = Number(el.dataset.money);
  const start = performance.now();
  return new Promise((done) => {
    let settled = false;
    const land = () => {
      if (settled) return;
      settled = true;
      el.textContent = rupees(target);
      done();
    };
    const step = (now) => {
      if (settled) return;
      const t = Math.min((now - start) / ms, 1);
      if (t >= 1) return land();
      el.textContent = rupees(Math.round(target * (1 - Math.pow(1 - t, 3))));
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
    setTimeout(land, ms + 120);
  });
}

/* ------------------------------------------------------------------- demo -- */

/**
 * The four panes, in the order a shop uses them: ring it up, watch the stock
 * go, put the balance on the khata, see what the day made.
 *
 * Each carries roughly how long it holds the screen, which is what the
 * hairline under the active tab fills over. Roughly is honest: the billing
 * pane's length depends on how fast the counters land. A bar that finishes a
 * breath early reads as "about to change", which is all it is there to say.
 */
const ORDER = [
  { name: 'bill', dwell: 4600 },
  { name: 'stock', dwell: 2600 },
  { name: 'khata', dwell: 2900 },
  { name: 'pnl', dwell: 3600 },
];

function demo(root) {
  const tabs = [...root.querySelectorAll('[data-tab]')];
  const panes = [...root.querySelectorAll('[data-pane]')];
  const syncText = root.querySelector('[data-sync-text]');
  const pay = root.querySelector('[data-pay]');
  const lines = [...root.querySelectorAll('[data-line]')];
  const count = root.querySelector('[data-count]');

  const strip = root.querySelector('[data-tabs]');
  const paneFor = (name) => panes.find((p) => p.dataset.pane === name);
  const show = (name, dwell) => {
    for (const p of panes) p.classList.toggle('on', p.dataset.pane === name);
    // The dwell bar is an animation on .on, so it restarts by itself when the
    // class moves to another tab. Setting the duration first keeps them in step.
    if (strip !== null && dwell !== undefined) strip.style.setProperty('--dwell', `${dwell}ms`);
    for (const t of tabs) t.classList.toggle('on', t.dataset.tab === name);
  };

  /** Everything back to nothing, so the loop looks like a fresh sale. */
  const clear = () => {
    resetMoney(root);
    for (const el of root.querySelectorAll('[data-line], [data-led], [data-bar], .col')) {
      el.classList.remove('in');
    }
    if (count) count.textContent = '0 items';
    pay?.classList.remove('pressed');
    if (syncText) syncText.textContent = 'Saved to cloud';
    sync?.classList.remove('off');
  };

  const sync = root.querySelector('[data-sync]');
  /** What the chip in the corner says, and whether it has gone amber. */
  const says = (text, off = false) => {
    if (syncText) syncText.textContent = text;
    sync?.classList.toggle('off', off);
  };

  /**
   * One line, then the next — the rhythm of somebody actually billing.
   *
   * The line drops out halfway through on purpose. Every competitor writes
   * "works offline" on their page; this one loses the internet in front of
   * you, keeps billing, holds the bill, and sends it when the line comes
   * back. It is the product's biggest difference and the hardest to say in
   * words, so it is not said in words.
   */
  async function billing() {
    show('bill', 6200);
    let items = 0;
    for (const line of lines) {
      line.classList.add('in');
      items += 1;
      if (count) count.textContent = `${items} item${items === 1 ? '' : 's'}`;
      // Two items in, the shop's connection goes. Nothing stops.
      if (items === 2) says('No internet', true);
      await sleep(260);
    }
    await sleep(120);
    await Promise.all([...root.querySelectorAll('[data-pane="bill"] [data-money]')].map((el) => countUp(el)));
    await sleep(380);
    pay?.classList.add('pressed');
    says('1 bill waiting', true);
    await sleep(900);
    says('Saving…');
    await sleep(450);
    says('Saved to cloud');
    await sleep(800);
  }

  async function stock() {
    show('stock', 2600);
    const bars = [...paneFor('stock').querySelectorAll('[data-bar]')];
    for (const bar of bars) { bar.classList.add('in'); await sleep(110); }
    await sleep(1700);
  }

  async function khata() {
    show('khata', 2900);
    const rows = [...paneFor('khata').querySelectorAll('[data-led]')];
    for (const row of rows) { row.classList.add('in'); await sleep(160); }
    await countUp(paneFor('khata').querySelector('[data-money]'));
    await sleep(1500);
  }

  async function pnl() {
    show('pnl', 3600);
    const cols = [...paneFor('pnl').querySelectorAll('.col')];
    for (const col of cols) { col.classList.add('in'); await sleep(70); }
    await Promise.all([...paneFor('pnl').querySelectorAll('[data-money]')].map((el) => countUp(el, 760)));
    await sleep(1800);
  }

  const run = { bill: billing, stock, khata, pnl };

  let stop = false;
  (async () => {
    for (;;) {
      if (stop) return;
      clear();
      for (const step of ORDER) {
        if (stop) return;
        await run[step.name]();
      }
    }
  })();

  /** Hands the screen over: the tour ends on the billing pane, cleared. */
  return () => {
    stop = true;
    clear();
    show('bill', 0);
    for (const t of tabs) t.classList.remove('on');
    tabs.find((t) => t.dataset.tab === 'bill')?.classList.add('on');
  };
}

/* ---------------------------------------------------------------- reveals -- */

/**
 * Sections arrive rather than appear.
 *
 * A scroll sweep rather than an IntersectionObserver, which is the second
 * attempt: an observer only fires when an element's intersection CHANGES, so
 * jumping from the top of the page to the bottom — an anchor link, a flick on
 * a phone, find-in-page — could skip a section entirely and leave it at
 * opacity 0 for good. Two sections were invisible that way in testing. A sweep
 * asks the only question that matters, "is it above the fold yet", of
 * everything still waiting, and cannot miss.
 *
 * `once` on purpose: something that re-animates every time it scrolls past is
 * a page that will not settle, and a price table that keeps fading in is a
 * price table nobody finishes reading.
 */
function reveals() {
  let waiting = [...document.querySelectorAll('[data-reveal]')];
  if (waiting.length === 0) return;
  for (const el of waiting) el.classList.add('hidden');

  let queued = false;
  const sweep = () => {
    queued = false;
    const line = window.innerHeight * 0.9;
    const still = [];
    for (const el of waiting) {
      if (el.getBoundingClientRect().top < line) {
        el.classList.add('shown');
        ticks(el);
      } else {
        still.push(el);
      }
    }
    waiting = still;
    if (waiting.length === 0) {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    }
  };
  const onScroll = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(sweep);
  };

  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll, { passive: true });
  sweep();
}

/** Plain integers that count, for the strip under the hero. */
function ticks(scope) {
  for (const el of scope.querySelectorAll('[data-tick]')) {
    const target = Number(el.dataset.tick);
    if (target === 0) { el.textContent = '0'; continue; }
    const start = performance.now();
    let settled = false;
    const land = () => { settled = true; el.textContent = String(target); };
    const step = (now) => {
      if (settled) return;
      const t = Math.min((now - start) / 900, 1);
      if (t >= 1) return land();
      el.textContent = String(Math.round(target * (1 - Math.pow(1 - t, 3))));
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
    // Same guarantee as the money: where frames are throttled it still lands.
    setTimeout(land, 1020);
  }
}

/**
 * The rail through the shop day, drawn as the three moments are read.
 *
 * On the same sweep as the reveals, for the same reason: a line that only
 * draws itself if you happened to scroll gently past it is a line that is
 * missing for anyone who used the nav link.
 */
function rail() {
  const line = document.querySelector('[data-rail]');
  const day = document.querySelector('[data-day]');
  if (line === null || day === null) return;

  const check = () => {
    if (day.getBoundingClientRect().top >= window.innerHeight * 0.9) return;
    line.classList.add('drawn');
    window.removeEventListener('scroll', check);
  };
  window.addEventListener('scroll', check, { passive: true });
  check();
}

/* --------------------------------------------------------- reading line -- */

/** How far down the page you are, as a bar under the header. */
function progress() {
  const bar = document.querySelector('[data-progress]');
  if (bar === null) return;
  let queued = false;
  const paint = () => {
    queued = false;
    const run = document.documentElement.scrollHeight - window.innerHeight;
    const at = run <= 0 ? 0 : Math.min(window.scrollY / run, 1);
    bar.style.transform = `scaleX(${at})`;
  };
  const onScroll = () => { if (!queued) { queued = true; requestAnimationFrame(paint); } };
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll, { passive: true });
  paint();
}

/* -------------------------------------------------------------- the cat -- */

/**
 * The shop cat walks the day rail, and only while the page is moving.
 *
 * Its position is the section's own scroll progress, so 7 am to 9 pm is the
 * length of the section rather than a timer: the cat arrives at the end of the
 * day exactly when the reader does. Legs go on while that number is changing
 * and stop a moment after it settles, which is the difference between a
 * detail somebody notices once and a mascot pacing in the corner of a page
 * they are trying to read.
 */
function cat() {
  const cat = document.querySelector('[data-cat]');
  const day = document.querySelector('[data-day]');
  if (cat === null || day === null) return;

  let restTimer = 0;
  let last = -1;
  let queued = false;

  const paint = () => {
    queued = false;
    const box = day.getBoundingClientRect();
    cat.style.setProperty('--run', `${Math.round(box.width)}px`);

    // 0 as the section reaches the middle of the screen, 1 as it leaves the top.
    const span = box.height + window.innerHeight * 0.55;
    const gone = window.innerHeight * 0.55 - box.top;
    const at = Math.max(0, Math.min(gone / span, 1));

    cat.style.setProperty('--p', at.toFixed(4));
    if (Math.abs(at - last) > 0.0004) {
      cat.classList.add('walking');
      clearTimeout(restTimer);
      restTimer = window.setTimeout(() => cat.classList.remove('walking'), 140);
    }
    last = at;
  };

  const onScroll = () => { if (!queued) { queued = true; requestAnimationFrame(paint); } };
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll, { passive: true });
  paint();
}

/* ------------------------------------------------------------------ tilt -- */

/**
 * The screen leans a couple of degrees toward the pointer.
 *
 * Two degrees, not ten: enough that the card reads as an object with a front
 * and a back, not so much that the text on it starts to distort. Mouse only —
 * a finger has no hover, and on a phone the transform would only fight the
 * scroll.
 */
function tilt() {
  const mock = document.querySelector('.mock');
  const grid = document.querySelector('.hero-grid');
  if (mock === null || grid === null) return;
  if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;

  grid.addEventListener('pointermove', (e) => {
    const box = mock.getBoundingClientRect();
    const x = (e.clientX - (box.left + box.width / 2)) / box.width;
    const y = (e.clientY - (box.top + box.height / 2)) / box.height;
    mock.style.setProperty('--ry', `${(x * 2.4).toFixed(2)}deg`);
    mock.style.setProperty('--rx', `${(-y * 1.8).toFixed(2)}deg`);
  });
  grid.addEventListener('pointerleave', () => {
    mock.style.setProperty('--ry', '0deg');
    mock.style.setProperty('--rx', '0deg');
  });
}

/* ------------------------------------------------------------------- boot -- */

function boot() {
  const stage = document.getElementById('demo');

  if (still.matches) {
    // The finished state, held. Everything the animation would have arrived at.
    if (stage !== null) {
      printMoney(stage);
      for (const el of stage.querySelectorAll('[data-line], [data-led], [data-bar], .col')) {
        el.classList.add('in');
      }
      const count = stage.querySelector('[data-count]');
      if (count) count.textContent = '4 items';
    }
    for (const el of document.querySelectorAll('[data-tick]')) el.textContent = el.dataset.tick;
    document.querySelector('[data-rail]')?.classList.add('drawn');
    // The reading line is information, not decoration, so it stays — and so
    // is the till: it was never an animation, it is the thing itself.
    progress();
    if (stage !== null) void realNumbers(stage).then(() => printMoney(stage));
    return;
  }

  if (stage !== null) {
    // The engine's answers land before the first count-up needs them; the
    // markup's own figures stand in until they do, and they agree.
    void realNumbers(stage);
    demo(stage);
  }
  reveals();
  rail();
  progress();
  cat();
  tilt();
}

// The markup is already the finished page; this only decides how it arrives.
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();

/* ==========================================================================
   The engine behind the numbers
   ==========================================================================
   Nothing on this page is a control — there is nothing here to press. But the
   figures the screen shows itself counting to are not typed into the markup
   twice over: they are computed by `computeLine`, imported from
   @myshop/domain, which is the same function the shop's own till calls.

   The product's central claim is that one pricing engine serves the client and
   the server, so no two screens can ever disagree about a total. A page making
   that claim with its own copy of the arithmetic underneath would be arguing
   against itself. The markup ships the same numbers as static text, so a
   reader with no JavaScript sees the finished bill; this only proves where
   they came from.
   -------------------------------------------------------------------------- */

/** The four lines on the bill, at the prices printed beside them. */
const CART = [
  { price: 28500n, qty: 1, rate: 500 },
  { price: 28500n, qty: 1, rate: 500 },
  { price: 21500n, qty: 1, rate: 1800 },
  { price: 27500n, qty: 1, rate: 500 },
];

/**
 * Ring the cart up through the product's engine and write the answers onto
 * the bill, so the counters run to figures the software produced.
 *
 * Quietly skipped if the module cannot be loaded: the markup already carries
 * the same totals, and a landing page that blanked its own bill because an
 * import failed would be worse than one that never tried.
 */
async function realNumbers(root) {
  let engine;
  try {
    engine = await import('@myshop/domain');
  } catch {
    return;
  }

  const zero = engine.paise(0n);
  let taxable = 0n; let tax = 0n; let gross = 0n; let cgst = 0n; let sgst = 0n;
  for (const item of CART) {
    const line = engine.computeLine({
      unitPrice: engine.paise(item.price),
      quantity: engine.milliunits(BigInt(item.qty) * 1000n),
      discount: zero,
      rate: engine.basisPoints(item.rate),
      mode: 'INCLUSIVE',
      interState: false,
    });
    taxable += line.taxable; tax += line.tax; gross += line.gross;
    cgst += line.cgst; sgst += line.sgst;
  }

  const put = (key, value) => {
    const el = root.querySelector(`[data-total="${key}"]`);
    if (el !== null) el.dataset.money = String(value);
  };
  put('taxable', taxable);
  put('tax', tax);
  put('due', gross);
  const split = root.querySelector('[data-total="split"]');
  // The half-paisa falls per line, so these two are not the same number.
  if (split !== null) split.textContent = `${rupees(Number(cgst))} + ${rupees(Number(sgst))}`;
}
