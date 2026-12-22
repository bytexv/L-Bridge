'use strict';
// The floating window observes a single goal. Only the form's submit path
// shares a direction. A change of source never broadens an existing selection.
const steering = (() => {
  let selectedText = null,
    source = null,
    openedDigest = '',
    followed = '',
    follow = true,
    request = 0,
    screen = null,
    busy = false;
  let filesRequest = 0,
    watched = '',
    sourceList = '',
    mounted = '';
  const text = (el, value) => {
    if (el.textContent !== value) el.textContent = value;
  };
  const keyFor = (kind, key = '') => JSON.stringify([kind, String(key)]);
  const shorten = (s, n = 70) => {
    s = String(s || '')
      .replace(/\s+/g, ' ')
      .trim();
    return s.length > n ? s.slice(0, n - 1) + '…' : s;
  };
  function note(message, error = false) {
    const el = $('#spc-status');
    if (!el) return;
    text(el, message);
    el.toggleAttribute('data-error', error);
  }
  function sourceOptions(g) {
    const rows = [{ kind: 'goal', key: '', title: 'Goal instructions', time: g.created }];
    if (g.summary) rows.push({ kind: 'summary', key: '', title: 'Shared summary', time: '' });
    for (const item of g.tasks)
      rows.push({ kind: 'task', key: item.id, title: `Task · ${shorten(item.title)}`, time: '' });
    const saves = new Map();
    for (const m of g.messages) {
      if (m.change) saves.set(m.change.path, m.seq);
      if (m.kind === 'goal') continue;
      rows.push({
        kind: 'message',
        key: String(m.seq),
        title: `#${m.seq} ${name(m.agent)} · ${shorten(m.summary || m.body)}`,
        time: m.time,
        seq: m.seq,
        agent: m.agent,
        type: m.kind,
      });
    }
    for (const f of g.artifacts)
      rows.push({ kind: 'file', key: f.path, title: f.path, time: f.time, hash: f.hash, seq: saves.get(f.path) });
    rows.sort(workspaceUI.newestFirst);
    return rows;
  }
  function layout(g) {
    return `<div class="shell spc-shell"><main class="main spc-window" id="content" tabindex="-1">
      <header class="spc-header"><span class="spc-mark">${icon('scope', 22)}</span>
        <div><div class="spc-caption">Cue <span>Speak to Change</span></div>
        <h1 title="${esc(g.title)}">${esc(g.title)}</h1></div>
        <button type="button" class="btn small" id="spc-stop" hidden>Stop Team</button>
        <button type="button" class="spc-close" id="spc-close" ${isDesktopWindow && floatingGoal ? 'hidden' : ''} aria-label="${floatingGoal ? 'Close Speak to Change' : 'Return to workspace'}">${icon('close', 19)}</button>
      </header>
      <section class="spc-people" aria-label="Team activity">
        ${['claude', 'chatgpt'].map((a) => `<div class="spc-person" data-spc-agent="${a}">${avatar(a)}<div><strong>${providerTitle[a]}</strong><span></span></div></div>`).join('')}
      </section>
      <p class="spc-update"><span class="dot"></span><span id="spc-activity"></span></p>
      <section class="spc-work" aria-label="Work preview">
        <div class="spc-tools">
          <div class="spc-views" role="group" aria-label="Choose preview">
            <button type="button" data-spc-view="text" aria-pressed="true" aria-controls="spc-text">${icon('file', 15)}Work</button>
            <button type="button" data-spc-view="visual" aria-pressed="false" aria-controls="spc-visual">${icon('image', 15)}Screen</button>
          </div>
          <button type="button" class="spc-follow" id="spc-follow" aria-pressed="true">${icon('signal', 14)}Follow latest</button>
          <button class="text-link" id="spc-clear-screen" type="button" hidden>Close preview</button>
        </div>
        <div id="spc-text">
          <div class="spc-files"><select id="spc-source" aria-label="Project text to preview"></select><button class="btn small" type="button" id="spc-files">Files…</button></div>
          <div class="spc-opened">
            <span id="spc-opened" role="status">Opening preview…</span>
            <button type="button" class="text-link" id="spc-result" hidden>Latest file</button>
          </div>
          <div class="spc-filelist" hidden>
            <div class="spc-breadcrumb"><button type="button" data-spc-parent>Up</button><b></b><button type="button" data-spc-done>Done</button></div>
            <div id="spc-folder" role="group" aria-label="Choose a project file"></div>
          </div>
          <textarea id="spc-preview" aria-label="Work preview" aria-describedby="spc-hint" rows="7" readonly spellcheck="false" autocapitalize="off"></textarea>
          <div class="spc-hint"><small id="spc-hint">Highlight a passage to attach it.</small>
          <button type="button" class="text-link" id="spc-refresh">Refresh</button></div>
        </div>
        ${screenMarkup()}
      </section>
      <form id="spc-message">
        <div id="spc-chosen" hidden><div><strong></strong><p></p></div>
        <button type="button" aria-label="Remove text selection" id="spc-unpin">${icon('close')}</button></div>
        <div id="spc-crop" hidden>
          <canvas aria-label="Selected area"></canvas>
          <label><input type="checkbox" id="spc-share-crop">Share only this crop with both agents for 15 minutes</label>
          <button type="button" aria-label="Remove selected area" id="spc-uncrop">${icon('close')}</button>
        </div>
        <label class="spc-label" for="spc-prompt">What should change?</label>
        <textarea id="spc-prompt" rows="2" maxlength="8000" required placeholder="Describe a change or ask a question…"></textarea>
        ${dictation.controls('spc-prompt')}
        <div class="spc-send-row"><small id="spc-status" role="status">Shared with the team on its next sync.</small>
        <button type="submit" class="btn dark" id="spc-send">Send ${icon('arrow', 16)}</button></div>
        <div id="spc-history" aria-label="Shared image controls"></div>
      </form></main></div>`;
  }

  function activity(g) {
    const running = g.team?.status === 'running';
    const stop = $('#spc-stop');
    stop.hidden = !running && g.status !== 'active';
    stop.dataset.action = running ? 'team-stop' : 'pause';
    text(stop, running ? 'Stop Team' : 'Pause');
    for (const a of ['claude', 'chatgpt']) {
      const line = $(`[data-spc-agent="${a}"] div span`);
      const t = tokenRows(a, [g.team]);
      const label = agentState(g, a).replace('Running from L-Bridge', 'Running');
      text(line, label + (t ? ' · ' + t.total.toLocaleString() + ' tokens' : ''));
    }
    const event = g.team?.events?.at(-1);
    const msg = g.messages.at(-1);
    const latest = event && event.time > msg?.time ? event : msg;
    const content = latest?.text || latest?.summary || latest?.body;
    const brief =
      latest?.kind === 'goal'
        ? 'Waiting for the first update'
        : content
          ? name(latest.agent) +
            ' · ' +
            shorten(
              content.split('\n\nSelected reference ·')[0].split('\n\nSelected image area ·')[0],
              118,
            )
          : status(g);
    const live = $('#spc-activity');
    text(live, g.status === 'active' ? brief : status(g) + ' · ' + brief);
    live.title = content || '';
    live.previousElementSibling.className = 'dot ' + g.status;
  }

  // A paused preview and its pinned passage belong to the version that
  // was opened. Keep both in place when a partner saves the same path.
  function describeSource(g) {
    if (!source) return;
    const file = source.kind === 'file';
    const receipt = file && g?.artifacts.find((a) => a.path === source.key);
    const changed = receipt && source.file_hash !== receipt.hash;
    const status = !changed ? 'Open' : openedDigest === receipt.hash ? 'Changed on disk' : 'Newer save available';
    const label = status + ' · ' + (file ? source.key : source.label);
    const opened = $('#spc-opened');
    text(opened, label);
    opened.title = label;
  }

  function updateSources(g) {
    describeSource(g);
    const rows = sourceOptions(g);
    const pick = $('#spc-source');
    const file = rows.find((r) => r.kind === 'file');
    const shortcut = $('#spc-result');
    shortcut.hidden = !file;
    shortcut.title = file ? 'Preview latest bridge save · ' + file.key : '';
    shortcut.dataset.file = file?.key || '';
    // A write also emits an artifact message containing only a path and
    // a digest. Follow the actual file, not that bookkeeping message.
    const newest =
      rows.find((r) => r.kind === 'file' || (r.kind === 'message' &&
        ['claude', 'chatgpt'].includes(r.agent) &&
        ['work', 'handoff', 'review', 'decision', 'question', 'runner_output', 'summary'].includes(r.type)))
      || rows.find((r) => r.kind === 'goal');
    const next = keyFor(newest.kind, newest.key);
    const stamp = next + (newest.hash || '') + (newest.time || '');
    if (watched && !rows.some((r) => keyFor(r.kind, r.key) === watched)) {
      const [kind, key] = JSON.parse(watched);
      rows.unshift({ kind, key, title: key });
    }
    const list = JSON.stringify(rows.map((r) => [r.title, keyFor(r.kind, r.key)]));
    if (list !== sourceList) {
      sourceList = list;
      pick.replaceChildren(...JSON.parse(list).map(([label, key]) => new Option(label, key)));
      pick.value = watched || next;
    }
    if (follow && followed !== stamp) {
      followed = stamp;
      load(next, true);
    }
  }

  function setFollow(on) {
    follow = on;
    $('#spc-follow').setAttribute('aria-pressed', String(on));
  }
  function clearText() {
    selectedText = null;
    $('#spc-chosen').hidden = true;
    $('#spc-preview').setSelectionRange(0, 0);
    $('#spc-hint').textContent = 'Highlight a passage to attach it.';
  }
  async function load(choice, auto = false) {
    if (!choice) return;
    const [kind, key] = JSON.parse(choice),
      seq = ++request;
    const preview = $('#spc-preview');
    watched = choice;
    if (!auto) setFollow(false);
    clearText();
    source = null;
    $('#spc-source').value = choice;
    preview.value = '';
    preview.placeholder = 'Reading preview…';
    const opened = $('#spc-opened');
    text(opened, 'Opening preview…');
    opened.title = '';
    try {
      const result = await api('spc/preview', { goal_id: spcGoal, kind, key });
      if (seq !== request) return;
      source = result;
      const g = current();
      openedDigest = kind === 'file' ? g?.artifacts.find((a) => a.path === key)?.hash || '' : '';
      describeSource(g);
      preview.value = source.text;
      // Setting a textarea value puts the caret at the end. Focusing it
      // after Latest file would otherwise scroll straight to the last line.
      preview.setSelectionRange(0, 0);
      preview.placeholder = 'Nothing here yet.';
      preview.scrollTop = 0;
      preview.setAttribute('aria-label', source.label + ' preview');
      preview.classList.toggle('code', kind === 'file');
      if (!auto) note('Highlight text or send a general direction.');
    } catch (error) {
      if (seq !== request) return;
      preview.placeholder = error.message;
      text(opened, 'Preview unavailable');
      $('#spc-hint').textContent = 'Choose another item or refresh.';
    }
  }

  function pin() {
    const preview = $('#spc-preview');
    const from = preview.selectionStart,
      to = preview.selectionEnd;
    if (!source || to === from || document.activeElement !== preview || busy) return;
    const excerpt = source.text.slice(from, to);
    if (!excerpt.trim()) return;
    setFollow(false);
    if (new TextEncoder().encode(excerpt).length > 2048) {
      selectedText = null;
      $('#spc-chosen').hidden = true;
      note('Select a shorter passage (2,048 bytes maximum).', true);
      return;
    }
    const { key, kind, hash, label } = source;
    selectedText = { kind, key, hash, from, to };
    const first = source.text.slice(0, from).split('\n').length;
    const last = first + excerpt.replace(/\n$/, '').split('\n').length - 1;
    const title = label + ' · ' + (first === last ? 'Line ' + first : `Lines ${first}–${last}`);
    const box = $('#spc-chosen');
    box.hidden = false;
    text(box.querySelector('strong'), title);
    text(box.querySelector('p'), shorten(excerpt, 145));
    box.title = excerpt;
    $('#spc-hint').textContent = 'Selection pinned. Following paused.';
    note('The selected text will be included in the message.');
  }
  async function showFiles(folder = '') {
    const seq = ++filesRequest;
    const list = $('#spc-folder');
    $('.spc-filelist').hidden = false;
    $('#spc-preview').hidden = true;
    $('.spc-hint').hidden = true;
    text($('.spc-breadcrumb b'), folder || 'Project folder');
    $('[data-spc-parent]').disabled = !folder;
    $('[data-spc-parent]').onclick = () => showFiles(folder.split('/').slice(0, -1).join('/'));
    text(list, 'Reading folder…');
    try {
      const result = await api('spc/files', { goal_id: spcGoal, key: folder });
      if (seq !== filesRequest) return;
      result.entries.sort(
        (a, b) => Number(b.directory) - Number(a.directory) || a.name.localeCompare(b.name),
      );
      list.replaceChildren();
      for (const f of result.entries) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = f.name + (f.directory ? '/' : '');
        btn.dataset.folder = String(f.directory);
        btn.onclick = () => {
          const key = [folder, f.name].filter(Boolean).join('/');
          if (f.directory) {
            showFiles(key);
            return;
          }
          hideFiles();
          const value = keyFor('file', key);
          load(value);
          updateSources(current());
          $('#spc-preview').focus();
        };
        list.append(btn);
      }
      if (!list.children.length) text(list, 'No visible project files here.');
      if (result.truncated) list.append('Only the first 500 entries are shown.');
      (list.querySelector('button') || $('[data-spc-done]')).focus();
    } catch (error) {
      if (seq === filesRequest) text(list, error.message);
    }
  }
  function hideFiles() {
    filesRequest++;
    $('.spc-filelist').hidden = true;
    $('#spc-preview').hidden = false;
    $('.spc-hint').hidden = false;
  }

  function screenMarkup() {
    return `<div id="spc-visual" hidden>
      <div class="spc-acquire"><button type="button" id="spc-live" class="btn small">Share a window…</button>
        <button class="btn small" type="button" id="spc-image">Open image…</button>
        <input type="file" id="spc-image-file" accept="image/png,image/jpeg,image/webp" hidden>
      </div>
      <div class="spc-frame">
        <p id="spc-empty">Choose a window or paste a screenshot.<br>Click a detail or drag across an area.</p>
        <canvas id="spc-frame" aria-label="Mark an area on the preview" aria-describedby="spc-screen-note" tabindex="0" hidden></canvas>
      </div>
      <small id="spc-screen-note">The preview stays on this device. Review the crop before sharing it.</small>
    </div>`;
  }
  function createScreen() {
    const frame = $('#spc-frame'),
      live = $('#spc-live'),
      hint = $('#spc-screen-note');
    const video = document.createElement('video'),
      picture = document.createElement('canvas');
    video.muted = true;
    video.playsInline = true;
    const native = window.webkit?.messageHandlers?.spcPreview;
    const available = !!(native || navigator.mediaDevices?.getDisplayMedia);
    live.hidden = !available;
    if (!available)
      text($('#spc-empty'), 'Open or paste a screenshot. Click a detail or drag across an area.');
    let stream,
      sharing = false,
      loop,
      box,
      origin,
      area,
      serial = 0,
      starting = false;
    const ctx = frame.getContext('2d');
    const idle = () =>
      text(hint, 'The preview stays on this device. Review the crop before sharing it.');
    const describe = () =>
      text(
        hint,
        'Click or drag to select. Arrows move the box. Shift + arrows resize it. Enter attaches it.',
      );
    function show(visual) {
      $('#spc-visual').hidden = !visual;
      $('#spc-text').hidden = visual;
      $('#spc-follow').hidden = visual;
      $('#spc-clear-screen').hidden = !visual || frame.hidden;
      document
        .querySelectorAll('[data-spc-view]')
        .forEach((el) =>
          el.setAttribute('aria-pressed', String((el.dataset.spcView === 'visual') === visual)),
        );
      if (!visual && (sharing || starting)) clear();
    }
    function draw() {
      ctx.drawImage(picture, 0, 0);
      if (!box) return;
      const { x, y, w, h } = box;
      ctx.fillStyle = 'rgba(4,12,32,0.52)';
      ctx.beginPath();
      ctx.rect(0, 0, frame.width, frame.height);
      ctx.rect(x, y, w, h);
      ctx.fill('evenodd');
      const lw = Math.max(1, frame.width / 320);
      ctx.lineWidth = lw * 2;
      ctx.strokeStyle = '#163d7e';
      ctx.strokeRect(x, y, w, h);
      ctx.lineWidth = lw;
      ctx.strokeStyle = '#fff';
      ctx.strokeRect(x, y, w, h);
    }
    function fit(img, w, h) {
      if (!w || !h) return;
      const ratio = Math.min(1, 1920 / w, 1440 / h);
      const width = Math.max(1, Math.round(w * ratio)),
        height = Math.max(1, Math.round(h * ratio));
      if (frame.hidden || picture.width !== width || picture.height !== height) {
        picture.width = frame.width = width;
        picture.height = frame.height = height;
      }
      picture.getContext('2d').drawImage(img, 0, 0, width, height);
      $('#spc-empty').hidden = true;
      frame.hidden = false;
      $('#spc-clear-screen').hidden = false;
      draw();
    }
    function stop() {
      serial++;
      clearInterval(loop);
      if (native && (sharing || starting)) native.postMessage('stop');
      sharing = starting = false;
      stream?.getTracks().forEach((track) => track.stop());
      video.srcObject = null;
      stream = null;
      text(live, 'Share a window…');
      live.disabled = false;
    }
    function uncrop() {
      area = box = origin = null;
      $('#spc-crop').hidden = true;
      $('#spc-share-crop').checked = false;
      const small = $('#spc-crop canvas');
      small.width = small.height = 1;
      if (!frame.hidden) draw();
    }
    function clear() {
      stop();
      uncrop();
      picture.width = picture.height = frame.width = frame.height = 1;
      frame.hidden = true;
      $('#spc-empty').hidden = false;
      $('#spc-clear-screen').hidden = true;
      idle();
    }
    function openImage(file) {
      if (!file) return;
      if (
        !['image/png', 'image/jpeg', 'image/webp'].includes(file.type) ||
        file.size > 16 * 1024 * 1024
      ) {
        text(hint, 'Choose a PNG, JPEG or WebP image up to 16 MB.');
        return;
      }
      clear();
      show(true);
      const seq = serial;
      const reader = new FileReader();
      const fail = () => {
        if (seq === serial) text(hint, 'Could not read this image. Choose a different screenshot.');
      };
      reader.onerror = fail;
      reader.onload = () => {
        if (seq !== serial) return;
        const img = new Image();
        img.onerror = fail;
        img.onload = () => {
          if (seq !== serial) return;
          if (img.naturalWidth * img.naturalHeight > 50000000) {
            fail();
            return;
          }
          fit(img, img.naturalWidth, img.naturalHeight);
          describe();
          frame.focus();
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    }
    async function share() {
      if (sharing || starting) {
        clear();
        return;
      }
      clear();
      show(true);
      starting = true;
      const seq = serial;
      text(live, 'Cancel preview');
      text(hint, 'Select one window in the system picker. Audio stays off.');
      if (native) {
        native.postMessage('start');
        return;
      }
      try {
        const media = await navigator.mediaDevices.getDisplayMedia({
          video: { displaySurface: 'window', frameRate: { ideal: 8, max: 15 } },
          audio: false,
          monitorTypeSurfaces: 'exclude',
        });
        if (seq !== serial) {
          media.getTracks().forEach((track) => track.stop());
          return;
        }
        if (media.getVideoTracks()[0]?.getSettings?.().displaySurface === 'monitor') {
          media.getTracks().forEach((track) => track.stop());
          clear();
          text(hint, 'Choose a single window or tab to preview.');
          return;
        }
        stream = media;
        video.srcObject = media;
        media.getVideoTracks()[0].onended = () => {
          if (seq === serial) clear();
        };
        await video.play();
        if (seq !== serial) return;
        starting = false;
        sharing = true;
        text(live, 'Stop preview');
        text(
          hint,
          'Live · Only on this device. Click or drag to freeze and select. Escape closes the preview.',
        );
        const tick = () => {
          if (video.readyState >= 2) fit(video, video.videoWidth, video.videoHeight);
        };
        tick();
        loop = setInterval(tick, 125);
      } catch {
        if (seq !== serial) return;
        clear();
        text(hint, 'No window shared. Try again or open a screenshot.');
      }
    }
    // Only the system picker can provide a native frame. Ignore frames from
    // previous or closed sessions. No frame is sent to the bridge here.
    function nativeFrame(data) {
      if (!native || (!starting && !sharing)) return;
      if (!data) {
        clear();
        text(hint, 'Window preview ended. You can open a screenshot instead.');
        return;
      }
      const seq = serial;
      const img = new Image();
      img.onload = () => {
        if (seq !== serial) return;
        starting = false;
        sharing = true;
        text(live, 'Stop preview');
        text(
          hint,
          'Live · Only on this device. Click or drag to freeze and select. Escape closes the preview.',
        );
        fit(img, img.naturalWidth, img.naturalHeight);
      };
      img.src = 'data:image/jpeg;base64,' + data;
    }
    function point(e) {
      const r = frame.getBoundingClientRect();
      return [
        Math.round(Math.min(frame.width, Math.max(0, ((e.clientX - r.left) * frame.width) / r.width))),
        Math.round(
          Math.min(frame.height, Math.max(0, ((e.clientY - r.top) * frame.height) / r.height)),
        ),
      ];
    }
    function center(x, y) {
      const w = Math.max(1, Math.round(frame.width * 0.24)),
        h = Math.max(1, Math.round(frame.height * 0.24));
      return { x: Math.floor(x - w / 2), y: Math.floor(y - h / 2), w, h };
    }
    function clamp() {
      box.w = Math.min(frame.width, Math.max(1, box.w));
      box.h = Math.min(frame.height, Math.max(1, box.h));
      box.x = Math.max(0, Math.min(frame.width - box.w, box.x));
      box.y = Math.max(0, Math.min(frame.height - box.h, box.y));
      draw();
    }
    function attach() {
      const { x, y, w, h } = box;
      const small = $('#spc-crop canvas');
      const scale = Math.min(1, 950 / w, 950 / h);
      small.width = Math.max(1, Math.round(w * scale));
      small.height = Math.max(1, Math.round(h * scale));
      small.getContext('2d').drawImage(picture, x, y, w, h, 0, 0, small.width, small.height);
      for (const quality of [0.91, 0.8, 0.66, 0.5]) {
        area = small.toDataURL('image/jpeg', quality).split(',')[1];
        if (area && area.length <= 560000) break;
      }
      if (!area || area.length > 560000) {
        uncrop();
        text(hint, 'Select a smaller area.');
        return;
      }
      $('#spc-crop').hidden = false;
      $('#spc-share-crop').checked = false;
      text(hint, 'Preview paused. Reselect to adjust. Confirm the cropped image below.');
      note('Review your crop before sending.');
    }
    function drag(e) {
      if (!origin || origin.id !== e.pointerId) return;
      const [x, y] = point(e),
        w = Math.abs(origin.x - x),
        h = Math.abs(origin.y - y);
      box =
        w < 3 || h < 3
          ? center(origin.x, origin.y)
          : { x: Math.min(x, origin.x), y: Math.min(y, origin.y), w, h };
      clamp();
    }
    frame.onpointerdown = (e) => {
      if (e.button !== 0 || !e.isPrimary) return;
      stop();
      uncrop();
      frame.setPointerCapture(e.pointerId);
      const [x, y] = point(e);
      origin = { x, y, id: e.pointerId };
      drag(e);
    };
    frame.onpointermove = drag;
    frame.onpointerup = (e) => {
      if (origin?.id === e.pointerId) {
        drag(e);
        origin = null;
        attach();
      }
    };
    frame.onpointercancel = uncrop;
    frame.onkeydown = (e) => {
      if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter', ' '].includes(e.key)) return;
      e.preventDefault();
      stop();
      if (!box) box = center(frame.width / 2, frame.height / 2);
      if (['Enter', ' '].includes(e.key)) {
        clamp();
        attach();
        return;
      }
      const step = Math.max(1, Math.round(frame.width / 100));
      const dx = { ArrowLeft: -1, ArrowRight: 1 }[e.key] || 0,
        dy = { ArrowUp: -1, ArrowDown: 1 }[e.key] || 0;
      const next = { ...box };
      next[e.shiftKey ? 'w' : 'x'] += step * dx;
      next[e.shiftKey ? 'h' : 'y'] += step * dy;
      uncrop();
      box = next;
      clamp();
      describe();
    };
    for (const btn of document.querySelectorAll('[data-spc-view]'))
      btn.onclick = () => show(btn.dataset.spcView === 'visual');
    const input = $('#spc-image-file');
    input.onchange = () => {
      openImage(input.files[0]);
      input.value = '';
    };
    $('#spc-image').onclick = () => input.click();
    $('#spc-clear-screen').onclick = clear;
    $('#spc-share-crop').onchange = (e) =>
      note(
        e.target.checked
          ? 'Providers may keep a copy after access expires.'
          : 'Confirm or remove the crop to send.',
      );
    $('#spc-uncrop').onclick = () => {
      uncrop();
      describe();
      note('Image removed.');
    };
    live.onclick = share;
    return {
      clear,
      openImage,
      nativeFrame,
      get live() {
        return sharing || starting;
      },
      get crop() {
        return area;
      },
    };
  }

  function rememberCrop(key) {
    const button = document.createElement('button');
    const time = new Date().toLocaleTimeString([], {
      hour: 'numeric',
      minute: '2-digit',
      second: '2-digit',
    });
    button.textContent = `Revoke access to crop shared at ${time}`;
    button.className = 'text-link';
    button.type = 'button';
    button.onclick = async () => {
      try {
        await api('spc/forget', { goal_id: spcGoal, selection_id: key });
        button.remove();
        note('Removed from L-Bridge. Agents may already have a copy.');
      } catch (err) {
        note(err.message, true);
      }
    };
    $('#spc-history').append(button);
    setTimeout(() => button.remove(), 15 * 60 * 1000);
  }
  async function send(e) {
    e.preventDefault();
    if (busy) return;
    const input = $('#spc-prompt');
    const draft = input.value;
    const payload = { goal_id: spcGoal, body: draft };
    if (!draft.trim()) {
      input.focus();
      note('Type or dictate a direction first.', true);
      return;
    }
    if (selectedText) payload.selection = selectedText;
    if (screen.crop) {
      if (!$('#spc-share-crop').checked) {
        note('Confirm or remove the image crop first.', true);
        $('#spc-share-crop').focus();
        return;
      }
      payload.crop = screen.crop;
      payload.share_crop = true;
    }
    busy = true;
    $('#spc-send').disabled = true;
    const mount = mounted;
    try {
      const result = await api('spc/send', payload);
      if (mounted !== mount) return;
      if (draft === input.value) input.value = '';
      if (payload.selection) clearText();
      if (result.selection_id) {
        rememberCrop(result.selection_id);
        if (payload.crop === screen.crop) screen.clear();
      }
      note('Direction saved. Agents see it on their next sync.');
      await refresh(true);
      input.focus();
    } catch (error) {
      note(error.message, true);
    } finally {
      busy = false;
      if ($('#spc-send')) $('#spc-send').disabled = false;
    }
  }
  function wire() {
    screen = createScreen();
    $('#spc-source').onchange = (e) => {
      hideFiles();
      load(e.target.value);
    };
    $('#spc-files').onclick = () => showFiles();
    $('#spc-result').onclick = async (event) => {
      const file = event.currentTarget.dataset.file;
      if (!file || busy) return;
      if (selectedText && !confirm('Remove the pinned passage and open the latest saved file? Your typed direction stays here.')) return;
      hideFiles();
      await load(keyFor('file', file));
      if (source?.kind === 'file' && source.key === file) {
        $('#spc-preview').focus();
        $('#spc-preview').scrollIntoView({ block: 'nearest' });
      }
    };
    $('[data-spc-done]').onclick = () => {
      hideFiles();
      $('#spc-files').focus();
    };
    $('#spc-preview').onselect = pin;
    $('#spc-preview').onpointerdown = () => setFollow(false);
    $('#spc-preview').onkeydown = (e) => {
      if (e.key !== 'Tab') setFollow(false);
    };
    $('#spc-unpin').onclick = () => {
      clearText();
      note('Text selection removed.');
    };
    $('#spc-refresh').onclick = () => load(watched);
    $('#spc-follow').onclick = () => {
      setFollow(!follow);
      if (follow) {
        hideFiles();
        followed = '';
        updateSources(current());
      }
    };
    $('#spc-message').onsubmit = send;
    $('#spc-prompt').onkeydown = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        $('#spc-message').requestSubmit();
      }
    };
    $('#spc-close').onclick = () => {
      if (busy) return;
      if (
        $('#spc-prompt').value &&
        !confirm('Discard this unsent direction and close Speak to Change?')
      )
        return;
      reset();
      if (floatingGoal) window.close();
      spcGoal = '';
      document.title = 'L-Bridge — Local workspace';
      render();
    };
  }
  function reset() {
    dictation.cancel();
    screen?.clear();
    request++;
    filesRequest++;
    mounted = followed = sourceList = watched = '';
    selectedText = source = screen = null;
    follow = true;
  }
  function paint(g) {
    if (!state.version) return;
    if (!g || g.demo) {
      reset();
      $('#app').innerHTML =
        '<main class="spc-unavailable" id="content"><h1>Goal unavailable</h1><p>Close this window and choose a live goal in L-Bridge.</p></main>';
      return;
    }
    if (mounted !== g.id) {
      reset();
      mounted = g.id;
      document.title = 'Cue · Speak to Change';
      $('#app').innerHTML = layout(g);
      wire();
    }
    activity(g);
    updateSources(g);
  }
  function inline() {
    spcGoal = current().id;
    paint(current());
    $('#content')?.focus();
    window.scrollTo(0, 0);
  }
  document.addEventListener('click', async (e) => {
    const button = e.target.closest('[data-open-spc]');
    if (!button || !current() || current().demo) return;
    const goal = current().id;
    dictation.cancel();
    if (isDesktopWindow) {
      try {
        button.disabled = true;
        await api('spc/open', { goal_id: goal });
      } catch (error) {
        if (current()?.id === goal) {
          toast(error.message);
          if (!error.message.includes('already open')) inline();
        }
      } finally {
        button.disabled = false;
      }
    } else {
      const popup = window.open(
        '/#spc=' + goal,
        'LBSPC' + goal,
        'popup,width=468,height=728,resizable=yes',
      );
      if (!popup) inline();
      else popup.focus();
    }
  });
  document.addEventListener('paste', (e) => {
    if (!screen) return;
    const file = [...(e.clipboardData?.files || [])].find((f) => f.type.startsWith('image/'));
    if (file) {
      e.preventDefault();
      screen.openImage(file);
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && screen?.live) {
      e.preventDefault();
      screen.clear();
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && screen?.live) screen.clear();
  });
  window.addEventListener('pagehide', () => screen?.clear());
  return { render: paint, frame: (data) => screen?.nativeFrame(data) };
})();
