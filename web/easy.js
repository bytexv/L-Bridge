'use strict';

// Chats have their own data endpoint. Leave the input, open menus, speech
// recognizer and selection intact when a different agent finishes a step.
const easyUI = (() => {
  const kinds = {
    chat: ['Chat', 'Who should answer?', 'Ask anything…', 'Ask a follow-up…'],
    work: [
      'Work',
      'What are we working on?',
      'Describe a deliverable or drop in your notes…',
      'What should change in the draft?',
    ],
    code: [
      'Code',
      'What are we building?',
      'Ask about code, paste a snippet or describe a bug…',
      'What should we try next?',
    ],
  };
  const marks = {
    history: 'M3 12a9 9 0 1 0 2-5.6L3 9m0-5v5h5m4-2v5l3 2',
    plus: 'M12 5v14M5 12h14',
    up: 'M12 19V5M5 12l7-7 7 7',
    down: 'M6 9l6 6 6-6',
    speed: 'M5 6l6 6-6 6m8-12 6 6-6 6',
    new: 'M14 4H6a3 3 0 0 0-3 3v11a3 3 0 0 0 3 3h11a3 3 0 0 0 3-3v-8M10 14l.6-3L19 2.6a1.7 1.7 0 0 1 2.4 2.4L13 13.4z',
    chat: 'M20 11.5a8.5 8.5 0 0 1-8.5 8.5 9 9 0 0 1-4.1-1L3 20l1.1-4.3A8.6 8.6 0 1 1 20 11.5Z',
    code: 'm7 6-6 6 6 6m10-12 6 6-6 6M14 4l-4 16',
    work: 'M4 7h16a2 2 0 0 1 2 2v10a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V9a2 2 0 0 1 2-2ZM8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M2 12q10 4 20 0m-10 1v2',
    gear: 'M9 3l1-1h4l1 3 2 .9 3-.4 2 3.3-2 2.3V13l2 2.2-2 3.4-3-.4-2 .9-1 3h-4l-1-3-2-.9-3 .4-2-3.4L4 13v-2L2 8.8l2-3.3 3 .4 2-.9ZM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0',
    delete: 'M3 6h18M9 6V3h6v3M6 6l1 14a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-14M10 10v7m4-7v7',
    refresh: 'M20 11a8 8 0 1 0-1.6 5M20 5v6h-6',
    local: 'M4 4h16v12H4zm8 12v4m-5 0h10',
    swap: 'M4 7h16l-4-4M20 17H4l4 4',
    pair: 'M4 6h3q4 0 5 6t5 6h3M4 18h3q4 0 5-6t5-6h3',
    stop: 'M6 6h12v12H6Z',
    lines: 'M4 6h16M4 12h12M4 18h7',
    layer: 'M12 3 2 8l10 5 10-5-10-5ZM2 12l10 5 10-5M2 16l10 5 10-5',
  };
  const draw = (key, n = 17) =>
    marks[key]
      ? `<svg class="e-svg" width="${n}" height="${n}" viewBox="0 0 24 24" fill="${key === 'stop' ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${marks[key]}"/></svg>`
      : icon(key, n);
  const symbol = (key) => {
    const paths =
      key === 'claude'
        ? Array.from(
            { length: 12 },
            (_, i) =>
              `<path transform="rotate(${i * 30} 12 12)" d="M12 12 11 2" stroke-width="2.8" stroke-linecap="square"/>`,
          ).join('')
        : key === 'chatgpt'
          ? Array.from(
              { length: 6 },
              (_, i) =>
                `<path transform="rotate(${i * 60} 12 12)" d="m8 14.3 0-7a5.1 5.1 0 0 1 9.6-2.2l-5.6 3.2" />`,
            ).join('')
          : '<path d="M3 7 12 2l9 5v10l-9 5-9-5ZM3 7l9 5 9-5m-9 5v10"/>';
    return `<svg class="e-agent" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
  };
  const names = {
    claude: 'Claude',
    chatgpt: 'ChatGPT',
    ollama: 'Ollama',
    lmstudio: 'LM Studio',
    llamacpp: 'llama.cpp',
    builtin: 'Qwen3',
  };
  const localNames = { ollama: 'Ollama · 11434', lmstudio: 'LM Studio · 1234', llamacpp: 'llama.cpp · 8080' };
  const cloud = (c) => c.provider === 'chatgpt' || c.provider === 'claude';
  const levelName = (key) =>
    ({
      minimal: 'Minimal',
      low: 'Low',
      medium: 'Medium',
      high: 'High',
      xhigh: 'Extra high',
      max: 'Max',
      ultra: 'Ultra',
      persistent: 'Persistent',
    })[key] || 'Auto';
  const friendly = { low: 'Quick', medium: 'Balanced', high: 'Deep', xhigh: 'Extra deep', max: 'Maximum' };
  const switcher = (simple) =>
    `<div class="mode-switch" role="group" aria-label="Interface mode"><button type="button" data-interface="easy" title="Easy · Text only" aria-pressed="${simple}">Easy</button><button type="button" data-interface="advanced" title="Advanced · Projects with workspace access" aria-pressed="${!simple}">Advanced</button></div>`;
  const opButton = (action, label, content, cls = '') => {
    const text = content.replace(/<[^>]*>/g, '').trim();
    const aria =
      text && !label.toLowerCase().includes(text.toLowerCase()) ? '' : ' aria-label="' + esc(label) + '"';
    return `<button type="button" data-easy="${action}" class="${cls}"${aria} title="${esc(label)}">${content}</button>`;
  };
  const links = () =>
    `<div class="e-legal">${opButton('terms', 'Terms of use', 'Terms')}${opButton('privacy', 'Privacy', 'Privacy')}</div>`;
  const heading = (s) =>
    `<div class="modal-head"><h2>${esc(s)}</h2><button class="modal-close" data-action="close" type="button" aria-label="Close">${draw('close', 20)}</button></div>`;
  const request = (op, params, cancel) => api('easy/' + op, params, cancel);
  const texts = new Map();
  const modes = { together: 'Work together', crosscheck: 'Cross-check', compare: 'Compare', solo: 'Solo' };
  const steps = (t) => t.result ? [...t.replies, t.result] : t.replies;
  const counted = (r) => r.began || r.usage_reported || ['done', 'error'].includes(r.status);
  const last = () => data?.chat?.turns.at(-1);
  const running = () => Boolean(data?.active);
  const currentRun = () => running() && data.active === key;
  const main = () => document.querySelector('.easy-mode');
  const size = (s) => new TextEncoder().encode(s).length;
  let key = '',
    data,
    kind = 'chat',
    choices = [],
    individual = false,
    style = 'together',
    issues = {},
    checking = false,
    serial = 0;
  let sendingChat = false,
    opening = false,
    menu = '',
    anchor = null,
    listing = false,
    filterProvider = 'all',
    server = 'ollama',
    localIDs = [],
    localNote = '';
  let appliedRevision = -1,
    pollHandle,
    drawID = '',
    moved = false;
  let roleMode = 'auto',
    roles = {},
    counts = {};
  let cueResize,
    inlineFocus = false,
    needsFocus = true,
    follow = true,
    pinned = null;
  const floating = () => Boolean(easyFocus || inlineFocus);
  const input = () => document.getElementById('easy-input');
  const pop = () => document.getElementById('easy-pop');
  const note = (message) => {
    const el = $('#easy-note');
    if (el) {
      el.textContent = message;
      el.hidden = !message;
    } else if (message) toast(message);
  };
  function display(c) {
    if (c.provider === 'builtin') return 'Qwen3 · 0.6B';
    if (!c.model) return 'Default';
    if (!cloud(c)) return c.model;
    if (c.model === 'fable') return 'Fable';
    return modelLabel(c.provider, c.model).replace(
      /^gpt-(\d[\d.]*)(?:-(\w+))?$/,
      (_, v, s) => 'GPT-' + v + (s ? ' ' + s[0].toUpperCase() + s.slice(1) : ''),
    );
  }
  function caps(c) {
    return data?.catalog?.[c.provider]?.find((m) => (c.model ? m.id === c.model : m.default));
  }
  function levels(c) {
    return caps(c)?.efforts || [];
  }
  function uniform() {
    const supported = choices.filter((c) => levels(c).length);
    if (!supported.length) return [];
    return Object.keys(friendly).filter((v) => supported.every((c) => levels(c).includes(v)));
  }
  function effortLabel() {
    if (individual && choices.length > 1) return 'Individual';
    const next = choices.find((c) => c.effort)?.effort;
    return (!individual && friendly[next]) || levelName(next);
  }
  function defaultChoices() {
    const models = currentModels();
    return ['claude', 'chatgpt'].map((provider) => ({ provider, model: models[provider] || '' }));
  }
  function restore() {
    const old = last();
    choices = old
      ? old.replies.map((r) => ({ provider: r.provider, model: r.model, effort: r.effort || '' }))
      : defaultChoices();
    kind = old?.kind || data?.settings.default_kind || 'chat';
    style = old?.style && old.style !== 'solo' && !old.legacy_review
      ? old.style : data?.settings.compare ? 'compare' : 'together';
    individual = Boolean(old?.individual);
    roleMode = old?.role_mode === 'assigned' ? 'assigned' : 'auto';
    roles = { ...old?.assigned_roles };
    counts = {};
    normalize();
  }
  function normalize() {
    for (const p of Object.keys(counts)) if (!choices.some((c) => c.provider === p)) delete counts[p];
    if (roleMode === 'assigned') defaultRoles();
    for (const c of choices) {
      if (!levels(c).includes(c.effort)) c.effort = '';
      if (!caps(c)?.fast || !c.model) c.fast = false;
    }
    if (!individual) {
      const level = choices.find((c) => c.effort)?.effort;
      for (const c of choices) c.effort = uniform().includes(level) && levels(c).includes(level) ? level : '';
    }
  }
  function layout() {
    return `<div class="shell easy-mode${floating() ? ' is-focus' : ''}">
      <canvas id="e-bridge" aria-hidden="true"></canvas>
      <header class="easy-focus-bar">
        <div class="e-focus-heading">${draw('scope', 22)}<div><strong>Cue</strong><small>Speak to Change</small></div></div>
        ${opButton('follow', 'Follow latest', 'Follow latest', 'e-follow')}
        ${isDesktopWindow && easyFocus ? '' : opButton('exit-focus', 'Close Speak to Change', draw('close', 17), 'e-icon')}
      </header>
      <header class="easy-head">
        <div class="easy-brand"><div class="e-wordmark"><img src="/icon.svg" width="31" height="31" alt=""><span>L-Bridge</span></div>${switcher(true)}</div>
        <div class="kind-switch" aria-label="Easy mode" role="group">${Object.entries(kinds)
          .map(
            ([id, s]) =>
              `<button type="button" data-kind="${id}" aria-pressed="${kind === id}">${draw(id)}${s[0]}</button>`,
          )
          .join(
            '',
          )}<button type="button" data-easy="report" aria-pressed="false">${draw('signal')}Usage</button></div>
        <div class="easy-nav">
         ${opButton('history', 'Chats and projects', draw('history', 20), 'e-icon')}
         <div id="e-badge">${usageBadge()}</div>
         ${opButton('settings', 'Settings', draw('gear', 19), 'e-icon')}
         ${opButton('new', 'New chat', draw('new', 17) + '<span>New chat</span>', 'e-new')}
        </div>
      </header>
      <main id="content" class="main easy-main" tabindex="-1">
        <section id="easy-log" class="easy-log" hidden aria-label="Conversation" tabindex="0"><div id="easy-turns"></div></section>
        <div class="e-stage">
          <div id="e-hero"><div id="e-symbols" aria-hidden="true"></div><h1 id="e-title">Who should answer?</h1></div>
          <div class="focus-hint">Select text in an answer, then type or dictate a change.</div>
          <form id="easy-form" autocomplete="off">
            <div id="e-pinned" hidden><div><b></b><span></span></div>${opButton('unpin', 'Remove selection', draw('close', 16), 'e-icon')}</div>
            <label for="easy-input" class="e-sr">Your prompt</label>
            <textarea id="easy-input" rows="2" maxlength="32000" placeholder="Ask anything…" aria-describedby="e-submit-help e-route" spellcheck="true"></textarea>
            <div class="e-bar">
              ${opButton('add', 'Add text or start a project', draw('plus', 21), 'e-plus')}
              ${opButton('models', 'Select models', '', 'e-models')}
              ${opButton('effort', 'Thinking modes', '', 'e-effort')}
              <span class="e-bar-space"></span>
              ${opButton('speed', 'Speed options', '', 'e-speed')}
              ${dictation.controls('easy-input')}
              <button type="submit" id="easy-send" disabled aria-label="Send prompt">${draw('up', 21)}</button>
              ${opButton('stop', 'Stop responding', draw('stop', 20), 'e-stop')}
            </div>
            <input type="file" id="easy-file" hidden>
            <span id="e-submit-help" class="e-sr"></span>
          </form>
          <div class="e-under"><span class="e-scope" title="Chat, Work and Code produce text. Only an Advanced project can save workspace files.">Text only</span>
           <button type="button" id="e-route" data-easy="together"></button>
           ${opButton('roles', 'Roles and subagents', 'Roles', 'e-roles')}
           ${opButton('focus', 'Cue · Speak to Change', draw('scope', 15) + ' Cue', 'e-focus')}
           ${opButton('project', 'Turn this into a project', draw('folder', 15) + ' Use a project', 'e-project')}</div>
          <div id="e-cue-result" hidden></div>
          <div class="e-sr" id="e-live" role="status" aria-live="polite"></div>
          <div id="easy-note" role="alert" hidden></div>
          <div id="easy-running" hidden></div>
        </div>
        <div id="usage-root" data-preserve hidden></div>
      </main>
      <footer class="easy-foot">
        ${opButton('agents', 'Connect agents', draw('plug', 15) + '<span>Connect agents</span>', 'e-connect')}
        <span>AI can make mistakes. Check important details.</span>
        ${links()}
      </footer>
      <dialog id="easy-pop" aria-label="Options"></dialog>
    </div>`;
  }

  function signature() {
    const wave = `<svg class="e-cable" viewBox="0 0 70 30" width="70" height="30" fill="none" aria-hidden="true"><path d="M0 15C19 15 19 1 35 15S53 15 70 15"/><path d="M0 15C19 15 19 29 35 15S53 15 70 15"/></svg>`;
    return choices.map((c) => symbol(c.provider)).join(wave);
  }
  function waveform() {
    const current = individual
      ? 0
      : Math.max(0, Object.keys(friendly).indexOf(choices.find((c) => c.effort)?.effort) + 1);
    return `<svg class="e-ticks" width="91" height="24" viewBox="0 0 91 24" aria-hidden="true">
      <path d="M5 12H86" fill="none" stroke="currentColor" stroke-opacity=".19" stroke-linecap="round"/>
      ${[0, 1, 2, 3, 4, 5].map((i) => `<circle cx="${5 + i * 16.2}" cy="12" r="1.35" fill="currentColor" opacity="${i <= current ? 1 : 0.55}"/>`).join('')}
      <rect x="${3.5 + current * 16.2}" y="5" width="3" height="14" rx="1.5" fill="currentColor"/></svg>`;
  }
  function patch(el, markup) {
    if (!el || el._source === markup) return;
    el.innerHTML = markup;
    el._source = markup;
  }
  function preview() {
    if (!main()) return;
    const ongoing = !!last(),
      duo = choices.length === 2;
    const bar = $('.e-bar');
    const badge = $('#e-badge');
    const fresh = document.createElement('div');
    fresh.id = 'e-badge';
    fresh.innerHTML = usageBadge();
    reconcile(badge, fresh);
    main().classList.toggle('has-turns', ongoing);
    $('#e-hero').hidden = ongoing;
    $('#easy-log').hidden = !ongoing;
    patch($('#e-symbols'), signature());
    $('#e-title').textContent = floating() ? 'What should change?' : kinds[kind][1];
    $('.e-follow').setAttribute('aria-pressed', String(follow));
    const pinnedBox = $('#e-pinned');
    pinnedBox.hidden = !pinned;
    if (pinned) {
      pinnedBox.querySelector('b').textContent = names[pinned.provider] + ' · Selected text';
      pinnedBox.querySelector('span').textContent = pinned.text;
    }
    for (const b of document.querySelectorAll('[data-kind]'))
      b.setAttribute('aria-pressed', String(!viewingReport() && b.dataset.kind === kind));
    input().placeholder = pinned
      ? 'Describe the change to this selection…'
      : floating()
        ? 'Type or dictate a change…'
        : kinds[kind][ongoing ? 3 : 2];
    $('#e-submit-help').textContent = data?.settings.newline
      ? 'Command or Control and Enter sends. Enter adds a new line.'
      : 'Enter sends. Shift and Enter adds a new line.';
    const human = choices.map((c) => names[c.provider] + ' · ' + display(c)).join(', ');
    const modelBar = bar.querySelector('.e-models');
    patch(
      modelBar,
      `<span class="e-stack">${choices.map((c) => symbol(c.provider)).join('')}</span><span>${duo ? '2 models' : esc(choices[0]?.model ? display(choices[0]) : names[choices[0]?.provider])}</span>${draw('down', 13)}`,
    );
    modelBar.title = 'Select models · ' + human;
    modelBar.setAttribute('aria-label', modelBar.textContent + ' · ' + modelBar.title);
    const effort = bar.querySelector('.e-effort');
    patch(effort, `<span class="e-dim">Effort</span> <b>${effortLabel()}</b>${waveform()}`);
    effort.title = 'Thinking · ' + effortLabel();
    effort.setAttribute('aria-label', 'Effort ' + effortLabel() + ' · Thinking modes');
    const fast = choices.filter((c) => c.fast);
    patch(bar.querySelector('.e-speed'), draw('speed', 17) + `<span>${fast.length ? 'Fast' : '1×'}</span>`);
    bar
      .querySelector('.e-speed')
      .setAttribute(
        'aria-label',
        fast.length
          ? 'Fast for ' + fast.map((c) => names[c.provider]).join(' and ') + ' · Speed options'
          : '1× · Standard speed options',
      );
    bar.querySelector('.e-speed').classList.toggle('is-fast', !!fast.length);
    let line = '';
    if (choices.length) {
      const [first, second] = choices.map((c) => names[c.provider]);
      if (!duo) line = esc(first) + ' only';
      else line = `<b>${modes[style]}</b> · ${requests()} requests`;
    }
    const roleBtn = $('.e-roles');
    const count = totalHelpers();
    patch(
      roleBtn,
      draw('layer', 15) + (count ? teamNames(count) : roleMode === 'assigned' ? 'My roles' : 'Roles'),
    );
    roleBtn.setAttribute('aria-label', roleBtn.textContent + ' · Team roles and subagents');
    const route = $('#e-route');
    patch(route, line + draw('down', 13));
    route.title = duo
      ? style === 'together'
        ? names[choices[0].provider] + ' starts and combines · ' + names[choices[1].provider] + ' builds on it'
        : style === 'crosscheck'
          ? names[choices[0].provider] + ' drafts · ' + names[choices[1].provider] + ' reviews'
          : 'Both agents answer independently'
      : 'Pick a second agent';
    route.setAttribute('aria-label', route.textContent + ' · ' + route.title);
    cueShortcut();
    const status = data?.locked
      ? 'Chat history needs repair. Preserve easy.json and restore a readable copy. Advanced is still available.'
      : data?.unsaved
        ? 'This answer is only in memory. Copy it before closing L-Bridge.'
        : data?.active && !currentRun()
          ? 'Another chat is running.'
          : state.goals.some((g) => g.team?.status === 'running')
            ? 'A project is running in Advanced.'
            : '';
    const notice = $('#easy-running');
    notice.hidden = !status;
    patch(
      notice,
      esc(status) +
        (data?.active && !currentRun()
          ? ' ' + opButton('active', 'View running chat', 'View chat', 'text-link')
          : ''),
    );
    $('.e-stop').hidden = !currentRun();
    $('#easy-send').hidden = currentRun();
    for (const button of main().querySelectorAll('[data-easy]')) {
      if (['models', 'speed', 'effort', 'together', 'add', 'usage', 'roles'].includes(button.dataset.easy)) {
        button.setAttribute('aria-haspopup', 'dialog');
        button.setAttribute('aria-expanded', String(menu === button.dataset.easy));
      }
    }
    fit();
  }
  function fit() {
    const box = input();
    if (!box) return;
    box.style.height = 'auto';
    box.style.height = box.scrollHeight + 'px';
    const send = $('#easy-send');
    send.disabled =
      !!document.querySelector('#easy-form [data-recording=true]') ||
      !state.version ||
      !data ||
      sendingChat ||
      opening ||
      Boolean(data.locked) ||
      running() ||
      !box.value.trim() ||
      !choices.length;
    send.title = 'Send · ' + requests() + (requests() === 1 ? ' request' : ' requests') + (data?.settings.newline ? ' · ⌘ or Ctrl + Enter' : ' · Enter');
  }
  function updateDraft() {
    if (!input()) return;
    texts.set(key, input().value);
    note('');
    fit();
  }
  // Render a small, deliberately inert subset of Markdown. No model-provided
  // HTML, URLs, images, event handlers or syntax highlighters are evaluated.
  function inline(text) {
    return esc(text).replace(/`([^`\n]+)`|\*\*([^*\n]+)\*\*/g, (_, code, strong) =>
      code ? '<code>' + code + '</code>' : '<strong>' + strong + '</strong>',
    );
  }
  function format(text) {
    return text
      .split(/^```/gm)
      .map((part, index) => {
        if (index % 2) {
          const first = part.indexOf('\n'),
            tag = first >= 0 ? part.slice(0, first).trim() : '';
          const typed = /^[\w.+#-]{0,25}$/.test(tag) && first >= 0;
          return `<div class="e-code"><div>${esc(typed && tag ? tag : 'Code')}${opButton('copy-code', 'Copy code', draw('copy', 15) + ' Copy')}</div><pre tabindex="0"><code>${esc(typed ? part.slice(first + 1) : part)}</code></pre></div>`;
        }
        return part
          .trim()
          .split(/\n{2,}/)
          .filter(Boolean)
          .map(
            (block) =>
              `<p>${inline(block)
                .replace(/^#{1,6}\s+(.+)$/gm, '<strong class="e-subhead">$1</strong>')
                .replace(/^[-*] /gm, '• ')}</p>`,
          )
          .join('');
      })
      .join('');
  }
  const statusLabel = {
    waiting: 'Queued', running: 'Working', done: 'Done', error: 'Failed', skipped: 'Skipped', stopped: 'Stopped', repeated: 'Repeated',
  };
  const cueEntry = () => data?.history
    .filter((entry) => entry.cue_turn && (!floating() || entry.id === key))
    .sort((a, b) => workspaceUI.newestFirst({time:a.cue_time}, {time:b.cue_time}))[0];
  function cueShortcut() {
    const slot = $('#e-cue-result');
    const entry = cueEntry();
    slot.hidden = !entry;
    if (!entry) {
      slot.replaceChildren();
      return;
    }
    const label = entry.cue_status === 'done' ? 'View Cue result'
      : entry.id === data.active ? 'View Cue progress' : 'View Cue attempt';
    patch(slot, opButton('cue-result', label, draw('scope', 14) + esc(label) +
      `<span>${esc(entry.title)}</span>` + draw('arrow', 14)));
  }

  async function jumpToCue() {
    const entry = cueEntry();
    if (!entry || opening || sendingChat) return;
    if (key !== entry.id) await openChat(entry.id);
    if (key !== entry.id) return;
    const index = data.chat?.turns.findIndex((t) => t.id === entry.cue_turn);
    const node = $('#easy-turns')?.children[index];
    if (!node) return;
    const target = node.querySelector('.e-partial') ||
      node.querySelector('.e-track [data-state=running] button, .e-reply[data-state=running]') ||
      node.querySelector('.e-combined .e-reply') ||
      [...node.querySelectorAll('.e-reply')].reverse().find((r) => r.querySelector('.e-answer')) || node;
    const disclosure = target.closest('details');
    if (disclosure) disclosure.open = true;
    if (floating()) {
      follow = false;
      preview();
    }
    if (!target.matches('button')) target.tabIndex = -1;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'start' });
    target.classList.add('e-located');
    setTimeout(() => target.classList.remove('e-located'), 3000);
  }

  function replyLabel(t, r, i) {
    if (t.style === 'together') return ['First contribution', 'Partner contribution', 'Shared answer'][i];
    if (t.style !== 'crosscheck') return '';
    if (i === 0) return 'Draft';
    if (t.replies[0].status === 'done') return 'Reviewed answer';
    return r.status === 'waiting' ? 'Review' : 'Independent answer';
  }
  const num = (v) => v.toLocaleString();
  const progress = (t, i) => t === last() && currentRun() ? data.progress?.[i] : '';
  const elapsed = (r) => {
    if (!r.began) return '';
    if (r.status === 'running') return ` · <time data-start="${esc(r.began)}"></time>`;
    if (!r.ended) return '';
    const seconds = (Date.parse(r.ended) - Date.parse(r.began)) / 1000;
    return Number.isFinite(seconds) ? ' · ' + Math.max(0, seconds).toFixed(1) + 's' : '';
  };
  function reply(t, r, i) {
    const title = names[r.provider],
      role = replyLabel(t, r, i);
    const model = r.reported || display(r);
    const label = role ? `<span class="e-phase">${esc(role)}</span>` : '';
    const props = [
      r.role || t.assigned_roles?.[r.provider] || '',
      model,
      r.effort ? levelName(r.effort) : '',
      r.fast ? 'Fast requested' : '',
    ].filter(Boolean);
    const usage = r.usage_reported
      ? `${num(r.input_tokens)} in · ${num(r.output_tokens)} out`
      : 'Tokens unavailable';
    const done = r.status === 'done' || r.status === 'repeated';
    const live = progress(t, i);
    const phase =
      r.status === 'waiting'
        ? t.subagents?.some((h) => ['running', 'waiting'].includes(h.status))
          ? 'Waiting for subagents…'
          : t.style === 'crosscheck' && i === 1 ? 'Waiting for the draft…' : 'Queued…'
        : r.status === 'running'
          ? t.style === 'together'
            ? ['Starting the first part…', 'Building on the handoff…', 'Combining both contributions…'][i]
            : i === 1 && t.style === 'crosscheck' && t.replies[0].status === 'done'
              ? 'Checking the draft…' : 'Working…'
          : r.error || 'Stopped';
    return `<article class="e-reply" data-provider="${esc(r.provider)}" data-step="${i}" data-state="${esc(r.status)}">
      <div class="e-by">${symbol(r.provider)} <b>${esc(title)}</b>${label}</div>
      <div class="e-meta">${esc(props.join(' · '))}${r.excerpt ? ' · Received excerpts' : ''}</div>
      ${
        done
          ? `<div class="e-answer">${format(r.text)}</div>${r.truncated ? '<small>Answer shortened at the output limit.</small>' : ''}`
          : `<p class="e-pending ${['running', 'waiting'].includes(r.status) ? 'breathing' : 'ended'}">${esc(phase)}${elapsed(r)}</p>`
      }
      ${r.matches_part ? '<small>The final answer matches one contribution. Check both parts for anything missing.</small>' : ''}
      ${live ? `<p class="e-live-work"><strong>Latest message</strong> ${esc(live)}</p>` : ''}
      <div class="e-reply-foot">${done ? opButton('copy-reply', 'Copy answer', draw('copy', 15)) + ' ' + opButton('use-reply', 'Use as project instructions', draw('folder', 15) + ' Project') : r.status === 'error' ? opButton('agents', 'Set up agents', 'Check setup', 'text-link') : ''}
      ${!data.settings.hide_tokens && (done || r.usage_reported) ? `<button type="button" data-easy="usage" aria-label="${esc(title)} tokens · ${esc(usage)}">${esc(usage)}</button>` : ''}</div>
    </article>`;
  }
  function responses(t) {
    const paired = `<div class="e-responses ${t.replies.length === 2 ? 'two' : ''}">${t.replies.map((r, i) => reply(t, r, i)).join('')}</div>`;
    if (t.style !== 'together' || !t.result) return paired;
    const items = steps(t);
    const failed = items.some((r) => ['error', 'skipped', 'stopped', 'repeated'].includes(r.status));
    const track = items.map((r, i) => {
      const previous = items[i-1];
      const handoff = previous && r.began ? 'Received ' + (r.excerpt ? 'excerpts' : 'work') + ' from ' + names[previous.provider] : '';
      const label = ['Start', 'Build', 'Combine'][i];
      const note = r.status === 'done' ? r.text.replace(/\s+/g, ' ').slice(0, 155)
        : r.error || progress(t, i) || handoff || (r.status === 'waiting' && i ? 'Waiting for ' + names[previous.provider]
        : r.status === 'waiting' && t.subagents?.length ? 'Waiting for subagents' : 'Working on your goal');
      return `<li data-state="${esc(r.status)}">
        <button type="button" data-easy="show-step" data-index="${i}" aria-label="${esc(label + ' · ' + names[r.provider] + ' · ' + statusLabel[r.status])}">
          <span class="e-step-top">${symbol(r.provider)}<b>${esc(names[r.provider])}</b>${i < 2 ? draw('arrow', 15) : draw('check', 15)}</span>
          <span class="e-step-status">${i+1} · ${label} · ${esc(statusLabel[r.status])}${elapsed(r)}</span>
          <span class="e-step-work">${esc(note)}</span>
        </button></li>`;
    }).join('');
    const path = items.filter((r) => r.began).map((r) => names[r.provider]);
    const heading = failed ? 'Unfinished work' : path.length > 1 ? 'Handoffs · ' + path.join(' → ') : 'Contributions';
    const parts = `<details class="${failed ? 'e-incomplete' : 'e-contributions'}" ${failed ? 'open' : ''}>
        <summary>${esc(heading)}</summary>${paired}</details>`;
    const result = failed
      ? `<div class="e-partial" role="status">No shared answer. ${esc(items.find((r) => r.status !== 'done')?.error || 'The work stopped.')}
          ${t.result.status === 'error' ? opButton('agents', 'Set up agents', 'Check setup', 'text-link') : ''}
          ${opButton('reuse', 'Edit prompt', 'Edit prompt', 'text-link')}</div>`
      : `<div class="e-responses e-combined">${reply(t, t.result, 2)}</div>`;
    return `<ol class="e-track" aria-label="Shared work">${track}</ol>${parts}${result}`;
  }

  function conversation() {
    const log = $('#easy-log');
    if (!log) return;
    const nearEnd = log.scrollHeight - log.scrollTop - log.clientHeight < 100,
      box = $('#easy-turns');
    const turns = data?.chat?.turns || [];
    if (drawID !== key) {
      box.replaceChildren();
      drawID = key;
      moved = true;
    }
    const preselect = document.activeElement;
    for (let j = 0; j < turns.length; j++) {
      const t = turns[j];
      let node = box.children[j];
      const sig = JSON.stringify([t, data.settings.hide_tokens, t === last() && data.progress]);
      if (node?._sig === sig) continue;
      if (!node) {
        node = document.createElement('div');
        node.className = 'e-turn';
        box.append(node);
      }
      node.dataset.turn = j;
      node._sig = sig;
      const next = node.cloneNode(false);
      next.innerHTML = `<div class="e-user"><div>${esc(t.prompt)}</div></div>
        <div class="e-row-meta">${kinds[t.kind][0]} · ${modes[t.style] || 'Solo'}${t.from_cue ? ' · Cue' : ''} ${opButton('reuse', 'Edit prompt', draw('new', 14) + ' Edit')}</div>
        ${helperResults(t)}
        ${responses(t)}`;
      reconcile(node, next);
    }
    // Reuse the active chat poll. No timer or full rerender for idle chats.
    for (const clock of box.querySelectorAll('time[data-start]')) {
      const seconds = (Date.now() - Date.parse(clock.dataset.start)) / 1000;
      clock.textContent = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) + 's' : '…';
    }
    const tail = turns.at(-1);
    const milestone =
      (tail ? steps(tail) : [])
        .map(
          (r) =>
            names[r.provider] +
            ' ' +
            ({
              done: 'finished',
              error: 'could not reply',
              stopped: 'stopped', repeated: 'repeated the first contribution',
              running: 'is working',
              waiting: 'is waiting', skipped: 'skipped',
            }[r.status] || ''),
        )
        .join('. ') || '';
    if ($('#e-live').textContent !== milestone) $('#e-live').textContent = milestone;
    if (
      !pinned &&
      (floating() ? follow : (nearEnd || moved) && !log.contains(preselect))
    ) {
      const recent = box.lastElementChild;
      // The stacked answers in Cue can be taller than the window. Follow
      // the latest reply, while keeping the start of the turn in the main view.
      if (floating()) log.scrollTop = log.scrollHeight;
      else if (recent) {
        const top = recent.getBoundingClientRect().top - log.getBoundingClientRect().top;
        log.scrollTop = Math.max(0, top + log.scrollTop - 20);
      } else log.scrollTop = 0;
      moved = false;
    }
  }
  function apply(snapshot, reset = false) {
    if (data && data.revision > snapshot.revision && state.easy_revision >= data.revision) return;
    const missing = key && !snapshot.chat;
    data = snapshot;
    if (missing) {
      texts.delete(key);
      key = '';
      reset = true;
      note('This chat was removed in another window.');
    }
    if (reset || !choices.length) restore();
    else normalize();
    if (reset && input()) input().value = texts.get(key) || '';
    preview();
    conversation();
    planSync();
  }
  function planSync() {
    clearTimeout(pollHandle);
    if (main() && running() && !document.hidden) pollHandle = setTimeout(() => sync(false), 750);
  }
  async function sync(reset) {
    if (!main() || !state.version || sendingChat || opening) return;
    const turn = ++serial;
    try {
      const snapshot = await request('sync', { chat_id: key });
      if (turn === serial && main()) {
        appliedRevision = state.easy_revision;
        apply(snapshot, reset);
      }
    } catch (e) {
      if (turn === serial) {
        note(e.message);
        planSync();
      }
    }
  }
  // A quiet version of the website's two intertwined strands. Render only
  // when the empty screen changes size. No idle animation or network.
  let backdropJob = 0;
  function background() {
    clearTimeout(backdropJob);
    backdropJob = setTimeout(() => {
      const canvas = $('#e-bridge');
      if (!canvas?.clientWidth) return;
      const w = canvas.clientWidth,
        h = canvas.clientHeight,
        mult = Math.min(devicePixelRatio || 1, 1.5, Math.sqrt(2600000 / (w * h)));
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      canvas.width = Math.round(w * mult);
      canvas.height = Math.round(h * mult);
      ctx.setTransform(mult, 0, 0, mult, 0, 0);
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 0.65;
      for (const side of [-1, 1]) {
        for (let j = -22; j <= 22; j++) {
          const u = j / 22;
          ctx.globalAlpha = 0.1 + 0.22 * Math.pow(Math.cos(j * 3.6), 6);
          ctx.beginPath();
          for (let i = 0; i <= 208; i++) {
            const d = i / 104 - 1,
              k = d * d * (2.18 - 1.18 * Math.abs(d));
            const arc = -0.39 * k + side * 0.16 * Math.sin(d * 5.3) * (0.22 + 0.78 * Math.abs(d));
            const gap = (0.012 + 0.28 * Math.abs(d)) * Math.cos(d * 5.2 + side * 0.85);
            ctx.lineTo((w * i) / 208, h * (0.862 + arc + gap * u + 0.048 * u * u * Math.abs(d)));
          }
          ctx.stroke();
        }
      }
    }, 75);
  }
  const viewingReport = () => main()?.classList.contains('is-report');
  function setReport(on) {
    if (!main() || !!viewingReport() === on) return;
    if (on) {
      if (floating()) return;
      dictation.cancel();
      closePop();
    }
    main().classList.toggle('is-report', on);
    const host = $('#usage-root');
    host.hidden = !on;
    $('.kind-switch [data-easy=report]').setAttribute('aria-pressed', String(on));
    preview();
    window.scrollTo(0, 0);
    if (on) {
      usageUI.refresh();
      $('#content').focus({ preventScroll: true });
    } else {
      usageUI.leave();
      fit();
    }
  }
  function renderEasy() {
    const first = !main();
    if (first) {
      $('#app').innerHTML = layout();
      background();
      if (!choices.length) choices = defaultChoices();
      const field = input();
      field.value = texts.get(key) || '';
      field.addEventListener('input', updateDraft);
      const log = $('#easy-log');
      log.addEventListener('pointerup', pinAnswer);
      log.addEventListener('keyup', pinAnswer);
      const pauseFollow = () => {
        if (floating() && follow) {
          follow = false;
          preview();
        }
      };
      log.addEventListener('wheel', (e) => {
        if (e.deltaY < 0) pauseFollow();
      }, { passive: true });
      log.addEventListener('keydown', (e) => {
        if (['PageUp', 'ArrowUp', 'Home'].includes(e.key)) pauseFollow();
        // A native Home scroll can keep animating after Follow is enabled.
        if (floating() && e.target === log && e.key === 'Home' && !e.shiftKey) {
          e.preventDefault();
          log.scrollTop = 0;
        }
      });
      cueResize?.disconnect();
      cueResize = new ResizeObserver(() => {
        if (floating() && follow && !pinned) log.scrollTop = log.scrollHeight;
      });
      cueResize.observe(log);
      cueResize.observe($('#easy-turns'));
      log.addEventListener('click', (e) => {
        if (e.target.closest('summary, [data-easy="show-step"]')) pauseFollow();
      });
      let firstY;
      log.addEventListener('touchstart', (e) => { firstY = e.touches[0]?.clientY; }, { passive:true });
      log.addEventListener('touchmove', (e) => {
        if (e.touches[0]?.clientY > firstY + 8) pauseFollow();
      }, { passive:true });
      field.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229 || e.shiftKey || e.altKey) return;
        if (!e.ctrlKey && !e.metaKey && data?.settings.newline) return;
        e.preventDefault();
        if (!$('#easy-send').disabled) field.form.requestSubmit();
      });
      wireForm(field.form);
      const d = pop();
      d.addEventListener('close', () => {
        if (!d.open) {
          main()?.classList.remove('picking');
          menu = '';
          anchor = null;
          preview();
        }
      });
      d.addEventListener('click', (e) => {
        if (e.target !== d) return;
        const b = d.getBoundingClientRect();
        if (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom) d.close();
      });
      preview();
      conversation();
      if (!modal.open) field.focus({ preventScroll: true });
    }
    if (viewingReport()) usageUI.refresh();
    if (state.version && easyFocus && needsFocus) {
      needsFocus = false;
      takeFocus();
      return;
    }
    if (state.version && (!data || first || state.easy_revision !== appliedRevision)) sync(!data);
    else if (!first) preview();
  }
  function leave() {
    if (!main()) return;
    if (viewingReport()) usageUI.leave();
    if (input()) texts.set(key, input().value);
    serial++;
    clearTimeout(pollHandle);
    cueResize?.disconnect();
    pop()?.close();
    menu = '';
    anchor = null;
  }

  const doneBtn = () => opButton('done', 'Done', 'Done', 'e-done');
  function checkModels() {
    return `<div class="e-check"><button type="button" data-easy="catalog" ${checking ? 'disabled' : ''}>${draw('refresh', 15)} ${checking ? 'Checking…' : data.catalog ? 'Refresh models' : 'Check models'}</button>${doneBtn()}</div>`;
  }
  function explainCheck() {
    if (checking) return 'Reading supported options. No prompt is sent.';
    if (!data.catalog)
      return 'Check models to see supported options. The installed tools may contact your providers.';
    return choices
      .filter((c) => cloud(c) && !caps(c))
      .map((c) => names[c.provider] + ' · ' + (issues[c.provider] || 'No reported options for this model.'))
      .join(' ');
  }
  function pickRow(provider, model, caption) {
    const c = { provider, model },
      match = choices.find((m) => m.provider === provider),
      isSelected = match?.model === model,
      info = caps(c);
    return `<button class="e-model-row" type="button" data-pick="${esc(provider)}" data-model="${esc(model)}" aria-pressed="${isSelected}" aria-label="${esc(names[provider] + ' ' + caption + (info?.fast ? ' Fast' : ''))}">
      <span>${esc(caption)}</span> ${info?.fast ? `<small>${draw('speed', 13)} Fast</small>` : ''}${draw(isSelected ? 'check' : 'plus', 16)}</button>`;
  }
  function chosen() {
    return `<div class="e-selected">${choices.map((c) => `<button type="button" data-remove="${esc(c.provider)}" aria-label="Remove ${esc(c.model ? display(c) + ' · ' + names[c.provider] : names[c.provider])}" ${choices.length === 1 ? 'disabled' : ''}>${symbol(c.provider)}<span>${esc(c.model ? display(c) : names[c.provider])}</span>${choices.length > 1 ? draw('close', 13) : ''}</button>`).join('')}<small>${choices.length} / 2</small></div>`;
  }
  function group(provider) {
    const list = data.catalog?.[provider];
    const added = choices.find((c) => c.provider === provider);
    const value = added?.model || currentModels()[provider];
    const ids = list?.length
      ? list.map((m) => m.id).filter((k) => k !== 'default')
      : choicesFor(provider)
          .map((m) => m[0])
          .filter((k) => k !== 'opusplan');
    if (value && !ids.includes(value)) ids.unshift(value);
    const cli = provider === 'claude' ? 'Anthropic' : 'OpenAI';
    const saved = added || { provider, model: value || '' };
    return `<section class="e-group" data-provider-name="${names[provider]} ${cli}">
        <div class="e-group-head">${symbol(provider)}<strong>${names[provider]}</strong> <small>${cli}</small>
        <button type="button" data-alone="${provider}" data-model="${esc(saved.model)}" aria-label="Use only ${names[provider]}">Only</button></div>
        ${!list?.length ? `<small>${esc(issues[provider] || (data.installed[provider] ? 'Suggestions · availability varies' : 'Needs setup to answer here'))}</small>` : ''}
        ${pickRow(provider, '', 'Default') + ids.map((m) => pickRow(provider, m, display({ provider, model: m }))).join('')}
      </section>`;
  }
  function models() {
    return `<div class="e-search">${draw('search', 17)}<input type="search" name="search" autocomplete="off" spellcheck="false" aria-label="Search models" placeholder="Search models"></div>
      ${chosen()}
      <div class="e-pick-tabs" role="group" aria-label="Model source">
        ${Object.entries({ all: 'Both', claude: 'Claude', chatgpt: 'ChatGPT', local: 'Local' })
          .map(
            ([id, title]) =>
              `<button type="button" data-source="${id}" aria-pressed="${listing ? id === 'local' : id === filterProvider}">${title}</button>`,
          )
          .join('')}
      </div>
      <div class="e-model-scroll" tabindex="0" role="region" aria-label="Model list">
        ${listing ? localPicker() : filterProvider === 'all' ? group('claude') + group('chatgpt') : group(filterProvider)}
        <p class="e-help" id="e-empty" hidden>No matching model. Try a shorter name.</p>
      </div>
      <small class="e-hint" role="status">${!listing && !data.catalog ? 'Check installed tools for supported thinking and speed options.' : 'Choose one model per agent. Select a checkmark to remove it.'}</small>
      ${listing ? `<div class="e-check">${opButton('agents', 'Connect agents', 'Set up agents')}${doneBtn()}</div>` : checkModels()}`;
  }
  function localPicker() {
    return `<div class="e-local">
      ${state.offline_review ? `<section class="e-group" data-provider-name="Qwen3 Built in"><div class="e-group-head">${symbol('builtin')}<strong>On this Mac</strong><button data-alone="builtin" data-model="qwen3-0.6b" type="button">Only</button></div>${pickRow('builtin', 'qwen3-0.6b', 'Qwen3 · 0.6B')}</section>` : ''}
      <label for="e-server">Local server</label>
      <div><select id="e-server">${Object.entries(localNames)
        .map(([p, label]) => `<option value="${p}" ${p === server ? 'selected' : ''}>${label}</option>`)
        .join('')}</select>
      ${opButton('load-local', 'Find local models', 'Find models', 'btn small')}</div>
      <small id="e-local-status" role="status">${esc(localNote || 'Use a trusted server on this computer. Check its cloud and logging settings.')}</small>
      <section class="e-group" data-provider-name="${names[server]}">
      ${localIDs.map((id) => pickRow(server, id, id)).join('')}
      </section>
    </div>`;
  }
  function filter() {
    const d = pop();
    const term = d.querySelector('[type=search]')?.value.toLowerCase().trim() || '';
    let shown = 0;
    for (const group of d.querySelectorAll('.e-group')) {
      let count = 0;
      for (const row of group.querySelectorAll('.e-model-row')) {
        row.hidden = !(group.dataset.providerName + ' ' + row.textContent + ' ' + row.dataset.model)
          .toLowerCase()
          .includes(term);
        if (!row.hidden) count++;
      }
      group.hidden = !count;
      shown += count;
    }
    const hint = d.querySelector('#e-empty');
    if (hint) hint.hidden = !!shown || !term;
  }
  function pickModel(provider, model, only = false) {
    const other = choices.find((c) => c.provider === provider);
    if (only) {
      choices = [other && other.model === model ? other : { provider, model }];
    } else if (other) {
      if (other.model === model) {
        if (choices.length === 1) return;
        choices = choices.filter((c) => c !== other);
      } else {
        other.model = model;
        other.fast = false;
        other.effort = '';
      }
    } else {
      if (choices.length >= 2) {
        if (!cloud({ provider })) {
          // Selecting a local model with both cloud slots full starts local-only.
          choices = [{ provider, model }];
        } else {
          pop().querySelector('.e-hint').textContent = 'Two selected. Remove one at the top, or choose Only.';
          return;
        }
      } else choices.push({ provider, model });
    }
    normalize();
    preview();
    redrawPop();
  }
  function thinking() {
    const common = uniform();
    const active = choices.find((c) => c.effort)?.effort || '';
    const individualView = individual || choices.length === 1;
    const optionList = (items, chosen) =>
      ['', ...items]
        .map((k) => `<option value="${k}" ${k === chosen ? 'selected' : ''}>${levelName(k)}</option>`)
        .join('');
    return `<div class="e-pop-inner"><h2>Thinking</h2>
      ${choices.length === 2 ? `<div role="group" aria-label="Thinking controls" class="e-split"><button type="button" data-think="uniform" aria-pressed="${!individual}">Uniform</button><button type="button" data-think="individual" aria-pressed="${individual}">Individual</button></div>` : ''}
      ${
        individualView
          ? choices
              .map(
                (c, i) =>
                  `<label class="e-control">${symbol(c.provider)}<span><b>${esc(names[c.provider])}</b><small>${esc(display(c))}</small></span><select data-level="${i}" aria-label="${esc(names[c.provider])} thinking" ${levels(c).length ? '' : 'disabled'}>${optionList(levels(c), c.effort)}</select></label>`,
              )
              .join('')
          : `<div class="e-scale"><label for="e-range">Shared effort <b id="e-scale-name">${effortLabel()}</b></label>
           <input aria-valuetext="${effortLabel()}" type="range" id="e-range" min="0" max="${common.length || 1}" step="1" value="${common.indexOf(active) + 1}" ${common.length ? '' : 'disabled'}>
           <div class="e-points">${['', ...common].map((v) => `<button type="button" data-preset="${v}" aria-pressed="${active === v}">${friendly[v] || 'Auto'}</button>`).join('')}</div>
         </div>
         <div id="e-pair-levels">${pairLevels()}</div>`
      }
      <p class="e-help">${choices.some(cloud) ? 'Auto uses the model’s default. Higher effort can take longer and use more tokens.' : 'Local models use their own server or built-in defaults.'}</p>
      ${choices.some(cloud) ? `<p class="e-help" role="status">${esc(explainCheck())}</p>` : ''}</div>
      ${choices.some(cloud) ? checkModels() : doneBtn()}`;
  }
  function pairLevels() {
    return choices
      .map(
        (c) =>
          `<div class="e-control">${symbol(c.provider)}<span>${esc(names[c.provider])}</span><b>${levelName(c.effort)}</b></div>`,
      )
      .join('');
  }
  function setEffort(level) {
    for (const c of choices) c.effort = levels(c).includes(level) ? level : '';
    const d = pop();
    if (d?.open) {
      const slider = d.querySelector('#e-range');
      slider.value = uniform().indexOf(level) + 1;
      slider.setAttribute('aria-valuetext', effortLabel());
      d.querySelector('#e-scale-name').textContent = effortLabel();
      for (const el of d.querySelectorAll('[data-preset]'))
        el.setAttribute('aria-pressed', String(el.dataset.preset === level));
      d.querySelector('#e-pair-levels').innerHTML = pairLevels();
    }
    preview();
  }
  function speed() {
    return `<div class="e-pop-inner"><h2>Response speed</h2>
      <p class="e-help">Standard is the default. Fast can cost extra or use more credits. It applies to the next send only.</p>
      ${choices
        .map((c, i) => {
          const supported = caps(c)?.fast;
          const offered = data.catalog?.[c.provider]?.find((m) => m.fast);
          const help = supported
            ? 'Fast · subject to plan access'
            : !cloud(c)
              ? 'Controlled by the local model'
              : offered
                ? 'Choose ' + display({ provider: c.provider, model: offered.id }) + ' for Fast'
                : 'Fast unavailable or unconfirmed';
          return `<label class="e-control">${symbol(c.provider)}<span><b>${esc(names[c.provider])} · ${esc(display(c))}</b><small>${esc(help)}</small></span><input type="checkbox" data-fast="${i}" aria-label="Fast for ${esc(names[c.provider])}" ${supported ? '' : 'disabled'} ${c.fast ? 'checked' : ''}></label>`;
        })
        .join('')}
      ${choices.some(cloud) ? `<p class="e-help" role="status">${esc(explainCheck())}</p>${opButton('choose', 'Select models', 'Select models ' + draw('arrow', 15), 'text-link')}` : ''}</div>
      ${choices.some(cloud) ? checkModels() : doneBtn()}`;
  }
  const teamNames = (n) => n + ' subagent' + (n === 1 ? '' : 's');
  const totalHelpers = () => choices.filter(cloud).reduce((n, c) => n + (counts[c.provider] || 0), 0);
  const requests = () => choices.length + (choices.length === 2 && style === 'together' ? 1 : 0) + totalHelpers();
  const teamSize = () => teamNames(totalHelpers()) + ' · ' + requests() + ' requests';
  function defaultRoles() {
    const list =
      kind === 'work'
        ? ['Content lead', 'Implementation planner']
        : kind === 'code'
          ? ['Core developer', 'Integration developer']
          : ['Explainer', 'Example specialist'];
    choices.forEach((c, i) => {
      if (!roles[c.provider]) roles[c.provider] = list[i];
    });
  }
  function teamOptions() {
    const cloudAgents = choices.filter(cloud);
    return `<div class="e-pop-inner e-role-form">
      <h2>Team roles</h2>
      <div role="group" aria-label="Who sets the roles?" class="e-split">
        <button type="button" data-roles="auto" aria-pressed="${roleMode === 'auto'}">Agents choose</button>
        <button type="button" data-roles="assigned" aria-pressed="${roleMode === 'assigned'}">I’ll assign</button>
      </div>
      ${
        roleMode === 'auto'
          ? `<p class="e-help">Each agent names a role to fit the task. ${choices.length === 2 && style === 'together' ? 'Each builds on the other’s work before the shared answer.' : 'No extra planning requests.'}</p>`
          : choices
              .map(
                (c) => `<label class="e-control">${symbol(c.provider)}<span>${names[c.provider]}</span>
        <input maxlength="120" data-role-for="${c.provider}" value="${esc(roles[c.provider] || '')}" placeholder="Enter a role" autocomplete="off"></label>`,
              )
              .join('')
      }
      ${
        cloudAgents.length
          ? `<div class="e-helper-pick"><h3>Subagents <span>· Next send</span></h3>
        ${cloudAgents
          .map(
            (
              c,
            ) => `<label class="e-control">${symbol(c.provider)}<span>${names[c.provider]}</span><select aria-label="${names[c.provider]} subagents" data-helpers="${c.provider}">
          ${[0, 1, 2].map((n) => `<option value="${n}" ${(counts[c.provider] || 0) === n ? 'selected' : ''}>${['0 · Off', '1 · Assumptions', '2 · Add edge cases'][n]}</option>`).join('')}</select></label>`,
          )
          .join('')}
        <p class="e-help">Each helper is one extra standard-speed request. It sees this prompt only and sends notes to its own agent. It has no tools or files.</p>
      </div>`
          : ''
      }
      <p class="e-help">Roles guide the answer. They don’t change access.</p></div>
      <div class="e-check"><strong id="team-total" role="status">${esc(teamSize())}</strong>${doneBtn()}</div>`;
  }
  function helperResults(t) {
    const all = t.subagents || [];
    if (!all.length) return '';
    const providers = ['claude', 'chatgpt'].map((p) => [p, all.filter((h) => h.provider === p)]);
    const count = all.filter((h) => h.started).length;
    const summary = providers
      .filter(([, a]) => a.length)
      .map(([p, a]) => names[p] + ' ' + a.filter((h) => h.started).length)
      .join(' · ');
    return `<details class="e-helper-results"><summary>${count} of ${teamNames(all.length)} started · ${summary}</summary>
      ${all
        .map(
          (h) => `<div class="e-helper-line">
        <b>${esc(names[h.provider])} · ${esc(h.task)}</b> <span>${esc(h.status)}${h.usage_reported && !data.settings.hide_tokens ? ' · ' + num(h.input_tokens + h.output_tokens) + ' tokens' : ''}</span>
        <p>${esc(h.text || h.error || (h.status === 'waiting' ? 'Queued' : h.status === 'running' ? 'Checking the prompt…' : h.started ? 'Stopped' : 'Skipped'))}${h.truncated ? ' (excerpt)' : ''}</p></div>`,
        )
        .join('')}
     </details>`;
  }

  function teamwork() {
    const [a, b] = choices.map((c) => names[c.provider]);
    const item = (mode, name, info, ic) =>
      `<button type="button" class="e-select" data-style="${mode}" aria-pressed="${style === mode}">${draw(ic, 20)}<span><b>${name}</b><small>${esc(info)}</small></span>${style === mode ? draw('check') : ''}</button>`;
    return `<div class="e-pop-inner"><h2>How should they answer?</h2>
      ${item('together', 'Work together', a + ' starts one part. ' + b + ' builds the next. ' + a + ' combines both into one answer. 3 requests.', 'pair')}
      ${item('crosscheck', 'Cross-check', a + ' writes a full draft. ' + b + ' checks it and returns a corrected answer. 2 requests.', 'check')}
      ${item('compare', 'Compare answers', 'Both answer independently. Neither sees the other reply. 2 requests.', 'layer')}
      ${style !== 'compare' ? opButton('swap', 'Swap order', draw('swap') + ' Swap order', 'btn small') : ''}
      <p class="e-help">Each agent gets up to eight recent exchanges of its own. Each request uses model capacity and may incur charges. Optional subagents add requests.</p></div>
      <div class="e-check">${opButton('choose', 'Select models', 'Select models ' + draw('arrow', 15))}${doneBtn()}</div>`;
  }

  function usage() {
    const helpers = data.chat?.turns.flatMap((t) => t.subagents || []).filter((h) => h.started) || [];
    const visible = new Set(['claude', 'chatgpt', ...choices.map((c) => c.provider)]);
    for (const t of data.chat?.turns || []) for (const r of t.replies) visible.add(r.provider);
    function item(provider) {
      const chat =
        data.chat?.turns
          .flatMap((t) => [...steps(t).filter(counted), ...(t.subagents || []).filter((h) => h.started)])
          .filter((r) => r.provider === provider) || [];
      const rows = chat.filter((r) => r.usage_reported),
        sum = (k) => rows.reduce((total, r) => total + r[k], 0);
      const incoming = sum('input_tokens'),
        outgoing = sum('output_tokens'),
        partial = rows.length < chat.length;
      const cli = state.provider_modes?.[provider] === 'CLI sign-in';
      const windows = cli ? state.account_usage?.[provider]?.windows || [] : [];
      return `<section class="e-usage"><div class="e-by">${symbol(provider)}<b>${esc(names[provider])}</b>
        <strong>${rows.length ? num(incoming + outgoing) + ' tokens' : '—'}</strong></div>
        <p>${rows.length ? num(incoming) + ' input · ' + num(outgoing) + ' output' + (partial ? ' · partial' : '') : chat.length ? 'No token count reported.' : 'No tokens reported in this chat yet.'}</p>
        ${windows.length ? windows.map((w) => windowLine(provider, w)).join('') : cloud({ provider }) ? `<p>${!cli ? 'API billing is separate from subscription limits.' : 'Plan usage unavailable.'}</p>` : ''}
        ${
          cloud({ provider })
            ? `<div class="e-usage-actions"><a href="${usageUrl[provider]}" target="_blank" rel="noopener">Plan details ↗</a>
        ${cli ? (provider === 'claude' ? opButton('meter', 'Claude plan meter', state.claude_meter ? 'Manage meter' : 'Connect meter', 'text-link') : opButton('refresh-usage', 'Refresh Codex usage', checkingUsage ? 'Cancel check' : 'Refresh usage', 'text-link')) : ''}</div>`
            : ''
        }
      </section>`;
    }
    return `<div class="e-pop-inner"><h2>Usage <span>· This chat</span></h2><p class="e-help">${averageInfo()}</p>
        <p class="e-help">${teamNames(helpers.length)} started · Claude ${helpers.filter((h) => h.provider === 'claude').length} · ChatGPT ${helpers.filter((h) => h.provider === 'chatgpt').length}. Counts include L-Bridge helpers only. Their tokens are included below.</p>
        ${[...visible].map(item).join('')}
        <small role="status">${esc(usageFeedback || 'Plan limits come from the providers. Refresh checks your signed-in account without sending a prompt.')}</small>
        </div><div class="e-check">${floating() ? '' : opButton('report', 'Usage graphs', 'Usage graphs ' + draw('arrow', 14))}${opButton('all-usage', 'Models and limits', 'Models and limits')}${doneBtn()}</div>`;
  }
  function add() {
    return `<div class="e-pop-inner"><h2>Add to your prompt</h2>
      ${opButton('file', 'Open text', draw('file', 19) + '<span><b>Open text</b><small>One UTF-8 file up to 32,000 bytes. Review its contents before sending.</small></span>', 'e-select')}
      ${opButton('project', 'Create a project', draw('folder', 19) + '<span><b>Use a project</b><small>Review your draft, folder and agent access in Advanced.</small></span>', 'e-select')}</div>`;
  }
  function position() {
    const d = pop();
    if (!d?.open || !anchor?.isConnected) return;
    const dock =
      !last() && ['models', 'effort', 'speed', 'add'].includes(menu) && innerHeight >= 705 && innerWidth > 600;
    main().classList.toggle('picking', dock);
    const rect = anchor.getBoundingClientRect(),
      gap = 10;
    const height = innerHeight - 24,
      width = innerWidth - 24;
    const below = height - rect.bottom + 12 - gap,
      above = rect.top - 12 - gap;
    let available = Math.max(above, below);
    const center =
      menu === 'roles' || available < 265 || innerWidth < 510 || (d.dataset.menu === 'models' && available < 370);
    d.dataset.placement = center ? 'center' : 'anchor';
    d.style.maxHeight = (center ? height : available) + 'px';
    const w = d.offsetWidth,
      h = d.offsetHeight;
    const align = ['speed', 'usage'].includes(menu)
      ? rect.right - w
      : menu === 'together'
        ? rect.left + (rect.width - w) / 2
        : rect.left;
    d.style.left =
      (center ? Math.max(12, (innerWidth - w) / 2) : Math.max(12, Math.min(width + 12 - w, align))) + 'px';
    d.style.top =
      (center ? (innerHeight - h) / 2 : below >= h - 1 ? rect.bottom + gap : rect.top - h - gap) + 'px';
  }
  const templates = { models, effort: thinking, speed, together: teamwork, roles: teamOptions, usage, add };
  function redrawPop(focus = true) {
    const d = pop();
    if (!menu || !d) return;
    const prev = document.activeElement,
      oldSearch = d.querySelector('[type=search]')?.value;
    const scroll = d.querySelector('.e-model-scroll')?.scrollTop || 0;
    const prior = d.open && d.contains(prev) ? [...d.querySelectorAll('button,input,select')].indexOf(prev) : -1;
    d.dataset.menu = menu;
    d.setAttribute(
      'aria-label',
      {
        models: 'Select models',
        effort: 'Thinking',
        together: 'Collaboration',
        roles: 'Roles and subagents',
        speed: 'Response speed',
        usage: 'Usage',
        add: 'Add text or a project',
      }[menu],
    );
    d.innerHTML = templates[menu]();
    const search = d.querySelector('[type=search]');
    if (search && oldSearch) {
      search.value = oldSearch;
      filter();
    }
    if (!d.open) d.showModal();
    position();
    if (d.querySelector('.e-model-scroll')) d.querySelector('.e-model-scroll').scrollTop = scroll;
    if (focus) {
      const candidate = prev?.dataset?.pick
        ? [...d.querySelectorAll('[data-pick]')].find(
            (b) => b.dataset.pick === prev.dataset.pick && b.dataset.model === prev.dataset.model,
          )
        : null;
      const target =
        candidate ||
        (prev?.dataset?.think ? d.querySelector('[data-think][aria-pressed="true"]') : null) ||
        (prior >= 0 && d.querySelectorAll('button,input,select')[prior]) ||
        search ||
        d.querySelector('button:not([disabled]),input:not([disabled]),select:not([disabled])');
      target?.focus({ preventScroll: true });
    }
  }
  function openMenu(mode, b) {
    if (!data) return;
    if (mode === 'together' && choices.length < 2) mode = 'models';
    anchor = mode === 'models' ? $('.e-models') : b;
    menu = mode;
    if (mode === 'models') {
      filterProvider = 'all';
      listing = choices.every((c) => !cloud(c));
    }
    redrawPop();
    preview();
  }
  function closePop() {
    pop()?.close();
    main()?.classList.remove('picking');
    menu = '';
    anchor = null;
  }
  async function checkCatalog() {
    if (checking) return;
    checking = true;
    redrawPop();
    try {
      const out = await request('catalog', { confirm: true });
      issues = out.issues;
      data.catalog = out.catalog;
      normalize();
      preview();
    } catch (e) {
      issues = { claude: e.message, chatgpt: e.message };
      note(e.message);
    } finally {
      checking = false;
      if (['models', 'speed', 'effort'].includes(menu)) redrawPop();
    }
  }
  async function findLocal(b) {
    const desired = server;
    b.disabled = true;
    const el = $('#e-local-status');
    el.textContent = 'Looking for local models…';
    try {
      const result = await api('local-model', { provider: desired, op: 'models' });
      if (server !== desired || !b.isConnected) return;
      localIDs = result.models;
      localNote = localIDs.length
        ? 'Choose a loaded model. With two cloud agents selected, this switches to local only.'
        : 'No loaded chat models found. Start a model on this server first.';
    } catch (e) {
      if (server !== desired || !b.isConnected) return;
      localIDs = [];
      localNote = e.message;
    }
    redrawPop();
  }
  async function refreshUsage() {
    if (checkingUsage) {
      checkingUsage.abort();
      return;
    }
    checkingUsage = new AbortController();
    usageFeedback = 'Checking usage…';
    redrawPop();
    try {
      const out = await api('runner/usage', { confirm: true }, checkingUsage.signal);
      usageFeedback = out.windows?.length ? 'Usage updated.' : 'No current plan limit reported.';
      await refresh();
    } catch (e) {
      usageFeedback = checkingUsage.signal.aborted ? 'Check cancelled.' : e.message;
    } finally {
      checkingUsage = null;
      if (menu === 'usage') redrawPop();
    }
  }

  function settings() {
    if (!data) return;
    const p = data.settings;
    showModal(`<div class="e-settings">${heading('Easy settings')}
      ${appearance.panel()}
      <form id="e-preferences" class="e-prefs">
        <h3>New chats</h3>
        <label class="e-control"><span>Start in</span><select name="default_kind">${Object.entries(kinds)
          .map(([k, v]) => `<option value="${k}" ${p.default_kind === k ? 'selected' : ''}>${v[0]}</option>`)
          .join('')}</select></label>
        <label class="e-control"><span>Compare by default<small>Ask both agents separately in new chats.</small></span><input name="compare" type="checkbox" ${p.compare ? 'checked' : ''}></label>
        <label class="e-control"><span>Enter adds a new line<small>Send with ⌘ Enter or Ctrl Enter.</small></span><input name="newline" type="checkbox" ${p.newline ? 'checked' : ''}></label>
        <label class="e-control"><span>Show tokens under answers<small>Reported counts also appear in Usage.</small></span><input name="tokens" type="checkbox" ${!p.hide_tokens ? 'checked' : ''}></label>
        <small role="status" id="e-saved">Saved in this profile</small>
      </form>
      <div class="e-prefs"><h3>Agents and data</h3>
        ${opButton('agents', 'Connect agents', 'Connect agents ' + draw('arrow', 15), 'e-tool')}
        ${opButton('history', 'Manage chats and projects', 'Chats and projects ' + draw('arrow', 15), 'e-tool')}
        ${opButton('how', 'How Easy works', 'How Easy works ' + draw('arrow', 15), 'e-tool')}
        <button type="button" class="e-tool" data-page="settings">Advanced settings and updates ${draw('arrow', 15)}</button>
      </div>
      <div class="e-about"><span>L-Bridge ${esc(state.version)}</span>${links()}${opButton('notices', 'Licenses · Third-party notices', 'Licenses')}</div>
    </div>`);
    const f = $('#e-preferences');
    f.addEventListener('change', async () => {
      const changes = {
        default_kind: f.elements.default_kind.value,
        compare: f.elements.compare.checked,
        newline: f.elements.newline.checked,
        hide_tokens: !f.elements.tokens.checked,
      };
      const status = f.querySelector('#e-saved');
      status.textContent = 'Saving…';
      for (const el of f.elements) el.disabled = true;
      try {
        const next = await request('settings', { ...changes, chat_id: key });
        const blank = !last() && !input()?.value;
        if (blank) {
          kind = next.settings.default_kind;
          style = next.settings.compare ? 'compare' : 'together';
        }
        apply(next);
        status.textContent = 'Saved in this profile';
      } catch (err) {
        f.reset();
        status.textContent = err.message;
      } finally {
        for (const el of f.elements) el.disabled = false;
      }
    });
    modal.querySelector('.modal-close')?.focus();
  }
  function preferencesLinks(g) {
    return `<section class="settings-block e-adv-controls"><h2>Mode and privacy</h2>
      <p>Easy is text only. Advanced projects can read or save files according to the access you choose. L-Bridge remembers the mode you choose.</p>
      <div class="actions"><button type="button" class="btn" data-interface="easy">Open Easy</button>${links()}${opButton('notices', 'Licenses · Third-party notices', 'Licenses', 'text-link')}</div>
      ${
        g
          ? `<div class="e-delete-project"><div><b>${esc(g.title)}</b><small>Remove this project from L-Bridge. Files stay on disk.</small></div>
        <button type="button" class="btn" data-delete-project="${esc(g.id)}">Delete project</button></div>`
          : ''
      }</section>`;
  }
  async function information(which) {
    const title = { terms: 'Terms of use', privacy: 'Privacy', notices: 'Third-party notices' }[which];
    const fromSettings = !!modal.querySelector('.e-settings');
    const content = await request('info', { page: which });
    showModal(`<div class="e-document">${heading(title)}
       <div class="e-doc-text" tabindex="0">${
         which === 'notices'
           ? esc(content.text)
           : content.text
               .replace(/^# .+\n/, '')
               .split(/\n+/)
               .filter(Boolean)
               .map((line) =>
                 line.startsWith('## ')
                   ? '<h3>' + esc(line.slice(3)) + '</h3>'
                   : `<p>${inline(line).replace(/^- /, '• ')}</p>`,
               )
               .join('')
       }</div>
       ${fromSettings ? opButton('settings', 'Back to settings', 'Back to settings', 'text-link') : ''}
      </div>`);
    modal.scrollTop = 0;
    modal.querySelector('.modal-close').focus({ preventScroll: true });
  }
  function help() {
    showModal(`<div class="e-document">${heading('How Easy works')}
      <div class="e-doc-text">
      <h3>1. Choose the task</h3><p>Chat answers a question. Work builds a draft or plan from your notes. Code helps with code and debugging. Add one text file with + or drop it on the prompt. Check for secrets before sending.</p>
      <h3>2. Pick one or two agents</h3><p>Easy is text only, including Work and Code. Use Only for a single reply. Work together passes the work to a partner and back for one shared answer. Cross-check sends a draft for review. Compare keeps the replies separate. Each agent receives your prompt and up to eight recent exchanges of its own. Longer material can be shortened to fit.</p>
      <p>Roles lets each agent pick its specialty or follow your assignment. Add up to two text-only subagents per cloud agent for the next send. They check assumptions and edge cases and consume additional tokens. You’ll see a request count to confirm.</p>
      <h3>3. Set effort and speed</h3><p>Choose Check models for supported options. Uniform pairs matching levels. Individual lets you set each agent separately. Auto leaves that choice to the model. Fast may cost more and lasts one send.</p>
      <h3>4. Send or start a project</h3><p>Easy answers in text. It can’t edit files. Use a project to review an editable brief, choose a folder and set access before starting agents in Advanced. Desktop connections use their own chats.</p>
      <h3>5. Check usage</h3><p>Open Usage for tokens, share by agent and activity. Select any bar with the arrow keys or search a title to reopen it. The meters show current provider limits when available.</p>
      <p>Chats are saved in this profile. Use Chats and projects to delete them. Closing the window leaves the service running.</p></div>
      ${opButton('agents', 'Connect agents', 'Connect agents', 'btn dark')}</div>`);
  }
  function agents() {
    const cards = providers.map((p) => {
      const a = p.agent,
        info = checks.find((c) => c.agent === a),
        installed = info ? info.installed : data?.installed[a];
      const status = workspaceUI.runnerState(a, installed);
      const guide =
        a === 'claude' ? 'https://code.claude.com/docs/en/setup' : 'https://developers.openai.com/codex/cli';
      return `<div class="e-agent-row">
        <div class="e-by">${symbol(a)}<b>${providerTitle[a]}</b><small>${esc(status)}</small></div>
        <p>${esc(p.cli)} ${a === 'chatgpt' ? 'runs ChatGPT requests.' : 'runs Claude requests.'}</p>
        <div class="actions">
        ${installed && ['darwin', 'windows'].includes(state.platform) ? `<button class="btn small" data-setup-agent="${a}" data-setup-action="login">Sign in to ${esc(providerTitle[a])}</button>` : ''}
        ${!installed && state.platform === 'windows' ? `<button class="btn small" data-setup-agent="${a}" data-setup-action="install">Install ${esc(p.cli)}</button>` : ''}
        <a href="${guide}" target="_blank" rel="noopener">${esc(p.cli)} setup ↗</a>
        </div></div>`;
    });
    showModal(`<div class="e-connections">${heading('Connect agents')}
       <p>Install the runner for each cloud agent you want, sign in through its own app, then check sign-in below. A desktop chat app alone is insufficient. Local models can run without a cloud account.</p>
       ${cards.join('')}
       <div class="actions">${opButton('check-agents', 'Check sign-in', 'Check sign-in', 'btn dark')}
       ${opButton('local', 'Choose a local model', 'Local models', 'btn')}</div>
       <p role="status" id="e-check-status"></p>
       <div class="e-prefs">
         <button type="button" class="e-tool" data-page="runners">Agent paths and API keys ${draw('arrow', 14)}</button>
         <button type="button" class="e-tool" data-page="connections">Connect desktop apps to projects ${draw('arrow', 14)}</button>
       </div></div>`);
  }
  async function checkAgents(b) {
    requireSavedConnections();
    b.disabled = true;
    const status = $('#e-check-status');
    status.textContent = 'Checking installed agents…';
    try {
      checks = (await api('runner/check', {})).checks;
      if (b.isConnected) {
        for (const c of checks) data.installed[c.agent] = c.installed;
        agents();
        $('#e-check-status').textContent = 'Status updated. Your prompt is still here.';
        $('[data-easy="check-agents"]').focus();
      }
    } finally {
      b.disabled = false;
    }
  }
  function history() {
    if (!data || pop()?.open) return;
    const item = (entry, project = false) => {
      const label = entry.title;
      return `<div class="e-history-item" data-title="${esc(label)}">
        <button type="button" ${project ? 'data-goal' : 'data-chat'}="${esc(entry.id)}">${draw(project ? 'folder' : entry.kind, 18)}<span>${esc(label)}</span>
        ${entry.id === data.active ? '<small>Running</small>' : entry.cue_turn ? '<small>Cue</small>' : ''}</button>
        <button type="button" ${project ? 'data-delete-project' : 'data-delete-chat'}="${esc(entry.id)}" aria-label="Delete ${project ? 'project' : 'chat'} ${esc(label)}" title="Delete ${project ? 'project' : 'chat'}">${draw('delete', 17)}</button></div>`;
    };
    showModal(`<div class="e-history">${heading('Chats and projects')}
      <div class="e-search">${draw('search')}<input type="search" aria-label="Search chats and projects" placeholder="Search by title" autocomplete="off"></div>
      <div class="e-history-label"><h3>Chats</h3>${opButton('new', 'New chat', draw('plus', 15) + ' New chat', 'text-link')}</div>
      ${data.history.map((c) => item(c)).join('') || '<p>Send a prompt to start your first chat.</p>'}
      <div class="e-history-label"><h3>Projects</h3>${opButton('blank-project', 'New project', draw('plus', 15) + ' New project', 'text-link')}</div>
      ${
        [...state.goals]
          .reverse()
          .map((g) => item(g, true))
          .join('') || '<p>Projects open in Advanced, with a folder and agent permissions.</p>'
      }
      <p role="status" hidden>No matching chats or projects.</p></div>`);
    modal.querySelector('[type=search]').oninput = (e) => {
      const term = e.target.value.toLowerCase().trim();
      let count = 0;
      for (const el of modal.querySelectorAll('[data-title]')) {
        el.hidden = !el.dataset.title.toLowerCase().includes(term);
        if (!el.hidden) count++;
      }
      modal.querySelector('[role=status]').hidden = !!count || !term;
    };
  }
  function confirmRemoval(id, project) {
    const item = (project ? state.goals : data.history).find((x) => x.id === id);
    if (!item) return toast('This item has already been removed.');
    const back = Boolean(modal.querySelector('.e-history'));
    const label = project ? 'project' : 'chat';
    showModal(`<div class="e-confirm">${heading('Delete ' + label + '?')}
      <p><b>${esc(item.title)}</b></p>
      <p>${project ? 'The goal, transcript, tasks and run history will be removed from L-Bridge. Your folder and files stay on disk. Recovery backups and exports may retain copies.' : 'The conversation will be removed from this profile. Providers and backups may retain copies.'}</p>
      <p>This can’t be undone in L-Bridge.</p>
      <div class="modal-actions"><button type="button" class="btn" id="e-cancel">Cancel</button>
        <button type="button" class="btn dark" id="e-delete">Delete ${label}</button></div></div>`);
    $('#e-cancel').focus();
    $('#e-cancel').onclick = () => (back ? history() : modal.close());
    $('#e-delete').onclick = async (e) => {
      const target = e.currentTarget;
      target.disabled = true;
      // A pending save can outlive its confirmation dialog. Leave any newer
      // dialog alone and respect Escape while the local write is pending.
      const ownsDialog = () => modal.open && target.isConnected;
      let reopen = false;
      try {
        if (project) {
          await api('delete-project', {
            goal_id: id,
            created: item.created,
            cursor: item.messages.length,
            confirm: true,
          });
          delete drafts[id];
          saveDrafts();
          if (selected === id) {
            selected = '';
            localStorage.removeItem('lbridge-selected');
          }
          reopen = ownsDialog();
          if (reopen) modal.close();
          await refresh(true);
        } else {
          const snap = await request('delete', { chat_id: id, last: item.last, confirm: true });
          texts.delete(id);
          reopen = ownsDialog();
          if (reopen) modal.close();
          if (key === id) {
            key = '';
            apply(snap, true);
          } else await sync(false);
          // Normal polling pauses while History is open. Drop a deleted
          // title from the visible report immediately, including its counts.
          if (viewingReport()) usageUI.refresh();
        }
        if (back && reopen && page === 'easy' && !modal.open) history();
        toast(project ? 'Project deleted. Files kept on disk.' : 'Chat deleted.');
      } catch (err) {
        toast(err.message);
        target.disabled = false;
      }
    };
  }

  // Use the shortest shared plan window when possible. A real 0% is a
  // measurement. An unknown, expired, API-key or status-only window is not.
  function percentages() {
    const order = ['5 hours', '7 days', '1 hour', '3 hours', '24 hours', '30 days'];
    const priority = (w) => (order.includes(w.name) ? order.indexOf(w.name) : 99);
    const current = ['claude', 'chatgpt'].map((p) =>
      state.provider_modes?.[p] === 'CLI sign-in'
        ? (state.account_usage?.[p]?.windows || [])
            .filter(
              (w) =>
                activeWindow(w) &&
                Number.isFinite(w.used) &&
                w.used >= 0 &&
                w.used <= 100 &&
                w.name !== 'Extra usage',
            )
            .sort((a, b) => priority(a) - priority(b))
        : [],
    );
    const common = current[0].find((a) => current[1].some((b) => a.name === b.name));
    const a = common || current[0][0],
      b = (common && current[1].find((w) => w.name === a.name)) || current[1][0];
    const avg = a && b ? Math.round((a.used + b.used) / 2) : null;
    return { a, b, avg };
  }
  function usageBadge() {
    const { a, b, avg } = percentages();
    const percent = (w) => (w ? Math.round(w.used) + '%' : '—');
    const reading = (id, w) =>
      `<span class="e-meter">${symbol(id)}<span class="e-meter-name">${names[id]} </span><b>${percent(w)}</b></span>`;
    const describe = (id, w) => names[id] + ' ' + (w ? percent(w) + ' used · ' + w.name : 'unavailable');
    const title =
      describe('claude', a) +
      ', ' +
      describe('chatgpt', b) +
      ', average ' +
      (avg === null ? 'unavailable' : avg + '%') +
      '. View usage and tokens';
    return `<button type="button" data-easy="usage" title="${esc(title)}" class="e-usage-badge">${reading('claude', a)}${reading('chatgpt', b)}<span class="e-average">Avg <b>${avg === null ? '—' : avg + '%'}</b></span><span class="e-sr">View usage and tokens. ${esc(title)}</span></button>`;
  }
  function averageInfo() {
    const { a, b, avg } = percentages();
    return avg === null
      ? 'Average needs a current percentage for each plan. Missing readings count as unavailable.'
      : `Average used · ${avg}% from ${a.used}% and ${b.used}% (${esc(a.name === b.name ? a.name : a.name + ' and ' + b.name)}). Each plan counts equally.`;
  }
  function useMode(target) {
    if (modal.open) modal.close();
    if (sendingChat || opening) return;
    const simple = target === 'easy';
    if (simple && viewingReport()) setReport(false);
    page = simple ? 'easy' : 'bridge';
    lastRequestError = '';
    $('#toast').classList.remove('show');
    document.documentElement.dataset.mode = target;
    appearance.update({ mode: target }).then(() => {
      if (appearance.failed) toast('Could not remember this mode. Check the profile permissions.');
    });
    render();
    if (simple) input()?.focus();
    else $('#content')?.focus();
    window.scrollTo(0, 0);
  }
  function project(text) {
    closePop();
    const hold = pendingGoal;
    pendingGoal = null;
    newGoal();
    pendingGoal = hold;
    const f = modal.querySelector('#new-form');
    if (!f) return;
    if (text) {
      if (size(text) > 32000) {
        toast('This answer is too large for one goal. Copy the section you want into Instructions.');
      } else {
        f.elements.prompt.value = text;
        const title = Array.from(text.split('\n')[0].trim()).slice(0, 60);
        while (size(title.join('')) > 120) title.pop();
        f.elements.title.value = title.join('');
      }
    }
    f.elements.mode.value = 'read';
    workspaceUI.wireAccess(f);
    if (roleMode === 'assigned' && choices.length === 2 && choices.every(cloud)) {
      f.elements.role_mode.value = 'assigned';
      f.elements.role_mode.onchange();
      for (const c of choices) f.elements['role_' + c.provider].value = roles[c.provider] || '';
    }
    f.elements.title.focus();
    f.elements.title.select();
  }
  async function openChat(id, blank = false) {
    if (sendingChat || opening) return;
    dictation.cancel();
    setReport(false);
    closePop();
    modal.close();
    texts.set(key, input()?.value || '');
    let snapshot;
    const turn = ++serial;
    opening = true;
    try {
      snapshot = await request('sync', { chat_id: id });
    } catch (e) {
      note(e.message);
      return;
    } finally {
      opening = false;
    }
    if (!main() || turn !== serial) return;
    if (id && !snapshot.chat) {
      note('This chat was removed.');
      return;
    }
    if (blank && !key && input().value.trim()) {
      showModal(`<div class="e-confirm">${heading('Discard this draft?')}<p>This message hasn’t been sent.</p><div class="modal-actions">
        <button class="btn" type="button" data-action="close">Keep editing</button>
        <button class="btn dark" id="discard-draft" type="button">Discard draft</button></div></div>`);
      $('#discard-draft').onclick = () => {
        input().value = '';
        updateDraft();
        openChat('');
      };
      return;
    }
    key = id;
    pinned = null;
    moved = true;
    apply(snapshot, true);
    note('');
    input().focus();
  }
  async function openFocus(b) {
    if (!data || opening || sendingChat) return;
    if (document.querySelector('#easy-form [data-recording=true]')) {
      note('Finish dictation or cancel it before opening Cue.');
      return;
    }
    b.disabled = true;
    let seed;
    try {
      seed = await request('focus', {
        native: isDesktopWindow,
        kind,
        style,
        chat_id: key,
        choices,
        individual,
        role_mode: roleMode,
        roles:
          roleMode === 'assigned' ? Object.fromEntries(choices.map((c) => [c.provider, roles[c.provider]])) : {},
        draft: input().value,
      });
      if (isDesktopWindow) {
        note('Cue opened. Your unsent draft is copied there for review.');
        return;
      }
      const view = window.open(
        '/#spc=' + seed.id,
        'LBridgeCue' + seed.id,
        'popup,width=468,height=728,resizable=yes',
      );
      if (view) {
        view.focus();
        return;
      }
      await request('take-focus', { id: seed.id });
    } catch (error) {
      if (!error.message.includes('floating window')) throw error;
    } finally {
      b.disabled = false;
    }
    inlineFocus = true;
    follow = true;
    main().classList.add('is-focus');
    preview();
    conversation();
    input().focus();
  }
  async function takeFocus() {
    document.title = 'Cue · Speak to Change';
    try {
      const seed = await request('take-focus', { id: easyFocus });
      key = seed.chat_id;
      kind = seed.kind;
      style = seed.style;
      individual = seed.individual;
      roleMode = seed.role_mode || 'auto';
      roles = seed.roles || {};
      counts = {};
      choices = seed.choices;
      input().value = seed.draft;
      updateDraft();
      const snapshot = await request('sync', { chat_id: key });
      if (key && !snapshot.chat) throw Error('This chat was deleted. Close Cue and choose a different chat.');
      apply(snapshot);
      input().focus();
    } catch (error) {
      $('#app').innerHTML =
        `<main class="spc-unavailable" id="content"><h1>Cue</h1><p>${esc(error.message)}</p></main>`;
    }
  }
  function pinAnswer() {
    if (!floating() || !main() || pop()?.open || modal.open) return;
    const selection = getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount) return;
    const range = selection.getRangeAt(0);
    const start = range.startContainer;
    const answer = (start.nodeType === 1 ? start : start.parentElement)?.closest('.e-answer');
    if (!answer || !answer.contains(range.endContainer)) return;
    const value = selection.toString().trim();
    if (!value) return;
    if (size(value) > 8000) {
      note('Choose a shorter passage of up to 8,000 bytes.');
      return;
    }
    const provider = answer.closest('.e-reply').dataset.provider;
    pinned = { provider, text: value };
    follow = false;
    note('');
    preview();
  }
  function beginSend() {
    if (
      !input() ||
      sendingChat ||
      opening ||
      running() ||
      !data ||
      document.querySelector('#easy-form [data-recording=true]')
    )
      return;
    let prompt = input().value.trim();
    if (!prompt) return;
    if (pinned)
      prompt +=
        '\n\nApply the change to this selected passage from ' +
        names[pinned.provider] +
        '. Leave other parts intact.\n' +
        JSON.stringify(pinned.text);
    if (size(prompt) > 32000) {
      note('Shorten the prompt to 32,000 bytes.');
      return;
    }
    const missing = choices.filter((c) => cloud(c) && !data.installed[c.provider]);
    if (missing.length) {
      const next = choices.filter((c) => !missing.includes(c));
      showModal(`<div class="e-confirm">${heading('Connect an agent')}
        <p>${esc(missing.map((c) => names[c.provider]).join(' and '))} ${missing.length > 1 ? 'need' : 'needs'} setup before answering here. Your draft is safe.</p>
        <div class="modal-actions">${opButton('agents', 'Set up agents', 'Set up agents', 'btn')}
        ${next.length ? opButton('keep-only', 'Use only ' + names[next[0].provider], 'Use ' + esc(names[next[0].provider]) + ' only', 'btn dark') : opButton('local', 'Choose a local model', 'Choose local', 'btn dark')}</div></div>`);
      return;
    }
    const ask = {
      chat_id: key,
      last: last()?.id || '',
      prompt,
      kind,
      style: choices.length === 1 ? 'solo' : style,
      from_cue: floating(),
      individual,
      choices: choices.map((c) => ({ ...c })),
    };
    if (choices.length === 2 || roleMode === 'assigned') ask.role_mode = roleMode;
    for (const c of choices) {
      if (counts[c.provider]) ask['helpers_' + c.provider] = counts[c.provider];
      if (roleMode === 'assigned') {
        const role = roles[c.provider]?.trim();
        if (!role || size(role) > 120) {
          note('Give each agent a role up to 120 bytes.');
          openMenu('roles', $('.e-roles'));
          return;
        }
        ask['role_' + c.provider] = role;
      }
    }
    const extra = totalHelpers();
    const sharing = choices.some(cloud) && (choices.some((c) => !cloud(c)) || (pinned && !cloud(pinned)));
    if (sharing || extra) {
      const off = choices
        .filter(cloud)
        .map((c) => names[c.provider])
        .join(' and ');
      const quote = !!pinned && !cloud(pinned);
      showModal(`<div class="e-confirm">${heading(sharing ? 'Share this prompt with ' + off + '?' : 'Send ' + requests() + ' requests?')}
        ${
          extra
            ? `<p><b>${teamNames(extra)} · ${choices
                .filter(cloud)
                .map((c) => names[c.provider] + ' ' + (counts[c.provider] || 0))
                .join(
                  ' · ',
                )}</b></p><p>Each gets the current prompt and returns a note at standard speed. Extra requests use tokens and may increase cost. This applies to one send.</p>`
            : ''
        }
        ${
          sharing
            ? `<p>${quote ? 'The prompt includes your selected text from a local model. It will be shared with ' + esc(off) + '.' : 'The prompt and any text you added will go to both a local model and ' + esc(off) + '.'}</p>
        <p>${choices.length === 1 ? '' : style === 'compare' ? 'Answers stay separate.' : style === 'together' ? 'Both agents will receive each other’s work on this prompt. Local output will go to ' + esc(off) + '. The first agent makes two requests and the second makes one.' : cloud(choices[0]) ? 'The local model will also receive the cloud agent’s draft.' : 'Your local draft will also be sent to ' + esc(off) + ' for review.'}</p>`
            : ''
        }
        <div class="modal-actions">
          <button class="btn" type="button" data-action="close">Cancel</button>
          <button class="btn dark" type="button" id="e-share">${extra || choices.length === 2 ? 'Send ' + requests() + ' requests' : 'Send selection'}</button></div></div>`);
      $('#e-share').onclick = () => {
        modal.close();
        send({ ...ask, share_with_cloud: sharing, confirm_helpers: extra > 0 });
      };
    } else send(ask);
  }
  async function send(ask) {
    if (sendingChat) return;
    sendingChat = true;
    serial++;
    const field = input();
    field.readOnly = true;
    note('');
    fit();
    try {
      const snap = await request('send', ask);
      texts.delete(key);
      pinned = null;
      follow = true;
      key = snap.chat.id;
      counts = {};
      for (const c of choices) c.fast = false;
      moved = true;
      field.value = '';
      apply(snap);
      field.focus();
    } catch (e) {
      note(e.message);
    } finally {
      sendingChat = false;
      field.readOnly = false;
      fit();
      if (main()) sync(false);
    }
  }
  function wireForm(form) {
    const field = input(),
      file = $('#easy-file');
    const status = form.querySelector('.voice-status');
    new MutationObserver(() => {
      if (form.isConnected && status.closest('.voice').dataset.recording === 'false') note(status.textContent);
    }).observe(status, { childList: true, subtree: true, characterData: true });
    new MutationObserver(() => {
      if (!form.isConnected) return;
      // Never show the previous recording’s cancel or permission notice
      // while the microphone is live again.
      if (status.closest('.voice').dataset.recording === 'true') note('');
      fit();
    }).observe(status.closest('.voice'), { attributes: true, attributeFilter: ['data-recording'] });
    form.querySelector('[data-mic]').title = 'Dictate in English on this device';
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      beginSend();
    });
    async function read(files) {
      if (opening || sendingChat) return;
      const original = field.value,
        owner = key;
      opening = true;
      fit();
      try {
        const text = await goalText(files, original);
        if (key !== owner || !field.isConnected || field.value !== original)
          throw Error('Your draft changed. Add the file again.');
        field.value = text;
        updateDraft();
        field.focus();
        field.setSelectionRange(original.length, text.length);
        note('Text added. Review it for private information before sending.');
      } catch (e) {
        note(e.message.replace('in the goal', 'in the prompt').replace('combined goal', 'combined prompt'));
      } finally {
        opening = false;
        fit();
      }
    }
    file.onchange = () => {
      const files = Array.from(file.files);
      file.value = '';
      if (files.length) read(files);
    };
    file.oncancel = () => note('Selection cancelled. Draft unchanged.');
    form.ondragover = (e) => {
      e.preventDefault();
      form.classList.add('is-over');
    };
    form.ondragleave = (e) => {
      if (!form.contains(e.relatedTarget)) form.classList.remove('is-over');
    };
    form.ondrop = (e) => {
      e.preventDefault();
      e.stopPropagation();
      form.classList.remove('is-over');
      const dt = e.dataTransfer;
      if (Array.from(dt.items || []).some((x) => x.webkitGetAsEntry?.()?.isDirectory)) {
        note('For a folder, choose + then Use a project and Browse.');
        return;
      }
      if (dt.files.length) read(Array.from(dt.files));
      else note('Drop one text file, or paste text into the prompt.');
    };
  }
  function reusePrompt(text) {
    const field = input();
    field.value = field.value ? field.value + '\n\n' + text : text;
    updateDraft();
    field.focus();
    field.select();
  }

  document.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b || b.disabled || spcGoal) return;
    const d = b.dataset,
      action = d.easy;
    try {
      if (d.interface) {
        useMode(d.interface);
        return;
      }
      if (d.deleteProject) {
        confirmRemoval(d.deleteProject, true);
        return;
      }
      if (['privacy', 'terms', 'notices'].includes(action)) {
        await information(action);
        return;
      }
      if (page !== 'easy') {
        if (action === 'usage') {
          page = 'usage';
          render();
          $('#content')?.focus();
        }
        if (d.chat) {
          useMode('easy');
          await openChat(d.chat);
        }
        return;
      }
      if (d.kind) {
        setReport(false);
        kind = d.kind;
        preview();
        input().focus();
        return;
      }
      if (d.source) {
        listing = d.source === 'local';
        filterProvider = listing ? 'all' : d.source;
        pop().querySelector('.e-model-scroll').scrollTop = 0;
        pop().querySelector('[type="search"]').value = '';
        redrawPop();
        pop().querySelector('[type="search"]').focus();
        return;
      }
      if (d.pick || d.alone) {
        pickModel(d.pick || d.alone, d.model, !!d.alone);
        return;
      }
      if (d.remove) {
        choices = choices.filter((c) => c.provider !== d.remove);
        normalize();
        preview();
        redrawPop();
        return;
      }
      if (d.think) {
        individual = d.think === 'individual';
        if (!individual && new Set(choices.map((c) => c.effort || '')).size > 1)
          for (const c of choices) c.effort = '';
        normalize();
        redrawPop();
        preview();
        return;
      }
      if ('preset' in d) {
        setEffort(d.preset);
        return;
      }
      if (d.roles) {
        roleMode = d.roles;
        if (roleMode === 'assigned') defaultRoles();
        preview();
        redrawPop();
        return;
      }
      if (d.style) {
        style = d.style;
        preview();
        redrawPop();
        return;
      }
      if (d.chat) {
        await openChat(d.chat);
        return;
      }
      if (d.deleteChat) {
        confirmRemoval(d.deleteChat, false);
        return;
      }
      if (!action) return;
      if (Object.hasOwn(templates, action)) {
        openMenu(action, b);
        return;
      }
      const block = b.closest('[data-turn]');
      const turn = block ? data?.chat?.turns[Number(block.dataset.turn)] : null;
      const answer = turn && steps(turn)[Number(b.closest('.e-reply')?.dataset.step)];
      switch (action) {
        case 'report':
          closePop();
          setReport(true);
          break;
        case 'done':
          closePop();
          if (!viewingReport()) input().focus();
          break;
        case 'choose':
          closePop();
          openMenu('models', $('.e-models'));
          break;
        case 'catalog':
          await checkCatalog();
          break;
        case 'load-local':
          await findLocal(b);
          break;
        case 'swap':
          choices.reverse();
          preview();
          redrawPop();
          break;
        case 'meter':
          closePop();
          claudeMeterDialog();
          break;
        case 'refresh-usage':
          await refreshUsage();
          break;
        case 'all-usage':
          closePop();
          page = 'models';
          render();
          $('#content').focus();
          break;
        case 'local':
          setReport(false);
          modal.close();
          closePop();
          openMenu('models', $('.e-models'));
          listing = true;
          redrawPop();
          pop()?.querySelector('[type=search]')?.focus();
          break;
        case 'focus':
          await openFocus(b);
          break;
        case 'follow':
          follow = !follow;
          preview();
          if (follow) {
            pinned = null;
            moved = true;
            preview();
            conversation();
          }
          break;
        case 'unpin':
          pinned = null;
          preview();
          input().focus();
          break;
        case 'exit-focus':
          if (easyFocus) {
            window.close();
            return;
          }
          inlineFocus = false;
          main().classList.remove('is-focus');
          preview();
          input().focus();
          break;
        case 'settings':
          settings();
          break;
        case 'how':
          help();
          break;
        case 'agents':
          closePop();
          agents();
          break;
        case 'check-agents':
          await checkAgents(b);
          break;
        case 'keep-only':
          choices = choices.filter((c) => !cloud(c) || data.installed[c.provider]);
          normalize();
          preview();
          modal.close();
          input().focus();
          break;
        case 'history':
          history();
          break;
        case 'active':
          await openChat(data.active);
          break;
        case 'cue-result':
          await jumpToCue();
          break;
        case 'show-step': {
          const details = block.querySelector('details.e-contributions, details.e-incomplete');
          const target = block.querySelector(`.e-reply[data-step="${d.index}"]`) || block.querySelector('.e-partial');
          if (target) {
            if (details?.contains(target)) details.open = true;
            target.tabIndex = -1;
            target.focus({ preventScroll: true });
            target.scrollIntoView({ block: 'nearest' });
          }
          break;
        }
        case 'new':
          await openChat('', true);
          break;
        case 'project':
          project(input().value.trim());
          break;
        case 'blank-project':
          project('');
          break;
        case 'use-reply':
          project(answer.text);
          break;
        case 'reuse':
          reusePrompt(turn.prompt);
          break;
        case 'copy-reply':
          await copy(answer.text);
          break;
        case 'copy-code':
          await copy(b.closest('.e-code').querySelector('code').textContent);
          break;
        case 'file':
          closePop();
          $('#easy-file').click();
          break;
        case 'stop':
          b.disabled = true;
          try {
            await request('stop', { chat_id: key, last: last()?.id });
            await sync(false);
          } finally {
            b.disabled = false;
          }
          break;
      }
    } catch (err) {
      toast(err.message);
    }
  });
  document.addEventListener('input', ({ target }) => {
    if (!target.closest('#easy-pop')) return;
    if (target.dataset.roleFor) roles[target.dataset.roleFor] = target.value;
    if (target.type === 'search') filter();
    if (target.id === 'e-range') setEffort(uniform()[Number(target.value) - 1] || '');
  });
  document.addEventListener('change', ({ target }) => {
    if (!target.closest('#easy-pop')) return;
    if (target.dataset.helpers) {
      counts[target.dataset.helpers] = Number(target.value);
      $('#team-total').textContent = teamSize();
      preview();
    } else if (target.id === 'e-server') {
      server = target.value;
      localIDs = [];
      localNote = '';
      redrawPop();
    } else if ('level' in target.dataset) {
      const c = choices[target.dataset.level];
      c.effort = target.value;
      individual = true;
      preview();
    } else if ('fast' in target.dataset) {
      const c = choices[target.dataset.fast];
      if (!caps(c)?.fast) {
        target.checked = false;
        return;
      }
      if (target.checked && !c.model) c.model = caps(c).id;
      c.fast = target.checked;
      preview();
      redrawPop();
    }
  });
  document.addEventListener('keydown', (e) => {
    if (
      main() &&
      e.target.closest('#easy-pop') &&
      ['ArrowUp', 'ArrowDown'].includes(e.key) &&
      e.target.matches('.e-model-row,[type=search]')
    ) {
      const items = [...pop().querySelectorAll('[type=search],.e-model-row:not([hidden])')];
      e.preventDefault();
      const index = items.indexOf(e.target) + (e.key === 'ArrowDown' ? 1 : -1);
      items[(index + items.length) % items.length]?.focus();
    }
  });
  window.addEventListener('resize', () => {
    if (main()) {
      position();
      fit();
      const log = $('#easy-log');
      if (log && floating() && follow && !pinned) log.scrollTop = log.scrollHeight;
      background();
    }
  });
  return { render: renderEasy, leave, history, preferencesLinks, switcher, usageBadge, percentages, symbol };
})();
