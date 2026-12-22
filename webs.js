/* Web fly-out: when you start scrolling, webs shoot in from the screen edges, stick to the
   letters, pull tight and drag everything off-screen. Scrolling back swings it all home and the
   webs let go. How far things have been pulled follows the scroll; the strands and letters are
   simulated (ropes with gravity and slack, letters on springs), so they swing and overshoot. */
(async () => {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 2500))]);

  const hero = document.querySelector('.hero');
  const stage = document.querySelector('.stage');
  const aboutText = document.querySelector('.about p');
  const $ = (s) => document.querySelector(s);

  /* ---------- Tuning ---------- */
  const FLIGHT = 0.15;       // seconds for a web to reach its target
  const FOLLOW = 0.2;        // share of the remaining scroll distance covered per 60 Hz frame
  const LAG = 0.055;         // how far each letter trails the one in front of it
  const STIFF = 420, DAMP = 27;   // letter springs: lower damping = more wobble
  const GRAVITY = 1500;      // px/s² on the strands
  const NODES = 16;          // points per strand
  const START = 0.004;       // scroll progress that triggers the webs

  const clamp = (v) => Math.min(1, Math.max(0, v));
  const mix = (a, b, t) => a + (b - a) * t;
  let W, H, span, pinned;

  /* ---------- Letters ---------- */
  // Split a word into letters, keeping each exactly where the browser first put it (kerning).
  const split = (word) => {
    const node = word.firstChild, text = node.data, lefts = [];
    const size = parseFloat(getComputedStyle(word).fontSize);
    const range = document.createRange();
    for (let i = 0; i < text.length; i++) {
      range.setStart(node, i); range.setEnd(node, i + 1);
      lefts.push(range.getBoundingClientRect().left);
    }
    word.textContent = '';
    const letters = [...text].map((c) => {
      const s = document.createElement('span');
      s.className = 'ltr'; s.textContent = c; s.setAttribute('aria-hidden', 'true');
      word.append(s);
      return s;
    });
    letters.forEach((s, i) => {
      const off = lefts[i] - s.getBoundingClientRect().left;
      if (i) s.style.marginLeft = `${off / size}em`;
    });
    return letters;
  };
  const name = $('.name');
  name.setAttribute('aria-label', name.textContent.replace(/\s+/g, ' ').trim());
  const zekey = split($('.name .first')), huang = split($('.name .last'));

  // Everything that gets dragged. exit = where it ends up, as a share of the screen.
  const body = (el, exit, lag, turn) =>
    ({ el, exit, lag, turn, x: 0, y: 0, r: 0, vx: 0, vy: 0, vr: 0, cx: 0, cy: 0 });
  const bodies = [
    ...zekey.map((el, i) => body(el, [-1.1, -0.1], i * LAG, -0.25)),
    ...huang.map((el, i) => body(el, [1.1, 0.06], (huang.length - 1 - i) * LAG, 0.25)),
    body($('.greeting'), [-0.1, -1.1], 0, -0.2),
    body($('.tagline'), [0.35, -0.7], 0, 0.3),
    body($('.meta'), [-0.15, 0.6], 0, 0.15),
  ];
  const lagMax = Math.max(...bodies.map((b) => b.lag));
  const bodyOf = (el) => bodies.find((b) => b.el === el);

  // Strands: [what, which character, aim inside it (0-1), where it is fired from (share of screen), delay]
  const shots = [
    [zekey[0], 0, [0.1, 0.1], [-0.05, 0.12], 0],
    [zekey[2], 0, [0.35, 0.05], [-0.05, -0.08], 0.05],
    [zekey[4], 0, [0.1, 0.9], [-0.05, 0.56], 0.09],
    [huang[4], 0, [0.95, 0.1], [1.05, 0.3], 0.02],
    [huang[2], 0, [0.9, 0.1], [1.05, 0.06], 0.07],
    [huang[0], 0, [0.7, 0.95], [1.05, 1.06], 0.1],
    [$('.greeting'), 4, [0.5, 0], [0.16, -0.06], 0.03],
    [$('.tagline .line'), 12, [0.5, 0], [0.8, -0.06], 0.04],
    [$('.meta span'), 3, [0.5, 1], [0.04, 1.06], 0.06],
  ];

  // Find real ink: the painted pixel of a character closest to where we aimed.
  const ink = (el, index, aim) => {
    const node = el.firstChild, range = document.createRange();
    range.setStart(node, index); range.setEnd(node, index + 1);
    const rect = range.getBoundingClientRect(), cs = getComputedStyle(el);
    const c = document.createElement('canvas'), pad = Math.ceil(rect.width * 0.3);
    c.width = Math.ceil(rect.width) + pad * 2; c.height = Math.ceil(rect.height);
    const g = c.getContext('2d', { willReadFrequently: true });
    g.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    g.fillText(node.data[index], pad, g.measureText('x').fontBoundingBoxAscent);
    const px = g.getImageData(0, 0, c.width, c.height).data, pts = [];
    let x0 = 1e9, x1 = 0, y0 = 1e9, y1 = 0;
    for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) {
      if (px[(y * c.width + x) * 4 + 3] < 200) continue;
      pts.push(x, y);
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    if (!pts.length) return [rect.left + rect.width / 2, rect.top + rect.height / 2];
    const tx = mix(x0, x1, aim[0]), ty = mix(y0, y1, aim[1]);
    let best = 0, bd = 1e9;
    for (let i = 0; i < pts.length; i += 2) {
      const d = (pts[i] - tx) ** 2 + (pts[i + 1] - ty) ** 2;
      if (d < bd) { bd = d; best = i; }
    }
    return [rect.left - pad + pts[best], rect.top + pts[best + 1]];
  };

  /* ---------- Drawing surface ---------- */
  const canvas = document.createElement('canvas');
  canvas.className = 'webs';
  canvas.setAttribute('aria-hidden', 'true');
  document.body.append(canvas);
  const ctx = canvas.getContext('2d');

  let targets = [];
  const measure = () => {
    W = document.documentElement.clientWidth; H = innerHeight;
    const dpr = Math.min(2, devicePixelRatio || 1);
    canvas.width = W * dpr; canvas.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    // The cover stays put while the webs work on it, unless it is taller than the screen.
    pinned = stage.offsetHeight <= H + 1;
    hero.classList.toggle('pinned', pinned);
    span = hero.offsetHeight * 0.5;
    const back = pinned ? 0 : scrollY;
    for (const b of bodies) b.el.style.transform = 'none';
    for (const b of bodies) {
      const r = b.el.getBoundingClientRect();
      b.cx = r.left + r.width / 2; b.cy = r.top + back + r.height / 2;
    }
    targets = shots.map(([el, index, aim, from, delay]) => {
      const b = bodyOf(el) || bodyOf(el.closest('.tagline, .meta'));
      const [x, y] = ink(el, index, aim);
      return { b, ax: x - b.cx, ay: y + back - b.cy, from, delay, size: parseFloat(getComputedStyle(el).fontSize) };
    });
    for (const b of bodies) place(b);
  };
  const place = (b) => {
    b.el.style.transform = b.x || b.y || b.r
      ? `translate3d(${b.x.toFixed(2)}px, ${b.y.toFixed(2)}px, 0) rotate(${b.r.toFixed(4)}rad)` : '';
  };
  const lift = () => (pinned ? 0 : -scrollY);
  // Where a point stuck to a body is on screen right now.
  const world = (b, ax, ay) => {
    const c = Math.cos(b.r), s = Math.sin(b.r);
    return [b.cx + b.x + ax * c - ay * s, b.cy + b.y + ax * s + ay * c + lift()];
  };

  /* ---------- Strands ---------- */
  let strands = [], loose = [];   // attached or flying; let go and falling
  const makeStrand = (t) => {
    const x = t.from[0] * W, y = t.from[1] * H;
    const reach = Math.max(9, Math.min(30, t.size * 0.17));
    return {
      ...t, x0: x, y0: y, age: -t.delay, stuck: false, since: 0, slack: 1.05, pull: 0, fade: 1,
      wob: Math.random() * 6,
      p: Array.from({ length: NODES }, () => ({ x, y, px: x, py: y })),
      splat: Array.from({ length: 7 }, (_, i) => {
        const a = (i + Math.random() * 0.5) / 7 * Math.PI * 2, r = reach * (0.7 + Math.random() * 0.6);
        return [Math.cos(a) * r, Math.sin(a) * r];
      }),
    };
  };
  const lay = (s, tx, ty, wave) => {      // place a strand along its line of flight
    const dx = tx - s.x0, dy = ty - s.y0, d = Math.hypot(dx, dy) || 1;
    s.p.forEach((n, i) => {
      const k = i / (NODES - 1);
      const off = Math.sin(k * 15 - s.age * 55 + s.wob) * wave * k * (1 - k) * 4;
      n.px = n.x; n.py = n.y;
      n.x = s.x0 + dx * k - dy / d * off;
      n.y = s.y0 + dy * k + dx / d * off;
    });
  };

  const stepStrand = (s, dt, pulling) => {
    const [tx, ty] = world(s.b, s.ax, s.ay);
    s.age += dt;
    if (!s.stuck) {
      if (s.age <= 0) return;
      const k = clamp(s.age / FLIGHT);
      lay(s, mix(s.x0, tx, k), mix(s.y0, ty, k), 16);
      if (k < 1) return;
      s.stuck = true;                      // hit: the letter gets knocked, then the strand reels in
      const dx = tx - s.x0, dy = ty - s.y0, d = Math.hypot(dx, dy) || 1;
      s.b.vx += dx / d * 210; s.b.vy += dy / d * 210;
      s.b.vr += (Math.random() < 0.5 ? -1 : 1) * Math.min(1.4, 90 / s.b.el.offsetWidth);
      return;
    }
    s.since += dt;
    s.slack += ((pulling ? 0.99 : 1.035) - s.slack) * Math.min(1, dt * 16);
    simulate(s, dt, tx, ty, Math.hypot(tx - s.x0, ty - s.y0) * s.slack / (NODES - 1), true);
    // Under load a strand is pulled straight; the leftover wobble rings out.
    s.pull += ((pulling ? 1 : 0) - s.pull) * Math.min(1, dt * 14);
    s.p.forEach((n, i) => {
      const k = i / (NODES - 1), f = 0.16 * s.pull;
      n.x = mix(n.x, mix(s.x0, tx, k), f); n.y = mix(n.y, mix(s.y0, ty, k), f);
    });
  };

  // Rope: each point keeps its momentum and falls, then neighbours are pulled back to spacing.
  const simulate = (s, dt, tx, ty, rest, held) => {
    const p = s.p, last = NODES - 1;
    for (const n of p) {
      const vx = (n.x - n.px) * 0.988, vy = (n.y - n.py) * 0.988;
      n.px = n.x; n.py = n.y;
      n.x += vx; n.y += vy + GRAVITY * dt * dt;
    }
    for (let it = 0; it < 12; it++) {
      p[0].x = s.x0; p[0].y = s.y0;
      if (held) { p[last].x = tx; p[last].y = ty; }
      for (let i = 0; i < last; i++) {
        const a = p[i], b = p[i + 1], dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1;
        if (d < rest) continue;            // string can go slack, but not stretch
        const f = (d - rest) / d / 2;
        a.x += dx * f; a.y += dy * f; b.x -= dx * f; b.y -= dy * f;
      }
    }
    p[0].x = s.x0; p[0].y = s.y0;
    if (held) { p[last].x = tx; p[last].y = ty; }
  };

  const drawStrand = (s) => {
    if (!s.stuck && s.age <= 0) return;
    const p = s.p, last = NODES - 1, tip = p[last];
    const path = (twist) => {
      ctx.beginPath();
      const at = (i) => {
        const a = p[Math.max(0, i - 1)], b = p[Math.min(last, i + 1)];
        const d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        const o = twist * Math.sin(i * 1.7 + s.wob);
        return [p[i].x - (b.y - a.y) / d * o, p[i].y + (b.x - a.x) / d * o];
      };
      let [x, y] = at(0);
      ctx.moveTo(x, y);
      for (let i = 1; i < last; i++) {
        const c = at(i), n = at(i + 1);
        ctx.quadraticCurveTo(c[0], c[1], (c[0] + n[0]) / 2, (c[1] + n[1]) / 2);
      }
      ctx.lineTo(tip.x, tip.y);
      ctx.stroke();
    };
    const big = s.size > 60 ? 1 : 0.7;
    ctx.globalAlpha = 0.95 * s.fade; ctx.lineWidth = 1.9 * big; path(0);
    ctx.globalAlpha = 0.6 * s.fade; ctx.lineWidth = 0.9 * big; path(3.2 * big); path(-3.2 * big);

    if (!s.stuck) return;
    // The splat: filaments spreading over the letter, joined by a sagging ring.
    const open = 1 - Math.pow(1 - clamp(s.since / 0.12), 3);
    const pts = s.splat.map(([x, y]) => s.free
      ? [tip.x + x * open, tip.y + y * open] : world(s.b, s.ax + x * open, s.ay + y * open));
    ctx.globalAlpha = 0.95 * s.fade; ctx.lineWidth = 1.3 * big;
    ctx.beginPath();
    pts.forEach(([x, y], i) => {
      ctx.moveTo(tip.x, tip.y); ctx.lineTo(x, y);
      const [nx, ny] = pts[(i + 1) % pts.length];
      for (const k of [0.45, 0.8]) {
        ctx.moveTo(mix(tip.x, x, k), mix(tip.y, y, k));
        ctx.quadraticCurveTo(mix(tip.x, (x + nx) / 2, k * 0.7), mix(tip.y, (y + ny) / 2, k * 0.7),
          mix(tip.x, nx, k), mix(tip.y, ny, k));
      }
    });
    ctx.stroke();
  };

  /* ---------- The loop ---------- */
  let q = 0, raf = 0, lastT = 0, bank = 0;
  const goalNow = () => clamp(scrollY / span);
  const fire = () => { strands = targets.map(makeStrand); };
  const letGo = () => {
    for (const s of strands) {
      s.free = true;
      s.rest = Math.hypot(s.p[NODES - 1].x - s.x0, s.p[NODES - 1].y - s.y0) / (NODES - 1);
      loose.push(s);
    }
    strands = [];
  };

  const step = (dt, goal) => {
    if (!strands.length && goal > START) fire();
    const before = q;
    if (strands.length && strands.every((s) => s.stuck)) {
      q += (goal - q) * (1 - Math.pow(1 - FOLLOW, dt * 60));
      if (Math.abs(goal - q) < 0.0005) q = goal;
    }
    let calm = true;
    for (const b of bodies) {
      const k = Math.pow(clamp((q - b.lag) / (1 - lagMax)), 1.5);   // heavy at first, then it flies
      const tx = b.exit[0] * W * k, ty = b.exit[1] * H * k, tr = b.turn * k;
      b.vx += ((tx - b.x) * STIFF - b.vx * DAMP) * dt; b.x += b.vx * dt;
      b.vy += ((ty - b.y) * STIFF - b.vy * DAMP) * dt; b.y += b.vy * dt;
      b.vr += ((tr - b.r) * STIFF - b.vr * DAMP) * dt; b.r += b.vr * dt;
      if (Math.abs(tx - b.x) + Math.abs(ty - b.y) > 0.3 || Math.abs(b.vx) + Math.abs(b.vy) > 4) calm = false;
    }
    for (const s of strands) stepStrand(s, dt, q > before || goal > q);
    for (const s of loose) {
      s.fade -= dt / 0.7;
      simulate(s, dt, 0, 0, s.rest, false);
    }
    loose = loose.filter((s) => s.fade > 0);
    if (calm && goal <= START && q <= START && strands.length && strands.every((s) => s.stuck)) {
      letGo(); q = 0;
      for (const b of bodies) b.x = b.y = b.r = b.vx = b.vy = b.vr = 0;
    }
    return calm;
  };

  const show = () => {
    for (const b of bodies) place(b);
    ctx.clearRect(0, 0, W, H);
    ctx.strokeStyle = '#fff'; ctx.lineCap = ctx.lineJoin = 'round';
    for (const s of strands) drawStrand(s);
    for (const s of loose) drawStrand(s);
    ctx.globalAlpha = 1;
    aboutText.style.opacity = clamp((q - 0.45) / 0.4);   // keep About clear until the name has left
  };

  const tick = (now) => {
    bank += lastT ? Math.min(0.05, (now - lastT) / 1000) : 1 / 60;
    lastT = now;
    const goal = goalNow(), DT = 1 / 120;
    let calm = false;
    for (; bank >= DT; bank -= DT) calm = step(DT, goal);
    show();
    const gone = calm && q === 1 && goal === 1;
    const resting = calm && !strands.length && !loose.length;
    canvas.hidden = gone || resting;
    stage.style.visibility = gone ? 'hidden' : '';
    if (gone || resting) { raf = 0; lastT = 0; } else raf = requestAnimationFrame(tick);
  };
  const wake = () => {
    if (raf || (goalNow() === 1 && q === 1) || (!strands.length && goalNow() <= START)) return;
    canvas.hidden = false; stage.style.visibility = '';
    raf = requestAnimationFrame(tick);
  };

  // Start (or restart after a resize) in whatever state the scroll position implies.
  const settle = () => {
    measure();
    loose = []; strands = [];
    q = goalNow() > START ? goalNow() : 0;
    for (const b of bodies) {
      const k = Math.pow(clamp((q - b.lag) / (1 - lagMax)), 1.5);
      b.x = b.exit[0] * W * k; b.y = b.exit[1] * H * k; b.r = b.turn * k;
      b.vx = b.vy = b.vr = 0;
    }
    if (q) {
      fire();
      for (const s of strands) {
        const [x, y] = world(s.b, s.ax, s.ay);
        lay(s, x, y, 0); lay(s, x, y, 0);
        s.stuck = true; s.since = 1;
      }
    }
    show();
    canvas.hidden = !q || q === 1;
    stage.style.visibility = q === 1 ? 'hidden' : '';
    wake();
  };
  settle();
  let wide = innerWidth, tall = innerHeight;
  addEventListener('resize', () => {
    // Ignore the small height changes from a phone's address bar sliding away.
    if (innerWidth === wide && Math.abs(innerHeight - tall) < 120) return;
    wide = innerWidth; tall = innerHeight;
    settle();
  }, { passive: true });
  addEventListener('scroll', wake, { passive: true });
})();
