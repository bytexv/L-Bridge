'use strict';

function desktopSetupPanel() {
  if (!['darwin', 'windows'].includes(state.platform)) return '';
  return `<section class="desktop-setup" id="desktop-setup" aria-labelledby="setup-title">
    <div class="setup-heading">
      <div><h2 id="setup-title">Connect my apps</h2>
        <p>Choose the apps that can use your goals. Keep control of tool approvals in each chat.</p></div>
      <div class="setup-actions" data-preserve>
        <button class="btn small" type="button" data-setup="check">Check again</button>
        <button class="btn dark" type="button" data-setup="both" hidden>Connect my apps</button>
      </div>
    </div>
    ${providers
      .map(
        ({ agent, app }) => `<div class="setup-row">
        ${avatar(agent)}
        <div class="setup-name"><h3>${app}${agent === 'claude' ? ' Desktop' : ''}</h3>
        <span class="adapter-state ${state.desktop_recent?.[agent] ? 'recent' : ''}"><span aria-hidden="true"></span>${state.desktop_recent?.[agent] ? 'Responded in the last 25s' : 'Waiting for app'}</span></div>
        <div class="setup-status" data-preserve data-host="${agent}" role="status">Checking settings…</div>
        <div class="setup-button" data-preserve><button class="btn small" type="button" data-setup="${agent}" hidden></button></div>
      </div>`,
      )
      .join('')}
    <div class="setup-foot" data-preserve>
      <p role="status" id="setup-message">Keep L-Bridge in a permanent folder. If you installed a plugin, use one connection per app.</p>
      <details id="backup-info" hidden><summary>Backup locations</summary><pre class="code"></pre></details>
    </div>
  </section>`;
}

const mountedDesktop = new WeakSet();
function mountDesktopSetup(panel) {
  if (!panel || mountedDesktop.has(panel)) return;
  mountedDesktop.add(panel);
  const buttons = [...panel.querySelectorAll('[data-setup]')];
  const button = (agent) => buttons.find((b) => b.dataset.setup === agent);
  const status = panel.querySelector('#setup-message');
  const backups = panel.querySelector('#backup-info');
  const reviews = new Map();
  const heading = (agent) => (agent === 'claude' ? 'Claude Desktop' : 'Codex');
  const disable = (busy) => buttons.forEach((b) => (b.disabled = busy));
  async function read() {
    disable(true);
    reviews.clear();
    await Promise.all(
      providers.map(async ({ agent }) => {
        const text = panel.querySelector(`[data-host="${agent}"]`);
        const action = button(agent);
        try {
          const result = await api('desktop-setup', { agent, op: 'review' });
          reviews.set(agent, result);
          text.textContent = result.message;
          text.dataset.status = result.status;
          action.hidden = !result.action;
          action.textContent = result.action === 'connect' ? 'Set up' : 'Remove';
          action.setAttribute('aria-label', action.textContent + ' ' + heading(agent) + ' MCP');
        } catch (e) {
          text.textContent = e.message;
          text.dataset.status = 'conflict';
          action.hidden = true;
        }
      }),
    );
    button('both').hidden = false;
    disable(false);
  }

  panel.addEventListener('click', async (event) => {
    const b = event.target.closest('[data-setup]');
    if (!b || b.disabled) return;
    const which = b.dataset.setup;
    if (which === 'check') {
      status.textContent = 'Checking settings…';
      await read();
      status.textContent = 'Settings checked. Open a local chat in each app to use L-Bridge.';
      return;
    }
    const item = reviews.get(which);
    if (item?.action === 'remove') {
      showModal(`<div class="modal-head"><h2>Remove ${heading(which)}?</h2><button class="modal-close" data-action="close" aria-label="Cancel removal">×</button></div>
        <div class="setup-review"><p>Remove this connection from ${heading(which)}. Your goals and other connections stay in place. A backup will be saved next to the settings file.</p>
        <code>${esc(item.path)}</code><div class="setup-actions"><button class="btn" data-action="close">Cancel</button>
        <button class="btn dark" id="confirm-setup">Remove entry</button></div></div>`);
      modal.querySelector('#confirm-setup').onclick = async () => {
        modal.close();
        disable(true);
        try {
          const result = await api('desktop-setup', {
            agent: which,
            op: 'remove',
            approved: item.approval,
          });
          await read();
          status.textContent = 'Removed. Fully quit and reopen ' + heading(which) + ' to finish.';
          backups.hidden = !result.backup;
          backups.querySelector('pre').textContent = result.backup || '';
        } catch (e) {
          await read();
          status.textContent = e.message;
        }
        if (!panel.isConnected) toast(status.textContent);
        else button('check').focus({ preventScroll: true });
      };
      return;
    }
    quickConnect(which, async (paths) => {
      await read();
      backups.hidden = !paths.length;
      backups.querySelector('pre').textContent = paths.join('\n');
      status.textContent =
        'Connection settings updated. A recent response means the app has loaded the local tools.';
    });
  });
  read();
}

const hostLabel = (agent) => (agent === 'claude' ? 'Claude Desktop' : 'Codex');
const hostLink = (agent) =>
  agent === 'claude' ? 'https://claude.com/download' : 'https://developers.openai.com/codex/app/';
const canConnect = () => ['windows', 'darwin'].includes(state.platform);
function quickButton() {
  if (!canConnect()) return '';
  return `<button type="button" class="btn dark quick-connect" data-connect-apps>${icon('plug', 15)}Connect my apps</button>`;
}
const dialogTitle = (text) =>
  `<div class="modal-head"><h2>${esc(text)}</h2><button class="modal-close" data-action="close" aria-label="Close setup">×</button></div>`;
document.addEventListener('click', (e) => {
  if (e.target.closest('[data-connect-apps]') && !modal.open) quickConnect();
});

function refreshDesktopProgress() {
  const panel = document.querySelector('#modal[open] .setup-progress');
  if (!panel) return;
  const hosts = [...panel.querySelectorAll('[data-await]')];
  let ready = 0;
  for (const row of hosts) {
    const agent = row.dataset.await;
    const seen = state.desktop_recent?.[agent] && row.dataset.failed !== 'true';
    const label = row.querySelector('small');
    const text = seen ? 'L-Bridge tools detected' : row.dataset.instruction;
    if (label.textContent !== text) label.textContent = text;
    row.classList.toggle('has-reply', Boolean(seen));
    const open = row.querySelector('[data-open-host]');
    if (open) open.hidden = Boolean(seen);
    if (seen) ready++;
  }
  const headline = panel.querySelector('[role="status"]');
  const allReady = hosts.length > 0 && ready === hosts.length;
  const text = allReady
    ? 'Your apps responded. You can use L-Bridge in a local chat.'
    : hosts.some((row) => row.dataset.failed === 'true')
      ? 'One or more apps need attention. Your other connections are safe.'
      : 'Waiting for your apps. Leave this window open to see them respond.';
  if (headline.textContent !== text) headline.textContent = text;
  panel.querySelector('.setup-next').hidden = allReady;
}

function showProgress(results, backups) {
  const g = current();
  const live = g && !g.demo;
  const readyTitle = results.some((r) => r.error) ? 'Check your connections' : 'Finish connecting';
  showModal(`${dialogTitle(readyTitle)}<div class="setup-progress setup-review">
    <p role="status"></p>
    <div class="connect-choices">${results
      .map(
        ({
          agent,
          instruction,
          error,
        }) => `<div class="connect-choice" data-await="${agent}" data-failed="${Boolean(error)}" data-instruction="${esc(instruction)}">
      ${avatar(agent)}<div><b>${hostLabel(agent)}</b><small>${esc(instruction)}</small></div>
      ${error ? '' : `<button type="button" class="btn small" data-open-host="${agent}">Open</button>`}
    </div>`,
      )
      .join('')}</div>
    <p class="setup-next">If an app is already open, save your work and quit it completely. Open it again, enable L-Bridge if asked, then start a local chat.</p>
    ${live ? `<p>Copy the starter for <strong>${esc(g.title)}</strong>, then paste and send it in each chat.</p><details><summary>Preview message</summary><p>${esc(starter())}</p></details>` : '<p>Write a goal when you’re ready. No message has been sent.</p>'}
    ${backups.length ? `<details><summary>Backup locations</summary><code>${esc(backups.join('\n'))}</code></details>` : ''}
    <div class="setup-actions"><button class="btn" type="button" id="recheck-setup">Check again</button>
      ${live ? '<button class="btn dark" data-action="prompt">Copy goal message</button>' : '<button class="btn dark" type="button" id="finish-setup">Done</button>'}
    </div></div>`);
  const panel = modal.querySelector('.setup-progress');
  panel.querySelector('#finish-setup')?.addEventListener('click', () => modal.close());
  panel.querySelector('#recheck-setup').onclick = () => quickConnect('both', panelReload);
  panel.querySelectorAll('[data-open-host]').forEach(
    (b) =>
      (b.onclick = async () => {
        const row = b.closest('[data-await]');
        b.disabled = true;
        try {
          await api('local-app', { op: 'open', agent: b.dataset.openHost });
          row.dataset.instruction = 'Launch requested. Open a local chat to load the tools.';
        } catch {
          row.dataset.instruction = 'Open this app from your computer, then enable L-Bridge.';
        } finally {
          b.disabled = false;
          refreshDesktopProgress();
        }
      }),
  );
  refreshDesktopProgress();
}

function panelReload() {
  document.querySelector('[data-setup="check"]')?.click();
}

// Keep the editor and focus return target mounted underneath this dialog.
// Read each configuration before consent, never send a chat or close a host.
async function quickConnect(which = 'both', after = panelReload) {
  if (!canConnect()) return;
  const hosts = providers.filter((p) => which === 'both' || p.agent === which);
  showModal(
    `${dialogTitle('Connect my apps')}<div class="quick-body" role="status">Looking for ${hosts.map((p) => hostLabel(p.agent)).join(' and ')}…</div>`,
  );
  const loading = modal.querySelector('.quick-body');
  const [found, reviews] = await Promise.all([
    api('desktop-apps', {}).catch(() => ({})),
    Promise.all(
      hosts.map(async ({ agent }) => {
        try {
          return await api('desktop-setup', { op: 'review', agent });
        } catch (e) {
          return { agent, status: 'blocked', message: e.message };
        }
      }),
    ),
  ]);
  if (!loading.isConnected || !modal.open) return;
  function note(item) {
    if (['blocked', 'conflict'].includes(item.status)) return item.message;
    if (state.desktop_recent?.[item.agent]) return 'Already responding';
    if (item.status !== 'available') return 'Already set up';
    switch (found[item.agent]) {
      case 'open':
        return 'Open now. Quit and reopen after setup.';
      case 'found':
        return 'Installed on this computer';
      case 'missing':
        return 'App not found. Install it or select it to set up anyway.';
      default:
        return 'Select if installed on this computer.';
    }
  }
  function canWrite(item) {
    return item.action === 'connect' && !state.desktop_recent?.[item.agent];
  }
  showModal(`${dialogTitle('Connect my apps')}<div class="setup-review quick-picker">
    <p>Choose which apps can use L-Bridge. No API key or command line needed.</p>
    <div class="connect-choices">${reviews
      .map((item) => {
        const agent = item.agent;
        const blocked = ['blocked', 'conflict'].includes(item.status);
        const selected =
          !blocked &&
          (which !== 'both' || found[agent] !== 'missing' || state.desktop_recent?.[agent]);
        return `<div class="choice-wrap"><label class="connect-choice">
        ${avatar(agent)}<span><b>${hostLabel(agent)}</b><small>${esc(note(item))}</small></span>
        <input type="checkbox" value="${agent}" aria-label="${hostLabel(agent)}" ${selected ? 'checked' : ''} ${blocked ? 'disabled' : ''}>
      </label>${found[agent] === 'missing' ? `<a href="${hostLink(agent)}" rel="noopener" target="_blank">Get ${hostLabel(agent)} ↗</a>` : ''}</div>`;
      })
      .join('')}</div>
    <p>These apps can request tools and access saved goals. You still approve tools in each chat. Setup backs up existing settings.</p>
    <details class="changes"><summary>What will change?</summary>
      <p>Keep L-Bridge in its current folder. The selected apps will load it as a local MCP server. Use one connection per app if you already have a plugin.</p>
      <h3>Local app</h3><code>${esc(state.executable)}</code>
      ${reviews
        .filter((item) => item.path)
        .map(
          (item) =>
            `<div data-path-for="${item.agent}"><h3>${hostLabel(item.agent)} settings</h3><code>${esc(item.path)}</code><code>${esc(JSON.stringify(item.entry.args))}</code></div>`,
        )
        .join('')}
    </details>
    <label class="open-after"><input id="open-after" type="checkbox" checked>Open apps after setup</label>
    <div class="setup-actions">
      <button type="button" class="btn" data-action="close">Cancel</button>
      <button type="button" class="btn dark" id="confirm-setup">Connect</button>
    </div>
  </div>`);
  const picker = modal.querySelector('.quick-picker');
  const confirmButton = picker.querySelector('#confirm-setup');
  const openAfter = picker.querySelector('#open-after');
  const choice = () =>
    reviews.filter((item) => picker.querySelector(`input[value="${item.agent}"]`).checked);
  const launchable = (item) =>
    found[item.agent] !== 'open' &&
    found[item.agent] !== 'missing' &&
    !state.desktop_recent?.[item.agent];
  function refreshChoice() {
    const items = choice();
    for (const path of picker.querySelectorAll('[data-path-for]')) {
      path.hidden = !items.some((item) => item.agent === path.dataset.pathFor);
    }
    const open = items.some(launchable);
    openAfter.closest('label').hidden = !open;
    confirmButton.disabled = !items.length;
    confirmButton.textContent = items.some(canWrite)
      ? open && openAfter.checked
        ? 'Connect & open'
        : 'Connect'
      : open && openAfter.checked
        ? 'Open apps'
        : 'See connection status';
  }
  picker.onchange = refreshChoice;
  refreshChoice();
  confirmButton.onclick = async () => {
    const items = choice();
    if (!items.length || confirmButton.disabled) return;
    const launch = openAfter.checked && !openAfter.closest('label').hidden;
    // Close the review before starting so an accidental second click or
    // dismissal cannot be mistaken for cancellation during a file write.
    showModal(
      `${dialogTitle('Connecting…')}<p class="save-step" role="status">Saving the selected connections…</p>`,
    );
    const progress = modal.querySelector('.save-step');
    const results = [],
      backups = [];
    for (const item of items) {
      const { agent } = item;
      progress.textContent = 'Checking ' + hostLabel(agent) + '…';
      try {
        if (canWrite(item)) {
          const res = await api('desktop-setup', { op: 'connect', agent, approved: item.approval });
          if (res.backup) backups.push(res.backup);
        }
        let instruction =
          found[agent] === 'open'
            ? 'Save your work, quit this app, then open it again.'
            : found[agent] === 'missing'
              ? 'Install the app, then open it.'
              : 'Open the app and start a local chat.';
        if (launch && launchable(item)) {
          try {
            await api('local-app', { op: 'open', agent });
            instruction = 'Launch requested. Open a local chat.';
          } catch {
            instruction = 'Settings saved. Open this app from your computer.';
          }
        }
        results.push({ agent, instruction });
      } catch (e) {
        results.push({ agent, error: true, instruction: e.message });
      }
    }
    await after(backups);
    if (!progress.isConnected || !modal.open) {
      toast('Check Connections for your setup results.');
      return;
    }
    showProgress(results, backups);
  };
}
