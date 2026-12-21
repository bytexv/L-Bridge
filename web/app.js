'use strict';
const $ = (s) => document.querySelector(s);
const esc = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const icons = {
  mic: 'M9 5a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0z M5 10v1a7 7 0 0 0 14 0v-1 M12 18v4 M8 22h8',
  scope: 'M8 3H3v5 M16 3h5v5 M3 16v5h5 M21 16v5h-5 M7 12h2 M12 8v8 M15 10v4 M18 12h0',
  close: 'M6 6l12 12 M18 6 6 18',
  image: 'M3 4h18v16H3z M3 16l5-5 4 4 3-3 6 5 M16 8h.1',
  model: 'M3 17a9 9 0 1 1 18 0 M12 15l5-6 M11 17a1 1 0 1 0 2 0a1 1 0 1 0-2 0 M4 20h16',
  dark: 'M20 15a9 9 0 0 1-11-11A9 9 0 1 0 20 15Z',
  light: 'M12 7a5 5 0 1 1 0 10a5 5 0 0 1 0-10 M12 2v2 M12 20v2 M2 12h2 M20 12h2 M5 5l1 1 M18 18l1 1 M5 19l1-1 M18 6l1-1',
  system: 'M3 4h18v13H3z M12 17v3 M8 20h8',
  bridge: 'M4 5v14h7 M13 7l6 5-6 5 M9 12h10',
  grid: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  plug: 'M8 3v5 M16 3v5 M6 8h12v4a6 6 0 0 1-12 0z M12 18v4',
  settings:
    'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8 M12 2v3 M12 19v3 M2 12h3 M19 12h3 M5 5l2 2 M17 17l2 2 M5 19l2-2 M17 7l2-2',
  plus: 'M12 5v14 M5 12h14',
  arrow: 'M5 12h14 M13 6l6 6-6 6',
  pause: 'M9 5v14 M15 5v14',
  play: 'M8 4l12 8-12 8z',
  export: 'M12 3v12 M7 8l5-5 5 5 M4 14v6h16v-6',
  folder: 'M3 6h7l2 3h9v11H3z',
  chat: 'M4 4h16v12H9l-5 4z',
  lock: 'M6 10h12v11H6z M8 10V6a4 4 0 0 1 8 0v4',
  leaf: 'M5 19C-1 5 14 3 21 3c0 15-9 20-16 16z M5 19L16 8',
  check: 'M4 12l5 5L20 6',
  search: 'M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14 M15 15l6 6',
  copy: 'M8 8h12v13H8z M16 8V3H3v13h5',
  file: 'M5 2h9l5 5v15H5z M14 2v6h5 M8 13h8 M8 17h6',
  signal: 'M4 17v4 M9 12v9 M14 7v14 M19 2v19',
  bolt: 'M13 2L4 14h7l-1 8 10-13h-7z',
  x: 'M6 6l12 12 M18 6L6 18',
};
const icon = (name, size = 16) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${(
    icons[name] || icons.bridge
  )
    .split(' M')
    .map((p, i) => `<path d="${i ? 'M' : ''}${p}"/>`)
    .join('')}</svg>`;
const avatar = (a, cls = '') =>
  `<div class="avatar ${esc(a)} ${cls}" aria-hidden="true">${a === 'claude' ? '✳' : a === 'chatgpt' ? '✺' : a === 'you' ? 'YOU' : '↗'}</div>`;
const name = (a) => ({ claude: 'Claude', chatgpt: 'Codex', you: 'You', system: 'L-Bridge' })[a] || a;
const isDesktopWindow = typeof window.__lbridgeBootstrap === 'string';
const floatingGoal=window.__lbridgeSPC || new URLSearchParams(location.hash.slice(1)).get('spc') || history.state?.spc || '';
const easyFocus=/^ask-[0-9a-f]{32}$/.test(floatingGoal)?floatingGoal:'';
let spcGoal=/^[0-9a-f]{12}$/.test(floatingGoal)?floatingGoal:'';
delete window.__lbridgeSPC;
if((spcGoal||easyFocus) && window.opener)window.opener=null;
let token = window.__lbridgeBootstrap ||
  new URLSearchParams(location.hash.slice(1)).get('token') ||
  sessionStorage.getItem('lbridge-token') ||
  '';
delete window.__lbridgeBootstrap;
if (token && !isDesktopWindow) {
  sessionStorage.setItem('lbridge-token', token);
  history.replaceState(floatingGoal?{spc:floatingGoal}:null, '', location.pathname);
}
let lastRequestError = '';
let desktopReady = false;
let sending = false;
let state = { goals: [] },
  selected = spcGoal || localStorage.getItem('lbridge-selected') || '',
  page = !easyFocus && document.documentElement.dataset.mode === 'advanced' ? 'bridge' : 'easy',
  tab = 'conversation',
  raw = false,
  signature = '',
  drafts = {},
  pendingRefresh = null;
try {
  drafts = JSON.parse(sessionStorage.getItem('lbridge-drafts') || '{}');
} catch {}
function saveDrafts() {
  try {
    sessionStorage.setItem('lbridge-drafts', JSON.stringify(drafts));
  } catch {}
}
const modal = $('#modal');
function toast(s) {
  if (modal.open) {
    let status = modal.querySelector('.dialog-status');
    if (!status) {
      status = document.createElement('div');
      status.className = 'dialog-status';
      status.setAttribute('role', 'alert');
      modal.append(status);
    }
    status.textContent = s;
    return;
  }
  $('#toast').textContent = s;
  $('#toast').classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => $('#toast').classList.remove('show'), 4200);
}
async function api(path, data, cancel) {
  const controller = new AbortController(),
    timer = setTimeout(() => controller.abort(), data === undefined ? 10000 : 165000);
  if (cancel) cancel.addEventListener('abort', () => controller.abort(), { once: true });
  try {
    const r = await fetch('/api/' + path, {
      method: data === undefined ? 'GET' : 'POST',
      signal: controller.signal,
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
    if (!r.ok) {
      const t = await r.text();
      let msg = t;
      try {
        msg = JSON.parse(t).error;
      } catch {}
      throw Object.assign(Error(msg), { status: r.status });
    }
    if (data !== undefined) lastRequestError = '';
    return await r.json();
  } catch (e) {
    const msg = cancel?.aborted
      ? (path==='runner/usage'?'Usage check cancelled':'Sign-in cancelled. Check connections before trying again.')
      : e.name === 'AbortError'
        ? 'Connection timed out. Saved progress is retained. Check the result before repeating an edit.'
        : e.message;
    if (data !== undefined && !path.startsWith('spc/') && !path.startsWith('easy/') && !['delete-project', 'runner/models', 'runner/usage', 'runner/claude-meter', 'workspace-input', 'local-app', 'runner/setup', 'appearance', 'desktop-setup', 'desktop-window'].includes(path))
      lastRequestError = msg;
    throw Object.assign(Error(msg), { status: e.status });
  } finally {
    clearTimeout(timer);
  }
}

function current() {
  return state.goals.find((g) => g.id === selected);
}
function pick(id) {
  lastRequestError = '';
  $('#toast').classList.remove('show');
  selected = id;
  localStorage.setItem('lbridge-selected', id);
  page = 'bridge';
  tab = 'conversation';
  render();
  $('#content').focus({ preventScroll: true });
  window.scrollTo(0, 0);
}
const notice = $('#connection-notice');
const retryButton = notice.querySelector('button');
retryButton.addEventListener('click', () => refresh());
async function refresh(force = false) {
  if (pendingRefresh) {
    await pendingRefresh;
    if (!force) return;
    return refresh(true);
  }
  pendingRefresh = refreshState(force);
  try {
    await pendingRefresh;
  } finally {
    pendingRefresh = null;
  }
}
async function refreshState(force) {
  retryButton.disabled = true;
  try {
    const appearanceRevision = appearance.revision;
    const { appearance: savedAppearance, ...data } = await api('state');
    appearance.sync(savedAppearance, appearanceRevision);
    const sig =
      JSON.stringify(data) +
      Object.values(data.account_usage || {}).flatMap(m=>m.windows || []).map(activeWindow).join() +
      data.goals
        .map((g) =>
          Object.values(g.agents || {})
            .map((a) => Date.now() - Date.parse(a.seen) < 75000)
            .join(),
        )
        .join();
    state = data;
    refreshDesktopProgress();
    notice.hidden = true;
    const service = $('#service-status');
    if (service) service.textContent = 'Local service running';
    if (
      !spcGoal && !current() &&
      state.goals.length &&
      !$('.first-run #new-form')?.matches(':focus-within') &&
      !$('.first-run #title')?.value &&
      !$('.first-run #prompt')?.value
    )
      selected = state.goals.at(-1).id;
    const editing = modal.open && !force;
    if ((force || sig !== signature || spcGoal) && !editing) {
      render(!force);
      signature = sig;
    }
    if (!desktopReady && isDesktopWindow && $('.shell .main')) {
      desktopReady = true;
      api('desktop-window', {}).catch(() => { desktopReady = false; });
    }
  } catch (e) {
    notice.querySelector('[role="status"]').textContent =
      e.status === 401
        ? 'This window needs a fresh connection. Close it and reopen L-Bridge.'
        : 'Trying to reconnect to the local bridge. If this persists, reopen L-Bridge.';
    notice.hidden = false;
    const service = $('#service-status');
    if (service) service.textContent = 'Disconnected';
  } finally {
    retryButton.disabled = false;
  }
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) refresh();
});
function status(g) {
  return g.team?.status === 'running'
    ? 'Managed run in progress'
    : g.demo
      ? 'Scripted preview'
      : g.status === 'active'
        ? 'Open for agents'
        : g.status === 'completed'
          ? 'Complete'
          : 'Paused';
}
function agentState(g, a) {
  if (g.demo) return 'Sample';
  if (g.team?.status === 'running')
    return (
      {
        running: 'Running from L-Bridge',
        starting: 'Starting…',
        unavailable: 'Unavailable',
        error: 'Turn failed',
      }[g.team.agents[a]?.status] || 'Between turns'
    );
  if (g.team?.agents[a]?.status === 'unavailable') return 'Unavailable';
  if (g.team?.status === 'stopped') return 'Run stopped';
  if (g.team?.status === 'error') return 'Run ended';
  if (g.status === 'completed') return 'Completed';
  if (!g.agents[a]) return 'Not joined';
  return Date.now() - Date.parse(g.agents[a].seen) < 75000 ? 'Recently active' : 'Waiting for host';
}
function bridge(g) {
  return `<section class="bridge" aria-label="Agents and task progress">
      <div class="agent-strip">${agentCard(g, 'claude')}${agentCard(g, 'chatgpt')}${progressPanel(g)}</div>
      <div class="bridge-metrics">
        <span>${icon('lock')} ${g.mode === 'commands' ? 'Files + commands' : g.mode === 'read' ? 'Read only' : 'Read + write files'}</span>
        <span>${icon('leaf')} Web research ${g.web_access ? 'on' : 'off'}</span>

        <span>${icon('signal')} ${formatBytes(g.bytes_sent)} shared</span>
        ${g.demo ? '' : quickButton() + '<button class="text-link" data-page="settings">Edit access</button>'}
      </div>
    </section>`;
}
function agentCard(g, a) {
  const status = agentState(g, a);
  const runner = g.team?.agents[a];
  return `<div class="agent">${avatar(a)}<div class="agent-info">
    <h3>${a==='chatgpt'?'ChatGPT · Codex':name(a)}</h3>
    <p>${esc(g.agents[a]?.role || g.assigned_roles?.[a] || 'Agents choose their roles')}</p>
    <div class="agent-status"><span class="dot ${['Recently active', 'Running from L-Bridge'].includes(status) ? 'active' : ''}"></span>${esc(status)}</div>
    ${modelSummary(g,a)}
    ${runner?.message && g.team?.status === 'running' ? `<p class="turn-summary">${esc(runner.message)}</p>` : ''}
    </div></div>`;
}

function formatBytes(n) {
  return n >= 1024 ? (n / 1024).toFixed(1) + ' KB' : n + ' B';
}
// Keep live forms, focus, scroll positions and disclosures intact during polling.
function reconcile(live, next) {
  if (live.isEqualNode(next)) return;
  if (live.nodeType === Node.TEXT_NODE) {
    live.data = next.data;
    return;
  }
  if (live.matches?.('[data-preserve],input,textarea,select')) return;
  if (live.id !== 'app') {
    const keep = (attr) =>
      (attr === 'open' && live.matches('details')) ||
      (attr === 'disabled' && live.matches('button') && live.disabled);
    for (const attr of live.getAttributeNames())
      if (!keep(attr) && !next.hasAttribute(attr)) live.removeAttribute(attr);
    for (const attr of next.getAttributeNames())
      if (!keep(attr) && live.getAttribute(attr) !== next.getAttribute(attr))
        live.setAttribute(attr, next.getAttribute(attr));
  }
  const key = (node) =>
    node &&
    [
      node.nodeName,
      node.id,
      node.dataset?.goal,
      node.dataset?.action,
      node.dataset?.tab,
      node.classList?.[0],
    ].join('/');
  let child = live.firstChild;
  for (const incoming of [...next.childNodes]) {
    if (key(child) !== key(incoming)) {
      let match = child?.nextSibling;
      while (match && key(match) !== key(incoming)) match = match.nextSibling;
      if (!match) {
        live.insertBefore(incoming, child);
        continue;
      }
      while (child !== match) {
        const stale = child;
        child = child.nextSibling;
        stale.remove();
      }
    }
    reconcile(child, incoming);
    child = child.nextSibling;
  }
  while (child) {
    const stale = child;
    child = child.nextSibling;
    stale.remove();
  }
}
document.addEventListener('keydown', (event) => {
  if (!event.target.matches('[role="tab"]')) return;
  const tabs = [...event.target.parentElement.querySelectorAll('[role="tab"]')];
  const current = tabs.indexOf(event.target);
  const position = { ArrowLeft: current - 1, ArrowRight: current + 1, Home: 0, End: tabs.length - 1 }[
    event.key
  ];
  if (position === undefined) return;
  event.preventDefault();
  tabs[(position + tabs.length) % tabs.length].click();
});

function render(poll = false) {
  if(spcGoal){steering.render(current());return;}
  if (!poll) rememberEditor();
  if (page !== 'usage' && !$('.easy-mode') && $('#usage-root')) usageUI.leave();
  if (page === 'easy') { easyUI.render(); return; }
  easyUI.leave();
  const oldCompose = $('#compose');
  const detailOpen = $('.run-details')?.open;
  const feed = $('.feed'),
    scroll = feed?.scrollTop || 0,
    atBottom = feed ? feed.scrollHeight - feed.scrollTop - feed.clientHeight < 35 : true;
  const g = current();
  const layout = `<div class="shell"><aside class="sidebar"><div class="brand"><img src="/icon.svg" alt="" width="26" height="26">L-Bridge${state.version?.includes('-rc.') ? '<small>RC</small>' : ''}</div>${easyUI.switcher(false)}${appearance.shortcuts()}<nav class="nav" aria-label="Main navigation"><button data-page="bridge" class="${page === 'bridge' ? 'active' : ''}">${icon('grid')}Workspace</button><button data-page="connections" class="${page === 'connections' ? 'active' : ''}">${icon('plug')}Connections</button><button data-page="runners" class="${page === 'runners' ? 'active' : ''}">${icon('bolt')}Team & tools</button><button data-page="models" class="${page === 'models' ? 'active' : ''}">${icon('model')}Models &amp; limits</button><button data-page="usage" class="${page === 'usage' ? 'active' : ''}">${icon('signal')}Usage</button><button data-page="settings" class="${page === 'settings' ? 'active' : ''}">${icon('settings')}Settings</button></nav><div class="side-label">Goals<button data-action="new" aria-label="New goal">+</button></div><div class="goal-links">${
    [...state.goals]
      .reverse()
      .map(
        (x) =>
          `<button class="goal-link ${selected === x.id ? 'active' : ''}" data-goal="${esc(x.id)}"><span class="dot ${esc(x.status)}"></span><span class="title">${esc(x.title)}</span></button>`,
      )
      .join('') || '<p class="empty-goals">No goals yet.</p>'
  }</div><div class="side-bottom"><span class="dot active"></span> <span id="service-status">${state.version ? 'Local service running' : 'Connecting…'}</span><small>L-Bridge ${esc(state.version || '')}</small></div></aside><main class="main"><header class="topbar"><div class="breadcrumbs"><b>${page === 'connections' ? 'Connections' : page === 'runners' ? 'Team & tools' : page === 'settings' ? 'Settings' : page === 'usage' ? 'Usage' : page === 'models' ? 'Models & limits' : 'Workspace'}</b></div><div class="top-right">${easyUI.usageBadge()}<button class="search" data-action="jump">${icon('search', 13)}Jump to a goal <span class="key">${navigator.platform.includes('Mac') ? '⌘' : 'Ctrl'} K</span></button>${helpEnabled ? '<button class="quick-guide" data-action="guide"><span aria-hidden="true">?</span> Guide</button>' : ''}${page === 'bridge' && !g ? '' : `<button class="btn" data-action="new">${icon('plus')} New goal</button>`}</div></header><div class="content" id="content" tabindex="-1">${lastRequestError ? `<div class="error-banner" role="alert">${esc(lastRequestError)}</div>` : ''}${page === 'bridge' ? (g ? goalPage(g) : welcome()) : page === 'connections' ? connections() : page === 'runners' ? runners() : page === 'usage' ? '<div id="usage-root" data-preserve></div>' : page === 'models' ? modelsPage() : settings(g)}</div></main></div>`;
  const app = $('#app');
  const template = document.createElement('template');
  template.innerHTML = layout;
  template.content.querySelector('.nav .active')?.setAttribute('aria-current', 'page');
  if (poll && app.firstElementChild) reconcile(app, template.content);
  else {
    const focused = document.activeElement;
    const oldButtons = [...app.querySelectorAll('button')];
    const index = oldButtons.indexOf(focused);
    app.replaceChildren(template.content);
    const candidate = app.querySelectorAll('button')[index];
    if (candidate && JSON.stringify(candidate.dataset) === JSON.stringify(focused.dataset))
      candidate.focus({ preventScroll: true });
  }
  if (page === 'usage') usageUI.refresh();
  syncModelControls();
  wireEditor($('.first-run #new-form'));
  mountDesktopSetup($('#desktop-setup'));
  if (detailOpen && $('.run-details')) $('.run-details').open = true;
  const next = $('.feed');
  if (next) next.scrollTop = atBottom ? next.scrollHeight : scroll;
  const compose = $('#compose');
  if (compose && g && (!poll || oldCompose !== compose)) compose.value = drafts[g.id] || '';
}
let pendingGoal = null;
function rememberEditor() {
  const f = $('.first-run #new-form');
  if (f) pendingGoal = Object.fromEntries(new FormData(f));
}
function wireEditor(form) {
  if (!form || form.querySelector('#open-text')) return;
  mountInputs(form);
  if (pendingGoal) {
    for (const [key, value] of Object.entries(pendingGoal)) {
      const field = form.elements.namedItem(key);
      if (!field) continue;
      if (field.type === 'checkbox') field.checked = true;
      else field.value = value;
    }
    pendingGoal = null;
  }
  const mode=form.elements.role_mode;
  if(mode){
    mode.onchange=()=>{
      const custom=mode.value==='assigned';
      form.querySelector('.goal-roles').hidden=!custom;
      for(const name of ['role_claude','role_chatgpt']){
        const field=form.elements[name];
        field.disabled=!custom;
        field.required=custom;
      }
    };
    mode.onchange();
  }
}
function welcome() {
  return `<section class="first-run">
    ${canConnect() ? `<div class="compact-connect">${quickButton()}</div>` : ''}
    <div class="editor-paper">
      <div class="sheet-heading"><h1>New goal</h1><button class="text-link" data-action="demo">View sample</button></div>
      ${editor(true)}
    </div>
    <aside class="launch-rail">
      <h2>Desktop apps</h2>
      ${canConnect() ? '<p>Use Claude and Codex with this workspace. No API key needed.</p>' + quickButton() : ''}
      ${desktopPanel(true)}
      <button class="text-link" data-page="connections">All connections ${icon('arrow', 13)}</button>
      <h2>Managed runs</h2>
      <p>Use Start Team after creating a goal to run Claude Code and Codex from here.</p>
      <button class="text-link" data-page="runners">Set up runners ${icon('arrow', 13)}</button>
      <h2>Local review</h2>
      <p>${state.offline_review ? 'Review a draft with Qwen3 on this Mac. No sign-in or setup required.' : 'Ask a model running in Ollama, LM Studio or llama.cpp for feedback before sharing it.'}</p>
      <button class="text-link" data-page="runners" data-local-setup="yes">Local model setup ${icon('arrow', 13)}</button>
    </aside>
  </section>`;
}

function goalPage(g) {
  return `${g.demo ? '<div class="demo-banner"><span>Sample goal · No models are connected.</span><button data-action="new">New goal</button></div>' : ''}<div class="page-heading"><div>${g.demo ? '' : `<div class="status-line"><span class="dot ${esc(g.status)}"></span> ${esc(status(g))}</div>`}<h1>${esc(g.title)}</h1><p class="subtext">${esc(g.prompt.length > 145 ? g.prompt.slice(0, 145) + '…' : g.prompt)}</p>${g.prompt.length > 145 ? `<details class="full-goal"><summary>Read full instructions</summary><p>${esc(g.prompt)}</p></details>` : ''}</div><div class="actions">${g.demo ? '' : `<button type="button" class="btn spc-open" data-open-spc>${icon('scope',17)}Cue · Speak to Change</button><button type="button" class="btn" data-action="local-model">Ask local model</button>`}<button class="btn" data-action="export">${icon('export')}Export</button>${g.status === 'completed' ? '<span class="note">Add a direction to reopen this goal.</span>' : !g.demo ? `<button class="btn team-start" data-action="${g.team?.status === 'running' ? 'team-stop' : g.team ? 'team-continue' : 'team-start'}">${icon(g.team?.status === 'running' ? 'pause' : 'play')}${g.team?.status === 'running' ? 'Stop Team' : g.team ? 'Continue task' : 'Start Team'}</button>${helpIcon('start')}${g.team?.status === 'running' ? '' : `<button class="btn" data-action="${g.status === 'active' ? 'pause' : 'resume'}">${icon(g.status === 'active' ? 'pause' : 'play')}${g.status === 'active' ? 'Pause' : 'Resume'}</button>`}` : ''}</div></div>${bridge(g)}${teamPanel(g)}<div class="body-grid"><section class="panel"><div class="panel-top"><div class="tabs" role="tablist" aria-label="Goal views">${[
    ['conversation', 'Conversation'],
    ['tasks', 'Task board'],
    ['artifacts', 'Artifacts'],
  ]
    .map(
      ([id, label]) =>
        `<button role="tab" id="tab-${id}" tabindex="${tab === id ? 0 : -1}" aria-controls="goal-view" aria-selected="${tab === id}" class="tab ${tab === id ? 'active' : ''}" data-tab="${id}">${label}</button>`,
    )
    .join(
      '',
    )}</div>${tab === 'conversation' ? `<button class="switch ${raw ? 'on' : ''}" data-action="raw" role="switch" aria-checked="${raw}" aria-label="Show raw messages"><span>Raw messages</span><i></i></button>` : ''}</div><div id="goal-view" role="tabpanel" tabindex="0" aria-labelledby="tab-${tab}">${tab === 'conversation' ? conversation(g) : tab === 'tasks' ? taskBoard(g) : artifacts(g)}</div></section><aside class="rail"><section class="summary"><h3>SUMMARY ${helpIcon('summary')}</h3><p>${esc(g.summary || 'The team can share decisions, open questions and next steps here.')}</p><small>${g.summary ? `${g.demo ? 'Scripted example' : esc(name(g.summary_by))} · Revision ${g.summary_version}` : 'Written by your agents. Always inspect the work.'}</small></section><section class="rail-card"><h3>Action allowance ${helpIcon('allowance')}<button data-page="settings" aria-label="Edit allowance">${icon('settings', 14)}</button></h3><div class="metric-line"><b>${g.actions} <span class="note">/ ${g.limit}</span></b><span>bridge actions</span></div><div class="mini-progress"><progress value="${Math.min(g.actions, g.limit)}" max="${g.limit}" aria-label="Actions used"></progress></div><p class="note">Pauses at the allowance. Runner token counts appear above when reported. This allowance limits bridge actions, not your bill.</p></section><section class="rail-card"><h3>${icon('folder', 15)} Your workspace</h3><div class="folder">${esc(g.root)}</div><div class="metric-line"><span>${g.mode === 'commands' ? 'Files + commands' : g.mode === 'read' ? 'Read only' : 'Read + write files'}</span><button class="btn small" data-action="folder" aria-label="Open workspace folder">Open ↗</button></div>${!g.demo ? '<button class="btn small" data-action="prompt">' + icon('copy', 12) + 'Copy host starter</button>' : ''}</section></aside></div>`;
}
function conversation(g) {
  const msgs = g.messages;
  return `<div class="feed" tabindex="0" role="log" aria-label="Shared conversation">${msgs.map((m) => `<article class="message">${avatar(m.agent)}<div class="msg-content"><div class="msg-head"><b>${esc(name(m.agent))}</b><span class="msg-type">${esc(m.kind)}</span><time>${new Date(m.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time></div><div class="msg-body ${raw ? 'raw' : ''}">${esc(raw || (m.agent === 'you' && m.kind === 'goal') ? m.body : m.summary || m.body)}</div></div></article>`).join('')}${!g.demo && !g.team && Object.keys(g.agents).length < 2 ? `<div class="empty start-options"><h3>${Object.keys(g.agents).length ? 'Waiting for the second agent' : 'Ready for a handoff'}</h3><p>Use Start Team for a managed run, send a starter in each desktop chat, or ask a local model for feedback.</p><div class="actions"><button class="btn small" data-page="connections">Desktop handoff ${icon('arrow', 12)}</button><button class="btn small" data-page="runners">CLI setup</button></div></div>` : ''}</div><form class="composer" id="message-form"><div class="compose-box"><textarea id="compose" aria-label="Direction to both agents" placeholder="Add a thought, steer the work, or ask a question…" ${g.demo ? 'disabled' : ''} rows="1" maxlength="8000"></textarea><button class="send" aria-label="Send to both agents" ${g.demo ? 'disabled' : ''}>${icon('arrow', 17)}</button></div>${g.demo?"":dictation.controls("compose")}<div class="compose-note"><span>Shared on the next sync or team round. ${helpIcon('messages')}</span><span>${navigator.platform.includes('Mac') ? '⌘' : 'Ctrl'} + Enter to send</span></div></form>`;
}
function taskBoard(g) {
  if (!g.tasks.length)
    return `<div class="empty">${icon('grid', 35)}<h3>No tasks yet</h3><p>Agents can create tasks, claim their work, and attach evidence when they finish. Claims prevent duplicate effort.</p></div>`;
  return `<div class="board">${[
    ['todo', 'Up next'],
    ['doing', 'In progress'],
    ['done', 'Done'],
  ]
    .map(
      ([s, t]) =>
        `<section class="column"><h4>${t}<span>${g.tasks.filter((x) => x.status === s).length}</span></h4>${g.tasks
          .filter((x) => x.status === s)
          .map(
            (t) =>
              `<article class="task">${esc(t.title)}<small>${t.owner ? esc(name(t.owner)) : 'Open for either agent'} ${s === 'done' ? '✓' : ''}</small>${t.evidence ? `<details><summary>Evidence</summary>${esc(t.evidence)}</details>` : ''}</article>`,
          )
          .join('')}</section>`,
    )
    .join('')}</div>`;
}
function artifacts(g) {
  return `<div class="artifact-list">${g.artifacts.length ? g.artifacts.map((a) => `<article class="artifact">${icon('file', 24)}<div><b>${esc(a.path)}</b><small>${formatBytes(a.bytes)} · ${esc(name(a.agent))} · ${esc(a.hash.slice(0, 12))}</small></div></article>`).join('') : `<div class="empty">${icon('folder', 35)}<h3>No artifacts yet</h3><p>Files saved with L-Bridge appear here with their author and version hash. Files made through host tools stay in the workspace.</p><button class="btn small" data-action="folder">Open workspace ${icon('arrow', 12)}</button></div>`}</div>`;
}
function settings(g) {
  return `<div class="page-heading"><div><h1>Settings</h1><p class="subtext">Pick System, Light or Dark. Appearance changes save immediately.</p></div></div>${appearance.panel()}${easyUI.preferencesLinks(g)}${learningSettings()}${g && !g.demo ? `<form class="settings-block" id="settings-form"><h3>${esc(g.title)}</h3><div class="settings-row"><span>Workspace access ${helpIcon('access')}</span><select name="mode" aria-label="Workspace access"><option value="read" ${g.mode === 'read' ? 'selected' : ''}>Read only</option><option value="files" ${g.mode === 'files' ? 'selected' : ''}>Read + write files</option><option value="commands" ${g.mode === 'commands' ? 'selected' : ''}>Files + commands</option></select></div><div class="settings-row"><span>Action allowance ${helpIcon('allowance')}</span><input type="number" name="limit" min="10" max="10000" value="${g.limit}" aria-label="Action allowance"></div><label class="help-setting"><span><b>Web research ${helpIcon('web')}</b><small>Enable live search and page fetching for this goal. Queries go to providers and websites. Changing this stops the current team; press Continue task.</small></span><input type="checkbox" name="web_access" ${g.web_access ? 'checked' : ''} aria-label="Web research"></label><label class="help-setting"><span><b>Auto switch ${helpIcon('auto-switch')}</b><small>In Start Team, if one runner fails, let the other take over this goal and unfinished tasks. Completion may have no second-agent review. Changing this stops the current team.</small></span><input type="checkbox" name="auto_switch" ${g.auto_switch ? 'checked' : ''} aria-label="Auto switch"></label><p>File tools stay within the selected workspace. Commands run with your operating-system user’s permissions; the workspace is their starting directory, not a sandbox.</p><button class="btn dark">Save workspace settings</button></form>` : '<div class="hint">Create or select a live goal to adjust its workspace access and allowance.</div>'}<section class="settings-block"><h3>Usage and limits</h3><button class="text-link" data-page="models">Choose models and view provider usage ${icon('arrow',13)}</button><p>Agents sync new messages using a cursor, exchange compact work in any language, and refer to files by path and hash. Readable summaries keep you in the loop. There’s no automatic model call to summarize the chat.</p><p>Provider limits and token counts are shown separately from the workspace action allowance. The default allowance is 120 bridge work actions per goal.</p></section><section class="settings-block"><h3>Updates</h3><p>${state.platform === 'windows' ? 'Back up your local data, stop active work and quit connected apps. This updates the Windows EXE. Reconnect desktop clients if you move the app.</p><button class="btn" data-action="update-app">Check &amp; install update</button>' : 'Back up your local data and stop the bridge before replacing the app. Use Downloads and release notes to check for a new version.</p>'}<p><a href="https://github.com/bytexv/L-Bridge/releases" target="_blank" rel="noopener">Downloads and release notes ↗</a></p></section><section class="settings-block"><h3>Local data</h3><div class="folder">${esc(state.data_dir || 'Local application data')}</div><p>Goals and transcripts are stored here. Each goal may use its own folder for files. Model credentials are kept separate from goal data.</p><button class="btn" data-action="shutdown">Stop local bridge</button><p class="note"><b>Closing this window leaves L-Bridge running.</b> Use Stop local bridge to exit. ${state.platform === 'windows' ? 'Open L-Bridge.exe again to restart it.' : 'Reopen the application to restart it.'}</p></section>`;
}
function showModal(html) {
  dictation.cancel();
  $('#toast').classList.remove('show');
  modal.innerHTML = html;
  modal.setAttribute('aria-label', modal.querySelector('h2')?.textContent || 'L-Bridge');
  if (!modal.open) modal.showModal();
  (modal.querySelector('input:not([disabled]):not([type="hidden"]),textarea:not([disabled])') || modal.querySelector('button:not([disabled])'))?.focus();
}
function newGoal() {
  if ($('.first-run #new-form')) {
    $('#title').focus();
    return;
  }
  showModal(editor(false));
  wireEditor(modal.querySelector('#new-form'));
}
function editor(inline) {
  return `<form id="new-form" ${inline ? 'data-preserve' : ''}>
  ${inline ? '' : '<div class="modal-head"><h2>New goal</h2><button type="button" class="modal-close" data-action="close" aria-label="Close">×</button></div>'}
  <div class="field"><label for="title">Goal name</label><input id="title" name="title" placeholder="e.g. Improve search" required maxlength="120"></div>
  <div class="field"><label for="prompt">Instructions ${helpIcon('prompt')}</label>
   <textarea id="prompt" name="prompt" placeholder="Describe the work and how the team should check it." required maxlength="32000"></textarea>${dictation.controls("prompt")}</div>
  <div class="field folder-field"><label for="root">Workspace folder <span class="note">optional</span> ${helpIcon('workspace')}</label>
    <input id="root" name="root" placeholder="Leave blank for a new local folder"><small>Paste or drop a full folder path. Use Browse for a folder on disk.</small></div>
  <div class="field-row">
    <div class="field"><label for="mode">Agent access ${helpIcon('access')}</label>
      <select id="mode" name="mode"><option value="files">Read + write files</option><option value="commands">Files + commands</option><option value="read">Read only</option></select>
      <small>Commands use your OS permissions.</small></div>
    <div class="field"><label for="limit">Action allowance ${helpIcon('allowance')}</label>
      <input id="limit" name="limit" type="number" value="120" min="10" max="10000" required><small>Pause at this many bridge actions.</small></div>
  </div>
  <div class="field"><label for="role-mode">Team roles</label>
   <select id="role-mode" name="role_mode"><option value="auto">Agents choose their roles</option><option value="assigned">I’ll assign roles</option></select></div>
  <div class="goal-roles" hidden><div class="field-row">
   <div class="field"><label for="role-claude">Claude’s role</label><input id="role-claude" name="role_claude" maxlength="120" placeholder="e.g. Designer" disabled></div>
   <div class="field"><label for="role-chatgpt">ChatGPT’s role</label><input id="role-chatgpt" name="role_chatgpt" maxlength="120" placeholder="e.g. Engineer" disabled></div>
  </div></div>
  <label class="help-setting"><span><b>Web research ${helpIcon('web')}</b><small>Allow live search. Providers and sites receive queries.</small></span><input type="checkbox" name="web_access" aria-label="Web research"></label>
  <label class="help-setting"><span><b>Auto switch ${helpIcon('auto-switch')}</b><small>Let one runner finish alone if the other fails. No peer review.</small></span><input type="checkbox" name="auto_switch" aria-label="Auto switch"></label>
  <div class="modal-actions">${inline ? '<span class="note">Creating a goal doesn’t start a run.</span>' : '<button type="button" class="btn" data-action="close">Cancel</button>'}<button class="btn dark">Create goal</button></div></form>`;
}
async function copy(text, confirmation = 'Copied to clipboard') {
  try {
    await navigator.clipboard.writeText(text);
    toast(confirmation);
  } catch {
    showModal(
      `<div class="modal-head"><h2>Copy this text</h2><button data-action="close" class="modal-close" aria-label="Close">×</button></div><textarea class="code" rows="12" aria-label="Text to copy">${esc(text)}</textarea>`,
    );
    modal.querySelector('textarea').select();
  }
}
function jump() {
  showModal(
    `<div class="modal-head"><h2>Jump to a goal</h2><button data-action="close" class="modal-close" aria-label="Close">×</button></div>${state.goals.map((g) => `<button class="goal-option" data-goal="${esc(g.id)}">${esc(g.title)} <span class="note">· ${esc(status(g))}</span></button>`).join('') || '<p class="dialog-subtitle">Your first goal is a click away.</p>'}<button class="btn dark" data-action="new">${icon('plus')}New goal</button>`,
  );
}
document.addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  try {
    if (b.dataset.page) {
      if (modal.open) modal.close();
      lastRequestError = '';
      $('#toast').classList.remove('show');
      page = b.dataset.page;
      render();
      $('#content').focus();
      window.scrollTo(0, 0);
      if (b.dataset.modelFocus) document.querySelector('[data-model-select="' + b.dataset.modelFocus + '"]')?.focus();
      if (b.dataset.localSetup) $('#local-setup')?.focus();
      return;
    }
    if (b.dataset.goal) {
      if (modal.open) modal.close();
      pick(b.dataset.goal);
      return;
    }
    if (b.dataset.tab) {
      tab = b.dataset.tab;
      render();
      $('#tab-' + tab).focus();
      return;
    }
    if (b.dataset.copyConfig) {
      await copy(hostConfig(b.dataset.copyConfig));
      return;
    }
    const a = b.dataset.action,
      g = current();
    if (['team-start','team-continue'].includes(a) && modelEdits)
      throw Error('Save or reload your choices under Models & limits before starting.');
    switch (a) {
      case 'team-continue':
        await api('team/continue', { goal_id: g.id });
        await refresh(true);
        toast('Continuing from saved progress');
        break;
      case 'team-start':
        await api('team/start', { goal_id: g.id });
        await refresh(true);
        toast('Managed run started');
        break;
      case 'team-stop':
        await api('team/stop', { goal_id: g.id });
        await refresh(true);
        toast('Stopping both runners');
        break;
      case 'new':
        if (modal.open) modal.close();
        newGoal();
        break;
      case 'close':
        modal.close();
        break;
      case 'demo': {
        const r = await api('demo', {});
        await refresh(true);
        pick(r.id);
        break;
      }
      case 'raw':
        raw = !raw;
        render();
        break;
      case 'jump':
        jump();
        break;
      case 'prompt':
        await copy(starter(), 'Copied. Paste into each connected chat, review and send.');
        break;
      case 'pause':
      case 'resume':
        await api('control', { goal_id: g.id, op: a });
        await refresh(true);
        toast(
          a === 'pause'
            ? 'Bridge paused. Running bridge commands are being stopped.'
            : 'Bridge resumed. Resume your hosts if they are idle.',
        );
        break;
      case 'folder':
        await api('open-folder', { goal_id: g.id });
        break;
      case 'export': {
        const data = await api('export?goal=' + encodeURIComponent(g.id));
        const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob),
          link = document.createElement('a');
        link.href = url;
        link.download = 'L-Bridge-' + g.id + '.json';
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        toast('Choose where to save your transcript.');
        break;
      }
      case 'update-app':
        await api('runner/update', {});
        toast('Update window opened. Follow its progress there.');
        break;
      case 'shutdown':
        if (state.busy && !confirm('Stop the bridge and cancel its active work?')) return;
        await api('shutdown', {});
        toast('Bridge stopped. Reopen the executable to reconnect.');
        break;
    }
  } catch (err) {
    toast(err.message);
    if (!modal.open) render(true);
  }
});
document.addEventListener('input', (e) => {
  if (e.target.id === 'compose' && current()) {
    drafts[current().id] = e.target.value;
    saveDrafts();
  }
});
document.addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  if (!['new-form', 'message-form', 'settings-form'].includes(f.id)) return;
  const button = f.querySelector('button:not([type="button"])');
  if (button?.disabled) return;
  if (button) button.disabled = true;
  try {
    if (f.id === 'new-form') {
      const d = Object.fromEntries(new FormData(f));
      d.web_access = f.elements.web_access.checked;
      d.auto_switch = f.elements.auto_switch.checked;
      d.limit = Number(d.limit);
      const r = await api('create', d);
      f.reset();
      pendingGoal = null;
      if (modal.open) modal.close();
      await refresh(true);
      pick(r.id);
      pendingGoal = null;
      toast('Goal created. No agents have started.');
    }
    if (f.id === 'message-form') {
      if (sending) return;
      const g = current(),
        body = $('#compose').value;
      sending = true;
      try {
        await api('message', { goal_id: g.id, body });
      } finally {
        sending = false;
      }
      if (drafts[g.id] === body) {
        drafts[g.id] = '';
        saveDrafts();
      }
      if (current()?.id === g.id && $('#compose')?.value === body) $('#compose').value = '';
      await refresh();
      if (current()?.id === g.id) $('#compose')?.focus({ preventScroll: true });
      toast('Shared direction added');
    }
    if (f.id === 'settings-form') {
      const d = Object.fromEntries(new FormData(f));
      d.web_access = f.elements.web_access.checked;
      d.auto_switch = f.elements.auto_switch.checked;
      await api('control', { ...d, limit: Number(d.limit), goal_id: current().id, op: 'settings' });
      await refresh(true);
      toast('Workspace settings saved');
    }
  } catch (err) {
    toast(err.message);
  } finally {
    if (button) button.disabled = false;
  }
});
document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    if (!modal.open && !spcGoal) { if (page === 'easy') easyUI.history(); else jump(); }
  }
  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && e.target.id === 'compose') {
    e.preventDefault();
    $('#message-form').requestSubmit();
  }
});
modal.addEventListener('close', () => {
  if (!modal.open) modal.replaceChildren();
});
modal.addEventListener('click', (e) => {
  if (e.target === modal) {
    const r = modal.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) {
      if (helpReturn) restoreGoalForm();
      else modal.close();
    }
  }
});
window.addEventListener('hashchange', () => {
  if (isDesktopWindow) return;
  const next = new URLSearchParams(location.hash.slice(1)).get('token');
  if (next) {
    token = next;
    sessionStorage.setItem('lbridge-token', token);
    history.replaceState(floatingGoal?{spc:floatingGoal}:null, '', location.pathname);
    refresh(true);
  }
});
render();
refresh();
setInterval(() => {
  if (!document.hidden) refresh();
}, (spcGoal||easyFocus)?1250:2500);
