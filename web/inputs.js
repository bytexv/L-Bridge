'use strict';

// Read only one explicitly chosen document, in memory. No directory traversal,
// file upload, persistence or agent action happens on selection.
async function goalText(files, current) {
  if (files.length !== 1) throw Error('Choose one text file at a time.');
  const file = files[0];
  if (!file || file.name.startsWith('.') || /\.(pem|key|p12|pfx|env|kdbx)$/i.test(file.name))
    throw Error('Choose a non-hidden text document without credentials.');
  if (file.size > 32000) throw Error('Choose a text file of at most 32,000 bytes.');
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true })
      .decode(await file.arrayBuffer())
      .replace(/\r\n?/g, '\n')
      .trim();
  } catch {
    throw Error('Could not read this file. Choose a UTF-8 text document.');
  }
  if (!text || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text))
    throw Error('Choose a non-empty UTF-8 text document.');
  if (
    current.trim() === text ||
    current.endsWith('\n\n' + text) ||
    current.includes('\n\n' + text + '\n\n') ||
    current.startsWith(text + '\n\n')
  )
    throw Error('This text is already in the goal.');
  const next = current ? current + '\n\n' + text : text;
  if (new TextEncoder().encode(next).length > 32000)
    throw Error('The combined goal exceeds 32,000 bytes. Shorten the draft first.');
  return next;
}

function mountInputs(form) {
  const { prompt, root } = form.elements;
  prompt.insertAdjacentHTML(
    'afterend',
    `
    <div class="input-drop">
      <button class="btn small" type="button" id="open-text">Open text</button>
      <input id="goal-file" type="file" hidden>
      <small>Drop one UTF-8 file here. Review its text before sharing.</small>
    </div>`,
  );
  root.insertAdjacentHTML(
    'afterend',
    `
    <button class="btn small" type="button" id="browse-folder">Browse…</button>
    <small id="input-feedback" role="status" aria-live="polite"></small>`,
  );
  const feedback = form.querySelector('#input-feedback');
  const hint = feedback.nextElementSibling;
  if (hint?.matches('small'))
    hint.textContent = 'Paste or drop a full path, or use Browse to select a folder.';
  const file = form.querySelector('#goal-file');
  const open = form.querySelector('#open-text');
  const browse = form.querySelector('#browse-folder');
  const zone = form.querySelector('.input-drop');
  let busy = false;
  async function choose(work) {
    if (busy) return;
    if (feedback.dataset) feedback.dataset.kind = 'normal';
    busy = open.disabled = browse.disabled = true;
    try {
      await work();
    } catch (e) {
      if (feedback.dataset) feedback.dataset.kind = 'error';
      feedback.textContent = e.message;
    } finally {
      busy = open.disabled = browse.disabled = false;
    }
  }
  form.addEventListener('submit', (e) => {
    if (busy) {
      e.preventDefault();
      e.stopPropagation();
      feedback.textContent = 'Finish selecting your input first.';
    }
  });
  function append(files) {
    return choose(async () => {
      feedback.textContent = 'Reading text locally…';
      const previous = prompt.value;
      const next = await goalText(files, previous);
      if (previous !== prompt.value) throw Error('Draft changed. Open the text again to append.');
      prompt.value = next;
      prompt.focus();
      prompt.setSelectionRange(previous.length, next.length);
      feedback.textContent = 'Text added to the draft. Review it before creating the goal.';
    });
  }
  function folder(request) {
    return choose(async () => {
      const previous = root.value;
      feedback.textContent = request.browse
        ? 'Choose a folder in the system dialog…'
        : 'Checking folder…';
      const result = await api('workspace-input', request);
      if (result.cancelled) {
        feedback.textContent = 'Selection cancelled. Folder unchanged.';
        return;
      }
      if (root.value !== previous) throw Error('Folder changed. Choose again to replace it.');
      if (previous === result.path) throw Error('This folder is already selected.');
      root.value = result.path;
      root.focus();
      feedback.textContent = 'Folder selected. Review agent access before creating the goal.';
    });
  }
  open.onclick = () => file.click();
  file.oncancel = () => {
    if (feedback.dataset) feedback.dataset.kind = 'normal';
    feedback.textContent = 'Selection cancelled. Draft unchanged.';
  };
  file.onchange = () => {
    const files = Array.from(file.files);
    file.value = '';
    if (files.length) append(files);
  };
  browse.onclick = () => folder({ browse: true });
  root.addEventListener('input', () => {
    feedback.textContent = '';
  });
  form.ondragover = (e) => {
    e.preventDefault();
    zone.classList.add('dragging');
  };
  form.ondragleave = (e) => {
    if (!form.contains(e.relatedTarget)) zone.classList.remove('dragging');
  };
  form.ondrop = (e) => {
    e.preventDefault();
    zone.classList.remove('dragging');
    const data = e.dataTransfer;
    if (feedback.dataset) feedback.dataset.kind = 'error';
    if (Array.from(data.items).some((item) => item.webkitGetAsEntry?.()?.isDirectory)) {
      feedback.textContent = 'Your browser hides folder locations. Use Browse or paste the full path.';
    } else if (data.files.length) {
      if (e.target !== prompt && !zone.contains(e.target))
        feedback.textContent = 'Use Browse for a folder. Drop text documents on Open text.';
      else append(Array.from(data.files));
    } else {
      const path = data.getData('text/plain');
      if (/^(?:\/|[a-z]:[\\/])/i.test(path)) folder({ path });
      else feedback.textContent = 'Drop a text file or full local folder path.';
    }
  };
}
