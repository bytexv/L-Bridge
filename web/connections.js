'use strict';

// Only provider names, operation names and an approved runner fingerprint
// cross the browser boundary. Key entry lives in a separate OS dialog.
const providers = [
  { agent: 'claude', service: 'Anthropic', app: 'Claude', cli: 'Claude Code' },
  { agent: 'chatgpt', service: 'OpenAI', app: 'Codex', cli: 'Codex' },
];
function desktopPanel(compact = false) {
  if (!state.platform) return '';
  if (!['darwin', 'windows'].includes(state.platform))
    return '<p class="hint">Open each supported host yourself or use Team &amp; tools for managed CLI runs.</p>';
  return `<section class="desktop-launch" aria-label="Open desktop apps">
    <div>${compact ? '<p>Already connected? Open a chat.</p>' : '<h3>Open desktop apps</h3><p>You send the starter in each chat. Codex may appear as ChatGPT.</p>'}</div>
    <div class="actions">
      ${providers.map((p) => `<button type="button" class="btn" data-launch="${p.agent}">${p.app} ${icon('arrow', 14)}</button>`).join('')}
      <button type="button" class="btn" data-launch="both">Open both</button>
    </div>
    <small class="launch-result" data-preserve role="status"></small>
  </section>`;
}
function credentialsPanel() {
  const vault = { darwin: 'Keychain', windows: 'Credential Manager' }[state.platform];
  return `<section class="settings-block provider-panel" aria-labelledby="keys-heading">
    <h3 id="keys-heading">Provider API keys <span class="note">Optional</span></h3>
    <p>Use CLI sign-in or authorize a key for managed runs. API usage may be billed separately. Check connections tests CLI sign-in only.</p>
    ${providers
      .map((p) => {
        const mode = state.provider_modes?.[p.agent] || 'CLI sign-in';
        return `<div class="provider-row">
        <div><b>${p.service}</b><small role="status" data-mode="${p.agent}">${esc(mode)}</small></div>
        <div class="actions" role="group" aria-label="${p.service} key">
          ${
            vault
              ? `<button class="btn small" data-auth="save" data-provider="${p.agent}">Save in ${vault}</button>
          <button class="btn small" data-auth="unlock" data-provider="${p.agent}">Use saved</button>`
              : ''
          }
          <button class="btn small" data-auth="session" data-provider="${p.agent}">Session only</button>
          ${mode === 'CLI sign-in' ? '' : `<button class="btn small" data-auth="disable" data-provider="${p.agent}">Use CLI sign-in</button>`}
          ${vault ? `<button class="btn small" data-auth="remove" data-provider="${p.agent}">Remove key</button>` : ''}
        </div>
      </div>`;
      })
      .join('')}
    <p class="note">Enter keys only in the masked system dialog. Session access lasts until you stop L-Bridge, even after closing this window. ${vault ? 'If saving fails, the key stays in memory for this session. After restarting, choose Use saved to authorize it again.' : 'This platform supports session use only with a system password dialog.'}</p>
    <p class="key-result" role="status" data-preserve></p>
  </section>`;
}

async function launchHosts(button) {
  const group = button.closest('.desktop-launch');
  const status = group.querySelector('.launch-result');
  const chosen = providers.filter(
    (p) => button.dataset.launch === 'both' || p.agent === button.dataset.launch,
  );
  const buttons = [...group.querySelectorAll('button')];
  buttons.forEach((b) => (b.disabled = true));
  status.textContent = 'Requesting desktop launch…';
  const results = [];
  try {
    for (const { agent, app } of chosen) {
      try {
        await api('local-app', { op: 'open', agent });
        results.push(app + ' launch requested.');
      } catch {
        results.push('Could not open ' + app + '. Check your installation or use Team & tools.');
      }
    }
    status.textContent = results.join(' ');
    if (!group.isConnected) toast(status.textContent);
  } finally {
    buttons.forEach((b) => (b.disabled = false));
  }
}

async function changeCredential(button) {
  const agent = button.dataset.provider,
    op = button.dataset.auth;
  const { service, cli } = providers.find((p) => p.agent === agent);
  const group = button.closest('.provider-panel'),
    status = group.querySelector('.key-result');
  if (connectionDirty && !['remove', 'disable'].includes(op)) {
    status.textContent = 'Save your connection changes before authorizing a runner.';
    return;
  }
  if (
    op === 'remove' &&
    !confirm(
      `Remove the saved ${service} key from this profile and disable its session access? This does not revoke the key with ${service}.`,
    )
  )
    return;
  const buttons = [...group.querySelectorAll('button')];
  buttons.forEach((b) => (b.disabled = true));
  status.textContent = 'Checking ' + service + ' access…';
  try {
    let result = await api('local-app', { agent, op });
    if (result.approval) {
      const action =
        op === 'unlock'
          ? 'Use the saved key'
          : op === 'session'
            ? 'Use a key for this session'
            : 'Save or replace the key in the OS vault';
      if (
        !confirm(
          `${action} for ${cli}?\n\nOnly approve a trusted runner. It will receive the ${service} key for managed runs in this session.\n\n${result.paths.join('\n')}`,
        )
      ) {
        status.textContent = 'Cancelled. No changes made.';
        return;
      }
      status.textContent =
        op === 'unlock' ? 'Waiting for vault access…' : 'Enter the key in the system dialog…';
      result = await api('local-app', { agent, op, approved: result.approval });
      if (result.approval) throw Error('The selected runner changed. Review it again.');
    }
    status.textContent = op === 'remove' ? service + ' key removed.' : service + ' · ' + result.status;
    if (!group.isConnected) toast(status.textContent);
  } catch (e) {
    status.textContent = e.message;
    if (!group.isConnected) toast(e.message);
  } finally {
    buttons.forEach((b) => (b.disabled = false));
    await refresh();
  }
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (b?.dataset.launch) launchHosts(b);
  if (b?.dataset.auth) changeCredential(b);
});
function hostConfig(agent) {
  const command = state.executable,
    args = ['--mcp', '--agent', agent, '--data-dir', state.data_dir];
  if (agent === 'chatgpt') {
    return `[mcp_servers.l-bridge]\ncommand = ${JSON.stringify(command)}\nargs = ${JSON.stringify(args)}\ntool_timeout_sec = 125\ndefault_tools_approval_mode = "prompt"`;
  }
  return JSON.stringify({ mcpServers: { 'l-bridge': { command, args } } }, null, 2);
}
function starter() {
  const g = current();
  const { starter } = g ? workspaceUI.runOptions(g) : {};
  const plan = starter
    ? `Cross-check. ${name(starter)} prepares the work and hands it over for ${name(starter === 'claude' ? 'chatgpt' : 'claude')} to check independently. If you are checking, wait for actual work and report any concrete issues.`
    : 'Each agent should claim and build a complementary part of the same deliverable.';
  return `Use L-Bridge to ${g && !g.demo ? 'join goal ' + g.id : 'find the goal I select. Ask me if it is unclear which one to join'}. Read the goal and confirm your role. Use only the approved bridge tools for shared work. Respect the goal’s access, pause and action limits and the host’s approvals. ${plan} Sync new messages with the cursor, build on your partner’s work, send evidence and next steps through bridge_send with kind="handoff" and keep one shared summary. Review the artifacts and evidence before confirming completion. After three empty waits, yield and tell me which host needs to resume.`;
}
function connections() {
  const g = current();
  return `<div class="page-heading"><div><h1>Desktop connections</h1>
    <p class="subtext">Keep your own chats and tool approvals. L-Bridge shares the selected goal through local MCP.</p></div></div>
    ${desktopSetupPanel()}
    ${desktopPanel()}
    <details class="manual-guides" ${['windows','darwin'].includes(state.platform) ? '' : 'open'}>
    <summary>Manual setup and host guides</summary>
    <div class="connect-grid host-guides">
      ${providers
        .map(({ app, agent }) => {
          const claude = agent === 'claude';
          const config = claude ? 'claude_desktop_config.json' : '~/.codex/config.toml';
          return `<section class="connect-card">
          <div class="agent">${avatar(agent)}<div><h2>${app}</h2><p class="subtext">${claude ? 'Claude Desktop' : 'Codex in the OpenAI desktop app'}</p></div></div>
          <p>${claude ? 'In Claude Desktop, use the local MCP configuration for this computer. Merge the l-bridge entry into mcpServers.' : 'Add the l-bridge table to your Codex configuration for a local project. Use a local desktop chat with MCP support.'}</p>
          <details><summary>View ${claude ? 'JSON' : 'TOML'} setup</summary>
            <p>Keep existing servers in <code>${config}</code>. Update any previous l-bridge entry in place. Restart the host and enable L-Bridge.</p>
            <pre class="code">${esc(hostConfig(agent))}</pre>
          </details>
          <button class="btn small" data-copy-config="${agent}">${icon('copy', 13)}Copy ${claude ? 'Claude JSON' : 'Codex TOML'}</button>
          <a href="${claude ? 'https://support.claude.com/en/articles/10949351-getting-started-with-local-mcp-servers-on-claude-desktop' : 'https://developers.openai.com/codex/mcp/'}" target="_blank" rel="noopener">MCP guide ↗</a>
        </section>`;
        })
        .join('')}
    </div></details>
    <section class="settings-block handoff">
      <h3>${g && !g.demo ? 'Hand off “' + esc(g.title) + '”' : 'Choose a goal to hand off'}</h3>
      <p>${g && !g.demo ? 'Paste this starter into each connected chat, review it and send it yourself. Each app controls its own turns and approvals.' : 'Create a goal or select one in the sidebar. The demo cannot accept work.'}</p>
      ${g && !g.demo ? `<details><summary>Review starter</summary><p>${esc(starter())}</p></details><button class="btn dark" data-action="prompt">${icon('copy')}Copy host starter</button>` : '<button class="btn dark" data-action="new">Create goal</button>'}
    </section>
    ${state.platform === 'windows' ? '<section class="settings-block"><h3>Moving from a Windows plugin?</h3><p>Older plugins include a separate EXE. Keep a backup, remove the old connection in its host and use Connect my apps with this EXE. Fully quit and reopen the host. Use one connection per host.</p></section>' : ''}
    <section class="settings-block"><h3>Need L-Bridge to start the work?</h3><p>Start Team runs local command-line agents. Your desktop chats stay separate. Both workflows can send task context to model providers.</p><button class="btn" data-page="runners">Set up CLI runs →</button></section>`;
}
