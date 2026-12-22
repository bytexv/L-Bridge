'use strict';

// This demo can run offline. No account, clipboard, microphone or network.
const get = (s) => document.querySelector(s);
const all = (s) => [...document.querySelectorAll(s)];

// The public example is a local, scripted exchange. Each message carries its
// own preview state, so pause, seeking and role swaps never need a service.
function projectExample() {
  const project = get('#roles .project');
  if (!project) return;
  const list = get('#conversation'),
    turns = all('#conversation li'),
    playback = get('#play-project'),
    previous = get('#previous'),
    next = get('#next'),
    swap = get('#swap'),
    scrub = get('#scrub'),
    status = get('#project-status'),
    preview = get('.prototype'),
    trial = get('#try-timer'),
    action = get('#clock-action'),
    reset = get('#clock-reset'),
    modes = all('[data-clock]'),
    motion = matchMedia('(prefers-reduced-motion: reduce)'),
    last = turns.length - 1;
  let index = 1, swapped = false, playing = !motion.matches, visible = false, later = 0;
  const defaults = { focus: 25 * 60_000, break: 5 * 60_000 };
  // Keep the short playback animation separate from the visitor’s timer.
  let demoTick = 0, displaySeconds = 0;
  let clocks = null, mode = 'focus', interval = 0, end = 0;

  function labelAgents() {
    for (const turn of turns) {
      const heading = turn.querySelector('h4');
      const claude = (heading.dataset.role === 'designer') !== swapped;
      heading.querySelector('b').textContent = claude ? 'Claude' : 'ChatGPT';
      heading.querySelector('use').setAttribute('href', claude ? '#claude' : '#gpt');
    }
  }

  function clockButton(running) {
    action.textContent = running ? 'Pause' : 'Start';
    action.setAttribute('aria-label', action.textContent + ' timer');
  }

  function showTime(seconds) {
    displaySeconds = seconds;
    const pad = (n) => String(n).padStart(2, '0');
    get('#clock-time').textContent = pad(Math.floor(seconds / 60)) + ':' + pad(seconds % 60);
    get('#arc').setAttribute('stroke-dashoffset', 100 * (1 - seconds * 1000 / defaults[mode]));
  }

  function seconds(stamp) {
    const [min, sec] = stamp.split(':').map(Number);
    return min * 60 + sec;
  }

  function paintClock() {
    const turn = turns[index];
    if (!clocks) mode = turn.dataset.mode || 'focus';
    get('#phase').textContent = clocks ? 'Your timer' : turn.dataset.stage;
    trial.textContent = clocks ? 'Back to demo' : 'Try timer';
    preview.classList.toggle('single-mode', !clocks && index < 2);
    preview.classList.toggle('sketch', !clocks && index === 0);
    reset.hidden = !clocks;
    for (const button of modes) button.setAttribute('aria-pressed', String(button.dataset.clock === mode));
    clockButton(interval);
    showTime(clocks ? Math.ceil(clocks[mode] / 1000) : seconds(turn.dataset.time));
  }

  function stopClock() {
    if (!interval) return;
    clocks[mode] = Math.max(0, end - performance.now());
    clearInterval(interval);
    interval = 0;
  }

  function beginTrial(fromPreview) {
    playing = false;
    schedule();
    clocks = { ...defaults };
    const snapshot = turns[index].dataset;
    if (fromPreview || index === last) {
      // The final check must be reproducible in either direction.
      if (snapshot.focus) clocks.focus = seconds(snapshot.focus) * 1000;
      clocks[mode] = displaySeconds * 1000;
    } else {
      mode = 'focus';
    }
    paintClock();
    status.textContent = 'Try the timer. Switching modes pauses the current countdown.';
  }

  trial.addEventListener('click', () => {
    if (!clocks) return beginTrial(false);
    show(index);
  });
  for (const button of modes) button.addEventListener('click', () => {
    if (!clocks) beginTrial(true);
    if (button.dataset.clock === mode) return;
    stopClock();
    mode = button.dataset.clock;
    paintClock();
  });
  action.addEventListener('click', () => {
    const pausing = Boolean(interval || demoTick);
    if (!clocks) beginTrial(true);
    if (pausing) {
      stopClock();
    } else {
      if (!clocks[mode]) clocks[mode] = defaults[mode];
      end = performance.now() + clocks[mode];
      interval = setInterval(() => {
        const remaining = end - performance.now();
        if (remaining > 0) return showTime(Math.ceil(remaining / 1000));
        stopClock();
        paintClock();
        status.textContent = 'Timer finished.';
      }, 200);
    }
    paintClock();
  });
  reset.addEventListener('click', () => {
    stopClock();
    clocks[mode] = defaults[mode];
    paintClock();
  });

  function schedule() {
    clearTimeout(later);
    clearInterval(demoTick);
    demoTick = 0;
    if (!clocks) clockButton(false);
    playback.textContent = playing ? 'Pause' : index === last ? 'Replay' : 'Play';
    playback.setAttribute('aria-label', playback.textContent + ' conversation');
    if (!playing || !visible || document.hidden) return;
    if (index === 1) {
      clockButton(true);
      demoTick = setInterval(() => showTime(Math.max(0, displaySeconds - 1)), 1000);
    }
    later = setTimeout(() => show(index + 1), 4800);
  }

  function follow() {
    list.scrollTop = list.scrollHeight;
  }

  function show(step) {
    stopClock();
    clocks = null;
    index = Math.max(0, Math.min(step, last));
    if (index === last) playing = false;
    turns.forEach((turn, i) => {
      turn.hidden = i > index;
      turn.classList.toggle('latest', i === index);
    });
    const turn = turns[index];
    previous.disabled = index === 0;
    next.disabled = index === last;
    scrub.value = String(index + 1);
    const position = (index + 1) + ' of ' + turns.length;
    scrub.setAttribute('aria-valuetext', position + ', ' + turn.dataset.stage);
    get('#position').textContent = (index + 1) + ' / ' + turns.length;
    paintClock();
    follow();
    schedule();
    status.textContent = turn.querySelector('h4 b').textContent + ' says ' + turn.querySelector('p').textContent;
  }

  function pause() {
    playing = false;
    schedule();
  }
  function seek(step) {
    playing = false;
    show(step);
  }
  previous.addEventListener('click', () => seek(index - 1));
  next.addEventListener('click', () => seek(index + 1));
  scrub.addEventListener('input', () => seek(Number(scrub.value) - 1));
  playback.addEventListener('click', () => {
    if (playing) return pause();
    playing = true;
    if (clocks || index === last) show(index === last ? 0 : index);
    else schedule();
  });
  swap.addEventListener('click', () => {
    swapped = !swapped;
    labelAgents();
    status.textContent = swapped ? 'ChatGPT designs. Claude develops.' : 'Claude designs. ChatGPT develops.';
  });
  list.addEventListener('wheel', (event) => { if (event.deltaY < 0) pause(); }, { passive: true });
  list.addEventListener('touchstart', pause, { passive: true });
  list.addEventListener('focus', pause);
  list.addEventListener('scroll', () => list.classList.toggle('earlier', list.scrollTop > 12));
  motion.addEventListener('change', () => { if (motion.matches) pause(); });
  document.addEventListener('visibilitychange', schedule);
  new IntersectionObserver(([entry]) => {
    visible = entry.intersectionRatio >= 0.5;
    schedule();
  }, { threshold: 0.5 }).observe(list);
  new ResizeObserver(() => { if (playing) follow(); }).observe(list);

  swap.hidden = false;
  get('.transport').hidden = false;
  scrub.max = String(turns.length);
  preview.hidden = false;
  list.tabIndex = 0;
  project.classList.add('interactive');
  labelAgents();
  show(index);
}
projectExample();

const examples = {
  chat: {
    title: 'Who should answer?',
    team: [
      ['Science teacher', 'This is called the Moon illusion. The Moon looks bigger near the horizon, but the view through a camera barely changes.'],
      ['Experiment designer', 'Test it with two photos from the same spot and at the same zoom. Compare the width of the Moon in both pictures.'],
      ['Combined by Claude', 'That big Moon near the trees is a trick of how we see things. Scientists still debate exactly why it happens. Try taking one photo as the Moon rises and another when it’s high in the sky. Keep your camera in the same spot and use the same zoom. The Moon will look almost the same size in both photos.'],
    ],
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
    team: [
      ['Copywriter', 'Can you spot a photo hiding on a familiar street? Bring your phone and see your neighborhood in a new light.'],
      ['Organizer', 'Meet at the library steps on Saturday at 8 AM. The walk is on, rain or shine. No special camera needed.'],
      ['Combined by Claude', 'Can you spot a photo hiding on a familiar street? Join our Saturday photo walk at 8 AM at the library steps, rain or shine. Bring your phone and see the neighborhood in a new light.'],
    ],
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
    team: [
      ['Developer', 'Add the numbers with values.reduce((a, b) => a + b, 0), then divide by values.length.'],
      ['API designer', 'Return null for an empty array so callers can distinguish missing data from an average of zero. Test both cases.'],
      ['Combined by Claude', 'function mean(values) {\n  if (!values.length) return null\n  return values.reduce((a, b) => a + b, 0) / values.length\n}\n\nmean([]) returns null. mean([-1, 1]) returns 0.'],
    ],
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
    pair = style === 'together',
    review = style === 'crosscheck';
  get('#product').classList.toggle('played', played);
  get('#answers').hidden = !played;
  get('#play').firstChild.textContent = played ? 'Reset example ' : 'Run example ';
  get('#sample').textContent = e.prompt;
  get('#task').textContent = e.title;
  get('#route').textContent = pair
    ? 'Claude starts → ChatGPT builds → Claude combines'
    : review ? 'Claude drafts → ChatGPT reviews' : 'Two independent answers';
  get('#shared-result').hidden = !pair;
  get('#announcement').textContent = played
    ? pair
      ? 'Both contributions and one shared answer shown.'
      : review ? 'Draft and reviewed answer shown.' : 'Two independent replies shown.'
    : 'Example ready.';
  for (const button of all('[data-example]'))
    button.setAttribute('aria-pressed', String(button.dataset.example === example));
  for (const button of all('[data-style]'))
    button.setAttribute('aria-pressed', String(button.dataset.style === style));
  all('#answers article').forEach((article, i) => {
    const [role, text] = pair ? e.team[i] : i === 2 ? ['', ''] : i ? (review ? e.b : e.other) : e.a;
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
    const width = wrap.clientWidth, height = wrap.clientHeight;
    if (!width || !height) return;
    const ratio = Math.min(2, window.devicePixelRatio || 1, Math.sqrt(5200000 / (width * height)));
    if (width === w && height === h && ratio === scale) return;
    w = width;
    h = height;
    scale = ratio;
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
  // Paint the static scene even if the browser defers animation frames
  // after navigation. The first resize notification can reuse this frame.
  render();
  let resize = 0;
  new ResizeObserver(() => {
    cancelAnimationFrame(resize);
    resize = requestAnimationFrame(render);
  }).observe(wrap);
  update();
}
bridge();
