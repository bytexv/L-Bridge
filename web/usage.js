'use strict';

// Build charts from the retained report. All calendar boundaries use local
// dates, including the day daylight saving changes. Missing counts stay null.
const usageUI = (() => {
  const providers = ['claude', 'chatgpt', 'local'];
  const labels = { all: 'All agents', claude: 'Claude', chatgpt: 'ChatGPT', local: 'Local' };
  const total = (n) => (n === null ? '—' : n.toLocaleString());
  const small = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });
  const dayName = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
  const fullDay = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  const dayLabel = (d) => (d.getFullYear() === new Date().getFullYear() ? dayName : fullDay).format(d);
  const dayIndex = (d) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000;
  const dateFor = (n) => {
    const d = new Date(n * 86400000);
    return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  };
  const provider = (p) => (providers.includes(p) ? p : 'local');
  const mount = () => document.querySelector('#usage-root');
  let range = 7,
    agent = 'all',
    metric = 'tokens',
    scope = 'all',
    order = 'recent',
    query = '',
    limit = 20;
  let serial = 0,
    report = null,
    highlight = -1,
    chartRows = [],
    refreshing,
    feedback = '';
  const counts = () => ({
    input: 0,
    output: 0,
    count: 0,
    partial: false,
    helpers: 0,
    claude: null,
    chatgpt: null,
    local: null,
    prompts: 0,
    runs: 0,
    reviews: 0,
  });
  function add(row, entry, project, review) {
    if (review) row.reviews++;
    else if (project) row.runs++;
    else row.prompts++;
    for (const item of entry) {
      const p = provider(item.provider);
      if (item.helper) row.helpers++;
      if (!item.reported || item.partial) row.partial = true;
      if (!item.reported) continue;
      row.input += item.input;
      row.output += item.output;
      row.count++;
      row[p] = (row[p] ?? 0) + item.input + item.output;
    }
  }
  const measured = (row) => (row.count ? row.input + row.output : null);
  function summarize() {
    const today = dayIndex(new Date());
    const oldest = report.groups.reduce(
      (old, g) =>
        g.entries.reduce(
          (n, e) => Math.min(n, dayIndex(new Date(e.start)) || today),
          Math.min(old, dayIndex(new Date(g.created)) || today),
        ),
      today,
    );
    const days = range || Math.max(7, today - oldest + 1);
    const width = days > 30 ? Math.ceil(days / 24) : 1;
    const start = today - days + 1;
    const dates = Array.from({ length: Math.ceil(days / width) }, (_, i) => {
      const begin = start + i * width,
        end = Math.min(today, begin + width - 1);
      const title = dayLabel(dateFor(begin)) + (end > begin ? ' – ' + dayLabel(dateFor(end)) : '');
      return { ...counts(), begin, title, allTokens: 0 };
    });
    const stats = { ...counts(), chats: 0, projects: 0 },
      rows = [];
    for (const group of report.groups) {
      const project = group.source === 'project',
        row = counts();
      let latest = Date.parse(group.created) || 0;
      for (const record of group.entries) {
        const stamp = Date.parse(record.start) || Date.parse(group.created);
        const d = dayIndex(new Date(stamp)),
          i = Math.floor((d - start) / width);
        if (d > today || !dates[i]) continue;
        // Keep the denominator across providers when one agent is selected.
        for (const item of record.items || [])
          if (item.reported) dates[i].allTokens += item.input + item.output;
        const entries = (record.items || []).filter((r) => agent === 'all' || provider(r.provider) === agent);
        if (!entries.length && agent !== 'all') continue;
        latest = Math.max(latest, stamp);
        for (const bucket of [row, stats, dates[i]]) add(bucket, entries, project, record.review);
      }
      if (
        !row.prompts &&
        !row.runs &&
        !row.reviews &&
        (agent !== 'all' || dayIndex(new Date(latest)) < start || dayIndex(new Date(latest)) > today)
      )
        continue;
      if (project) stats.projects++;
      else stats.chats++;
      rows.push({ ...row, project, name: group.title, id: group.id, latest });
    }
    return { stats, rows, dates };
  }

  function tabs(kind, list, selected) {
    return `<div class="u-switch" role="group" aria-label="${kind === 'metric' ? 'Chart metric' : 'Records to show'}">${Object.entries(
      list,
    )
      .map(
        ([k, v]) =>
          `<button type="button" data-u-${kind}="${k}" aria-pressed="${selected === k}">${v}</button>`,
      )
      .join('')}</div>`;
  }
  function picker(id, label, options, current) {
    return `<label class="u-picker"><span class="e-sr">${label}</span><select aria-label="${label}" id="u-${id}">${Object.entries(
      options,
    )
      .map(
        ([key, value]) =>
          `<option value="${key}" ${key === String(current) ? 'selected' : ''}>${value}</option>`,
      )
      .join('')}</select></label>`;
  }
  const parts = () =>
    metric !== 'activity'
      ? ['claude', 'chatgpt', 'local'].filter((p) => agent === 'all' || p === agent)
      : ['prompts', 'runs', ...(chartRows.some((d) => d.reviews) ? ['reviews'] : [])];
  const title = (k) =>
    ({ prompts: 'Chat prompts', runs: 'Project runs', reviews: 'Local reviews' })[k] || labels[k];
  const guideText = () =>
    metric === 'tokens'
      ? 'Reported tokens by start date'
      : metric === 'share'
        ? 'Share of all agents’ reported tokens in each period'
        : 'Chat prompts, project runs and local reviews';
  function description(d) {
    if (!d) return '';
    const vals = parts().map(
      (k) =>
        title(k) +
        ' ' +
        (metric === 'share'
          ? d[k] !== null && d.allTokens > 0
            ? Math.round((d[k] * 100) / d.allTokens) + '%'
            : '—'
          : total(d[k])),
    );
    return [d.title, ...vals, metric !== 'activity' && d.partial ? 'Partial reporting' : '']
      .filter(Boolean)
      .join(' · ');
  }
  function graph(dates) {
    const n = dates.length;
    chartRows = dates;
    const keys = parts();
    const maximum = Math.max(...dates.map((d) => keys.reduce((s, k) => s + (d[k] || 0), 0)));
    const quant = 10 ** Math.floor(Math.log10(Math.max(1, maximum)));
    const ceiling = metric === 'share' ? 100 : maximum > 0 ? Math.ceil(maximum / quant) * quant : 1;
    const any = dates.some((d) =>
      metric === 'tokens'
        ? d.count > 0
        : metric === 'share'
          ? measured(d) > 0
          : d.runs + d.reviews + d.prompts > 0,
    );
    const bars = dates
      .map((d, i) => {
        let y = 100;
        const segments = keys
          .map((k) => {
            if (!d[k]) return '';
            const height = (100 * d[k]) / (metric === 'share' ? d.allTokens : ceiling);
            y -= height;
            return `<rect x="0" width="10" y="${y}" height="${height}" class="u-tone-${k}"/>`;
          })
          .join('');
        return `<button type="button" class="u-bar" data-u-day="${i}" tabindex="${i === (highlight >= 0 ? highlight : n - 1) ? 0 : -1}" title="${esc(description(d))}" aria-label="${esc(description(d))}" aria-pressed="${highlight === i}">
           <svg aria-hidden="true" viewBox="0 0 10 100" preserveAspectRatio="none">${segments}</svg></button>`;
      })
      .join('');
    const allTokens = dates.reduce((s, d) => s + d.allTokens, 0);
    const legend = keys
      .map((k) => {
        const sum = dates.reduce((s, d) => (d[k] === null ? s : (s ?? 0) + d[k]), null);
        const amount =
          metric === 'share' && allTokens && sum !== null
            ? Math.round((100 * sum) / allTokens) + '%'
            : total(sum);
        return `<span><i class="u-tone-${k}"></i>${title(k)}${any ? ' <b>' + amount + '</b>' : ''}</span>`;
      })
      .join('');
    const ticks = [0, Math.floor((n - 1) / 2), n - 1]
      .map((i) => `<span>${esc(dayName.format(dateFor(dates[i].begin)))}</span>`)
      .join('');
    const guide = guideText();
    const tickLabel = (n) => small.format(n) + (metric === 'share' ? '%' : '');
    return `<div class="u-chart" role="group" aria-label="${guide}">
      <div class="u-summary-line">${legend}</div>
      <div class="u-plot"><div class="u-scale"><span>${any ? tickLabel(ceiling) : '—'}</span><span>${any && ceiling > 1 ? tickLabel(ceiling / 2) : ''}</span><span>0</span></div>
      <div class="u-bars">${any ? bars : `<span class="u-no-data">${metric !== 'activity' ? 'Token counts appear when an agent reports usage.' : 'Chat prompts and project runs will appear here.'}</span>`}</div></div>
      <div class="u-axis">${ticks}</div>
      <div class="u-day" id="u-day-note" aria-live="polite">${esc(description(dates[highlight]) || guide)}</div></div>`;
  }
  // Chart only real meter readings from the same current limit window.
  // An agent may report at different times from its peer. Never carry a
  // percentage forward to another timestamp or join across a reset.
  let planRows = [];
  let planSelection = null;
  function readings(key, snapshot) {
    if (!snapshot) return [];
    const points = new Map();
    for (const r of [...(report.series?.[key] || []), snapshot]) {
      if (
        r.name !== snapshot.name ||
        r.reset !== snapshot.reset ||
        !activeWindow(r) ||
        r.checked > snapshot.checked ||
        !Number.isFinite(r.used) ||
        r.used < 0 ||
        r.used > 100
      )
        continue;
      const minute = Math.floor(r.checked / 60);
      if (!points.has(minute) || points.get(minute).checked < r.checked) points.set(minute, r);
    }
    return [...points.values()].sort((a, b) => a.checked - b.checked);
  }
  function planText(row) {
    return [
      stamp(row.minute * 60),
      ...['claude', 'chatgpt'].flatMap((key) => (row[key] ? [labels[key] + ' ' + rateLabel(row[key])] : [])),
    ].join(' · ');
  }
  function planIndex() {
    const k = planRows.findIndex((r) => r.minute === planSelection);
    return k < 0 ? planRows.length - 1 : k;
  }
  function planGraph(begin) {
    const { a, b } = easyUI.percentages();
    const byTime = new Map();
    const legend = [];
    const lines = [];
    for (const [key, snap] of [
      ['claude', a],
      ['chatgpt', b],
    ]) {
      if (agent !== 'all' && agent !== key) continue;
      const samples = readings(key, snap).filter((r) => dayIndex(new Date(r.checked * 1000)) >= begin);
      if (!samples.length) continue;
      legend.push(`<span><i class="u-tone-${key}"></i>${labels[key]} <b>${esc(snap.name)}</b></span>`);
      for (const point of samples) {
        const minute = Math.floor(point.checked / 60);
        if (!byTime.has(minute)) byTime.set(minute, { minute });
        byTime.get(minute)[key] = point;
      }
    }
    planRows = [...byTime.values()].sort((a, b) => a.minute - b.minute);
    const n = planRows.length;
    if (!n) {
      const msg =
        agent === 'local'
          ? 'Local models don’t use a provider plan. Choose Tokens to see local usage.'
          : agent === 'claude'
            ? 'Connect the Claude meter or run a signed-in Claude Code request that reports plan usage.'
            : agent === 'chatgpt'
              ? 'Refresh usage with a signed-in Codex CLI to check your ChatGPT plan.'
              : 'Connect the Claude meter or refresh ChatGPT usage to see a plan reading.';
      return `<div class="u-chart u-plan-empty"><p>${msg}</p></div>`;
    }
    const first = planRows[0],
      last = planRows.at(-1);
    for (const r of planRows)
      r.x = n === 1 ? 50 : 2 + (96 * (r.minute - first.minute)) / (last.minute - first.minute);
    for (const key of ['claude', 'chatgpt']) {
      let prev;
      for (const row of planRows) {
        if (!row[key]) continue;
        const x = row.x,
          y = 100 - row[key].used;
        if (prev)
          lines.push(`<line class="u-path-${key}" x1="${prev.x}%" y1="${prev.y}%" x2="${x}%" y2="${y}%" />`);
        lines.push(`<circle class="u-point-${key}" cx="${x}%" cy="${y}%" r="${key === 'claude' ? 4 : 3}" />`);
        prev = { x, y };
      }
    }
    const selected = planIndex(),
      active = planRows[selected];
    const text = esc(planText(active));
    const attrs =
      n > 1
        ? `role="slider" tabindex="0" aria-label="Plan usage by check time" aria-valuemin="1" aria-valuemax="${n}" aria-valuenow="${selected + 1}" aria-valuetext="${text}"`
        : `role="img" aria-label="${text}"`;
    return `<div class="u-chart u-history-plan">
       <div class="u-summary-line">${legend.join('')}</div>
       <div class="u-plot"><div class="u-scale"><span>100%</span><span>50%</span><span>0%</span></div>
       <div class="u-timeline" ${attrs}>
         <svg width="100%" height="100%" aria-hidden="true">
          <line class="u-marker" x1="${active.x}%" x2="${active.x}%" y1="0%" y2="100%"/>
          ${lines.join('')}
         </svg>
       </div></div>
       ${n > 1 ? `<div class="u-axis"><span>${esc(stamp(first.minute * 60))}</span><span>${esc(stamp(last.minute * 60))}</span></div>` : ''}
       <div id="u-day-note" class="u-day">${text}</div>
       <p class="u-plan-hint">${n === 1 ? 'One check this session. Another check in a later minute adds a point.' : 'Current plan windows this session. Select a point or use the arrow keys.'}</p>
    </div>`;
  }
  function selectReading(chart, index) {
    const row = planRows[index];
    if (!row || row.minute === planSelection) return;
    planSelection = row.minute;
    const marker = chart.querySelector('.u-marker');
    marker.setAttribute('x1', row.x + '%');
    marker.setAttribute('x2', row.x + '%');
    const text = planText(row);
    chart.setAttribute('aria-valuenow', String(index + 1));
    chart.setAttribute('aria-valuetext', text);
    $('#u-day-note').textContent = text;
  }
  function pointAtReading(e) {
    const track = e.target.closest('#usage-root .u-timeline[role="slider"]');
    if (
      !track ||
      planRows.length < 2 ||
      (e.type === 'pointermove' && e.pointerType !== 'mouse' && !e.buttons)
    )
      return;
    const rect = track.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * 100;
    const nearest = planRows.reduce(
      (k, r, i) => (Math.abs(x - r.x) < Math.abs(x - planRows[k].x) ? i : k),
      0,
    );
    selectReading(track, nearest);
  }
  document.addEventListener('pointermove', pointAtReading);
  document.addEventListener('pointerdown', pointAtReading);
  document.addEventListener('keydown', (e) => {
    const track = e.target.closest('#usage-root .u-timeline[role="slider"]');
    if (!track) return;
    const k = planIndex(),
      last = planRows.length - 1;
    const to = { Home: 0, End: last, ArrowLeft: k - 1, ArrowRight: k + 1, ArrowDown: k - 1, ArrowUp: k + 1 };
    if (!Object.hasOwn(to, e.key)) return;
    e.preventDefault();
    selectReading(track, Math.max(0, Math.min(last, to[e.key])));
  });
  function trail(key, snapshot) {
    const rows = readings(key, snapshot);
    if (rows.length < 2) return '';
    const span = rows.at(-1).checked - rows[0].checked;
    if (span <= 0) return '';
    const points = rows.map((r) => [3 + (150 * (r.checked - rows[0].checked)) / span, 31 - r.used * 0.29]);
    const alt = rows.length + ' readings this window · ' + rows[0].used + '% to ' + rows.at(-1).used + '%';
    return `<svg viewBox="0 0 156 34" class="u-trail" role="img" aria-label="${esc(alt)}"><title>${esc(alt)}</title>
      <polyline points="${points.map((p) => p.join(',')).join(' ')}" stroke="currentColor" stroke-width="1.5" fill="none"/>
      ${points.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="1.7" fill="currentColor"/>`).join('')}</svg>`;
  }
  function plans() {
    const { a, b, avg } = easyUI.percentages();
    const meter = (key, snapshot) => {
      const cli = state.provider_modes?.[key] === 'CLI sign-in';
      const action =
        key === 'claude'
          ? state.claude_meter
            ? 'Manage meter'
            : 'Connect meter'
          : refreshing
            ? 'Cancel check'
            : 'Refresh usage';
      const value = snapshot ? rateLabel(snapshot) : '—';
      const note = snapshot
        ? snapshot.name + ' · Checked ' + stamp(snapshot.checked)
        : cli
          ? 'No current reading'
          : 'API billing is separate';
      return `<div class="u-plan">
       <div class="u-plan-title">${easyUI.symbol(key)}${labels[key]} ${trail(key, snapshot)}<b>${esc(value)}</b></div>
       ${snapshot ? `<progress max="100" value="${snapshot.used}" aria-label="${labels[key]} plan percentage used"></progress>` : '<div class="u-track"></div>'}
       <div class="u-plan-note"><span>${esc(note)}</span>${cli ? `<button type="button" data-u-plan="${key}" class="text-link">${action}</button>` : ''}</div>
      </div>`;
    };
    return `<section class="u-block u-plans" aria-labelledby="u-plans-h">
       <div class="u-plan-head"><div><h2 id="u-plans-h">Plan usage</h2>
         <p>${avg === null ? 'Both plans need a current reading.' : 'Average used across both plans'}</p></div>
         <div class="u-ring"><svg viewBox="0 0 80 80" aria-hidden="true"><circle r="35" cx="40" cy="40"/>
         ${avg !== null ? `<circle r="35" cx="40" cy="40" pathLength="100" stroke-dasharray="${avg} 100"/>` : ''}</svg>
         <strong id="u-avg">${avg === null ? '—' : avg + '%'}</strong></div></div>
       ${meter('claude', a)}${meter('chatgpt', b)}
       <p class="u-plan-feedback" role="status">${esc(feedback)}</p>
    </section>`;
  }

  const countLabel = (n, label) => total(n) + ' ' + label + (n === 1 ? '' : 's');
  function summary(stats) {
    const tokens = measured(stats);
    const values = [
      [
        'tokens',
        'Tokens',
        total(tokens),
        stats.count ? total(stats.input) + ' in · ' + total(stats.output) + ' out' : 'Awaiting a report',
      ],
      ['chats', 'Chats', total(stats.chats), countLabel(stats.prompts, 'prompt')],
      [
        'projects',
        'Projects',
        total(stats.projects),
        countLabel(stats.runs, 'run') +
          (stats.reviews ? ' · ' + countLabel(stats.reviews, 'local review') : ''),
      ],
      ['helpers', 'Subagents', total(stats.helpers), 'Started in chats'],
    ];
    return `<dl class="u-numbers">${values
      .map(
        ([id, label, value, detail]) => `<div><dt>${label}</dt>
        <dd id="u-${id}">${value}</dd><dd>${detail}</dd></div>`,
      )
      .join('')}</dl>`;
  }
  function table(rows, stats) {
    const search = query.toLocaleLowerCase().trim();
    const filtered = rows.filter(
      (r) =>
        (scope === 'all' || (scope === 'projects') === r.project) &&
        r.name.toLocaleLowerCase().includes(search),
    );
    filtered.sort(
      (a, b) => (order === 'tokens' ? (measured(b) ?? -1) - (measured(a) ?? -1) : 0) || b.latest - a.latest,
    );
    if (!filtered.length) {
      const msg = search
        ? 'No matching titles. Try another search.'
        : report.groups.length
          ? 'No records for these filters.'
          : 'Start a chat or create a project to see its usage.';
      return `<p role="status" class="u-empty">${msg}</p>`;
    }
    const ratio = (n) =>
      !measured(stats) || n === null
        ? '—'
        : ((n * 100) / measured(stats)).toLocaleString(undefined, { maximumFractionDigits: 1 }) + '%';
    const records = filtered
      .slice(0, limit)
      .map((r) => {
        const label = r.project ? 'Project' : 'Chat';
        const attr = r.project ? 'data-goal' : 'data-chat';
        const items = providers.filter((p) => r[p] !== null).map((p) => labels[p] + ' ' + total(r[p]));
        const more = [
          ...items,
          r.helpers ? countLabel(r.helpers, 'subagent') : '',
          r.partial ? 'Partial reporting' : '',
        ]
          .filter(Boolean)
          .join(' · ');
        return `<tr>
        <th scope="row"><button type="button" ${attr}="${esc(r.id)}" title="${esc(r.name)}">
         ${icon(r.project ? 'folder' : 'chat', 16)}<span><span class="e-sr">Open ${label} </span>${esc(r.name)}</span>
        </button><small>${esc(dayLabel(new Date(r.latest)))} · ${label}${more ? ' · ' + esc(more) : ''}</small></th>
        <td>${r.project ? countLabel(r.runs, 'run') + (r.reviews ? ' · ' + countLabel(r.reviews, 'review') : '') : countLabel(r.prompts, 'prompt')}</td>
        <td>${total(measured(r))}</td>
        <td>${ratio(measured(r))}</td></tr>`;
      })
      .join('');
    return `<table class="u-table"><caption class="e-sr">Chats and projects, ${total(filtered.length)} results. Share is a percentage of the filtered token total.</caption>
      <thead><tr><th scope="col">Title</th><th scope="col">Activity</th><th scope="col">Tokens</th><th scope="col">Share</th></tr></thead>
      <tbody>${records}</tbody></table>
      ${limit < filtered.length ? `<button class="u-more" type="button" data-u-more>Show more · ${total(filtered.length - limit)} left</button>` : ''}`;
  }
  function draw() {
    const host = mount();
    if (!host || host.hidden || !report) return;
    const { stats, rows, dates } = summarize();
    if (metric !== 'plan') planRows = [];
    if (highlight >= dates.length) highlight = -1;
    const tpl = document.createElement('template');
    tpl.innerHTML = `<div class="u-inner">
      <div class="u-heading"><h1>Usage</h1><div class="u-pickers">${picker('agent', 'Agent', labels, agent)}
        ${picker('range', 'Usage period', { 7: 'Last 7 days', 30: 'Last 30 days', 90: 'Last 90 days', 0: 'All time' }, range)}</div></div>
      ${report.locked ? '<p role="alert">Chat history could not be opened. Only project activity is available.</p>' : ''}
      ${summary(stats)}
      <div class="u-panels">
        <section class="u-block u-history" aria-labelledby="u-trend-h">
          <div class="u-head"><h2 id="u-trend-h">Over time</h2>${tabs('metric', { tokens: 'Tokens', share: 'Share %', plan: 'Plan %', activity: 'Activity' }, metric)}</div>
          ${metric === 'plan' ? planGraph(dates[0].begin) : graph(dates)}
        </section>
        ${plans()}
      </div>
      ${stats.partial ? '<p class="u-partial">Some agents haven’t reported complete counts. Totals include only reported tokens.</p>' : ''}
      <section class="u-log" aria-labelledby="u-log-h"><div class="u-head">
        <h2 id="u-log-h">Breakdown</h2>
        <div class="u-filters">${tabs('scope', { all: 'All', chats: 'Chats', projects: 'Projects' }, scope)}
        <label class="u-find">${icon('search', 15)}<input type="search" id="u-filter" aria-label="Filter titles" placeholder="Find a title" maxlength="120" value="${esc(query)}" autocomplete="off"></label>
        ${picker('order', 'Sort records', { recent: 'Most recent', tokens: 'Most tokens' }, order)}</div></div>
        <div class="u-results">${table(rows, stats)}</div>
      </section>
      <details class="u-about"><summary>How usage is counted</summary>
      <p>Dates use local time. A prompt counts once, even when two agents reply. Each managed project attempt counts as a run. Advanced local reviews include the latest 100 completed reviews per project in this session. Subagents count when they start. Chats and projects count when created or active in the period. An agent filter only includes records with that agent.</p>
      <p>Token counts include reported input and output, including subagents. Share compares a row with the token total above. A dash means no count is available. Deleting history removes it here, too. Demos and work outside L-Bridge aren’t counted. The Share % chart divides each period’s tokens by agent.</p>
      <p>Plan % plots the latest reading per minute in each current limit window during this session. A new window starts a new line. Select a point to see its time and percentage. The Plan usage panel always shows both current readings, independent of filters. The average weights the two plans equally. API billing and local models have separate limits.</p>
      </details>
    </div>`;
    const next = tpl.content.firstElementChild;
    if (host.firstElementChild?.classList.contains('u-inner')) reconcile(host.firstElementChild, next);
    else host.replaceChildren(next);
  }
  async function load() {
    const host = mount();
    if (!host || host.hidden) return;
    const turn = ++serial;
    if (!host.firstElementChild) host.innerHTML = '<p role="status" class="u-empty">Reading local usage…</p>';
    try {
      const value = await api('easy/report', {});
      if (turn !== serial || mount() !== host || host.hidden) return;
      report = value;
      draw();
    } catch (e) {
      if (turn !== serial || mount() !== host || host.hidden) return;
      report = null;
      host.innerHTML = `<div class="u-empty"><p role="alert">${esc(e.message || 'Could not open usage.')}</p><button type="button" class="btn" data-u-retry>Try again</button></div>`;
    }
  }
  function leave() {
    serial++;
    refreshing?.abort();
    refreshing = null;
    feedback = '';
    report = null;
    chartRows = [];
    planRows = [];
    planSelection = null;
    highlight = -1;
    query = '';
    limit = 20;
    mount()?.replaceChildren();
  }
  async function check() {
    if (refreshing) {
      refreshing.abort();
      return;
    }
    const control = new AbortController();
    refreshing = control;
    try {
      feedback = 'Checking your signed-in Codex account…';
      draw();
      const out = await api('runner/usage', { confirm: true }, control.signal);
      if (control !== refreshing) return;
      feedback = out.windows?.length ? 'Usage updated.' : 'No current plan limit reported.';
      await refresh();
    } catch (e) {
      if (control === refreshing) feedback = control.signal.aborted ? 'Check cancelled.' : e.message;
    } finally {
      if (control === refreshing) {
        refreshing = null;
        draw();
      }
    }
  }
  function choose(i, focus = false) {
    const host = mount();
    if (!host || !chartRows[i]) return;
    highlight = i;
    for (const b of host.querySelectorAll('[data-u-day]')) {
      const chosen = Number(b.dataset.uDay) === i;
      b.tabIndex = chosen ? 0 : -1;
      b.setAttribute('aria-pressed', String(chosen));
      if (focus && chosen) b.focus({ preventScroll: true });
    }
    $('#u-day-note').textContent = description(chartRows[i]);
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest('#usage-root button');
    if (!b) return;
    const d = b.dataset;
    if (d.uPlan === 'claude') {
      claudeMeterDialog();
      return;
    }
    if (d.uPlan === 'chatgpt') {
      check();
      return;
    }
    if ('uRetry' in d) {
      load();
      return;
    }
    if ('uDay' in d) {
      choose(Number(d.uDay));
      return;
    }
    if (d.uScope) {
      scope = d.uScope;
      limit = 20;
      draw();
    }
    if (d.uMetric) {
      metric = d.uMetric;
      planSelection = null;
      draw();
    }
    if ('uMore' in d) {
      const i = limit;
      limit += 20;
      draw();
      mount().querySelectorAll('tbody button')[i]?.focus();
    }
  });
  document.addEventListener('keydown', (e) => {
    const b = e.target.closest('#usage-root [data-u-day]');
    if (!b) return;
    const i = Number(b.dataset.uDay),
      last = chartRows.length - 1;
    const to = { Home: 0, End: last, ArrowLeft: Math.max(0, i - 1), ArrowRight: Math.min(last, i + 1) };
    if (!Object.hasOwn(to, e.key)) return;
    e.preventDefault();
    choose(to[e.key], true);
  });
  document.addEventListener('pointerover', (e) => {
    const b = e.target.closest('#usage-root [data-u-day]');
    if (b && e.pointerType === 'mouse')
      $('#u-day-note').textContent = description(chartRows[Number(b.dataset.uDay)]);
  });
  document.addEventListener('pointerout', (e) => {
    const b = e.target.closest('#usage-root .u-bars');
    if (b && !b.contains(e.relatedTarget))
      $('#u-day-note').textContent = description(chartRows[highlight]) || guideText();
  });
  document.addEventListener('change', (e) => {
    switch (e.target.id) {
      case 'u-agent':
        agent = e.target.value;
        break;
      case 'u-range':
        range = Number(e.target.value);
        break;
      case 'u-order':
        order = e.target.value;
        break;
      default:
        return;
    }
    highlight = -1;
    planSelection = null;
    limit = 20;
    draw();
  });
  document.addEventListener('input', (e) => {
    if (e.target.id !== 'u-filter') return;
    query = e.target.value;
    limit = 20;
    draw();
  });
  return { refresh: load, leave };
})();
