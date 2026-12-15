'use strict';

// Review requests use only the text the user sees. There is no automatic
// history, tool access, provider token, fallback server or automatic post.
function localReview(goal) {
  if (!goal || goal.demo) {
    toast('Select a live goal or create one first.');
    return;
  }
  const saved = localStorage.getItem('lbridge-local-provider') || 'ollama';
  const choices = {
    ollama: 'Ollama · 11434',
    lmstudio: 'LM Studio · 1234',
    llamacpp: 'llama.cpp · 8080',
  };
  showModal(`<form id="local-review">
    <div class="modal-head"><h2>Ask a local model</h2><button type="button" class="modal-close" data-action="close" aria-label="Close">×</button></div>
    <p class="dialog-subtitle">Choose a trusted server on 127.0.0.1 with a model running on this computer. Check its cloud and logging settings before sending private text.</p>
    <div class="field-row">
      <div class="field"><label for="model-service">Local server and port</label>
        <select id="model-service">${Object.entries(choices)
          .map(
            ([key, label]) =>
              `<option value="${key}" ${key === saved ? 'selected' : ''}>${label}</option>`,
          )
          .join('')}</select></div>
      <div class="field"><label for="model-name">Model</label><select id="model-name" required disabled><option value="">Refresh to list models</option></select></div>
    </div>
    <button type="button" class="btn small" id="list-models">Refresh models</button>
    <div class="field"><label for="local-question">Text to send</label>
      <textarea id="local-question" maxlength="32000" required rows="5">${esc('Review this goal and suggest one improvement or missing test.\n\n' + goal.prompt.slice(0, 30000))}</textarea>
      <small>Only this text and a short review instruction go to the server. No files, tools or conversation history.</small></div>
    <p role="status" id="local-status"></p>
    <div id="local-answer" hidden><h3>Private preview</h3><p class="model-reply" tabindex="0"></p>
      <small>Adding the reply to your draft lets you edit it. You decide whether to send it to connected agents.</small></div>
    <div class="modal-actions">
      <button type="button" class="btn" id="local-cancel" data-action="close">Close</button>
      <button class="btn dark" id="local-send" disabled>Ask model</button>
      <button type="button" class="btn dark" id="local-insert" hidden>Add to draft</button>
    </div>
  </form>`);
  const service = $('#model-service'),
    models = $('#model-name'),
    refresh = $('#list-models');
  const status = $('#local-status'),
    send = $('#local-send'),
    insert = $('#local-insert'),
    prompt = $('#local-question');
  const reply = $('#local-answer'),
    text = reply.querySelector('.model-reply'),
    cancel = $('#local-cancel');
  let request;
  function clearReply() {
    reply.hidden = insert.hidden = true;
    send.hidden = false;
    text.textContent = '';
    status.textContent = '';
  }
  function waiting(active) {
    service.disabled = refresh.disabled = prompt.disabled = active;
    models.disabled = send.disabled = active || !models.value;
    cancel.textContent = active ? 'Cancel request' : 'Close';
  }
  function reset() {
    models.replaceChildren(new Option('Refresh to list models', ''));
    clearReply();
    waiting(false);
  }
  service.onchange = reset;
  models.onchange = prompt.oninput = clearReply;
  modal.addEventListener('close', () => request?.abort(), { once: true });
  async function ask(op) {
    if (request) return;
    clearReply();
    waiting(true);
    const provider = service.value;
    request = new AbortController();
    const timer = setTimeout(() => request?.abort(), 120000);
    status.textContent = op === 'models' ? 'Checking the local server…' : 'Waiting for the model…';
    try {
      const data =
        op === 'models'
          ? { provider, op }
          : { provider, op, model: models.value, prompt: prompt.value, goal_id: goal.id };
      const r = await fetch('/api/local-model', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
        signal: request.signal,
      });
      const result = await r.json();
      if (!r.ok) throw Error(result.error || 'Local model unavailable.');
      localStorage.setItem('lbridge-local-provider', provider);
      if (op === 'models') {
        models.replaceChildren(...result.models.map((id) => new Option(id, id)));
        status.textContent = result.models.length
          ? 'Choose a model and review the text.'
          : 'No local models found. Load one in your server and refresh.';
      } else {
        status.textContent = result.truncated
          ? 'Reply shortened. Review before sharing.'
          : 'Reply received. The agents haven’t seen it.';
        text.textContent = result.reply;
        insert.hidden = reply.hidden = false;
        send.hidden = true;
        insert.focus();
      }
    } catch (e) {
      if (op === 'models') reset();
      status.textContent = e.name === 'AbortError' ? 'Request cancelled or timed out.' : e.message;
    } finally {
      clearTimeout(timer);
      request = null;
      waiting(false);
    }
  }
  refresh.onclick = () => ask('models');
  $('#local-review').onsubmit = (e) => {
    e.preventDefault();
    if (!send.disabled && !send.hidden) ask('review');
  };
  insert.onclick = () => {
    const next = [drafts[goal.id], `Local review (${models.value})\n${text.textContent}`]
      .filter(Boolean)
      .join('\n\n');
    if (new TextEncoder().encode(next).length > 8000) {
      status.textContent = 'This would exceed the draft limit. Copy just the part you need.';
      return;
    }
    drafts[goal.id] = next;
    saveDrafts();
    modal.close();
    pick(goal.id);
    $('#compose')?.focus();
  };
}
document.addEventListener('click', (e) => {
  if (e.target.closest('[data-action="local-model"]')) localReview(current());
});
