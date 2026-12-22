'use strict';
let checks = [],
  connectionResults = {},
  connectionDraft = null,
  connectionDirty = false;
function teamPanel(g) {
  const t = g.team;
  if (g.demo || !t) return '';
  const agents = ['claude', 'chatgpt'];
  const status = (r) => ({
    running: 'Managed run', completed: 'Complete', stopped: 'Stopped', error: 'Needs attention',
    limited: 'Round limit reached', waiting: 'Waiting for direction', paused: 'Paused',
  })[r.status] || r.status;
  const usage = (r, a, fallback) => {
    const u = tokenRows(a, [r]);
    return u ? u.total.toLocaleString() + ' tokens' : fallback;
  };
  const previous = (r) => `<section>
    <b>${esc(workspaceUI.runLabel(r))}</b> · ${esc(status(r))}
    <div>${esc(new Date(r.started).toLocaleString())}${r.solo_agent ? ' · Auto switch → ' + esc(name(r.solo_agent)) : ''}</div>
    ${agents.map((a) => `<div>${esc(providerTitle[a])} · ${esc(modelLabel(a, r.agents?.[a]?.requested_model))} · ${usage(r,a,'Unreported')}</div>`).join('')}
    ${r.error ? `<p>${esc(r.error)}</p>` : ''}
  </section>`;
  const events = t.events || [];
  return `<section class="team-panel">
    <div class="team-top">
      <div class="team-title">
        <span class="dot ${t.status === 'running' ? 'active' : ''}"></span><b>${esc(status(t))}</b>
        <span class="run-mode">${esc(workspaceUI.runLabel(t))} · Round ${t.round} / ${t.max_rounds}</span>
      </div>
      <span class="note">${agents.map((a) => esc(providerTitle[a])+' '+usage(t,a,'—')).join(' · ')}</span>
    </div>
    ${t.solo_agent ? `<p class="hint"><b>Auto switch → ${esc(name(t.solo_agent))}</b> · ${esc(name(t.failed_agent))} is unavailable for this attempt. The remaining agent has the shared goal and unfinished tasks. Completion has no second-agent review.</p>` : ''}
    ${t.error ? `<p class="${t.status === 'error' ? 'team-error' : 'run-result'}">${esc(t.error)}</p>` : ''}
    ${t.status === 'error' ? '<p>Check runner activity and review any uncertain edits before continuing. <button type="button" data-page="runners" class="text-link">Check runner setup</button></p>' : ''}
    ${g.run_history?.length ? `<details class="run-history"><summary>Previous attempts (${g.run_history.length})</summary>
      ${g.run_history.slice().reverse().map(previous).join('')}</details>` : ''}
    <details class="run-details"><summary>Runner activity <span>${events.length} ${events.length === 1 ? 'event' : 'events'}</span></summary>
      <div class="runner-log" tabindex="0" role="region" aria-label="Run events">
        ${events.map((e) => `<div><time>${esc(new Date(e.time).toLocaleTimeString())}</time><b>${esc(name(e.agent))}</b><span>${esc(e.text)}</span></div>`).join('')}
      </div>
    </details>
  </section>`;
}
function runners() {
  const cfg = connectionDraft ||
      state.settings || { claude: 'claude', codex: 'codex', rounds: 8, turn_seconds: 300, servers: [] },
    g = current();
  return `<div class="page-heading"><div><h1>Team &amp; tools</h1><p class="subtext">Start Team runs Claude Code and Codex as local command-line processes.</p></div><button class="btn dark" data-action="runner-check">${icon('signal')}Check connections</button></div>
  ${workspaceUI.setup(g)}
  <button class="runner-models" data-page="models">${icon('model',20)}<span><b>Models &amp; limits</b><small>Claude · ${esc(modelLabel('claude',state.settings?.claude_model))} &nbsp; / &nbsp; ChatGPT · ${esc(modelLabel('chatgpt',state.settings?.codex_model))}</small></span>${icon('arrow')}</button>
  <section class="settings-block"><h2>Command-line agents</h2><p>Review each runner’s status and location. Provider accounts and usage limits apply.</p>
  <div class="connect-grid">${providers
    .map(({ agent: a, cli: label }) => {
      const c = checks.find((x) => x.agent === a);
      return `<div class="connect-card"><h3>${label} <span class="badge">${esc(workspaceUI.runnerState(a))}</span></h3>
    <p>${esc(c?.installed && state.provider_modes?.[a] !== 'CLI sign-in' ? 'Runner installed. This check cannot verify the selected API key.' : c?.message || 'Check connections to detect an existing installation.')}</p>
    ${c?.path ? `<div class="folder">${esc(c.path)}</div>` : ''}
    ${state.platform === 'windows' ? `<div class="actions"><button class="btn" type="button" data-setup-agent="${a}" data-setup-action="install">Install ${label}</button><button class="btn" type="button" data-setup-agent="${a}" data-setup-action="login">Sign in</button></div>` : `${state.platform === 'darwin' ? `<div class="actions"><button class="btn" type="button" data-setup-agent="${a}" data-setup-action="login">Sign in</button></div>` : ''}<p class="note">Terminal sign-in <code>${a === 'claude' ? 'claude auth login' : 'codex login'}</code></p>`}
    <a href="${a === 'claude' ? 'https://code.claude.com/docs/en/setup' : 'https://developers.openai.com/codex/cli'}" target="_blank" rel="noopener">Official setup guide ${icon('arrow',13)}</a>
    <button class="text-link runner-path" type="button" data-runner-path="${a==='claude'?'claude':'codex'}">Review path</button></div>`;
    })
    .join('')}</div>

  <p class="note">${state.platform === 'windows' ? 'Finish installation or sign-in in the Windows setup window, then return here.' : 'If a runner is missing, enter its full path in Advanced agent settings and save connections.'}</p></section>
  <section class="settings-block" id="local-setup" tabindex="-1"><h3>Local model review</h3><p>${state.offline_review ? 'Qwen3 is ready on this Mac. In a goal, choose Ask local model to review a draft offline.' : 'Run a trusted model server on this computer. In a goal, choose Ask local model, select the server and refresh its model list.'} The reply stays private until you add it to a draft and send it.</p>
   <p>Ollama uses port 11434, LM Studio uses 1234 and llama.cpp uses 8080. Use locally loaded models and check that cloud features are off. No CLI account is required.</p>
   ${g && !g.demo ? '<button type="button" class="btn" data-action="local-model">Ask local model</button>' : '<button type="button" class="btn" data-action="new">Create a goal</button>'}</section>
  ${window.credentialsPanel?.() || ''}
  <form id="runner-settings"  class="settings-block"><details><summary>Advanced agent settings</summary><div class="field-row"><div class="field"><label for="claude-path">Claude executable ${helpIcon('runners')}</label><input id="claude-path" name="claude" value="${esc(cfg.claude)}" required><small>Use claude, or its full native executable path.</small></div><div class="field"><label for="codex-path">Codex executable</label><input id="codex-path" name="codex" value="${esc(cfg.codex)}" required><small>Use codex, a native executable, or its standard npm shim.</small></div></div><div class="field-row"><div class="field"><label for="rounds">Maximum team rounds ${helpIcon('rounds')}</label><input id="rounds" name="rounds" type="number" min="1" max="40" value="${cfg.rounds}" required><small>Each round runs both agents. Stops on completion or lack of progress.</small></div><div class="field"><label for="turn-seconds">Seconds per agent turn ${helpIcon('timeout')}</label><input id="turn-seconds" name="turn_seconds" type="number" min="30" max="900" value="${cfg.turn_seconds}" required><small>Time and round limits are not dollar caps.</small></div></div>
  </details><div class="eyebrow">External tools</div><div class="mcp-heading"><div><h3>Shared MCP tools ${helpIcon('mcp')}</h3><p>One connection per app. A lease protects each read, edit, and test sequence.</p></div><button type="button" class="btn small" data-action="mcp-preset">+ Roblox Studio</button></div>
  <div class="actions"><button class="btn" type="button" data-action="mcp-add">+ Add MCP server</button></div><details><summary>Advanced MCP JSON</summary><div class="field"><label for="mcp-config">Local MCP connections</label><textarea id="mcp-config" name="servers" class="code mcp-config" spellcheck="false">${esc(JSON.stringify(cfg.servers || [], null, 2))}</textarea><small>Advanced: a JSON array of {id, name, command, args}. Trusted local stdio servers only. Commands run under your OS user; do not put passwords or keys here.</small></div></details>
  <button class="btn dark">Save connections ${icon('check')}</button><p class="note">Managed runs use your provider accounts. L-Bridge keeps its copy of your project data on this computer.</p></form>
  <section class="settings-block"><h3>Connection checks ${helpIcon('lease')}</h3>${
    (state.settings?.servers || []).length
      ? state.settings.servers
          .map((c) => {
            const st = (state.mcp_status || []).find((x) => x.id === c.id);
            return `<div class="mcp-check"><div><b>${esc(c.name)}</b><p>${esc(st?.needs_review || connectionResults[c.id] || (st?.busy ? name(st.agent) + ' is using a tool' : st?.agent ? name(st.agent) + ' holds the editing lease' : 'Ready to connect'))}</p></div><div class="actions"><button class="btn small" data-test-server="${esc(c.id)}">Test connection</button><button class="btn small" data-reset-server="${esc(c.id)}">${st?.needs_review ? 'Reviewed · reconnect' : 'Reconnect'}</button></div></div>`;
          })
          .join('')
      : '<p>Add and save an MCP connection above. In Roblox Studio, open Assistant → Manage MCP Servers → Enable Studio as MCP server.</p>'
  }<p class="note">For Roblox: leave Studio open with the target place loaded. Both agents use this shared connection; avoid additional direct connections while the team edits.</p></section>
  ${g && !g.demo ? `<form id="goal-mcp" class="settings-block"><h3>Tools for ${esc(g.title)}</h3><p>Enable the apps this goal may control. External tool calls require Files + commands access in workspace Settings.</p>${(state.settings?.servers || []).map((c) => `<label class="tool-choice"><input type="checkbox" name="server" value="${esc(c.id)}" ${(g.mcp_servers || []).includes(c.id) ? 'checked' : ''}><span>${esc(c.name)}</span></label>`).join('') || '<p>No saved connections yet.</p>'}<button class="btn dark">Save goal tools</button></form>` : ''}`;
}
function captureConnections() {
  const f = $('#runner-settings');
  if (!f) return state.settings;
  const d = Object.fromEntries(new FormData(f));
  d.rounds = Number(d.rounds);
  d.turn_seconds = Number(d.turn_seconds);
  d.servers = JSON.parse(d.servers);
  if (!Array.isArray(d.servers)) throw Error('MCP connections must be a JSON array');
  return d;
}
document.addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (b?.dataset.runnerPath) {
    const field = $('#runner-settings')?.elements[b.dataset.runnerPath];
    if (!field) return;
    field.closest('details').open = true;
    field.focus();
    field.select();
    return;
  }
  // Only manage buttons owned by this panel. Other handlers keep their
  // controls disabled while a native dialog or a request is outstanding.
  if (
    !b ||
    !(
      ['runner-check', 'mcp-add', 'mcp-preset'].includes(b.dataset.action) ||
      b.dataset.setupAgent ||
      b.dataset.testServer ||
      b.dataset.resetServer
    )
  )
    return;
  try {
    if (b.dataset.action === 'runner-check') {
      b.disabled = true;
      b.textContent = 'Checking…';
      requireSavedConnections();
      checks = (await api('runner/check', {})).checks;
      render();
    }
    if (b.dataset.action === 'mcp-preset') {
      connectionDraft = captureConnections();
      const preset = await api('mcp/preset', {});
      if (connectionDraft.servers.some((s) => s.id === preset.id)) {
        toast('Roblox Studio is already listed');
        return;
      }
      connectionDraft.servers.push(preset);
      await saveConnections(connectionDraft);
      connectionDraft = null;
      connectionDirty = false;
      await refresh(true);
      toast('Roblox saved. Keep Studio open, then click Test connection.');
    }
    if (b.dataset.setupAgent) {
      requireSavedConnections();
      b.disabled = true;
      const agent = b.dataset.setupAgent,
        action = b.dataset.setupAction;
      const direct = action === 'login' && state.platform === 'darwin';
      const controller = new AbortController();
      let pending = null;
      if (direct) {
        showModal(
          `<h2>Sign in to ${agent === 'claude' ? 'Claude Code' : 'Codex'}</h2><p>Finish in your browser. Your installed command-line app handles account access. L-Bridge never asks for your password.</p><p class="note" role="status">Waiting for sign-in… If a browser doesn’t open, use the terminal command in Team &amp; tools.</p><button type="button" class="btn" data-action="close">Cancel sign-in</button>`,
        );
        pending = modal.querySelector('button');
        modal.addEventListener('close', () => controller.abort(), { once: true });
      }
      try {
        const r = await api('runner/setup', { agent, action }, controller.signal);
        if (pending?.isConnected && modal.open) modal.close();
        toast(r.message);
      } finally {
        if (pending?.isConnected && modal.open) modal.close();
      }
    }
    if (b.dataset.action === 'mcp-add') {
      connectionDraft = captureConnections();
      showModal(
        `<h2>Connect an MCP server</h2><p>Use a trusted local MCP server. Both agents share this one connection.</p><form id="mcp-add-form"><div class="field"><label for="mcp-name">Name</label><input id="mcp-name" name="name" required placeholder="My tools"></div><div class="field"><label for="mcp-command">Executable or command</label><input id="mcp-command" name="command" required placeholder="Full path to server.exe"></div><div class="field"><label for="mcp-args">Arguments — one per line</label><textarea id="mcp-args" name="args" placeholder="--stdio"></textarea></div><p class="note">This program runs as your OS user when you test or use its tools.</p><div class="actions"><button class="btn dark">Save MCP server</button><button class="btn" type="button" data-action="close">Cancel</button></div></form>`,
      );
    }
    if (b.dataset.testServer) {
      b.disabled = true;
      const r = await api('mcp/test', { server_id: b.dataset.testServer });
      connectionResults[b.dataset.testServer] = `Connected · ${r.tools.length} tools available`;
      render();
    }
    if (b.dataset.resetServer) {
      b.disabled = true;
      await api('mcp/reset', { server_id: b.dataset.resetServer });
      connectionResults[b.dataset.resetServer] = 'Disconnected. The next call will connect again.';
      await refresh(true);
    }
  } catch (err) {
    toast(err.message);
  } finally {
    b.disabled = false;
    if (b.dataset.action === 'runner-check' && b.isConnected) b.textContent = 'Check connections';
  }
});
document.addEventListener('submit', async (e) => {
  const f = e.target;
  if (!['runner-settings', 'goal-mcp'].includes(f.id)) return;
  e.preventDefault();
  const b = f.querySelector('button:not([type="button"])');
  if (b) b.disabled = true;
  try {
    if (f.id === 'runner-settings') {
      await saveConnections(captureConnections());
      connectionDraft = null;
      connectionDirty = false;
      checks = [];
      await refresh(true);
      toast('Connections saved');
    }
    if (f.id === 'goal-mcp') {
      await api('mcp/allow', { goal_id: current().id, server_ids: new FormData(f).getAll('server') });
      await refresh(true);
      toast('Goal tools saved');
    }
  } catch (err) {
    toast(err.message);
  } finally {
    if (b) b.disabled = false;
  }
});

document.addEventListener('input', (e) => {
  if (e.target.closest('#runner-settings')) connectionDirty = true;
});

function saveConnections(settings){
  const {claude_model,codex_model,...tools}=settings;
  return api('runner/settings',tools);
}

function requireSavedConnections() {
  if (connectionDirty) throw Error('Save your changes in Advanced agent settings before connecting.');
}
document.addEventListener('submit', async (e) => {
  if (e.target.id !== 'mcp-add-form') return;
  e.preventDefault();
  const button = e.target.querySelector('button');
  button.disabled = true;
  try {
    const f = new FormData(e.target),
      cfg = JSON.parse(JSON.stringify(connectionDraft || state.settings));
    let id =
      String(f.get('name'))
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 32) || 'tools';
    const base = id;
    let n = 2;
    while (cfg.servers.some((x) => x.id === id)) id = base + '-' + n++;
    cfg.servers.push({
      id,
      name: String(f.get('name')),
      command: String(f.get('command')).trim(),
      args: String(f.get('args'))
        .split(/\r?\n/)
        .filter((x) => x.length),
    });
    await saveConnections(cfg);
    connectionDraft = null;
    connectionDirty = false;
    modal.close();
    await refresh(true);
    toast('MCP server saved. Click Test connection, then enable it for your goal.');
  } catch (err) {
    toast(err.message);
  } finally {
    button.disabled = false;
  }
});

function progressPanel(g) {
  const total = g.tasks.length,
    done = g.tasks.filter((t) => t.status === 'done').length;
  const percent =
    g.status === 'completed' ? 100 : total ? Math.min(99, Math.round((done / total) * 100)) : null;
  const label = percent === null ? '—' : percent + '%';
  return `<div class="goal-progress">
    <div class="team-top"><h3>Task progress ${helpIcon('progress')}</h3><strong>${label}</strong></div>
    <progress max="100" value="${percent ?? 0}" aria-label="Estimated task progress" aria-valuetext="${percent === null ? 'No task plan' : percent + ' percent estimated, ' + done + ' of ' + total + ' tasks done'}"></progress>
    <p class="note">${g.status === 'completed' ? 'Confirmed complete' : total ? `${done} of ${total} tasks done · estimate` : 'Waiting for a task plan'}</p></div>`;
}
