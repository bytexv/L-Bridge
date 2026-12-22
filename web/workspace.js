'use strict';

// Dashboard-only views. Status comes from the current goal and the latest
// explicit runner check. Preview uses Cue's existing plain-text reader.
const workspaceUI = (() => {
  const access = {
    read: ['Read only', 'Agents can inspect the folder and suggest changes. Bridge file saves and commands are off.'],
    files: ['Read + write files', 'Agents can read, create and replace files in this folder. Commands are off.'],
    commands: ['Files + commands', 'Agents can save files and run programs with your OS permissions. Commands can affect files outside this folder.'],
  };
  const modeName = (g) => g.demo ? 'Sample · Read only' : access[g.mode]?.[0] || 'Unknown access';
  const modeSummary = (mode) => access[mode]?.[1] || '';
  const clock = (time) => new Date(time).toLocaleTimeString([], {hour:'2-digit', minute:'2-digit', second:'2-digit'});
  const other = (a) => a === 'claude' ? 'chatgpt' : 'claude';
  // Go saves UTC timestamps with nanoseconds. Date.parse alone makes
  // two quick bridge writes in the same millisecond indistinguishable.
  function newestFirst(a, b) {
    const delta = (Date.parse(b.time) || 0) - (Date.parse(a.time) || 0);
    if (delta) return delta;
    const fraction = (time) => Number((/\.(\d{1,9})Z$/.exec(time)?.[1] || '').padEnd(9, '0'));
    return fraction(b.time) - fraction(a.time) || (b.seq || 0) - (a.seq || 0);
  }

  // The selection is a draft until Start Team. Each goal remembers its
  // own choice while navigating, and Continue defaults to the last run.
  const choices = [['together','Work together'], ['claude','Cross-check · Claude first'], ['chatgpt','Cross-check · Codex first']];
  function runLabel(t) {
    const order = t?.style === 'crosscheck' ? t.starter : 'together';
    return choices.find(([key]) => key === order)?.[1] || 'Managed run';
  }
  const pendingModes = new Map();
  function selectedMode(g) {
    if (g.team?.status !== 'running' && pendingModes.has(g.id)) return pendingModes.get(g.id);
    return g.team?.style === 'crosscheck' ? g.team.starter : 'together';
  }
  function runOptions(g) {
    const order = selectedMode(g);
    return order === 'together' ? { style: 'together' } : { style: 'crosscheck', starter: order };
  }
  function description(order) {
    return order === 'together'
      ? 'Both agents work in parallel on different parts of one result.'
      : `${name(order)} goes first. ${name(other(order))} checks the work after each handoff.`;
  }
  function runControls(g) {
    if (g.demo || g.status === 'completed') return '';
    const order = selectedMode(g);
    const active = g.team?.status === 'running';
    const solo = active && g.team?.solo_agent;
    const mode = active ? `<b>${solo ? 'Auto switch' : runLabel(g.team)}</b>`
      : `<label for="team-mode">Team mode</label><select id="team-mode" aria-describedby="mode-description">
        ${choices.map(([key,label]) => `<option value="${key}" ${key === order ? 'selected' : ''}>${label}</option>`).join('')}</select>`;
    return `<div class="team-controls">${mode}
        <span id="mode-description">${solo ? esc(name(solo)) + ' is continuing alone.' : esc(description(order))}</span>
        <div class="actions"><button type="button" class="btn team-start" data-action="${active ? 'team-stop' : g.team ? 'team-continue' : 'team-start'}">${icon(active ? 'pause' : 'play')}${active ? 'Stop Team' : g.team ? 'Continue task' : 'Start Team'}</button>${helpIcon('start')}</div>
      </div>`;
  }
  document.addEventListener('change', (e) => {
    if (e.target.id !== 'team-mode') return;
    const g = current();
    if (!g || g.demo || g.team?.status === 'running') return;
    pendingModes.set(g.id, e.target.value);
    $('#mode-description').textContent = description(e.target.value);
  });
  async function start(g, resume) {
    await api(resume ? 'team/continue' : 'team/start', { goal_id: g.id, ...runOptions(g) });
    pendingModes.delete(g.id);
  }

  function wireAccess(form) {
    const field = form?.elements.mode;
    const hint = form?.querySelector('[data-access-guide]');
    if (!field || !hint) return;
    const update = () => {
      hint.textContent = modeSummary(field.value);
      hint.dataset.accessGuide = field.value;
    };
    field.onchange = update;
    update();
  }

  function runnerState(a, installed) {
    const checked = checks.find((c) => c.agent === a);
    const mode = state.provider_modes?.[a] || 'CLI sign-in';
    if (checked && !checked.installed || !checked && installed === false) return 'Setup needed';
    if (mode !== 'CLI sign-in') return mode + ' · Unverified';
    if (checked) return checked.authenticated ? 'Signed in' : 'Check sign-in';
    return installed ? 'Installed · Check sign-in' : 'Not checked';
  }

  function setup(g) {
    const live = g && !g.demo;
    const checked = checks.length > 0;
    const ready = checks.length === 2 && checks.every((c) => c.authenticated && state.provider_modes?.[c.agent] === 'CLI sign-in');
    return `<section class="setup-path" aria-label="Runner setup">
      <h2>Run a team in a folder</h2>
      <ol>
        <li><b>Install the runners</b><span>Claude Code runs Claude. Codex runs ChatGPT. L-Bridge needs both command-line tools even if you use the desktop apps.</span></li>
        <li><b>Sign in and check</b><span>Use each tool’s own sign-in. Check connections runs version and CLI sign-in checks. It sends no goal and does not validate API keys.</span></li>
        <li><b>Choose a folder and access</b><span>${live ? esc(g.title) + ' · ' + esc(modeName(g)) + '. ' + esc(modeSummary(g.mode)) : 'A blank folder field creates a new local folder. Choose Read + write files to allow saves without commands.'}</span></li>
      </ol>
      <div class="setup-next"><span role="status">${ready ? 'Both CLI checks passed. Model access and usage limits still apply.' : checked ? 'Check the runner details below. Start Team uses both runners unless Auto switch is enabled.' : 'Check for existing installations before installing anything.'}</span>
        ${live ? `<button type="button" class="text-link" data-goal="${esc(g.id)}">Back to project</button>
        <button type="button" class="text-link" data-page="settings">Review access</button>`
        : '<button type="button" class="text-link" data-page="bridge">New project</button>'}
      </div></section>`;
  }

  function startFailure(g, error) {
    showModal(`<div class="modal-head"><h2>Team couldn’t start</h2>
      <button type="button" class="modal-close" data-action="close" aria-label="Close">×</button></div>
      <p>${esc(error)}</p>
      <p>Check Claude Code and Codex under Team &amp; tools. If either is installed somewhere else, review its full executable path in Advanced agent settings.</p>
      <div class="folder">${esc(g.root)}</div><p>${esc(modeName(g))} · ${esc(modeSummary(g.mode))}</p>
      <div class="modal-actions"><button type="button" class="btn" data-action="close">Back</button>
      <button type="button" class="btn dark" data-page="runners">Set up runners</button></div>`);
  }

  // Show the most recent observable work and any active claim, including
  // desktop agents which have no managed runner stream.
  function agentWork(g, a) {
    const active = g.tasks.filter((t) => t.owner === a && t.status === 'doing');
    const msg = g.messages.findLast((m) => m.agent === a && !['role', 'status'].includes(m.kind));
    const event = g.team?.events?.findLast((e) => e.agent === a);
    const streaming = g.team?.status === 'running' && event && (!msg || Date.parse(event.time) > Date.parse(msg.time));
    const latest = streaming ? event.text : msg?.summary || msg?.body;
    const time = streaming ? event.time : msg?.time;
    const label = `${active.length ? 'Current task · ' + esc(active[0].title) + (active.length > 1 ? ' +' + (active.length-1) : '') : ''}`;
    const activity = latest ? `<p class="turn-summary" title="${esc(latest)}"><time>${esc(clock(time))}</time> · ${esc(latest)}</p>` : '';
    return `${label ? `<p class="work-claim">${label}</p>` : ''}${activity}`;
  }

  function handoffs(g) {
    const rows = g.messages.filter((m) => m.kind === 'handoff');
    if (!rows.length) return '';
    const latest = rows.at(-1);
    function path(m) {
      const receipt = m.peer_sync ? m.peer_prompt ? 'Included in peer sync and prompt' : 'Included in peer sync'
        : m.peer_prompt ? 'Included in peer prompt' : 'Shared';
      return `<b>${esc(name(m.agent))} → ${esc(name(other(m.agent)))}</b> <span>${receipt}</span>`;
    }
    return `<details class="handoff-list"><summary>${path(latest)}<span>${esc(latest.summary)}</span><small>View all (${rows.length})</small></summary>
      <ol>${rows.slice().reverse().map((m) => `<li id="handoff-${m.seq}">
        ${path(m)}<time>${esc(clock(m.time))}</time><p>${esc(m.summary)}</p>
        ${m.body !== m.summary ? `<details><summary>Full handoff</summary><p>${esc(m.body)}</p></details>` : ''}</li>`).join('')}</ol>
      </details>`;
  }

  function lineRange(start, count) {
    return count === 1 ? 'line ' + start : 'lines ' + start + '–' + (start + count - 1);
  }
  function changeSummary(change) {
    if (!change) return 'Saved · No earlier comparison';
    const verb = change.action === 'created' ? 'Created' : 'Updated';
    const details = [verb, (change.previous_hash ? formatBytes(change.before) + ' → ' : '') + formatBytes(change.after)];
    if (change.lines?.length) {
      if (change.range_only) {
        const part = change.lines[0];
        details.push('Affected ' + lineRange(part.new, part.added));
      } else {
        const n = (field) => change.lines.reduce((sum, row) => sum + row[field], 0);
        details.push('+' + n('added') + ' / −' + n('removed') + ' lines');
      }
    }
    return details.join(' · ');
  }

  function spans(change) {
    return change.lines?.map((part) => {
      if (change.range_only) return 'Broad range only. Unchanged lines may be included.';
      if (!part.removed) return 'Added ' + lineRange(part.new, part.added);
      if (!part.added) return 'Removed former ' + lineRange(part.old, part.removed);
      return 'Replaced former ' + lineRange(part.old, part.removed) + ' with ' + lineRange(part.new, part.added);
    }).join(' · ') || 'Only byte counts are available.';
  }

  function files(g) {
    const records = new Map();
    for (const m of g.messages) {
      if (!m.change) continue;
      const path = m.change.path;
      if (!records.has(path)) records.set(path, []);
      records.get(path).push(m);
    }
    const saved = g.artifacts.map((a) => ({ ...a, seq: records.get(a.path)?.at(-1)?.seq })).sort(newestFirst);
    return `<div class="artifact-list">
      <div class="saved-head"><strong>Saved files · ${saved.length}</strong>
        ${g.demo ? '' : `<button class="btn small" data-action="folder">Open folder ${icon('arrow', 13)}</button>`}</div>
      <p class="note">Only changes saved through L-Bridge are recorded. Commands and other apps may change files separately. Preview checks the file on disk.</p>
      ${saved.map((a) => {
        const history = (records.get(a.path) || []).slice().reverse();
        const latest = history[0]?.change;
        return `<article class="artifact saved-file">
          <div class="saved-path">${icon('file', 18)}<b>${esc(a.path)}</b></div>
          <div class="saved-delta">${esc(changeSummary(latest))}</div>
          <p class="note">${esc(name(a.agent))} · ${esc(new Date(a.time).toLocaleString())} · ${esc(a.hash.slice(0,12))}</p>
          <div class="actions">
            <button type="button" class="btn small" data-preview-path="${esc(a.path)}">Preview changes</button>
            <button type="button" class="btn small" data-copy-path="${esc(a.path)}">Copy path</button>
          </div>
          ${history.length ? `<details><summary>Save history (${history.length})</summary>${history.map((m) =>
            `<section><b>${esc(changeSummary(m.change))}</b>
              <p>${esc(spans(m.change))}</p><small>${esc(name(m.agent))} · ${esc(new Date(m.time).toLocaleString())} · ${esc(m.change.hash.slice(0,12))}</small>
            </section>`).join('')}</details>` : ''}
        </article>`;
      }).join('') || `<div class="empty">${icon('folder', 35)}<h3>No saved files yet</h3>
        <p>${g.mode === 'read' ? 'This project is read only. Review workspace access to allow saves.' : 'Files will appear here after an agent saves a change through the bridge.'}</p>
        ${g.mode === 'read' && !g.demo ? '<button class="btn small" data-page="settings">Review access</button>' : ''}</div>`}
    </div>`;
  }

  // Keep the user's place while another agent writes. Do not poll the
  // filesystem or replace the contents of an open preview without a click.
  function checkPreview() {
    const box = modal.open && modal.querySelector('.change-preview');
    if (!box) return;
    const g = current();
    if (!g || g.id !== box.dataset.project) {
      modal.close();
      return;
    }
    const latest = g.artifacts.find((a) => a.path === box.dataset.path);
    if (!latest || latest.hash !== box.dataset.digest || (latest.time || '') !== box.dataset.time) {
      const note = box.querySelector('.change-check');
      if (!note.dataset.outdated) {
        note.dataset.outdated = 'true';
        note.textContent = 'A newer bridge save is available. This preview shows the previous version. Reload to see the latest changes.';
      }
    }
  }

  async function preview(g, path) {
    const artifact = g.artifacts.find((a) => a.path === path);
    if (!artifact) return;
    const change = g.messages.findLast((m) => m.change?.path === path && m.change.hash === artifact.hash)?.change;
    showModal(`<div class="change-preview" data-project="${esc(g.id)}" data-path="${esc(path)}"
      data-digest="${esc(artifact.hash)}" data-time="${esc(artifact.time || '')}">
      <div class="modal-head"><h2>${esc(path)}</h2><button type="button" class="modal-close" data-action="close" aria-label="Close">×</button></div>
      <p class="note">${esc(changeSummary(change))} · ${esc(name(artifact.agent))}</p>
      <p class="change-check" role="status">Checking the current file…</p>
      <div class="change-body"></div>
      <div class="modal-actions"><button type="button" class="btn" data-preview-path="${esc(path)}">Reload preview</button>
      <button class="btn" data-action="folder">Open folder ${icon('arrow', 13)}</button>
      <button class="btn dark" data-action="close">Done</button></div></div>`);
    const box = modal.querySelector('.change-body');
    const check = box.previousElementSibling;
    try {
      const file = await api('spc/preview', { goal_id:g.id, kind:'file', key:path });
      if (!modal.open || !box.isConnected) return;
      const same = file.file_hash === artifact.hash;
      delete check.dataset.outdated;
      check.textContent = same ? 'Matches the last bridge save.' : 'Changed on disk since the last bridge save. Showing current text without highlights.';
      const regions = same && change?.lines || [];
      const lines = file.text.split('\n');
      if (lines.at(-1) === '') lines.pop();
      const jump = regions.length > 1;
      const lineCount = 1200;
      const navigation = lines.length <= lineCount ? '' : `<div class="change-pages">
        <span role="status"></span>
        <button type="button" class="btn small" data-earlier>Previous lines</button>
        <button type="button" class="btn small" data-later>Next lines</button>
        <button type="button" class="btn small" data-recenter>Back to edit</button>
      </div>`;
      box.innerHTML = (jump ? `<label class="change-selector">Jump to an edit
        <select data-change-region>${regions.map((part, i) => `<option value="${i}">${i+1} of ${regions.length} · ${esc(spans({ lines: [part] }))}</option>`).join('')}</select></label>`
        : same && change ? `<p>${esc(spans(change))}</p>` : '') + navigation + '<div class="change-page"></div>';
      const page = box.querySelector('.change-page');
      const pages = box.querySelector('.change-pages');
      // Bound the DOM size even for many tiny lines. Recenter around the
      // chosen edit and render every piece of file content as escaped text.
      function showRegion(index, offset) {
        const focus = regions[index];
        const first = focus?.new || 1;
        const from = offset ?? Math.max(0, Math.min(first - 5, lines.length - lineCount));
        const shown = lines.slice(from, from + lineCount);
        if (pages) {
          const previous = pages.querySelector('[data-earlier]');
          const next = pages.querySelector('[data-later]');
          const center = pages.querySelector('[data-recenter]');
          pages.querySelector('span').textContent = `Lines ${from+1}–${from+shown.length} of ${lines.length}`;
          previous.disabled = !from;
          next.disabled = from + shown.length >= lines.length;
          center.hidden = !focus || offset == null;
          previous.onclick = () => showRegion(index, Math.max(0, from - lineCount));
          next.onclick = () => showRegion(index, from + lineCount);
          center.onclick = () => {
            showRegion(index);
            page.querySelector('pre')?.focus({preventScroll:true});
          };
        }
        page.innerHTML = (shown.length ? `<pre class="file-lines" role="region" aria-label="Current file text" tabindex="0">${shown.map((line,i) => {
          const n = from+i+1;
          const inside = regions.some((r) => n >= r.new && n < r.new + r.added);
          const mark = inside ? change.range_only ? ' affected' : ' edited' : '';
          const deleted = focus && !focus.added && n === Math.min(lines.length, first);
          const anchor = deleted || n === first;
          const gap = deleted ? first > lines.length ? ' removed-after' : ' removed-before' : '';
          return `<span class="file-line${mark}${gap}"${anchor ? ' data-anchor' : ''}><i>${n}</i><code>${esc(line)}</code></span>`;
        }).join('')}</pre>` : '<p>This file is empty.</p>');
        const pre = page.querySelector('pre'), active = pre?.querySelector('[data-anchor]');
        if (offset != null) pre?.focus({preventScroll:true});
        else if (active) pre.scrollTop = Math.max(0, active.offsetTop - 60);
      }
      showRegion(0);
      if (jump) box.querySelector('[data-change-region]').onchange = (e) => showRegion(Number(e.target.value));
    } catch (error) {
      if (box.isConnected) check.textContent = 'Preview unavailable. ' + error.message;
    } finally {
      if (box.isConnected) checkPreview();
    }
  }

  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-copy-path], [data-preview-path]');
    const g = current();
    if (!b || !g || g.demo) return;
    if (b.dataset.copyPath) await copy(b.dataset.copyPath, 'Relative path copied');
    if (b.dataset.previewPath) await preview(g, b.dataset.previewPath);
  });
  return { newestFirst, checkPreview, runControls, runOptions, runLabel, start, modeName, modeSummary, wireAccess, runnerState, setup, startFailure, agentWork, handoffs, files };
})();
