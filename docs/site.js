'use strict';

// This demo can run offline. No account, clipboard, microphone or network.
const get = (s) => document.querySelector(s);
const all = (s) => [...document.querySelectorAll(s)];
const examples = {
  chat: {
    title: 'Who should answer?',
    prompt: 'Why does the Moon look bigger near the horizon? Explain it to a curious ten-year-old.',
    a: [
      'Science teacher',
      'When the Moon sits near houses and trees, your brain compares it with those familiar sizes. High in the sky it has almost nothing next to it, so it can seem smaller.',
    ],
    b: [
      'Fact checker',
      'Your brain can make the Moon look bigger near the horizon. Trees and houses might be one clue, but scientists are still puzzling out the full reason. Try taking two photos at the same zoom. The Moon will be almost the same size in both.',
    ],
    other: [
      'Experiment designer',
      'Hold a small coin at arm’s length and see how much of the Moon it covers. Try again when the Moon is high. Even if the Moon looks smaller, the same coin at the same distance will cover about the same amount.',
    ],
  },
  work: {
    title: 'What are we working on?',
    prompt:
      'Write a launch note for our photo walk. Saturday at 8 AM, rain or shine. Meet at the library steps. Phones welcome.',
    a: [
      'Writer',
      'Join us for a Saturday photo walk! Meet at the library steps at 8 AM, rain or shine. Bring your camera or phone.',
    ],
    b: [
      'Editor',
      'See the neighborhood in a new light.\n\nMeet us on the library steps this Saturday at 8 AM for a photo walk, rain or shine. A phone is all you need.',
    ],
    other: [
      'Organizer',
      'Saturday photo walk\n8 AM · Library steps · Rain or shine\n\nBring a phone or camera and join us.',
    ],
  },
  code: {
    title: 'What are we building?',
    prompt:
      'Write a JavaScript function that returns the average of an array of numbers. What should happen with an empty array?',
    a: [
      'Developer',
      'function mean(values) {\n  if (!values.length) return 0\n  return values.reduce((a, b) => a + b, 0) / values.length\n}\n\nThis version uses zero for empty input.',
    ],
    b: [
      'Reviewer',
      'An empty array has no mean. Returning null distinguishes missing data from a real zero.\n\nfunction mean(values) {\n  if (!values.length) return null\n  return values.reduce((a, b) => a + b, 0) / values.length\n}\n\nCheck that mean([]) is null and mean([-1, 1]) is 0.',
    ],
    other: [
      'API designer',
      'function mean(xs) {\n  if (!xs.length) throw new RangeError("Missing data")\n  return xs.reduce((sum, x) => sum + x, 0) / xs.length\n}\n\nThrow when an empty input indicates a caller error.',
    ],
  },
};
let example = 'chat',
  style = 'together',
  played = false;
function renderDemo() {
  const e = examples[example],
    pair = style === 'together';
  get('#product').classList.toggle('played', played);
  get('#answers').hidden = !played;
  get('#play').firstChild.textContent = played ? 'Reset example ' : 'Run example ';
  get('#sample').textContent = e.prompt;
  get('#task').textContent = e.title;
  get('#route').textContent = pair ? 'Claude drafts   →   ChatGPT reviews' : 'Two independent answers';
  get('#announcement').textContent = played
    ? pair
      ? 'Draft and reviewed answer shown.'
      : 'Two independent replies shown.'
    : 'Example ready.';
  for (const button of all('[data-example]'))
    button.setAttribute('aria-pressed', String(button.dataset.example === example));
  for (const button of all('[data-style]'))
    button.setAttribute('aria-pressed', String(button.dataset.style === style));
  all('#answers article').forEach((article, i) => {
    const [role, text] = i ? (pair ? e.b : e.other) : e.a;
    article.querySelector('h4 span').textContent = role;
    article.querySelector('p').textContent = text;
  });
}
for (const b of all('[data-example]'))
  b.addEventListener('click', () => {
    example = b.dataset.example;
    renderDemo();
  });
for (const b of all('[data-style]'))
  b.addEventListener('click', () => {
    style = b.dataset.style;
    renderDemo();
  });
get('#play').addEventListener('click', () => {
  played = !played;
  renderDemo();
  if (get('#play').getBoundingClientRect().top < 20) get('#product').scrollIntoView({ block: 'start' });
});
get('#product').hidden = false;
renderDemo();

for (const item of all('.feature-list details'))
  item.addEventListener('toggle', () => {
    if (!item.open) return;
    for (const other of all('.feature-list details')) if (other !== item) other.open = false;
    const shot = get('#feature');
    shot.src = item.querySelector('a').getAttribute('href');
    shot.alt = item.querySelector('summary').textContent + ' L-Bridge desktop preview.';
  });
function jumpToGuide() {
  if (location.hash === '#install') get('#install').open = true;
}
jumpToGuide();
window.addEventListener('hashchange', jumpToGuide);

// An original filament bridge. The geometry is drawn once at the display
// resolution. A sparse particle layer carries motion across it at 24 fps.
function bridge() {
  const canvas = get('#bridge'),
    ctx = canvas.getContext('2d'),
    wrap = canvas.parentElement;
  if (!ctx) return;
  const layer = document.createElement('canvas'),
    glints = layer.getContext('2d');
  if (!glints) return;
  wrap.append(layer);
  const reduce = matchMedia('(prefers-reduced-motion: reduce)'),
    button = get('#motion');
  let paused = reduce.matches,
    visible = false,
    frame = 0,
    last = 0,
    elapsed = 0,
    w = 0,
    h = 0,
    scale = 1;
  let sparks = [];
  function curve(x, u, band) {
    const d = 2 * x - 1,
      side = Math.abs(d),
      k = side * side * (2.18 - 1.18 * side);
    const depth = Math.min(h * 0.6, w * 0.345);
    const rim = h - (w < 730 ? 104 : 133);
    const wing = w < 730 ? 0.74 : 1;
    // A pair of ribbons twist around one another, with a shallow catenary
    // in the center and changing depth towards each side of the viewport.
    const lift = depth * wing * (0.7 * k + 0.07 * side);
    const crossing = depth * 0.3 * Math.sin(5.3 * d) * (0.22 + 0.78 * side);
    const spread = depth * (0.025 + side * 0.43) * Math.cos(5.2 * d + band * 0.85);
    const y = rim - lift + band * crossing + u * spread + u * u * 0.095 * depth * side;
    return y + Math.sin(d * 10 + u * 0.8 + band) * k * depth * 0.045;
  }
  function render() {
    w = wrap.clientWidth;
    h = wrap.clientHeight;
    scale = Math.min(2, window.devicePixelRatio || 1, Math.sqrt(5200000 / (w * h)));
    for (const c of [canvas, layer]) {
      c.width = Math.round(w * scale);
      c.height = Math.round(h * scale);
      c.getContext('2d').setTransform(scale, 0, 0, scale, 0, 0);
    }
    let seed = 294;
    const rand = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const dust = (x, y, r, alpha) => {
      ctx.globalAlpha = alpha;
      ctx.fillRect(x, y, r, r);
    };
    ctx.fillStyle = '#ebf0ff';
    for (let i = 0; i < Math.min(2100, (w * h) / 490); i++) {
      const x = rand(),
        y = rand();
      dust(
        x * w,
        y * h,
        0.45 + rand() ** 3 * 1.15,
        rand() ** 2 * 0.54 * Math.min(1, Math.abs(2 * x - 1) + 0.06) * Math.min(1, (1 - y) * 10),
      );
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'lighter';
    const n = Math.max(160, Math.ceil(w / 4));
    const line = (u, band, width, opacity, noise = 0) => {
      ctx.lineWidth = width;
      ctx.globalAlpha = opacity;
      ctx.beginPath();
      for (let j = 0; j <= n; j++) {
        const x = j / n,
          y = curve(x, u, band) + (noise ? noise * Math.sin(x * 26 + u * 10) : 0);
        if (j === 0) ctx.moveTo(0, y);
        else ctx.lineTo(x * w, y);
      }
      ctx.stroke();
    };
    const gain = w < 730 ? 0.84 : 1;
    for (const band of [-1, 1]) {
      ctx.strokeStyle = band === 1 ? '#e6ecff' : '#ffffff';
      for (let i = 0; i < 34; i++) line((rand() - 0.5) * 2, band, 6 + rand() * 22, 0.006 * gain, 0.7);
      for (let j = 0; j < 81; j++) {
        const u = (2 * j) / 80 - 1;
        line(
          u,
          band,
          0.49 + rand() * 0.46,
          gain * (0.046 + rand() ** 3 * 0.3) * (0.9 - 0.25 * Math.abs(u)),
          j % 4 === 0 ? 0.7 : 0,
        );
      }
      for (let j = 0; j < 7; j++) line(rand() * 3.5 - 1.75, band, 0.57, 0.15, 7);
      for (let i = 0; i < Math.min(12300, w * 8); i++) {
        const x = rand(),
          u = (rand() - 0.5) * 2.35;
        const y = curve(x, u, band) + (rand() - 0.5) * rand() ** 3 * Math.min(260, 60 + w * 0.13);
        dust(x * w, y, 0.35 + rand() ** 5 * 1.4, gain * (0.06 + 0.49 * rand() ** 2));
      }
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    sparks = Array.from({ length: Math.min(128, Math.ceil(w / 9)) }, () => ({
      x: rand(),
      u: rand() * 2 - 1,
      band: rand() > 0.5 ? -1 : 1,
      rate: 0.018 + rand() * 0.048,
      intensity: rand() * 0.63 + 0.18,
    }));
    paint();
  }
  function paint() {
    glints.clearRect(0, 0, w, h);
    glints.globalCompositeOperation = 'lighter';
    glints.fillStyle = '#fff';
    for (const p of sparks) {
      const x = (p.x + ((p.band * elapsed * p.rate) % 1) + 1) % 1,
        px = x * w,
        py = curve(x, p.u, p.band);
      const gain = p.intensity * (0.68 + 0.32 * Math.cos(elapsed * 0.96 + x * 34));
      glints.globalAlpha = gain * 0.18;
      glints.beginPath();
      glints.arc(px, py, 4 * gain + 0.9, 0, Math.PI * 2);
      glints.fill();
      glints.globalAlpha = gain;
      glints.beginPath();
      glints.arc(px, py, 1.25 * gain + 0.58, 0, Math.PI * 2);
      glints.fill();
    }
  }
  function tick(t) {
    if (!last) last = t;
    if (t - last > 40) {
      elapsed += Math.min(t - last, 110) / 1000;
      last = t;
      paint();
    }
    frame = requestAnimationFrame(tick);
  }
  function update() {
    cancelAnimationFrame(frame);
    last = 0;
    if (!paused && visible && !document.hidden) frame = requestAnimationFrame(tick);
    button.title = paused ? 'Play animation' : 'Pause animation';
    button.setAttribute('aria-label', button.title);
    button.querySelector('path').setAttribute('d', paused ? 'M7 4v16l12-8Z' : 'M8 5v14M16 5v14');
  }
  button.hidden = false;
  button.addEventListener('click', () => {
    paused = !paused;
    update();
  });
  reduce.addEventListener('change', () => {
    paused = reduce.matches;
    update();
  });
  document.addEventListener('visibilitychange', update);
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    update();
  }).observe(wrap);
  let resize = 0;
  new ResizeObserver(() => {
    cancelAnimationFrame(resize);
    resize = requestAnimationFrame(render);
  }).observe(wrap);
  update();
}
bridge();
