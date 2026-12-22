'use strict';

// Only runner choices are stored. Desktop hosts keep their own pickers.
const modelOptions = {
  claude: [
    ['opus', 'Opus'],
    ['sonnet', 'Sonnet'],
    ['haiku', 'Haiku'],
    ['opusplan', 'Opus plan · Sonnet execution'],
  ],
  chatgpt: [
    ['gpt-6.3-astra', 'GPT-6.3 Astra'],
    ['gpt-6.2-sol', 'GPT-6.2 Sol'],
    ['gpt-6.2-astra', 'GPT-6.2 Astra'],
    ['gpt-6.1-terra', 'GPT-6.1 Terra'],
    ['gpt-6-luna', 'GPT-6 Luna'],
  ],
};
const modelKeys = { claude: 'claude_model', chatgpt: 'codex_model' };
const providerTitle = { claude: 'Claude', chatgpt: 'ChatGPT' };
const usageUrl = {
  claude: 'https://claude.ai/settings/usage',
  chatgpt: 'https://chatgpt.com/codex/settings/usage',
};
let modelEdits = null,
  modelFeedback = '',
  checkingUsage = null,
  usageFeedback = '';
function currentModels() {
  return { claude: state.settings?.claude_model || '', chatgpt: state.settings?.codex_model || '' };
}
function modelLabel(agent, id) {
  return id ? modelOptions[agent].find(([k]) => k === id)?.[1] || id : 'Runner default';
}
function choicesFor(a) {
  const list = state.account_usage?.chatgpt?.models;
  if (a === 'chatgpt' && list?.length) return list.map((k) => [k, modelLabel(a, k)]);
  return modelOptions[a];
}
function modelChoice(a) {
  const key = modelKeys[a],
    id = key.replace('_', '-');
  const value = modelEdits?.[a] ?? currentModels()[a];
  const choices = choicesFor(a);
  const custom = modelEdits?.[a + 'Custom'] || Boolean(value && !choices.some(([k]) => k === value));
  const selected = custom ? '*' : value;
  const locked = state.goals.some((g) => g.team?.status === 'running');
  const options = [['', 'Runner default'], ...choices, ['*', 'Custom model ID…']];
  return `<div class="field model-choice" data-model-choice="${a}">
    <label for="${id}">${providerTitle[a]} model</label>
    <select id="${id}" name="${key}" aria-describedby="${id}-note" data-model-select="${a}" ${locked ? 'disabled' : ''}>${options
      .map(
        ([k, v]) => `<option value="${esc(k)}" ${k === selected ? 'selected' : ''}>${esc(v)}</option>`,
      )
      .join('')}</select>
    <div class="field custom-model" ${custom ? '' : 'hidden'}>
     <label for="${id}-custom">Custom ${providerTitle[a]} model ID</label>
     <input id="${id}-custom" data-custom-model="${a}" value="${custom ? esc(value) : ''}" spellcheck="false" autocomplete="off" maxlength="240" ${custom && !locked ? 'required' : 'disabled'}>
    </div>
    <small id="${id}-note">${
      a === 'claude'
        ? 'Opus, Sonnet and Haiku follow the versions in Claude Code.'
        : state.account_usage?.chatgpt?.models?.length
          ? 'Models returned by your Codex CLI.'
          : 'Suggested models. Availability depends on your account.'
    }</small>
  </div>`;
}
function updateModelField(field) {
  const a = field.dataset.modelSelect || field.dataset.customModel;
  if (!a) return;
  const f = field.closest('[data-model-choice]');
  const custom = f.querySelector('select').value === '*';
  const input = f.querySelector('[data-custom-model]');
  if (!modelEdits) {
    const prev = currentModels();
    modelEdits = { ...prev, prev };
  }
  f.querySelector('.custom-model').hidden = !custom;
  input.disabled = !custom;
  input.required = custom;
  modelEdits[a] = custom ? input.value : f.querySelector('select').value;
  modelEdits[a + 'Custom'] = custom;
  modelFeedback = 'Unsaved choices';
  const msg = $('#models-feedback');
  if (msg) msg.textContent = modelFeedback;
  if (field.matches('select') && custom) input.focus();
}
function activeWindow(w) {
  return w.reset ? w.reset * 1000 > Date.now() : w.checked * 1000 + 5 * 60 * 60 * 1000 > Date.now();
}
function rateLabel(w) {
  if (!activeWindow(w)) return w.reset ? 'Reset passed' : 'Check again';
  if (typeof w.used === 'number')
    return w.used.toLocaleString(undefined, { maximumFractionDigits: 2 }) + '% used';
  return (
    { allowed: 'Within limit', allowed_warning: 'Near limit', rejected: 'Limit reached' }[w.status] ||
    'Unavailable'
  );
}
function stamp(epoch) {
  return new Date(epoch * 1000).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}
function windowLine(a, w) {
  const show = activeWindow(w) && typeof w.used === 'number';
  return `<div class="quota-row">
    <div class="model-pair"><b>${esc(w.name)}</b><strong>${esc(rateLabel(w))}</strong></div>
    ${show ? `<progress max="100" value="${w.used}" aria-label="${esc(providerTitle[a] + ' ' + w.name + ' usage')}" aria-valuetext="${esc(rateLabel(w))}"></progress>` : ''}
    <small>${w.reset ? (activeWindow(w) ? 'Resets ' : 'Last reset ') + esc(stamp(w.reset)) + ' · ' : ''}Checked ${esc(stamp(w.checked))}</small>
  </div>`;
}
function tokenRows(a, attempts) {
  const rows = attempts.map((t) => t?.agents?.[a]).filter((r) =>
    r && (r.usage_reported || r.partial_usage || !['queued', 'skipped', 'unavailable'].includes(r.status)),
  );
  const measured = rows.filter((r) => r.usage_reported);
  if (!measured.length) return null;
  const sum = (k) => measured.reduce((v, row) => v + (row[k] || 0), 0);
  const input = sum('input_tokens'),
    output = sum('output_tokens');
  return {
    input,
    output,
    total: input + output,
    cached: sum('cached_tokens'),
    writes: sum('cache_write_tokens'),
    partial: measured.length < rows.length || measured.some((r) => r.partial_usage),
  };
}
function taskTokens(g, a) {
  const usage = tokenRows(a, [g?.team]);
  const retained = tokenRows(
    a,
    state.goals
      .filter((item) => !item.demo)
      .flatMap((item) => [...(item.run_history || []), item.team]),
  );
  const r = g?.team?.agents?.[a];
  const row = (key, value) => `<div><dt>${esc(key)}</dt><dd>${value.toLocaleString()}</dd></div>`;
  return `<div class="token-details" data-token-agent="${a}">
    <h3>Run tokens</h3>
    <div class="token-total">${usage ? usage.total.toLocaleString() : '—'}</div>
    <p class="model-note">${usage ? (usage.partial ? 'Reported so far · partial' : 'Last reported') + ' · ' + esc(g.title) : 'Token counts appear after a managed turn reports them.'}</p>
    ${usage ? `<dl class="token-breakdown">${row('Input', usage.input)}${row('Output', usage.output)}${row('Cached in input', usage.cached)}${usage.writes ? row('Written to cache', usage.writes) : ''}</dl>` : ''}
    ${r?.reported_model ? `<p class="model-note">Reported model · ${esc(r.reported_model)}</p>` : ''}
    ${retained ? `<div class="model-pair retained"><span>All saved runs${retained.partial ? ' · partial' : ''}</span><strong>${retained.total.toLocaleString()}</strong></div>` : ''}
  </div>`;
}
function accountBlock(a) {
  const cli = !state.provider_modes?.[a] || state.provider_modes[a] === 'CLI sign-in';
  const meter = cli ? state.account_usage?.[a] : null;
  const windows = meter?.windows || [];
  const hint = !cli
    ? 'An API key is active. Subscription limits and API billing are separate.'
    : a === 'claude'
      ? state.claude_meter
        ? 'Waiting for Claude Code to report a plan window.'
        : 'Claude Code may report a limit during a managed run. Check your plan for other windows.'
      : meter
        ? 'Codex did not return a limit for this account.'
        : 'Check with your signed-in Codex CLI to see available models and plan limits.';
  return `<section class="account-usage" data-usage-agent="${a}">
    <div class="model-pair"><h3>Plan usage</h3><a href="${usageUrl[a]}" target="_blank" rel="noopener">${providerTitle[a]} usage ↗</a></div>
    ${windows.length ? windows.map((w) => windowLine(a, w)).join('') : `<p class="model-note">${hint}</p>`}
    ${meter?.lifetime_tokens != null ? `<div class="model-pair lifetime"><span>Account lifetime tokens</span><strong>${meter.lifetime_tokens.toLocaleString()}</strong></div><small>Reported by Codex · ${esc(stamp(meter.checked))}</small>` : ''}
    ${
      a === 'claude' && cli
        ? `<div class="meter-actions">
        <button type="button" class="btn small" data-claude-meter>${state.claude_meter ? 'Manage Claude meter' : 'Connect Claude meter'}</button>
        <span class="model-note">${state.claude_meter ? 'Status line enabled for a temporary session.' : 'Optional · Reads limits from a Claude Code session.'}</span></div>`
        : ''
    }
    ${
      a === 'chatgpt' && cli
        ? `<div class="meter-actions"><button class="btn small" type="button" data-refresh-meter>${checkingUsage ? 'Cancel check' : 'Refresh from Codex'}</button>
     <span class="model-note" role="status" id="usage-feedback">${esc(usageFeedback || 'Reads account data only. No prompt is sent.')}</span></div>`
        : ''
    }
  </section>`;
}
function modelSummary(g, a) {
  if (g.demo) return '';
  const agent = g.team?.agents?.[a],
    usage = tokenRows(a, [g.team]);
  const model =
    g.team?.status === 'running' ? agent?.reported_model || agent?.requested_model : currentModels()[a];
  const win = state.account_usage?.[a]?.windows?.find((w) => activeWindow(w));
  return `<div class="agent-usage" data-agent-usage="${a}">
    <button class="text-link" type="button" data-page="models" data-model-focus="${a}" aria-label="${esc(modelLabel(a, model))} · ${providerTitle[a]} model and usage">
      ${esc(modelLabel(a, model))} ${icon('arrow', 12)}</button>
    <span>${usage ? (usage.partial ? 'Partial · ' : '') + usage.total.toLocaleString() + ' run tokens' : 'Run tokens —'}</span>
    <span>${win ? esc(win.name + ' · ' + rateLabel(win)) : 'Plan usage —'}</span></div>`;
}
function modelsPage() {
  const busy = state.goals.some((g) => g.team?.status === 'running');
  const g = current();
  return `<div class="page-heading"><div><h1>Models &amp; limits</h1>
    <p class="subtext">Choose the models for Start Team. Desktop chats use the model you pick in each app.</p></div>
    <div class="actions"><button class="btn" type="button" data-reset-models>Reload saved</button>
    <button class="btn dark" type="submit" form="model-settings" id="save-models" ${busy ? 'disabled' : ''}>Save models ${icon('check')}</button></div></div>
    <p id="models-feedback" class="model-note" role="status">${esc(busy ? 'Choices are locked while the team is running.' : modelFeedback || (modelEdits ? 'Unsaved choices' : 'Saved in this profile'))}</p>
    <form id="model-settings" class="model-grid">${providers
      .map(
        ({ agent: a, cli }) => `
    <section class="model-pane" data-agent="${a}" aria-labelledby="model-heading-${a}">
      <div class="model-heading">${avatar(a)}<div><h2 id="model-heading-${a}">${providerTitle[a]}</h2><span>${esc(cli)} · ${esc(state.provider_modes?.[a] || 'CLI sign-in')}</span></div></div>
      ${modelChoice(a)}
      ${accountBlock(a)}
      ${taskTokens(g, a)}
    </section>`,
      )
      .join('')}</form>
    <p class="model-foot">Saved runs include the current and retained attempts across goals. Cached tokens are already in input. Desktop chats do not send their private token counts to L-Bridge.</p>
    <button class="text-link" data-page="runners">Connect or sign in to an agent ${icon('arrow', 13)}</button>`;
}

function syncModelControls() {
  if (page !== 'models') return;
  const busy = state.goals.some((g) => g.team?.status === 'running');
  const save = $('#save-models');
  if (save) save.disabled = busy || savingModels;
  for (const field of document.querySelectorAll('[data-model-choice]')) {
    const a = field.dataset.modelChoice;
    const fresh = document.createElement('template');
    fresh.innerHTML = modelChoice(a);
    const old = field.querySelector('select'),
      next = fresh.content.querySelector('select');
    const selected = next.value;
    if (old.innerHTML !== next.innerHTML) old.replaceChildren(...next.childNodes);
    if (old.value !== selected) old.value = selected;
    old.disabled = busy || savingModels;
    const input = field.querySelector('input'),
      target = fresh.content.querySelector('input');
    if (input.value !== target.value) input.value = target.value;
    input.disabled = target.disabled || savingModels;
    input.required = target.required;
    field.querySelector('.custom-model').hidden = fresh.content.querySelector('.custom-model').hidden;
  }
}
let savingModels = false;
document.addEventListener('change', (e) => {
  if (e.target.matches('[data-model-select]')) updateModelField(e.target);
});
document.addEventListener('input', (e) => {
  if (e.target.matches('[data-custom-model]')) updateModelField(e.target);
});
document.addEventListener('submit', async (e) => {
  if (e.target.id !== 'model-settings') return;
  e.preventDefault();
  if (savingModels) return;
  if (!modelEdits) {
    toast('These choices are already saved');
    return;
  }
  savingModels = true;
  syncModelControls();
  const edit = modelEdits;
  try {
    await api('runner/models', {
      claude_model: edit.claude.trim(),
      codex_model: edit.chatgpt.trim(),
      previous_claude: edit.prev.claude,
      previous_codex: edit.prev.chatgpt,
    });
    modelEdits = null;
    modelFeedback = 'Models saved for the next run';
    await refresh(true);
    toast(modelFeedback);
  } catch (error) {
    modelFeedback = error.message;
    toast(modelFeedback);
  } finally {
    savingModels = false;
    syncModelControls();
    if ($('#models-feedback')) $('#models-feedback').textContent = modelFeedback;
  }
});
document.addEventListener('click', async (e) => {
  if (e.target.closest('[data-reset-models]') && !savingModels) {
    await refresh();
    modelEdits = null;
    modelFeedback = 'Saved choices restored';
    render(true);
    syncModelControls();
  }
  if (e.target.closest('[data-claude-meter]')) {
    if (connectionDirty && !state.claude_meter) {
      toast('Save agent settings under Team & tools before connecting.');
      return;
    }
    claudeMeterDialog();
    return;
  }
  if (!e.target.closest('[data-refresh-meter]')) return;
  if (checkingUsage) {
    checkingUsage.abort();
    return;
  }
  if (connectionDirty) {
    toast('Save agent settings under Team & tools before refreshing.');
    return;
  }
  checkingUsage = new AbortController();
  usageFeedback = 'Reading models and usage…';
  render(true);
  try {
    const r = await api('runner/usage', { confirm: true }, checkingUsage.signal);
    usageFeedback = r.windows?.length ? 'Usage updated' : 'Limits unavailable for this sign-in';
    if (r.models?.length) usageFeedback += ' · ' + r.models.length + ' models';
  } catch (err) {
    usageFeedback = checkingUsage.signal.aborted ? 'Check cancelled' : err.message;
  } finally {
    checkingUsage = null;
    await refresh();
    if (page === 'models') render(true);
  }
});

function claudeMeterDialog() {
  const shell = state.platform === 'windows' ? 'PowerShell' : 'Terminal';
  showModal(`<div class="modal-head"><h2>Claude Code usage</h2><button class="modal-close" data-action="close" aria-label="Close">×</button></div>
    <p class="dialog-subtitle">Start one interactive Claude Code session with a temporary status line. Your normal settings stay the same.</p>
    <p class="model-note">Only available plan percentages and reset times reach L-Bridge. They appear after a response on a supported subscription. The command opens Claude Code without a prompt.</p>
    <div class="field" id="meter-setup" hidden><label for="meter-command">Run in ${shell} from a folder you trust</label>
      <textarea id="meter-command" rows="4" readonly spellcheck="false"></textarea>
      <button type="button" class="btn small" id="meter-copy">Copy for ${shell}</button></div>
    <p class="model-note" role="status" id="meter-note">Disconnect to stop updates and remove the temporary settings file. The link also ends when the local service stops.</p>
    <div class="modal-actions">
      <button type="button" class="btn" id="meter-off" ${state.claude_meter ? '' : 'hidden'}>Disconnect</button>
      <button type="button" class="btn dark" id="meter-prepare">${state.claude_meter ? 'Show command' : 'Prepare command'}</button>
    </div>`);
  const prepare = $('#meter-prepare'),
    off = $('#meter-off'),
    note = $('#meter-note'),
    command = $('#meter-command');
  $('#meter-copy').onclick = () => copy(command.value, 'Command copied. Run it in ' + shell + '.');
  async function action(op) {
    prepare.disabled = off.disabled = true;
    try {
      const result = await api('runner/claude-meter', { op, confirm: true });
      if (op === 'disconnect') {
        if (off.isConnected) modal.close();
        await refresh(true);
        toast('Claude status line disconnected');
        return;
      }
      if (prepare.isConnected) {
        command.value = result.command;
        $('#meter-setup').hidden = off.hidden = false;
        prepare.hidden = true;
        $('#meter-copy').focus();
      }
      await refresh();
    } catch (err) {
      note.textContent = err.message;
    } finally {
      prepare.disabled = off.disabled = false;
    }
  }
  prepare.onclick = () => action('connect');
  off.onclick = () => action('disconnect');
}
