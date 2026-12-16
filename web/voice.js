'use strict';
// Every capture starts on a click. No speech service, storage or auto-submit.
// A separate recognizer per recording ensures cancel discards queued samples.
const dictation = (() => {
  let active = null;
  function controls(id) {
    return `<div class="voice" data-voice="${id}" data-preserve>
      <div class="voice-controls">
        <button type="button" class="mic" data-mic aria-controls="${id}" aria-pressed="false">${icon('mic', 16)}<span>Dictate</span></button>
        <canvas width="136" height="38" aria-hidden="true" hidden></canvas>
        <button type="button" class="text-link" data-voice-cancel hidden>Cancel</button>
        <small class="voice-status" role="status">English · On device</small>
      </div>
      <div class="spoken" hidden></div>
    </div>`;
  }
  function releaseMic(s) {
    clearTimeout(s.limit);
    clearInterval(s.tick);
    for (const track of s.stream?.getTracks() || []) track.stop();
    s.node?.disconnect();
    s.source?.disconnect();
    if (s.context && s.context.state !== 'closed') s.context.close().catch(() => {});
    s.node = s.context = s.source = s.stream = null;
    s.graph.hidden = true;
  }
  function end(s, note) {
    if (s !== active) return;
    active = null;
    clearTimeout(s.timeout);
    clearTimeout(s.flush);
    releaseMic(s);
    s.engine?.terminate();
    s.pending = [];
    s.box.dataset.recording = 'false';
    s.start.setAttribute('aria-pressed', 'false');
    s.start.disabled = false;
    s.start.querySelector('span').textContent = 'Dictate';
    s.cancel.hidden = true;
    s.status.textContent = note;
    s.preview.textContent = '';
    s.preview.hidden = true;
    if (
      s.input.isConnected &&
      !s.input.disabled &&
      (s.box.contains(document.activeElement) || document.activeElement === document.body)
    )
      s.input.focus({ preventScroll: true });
  }
  function insert(s) {
    const words = s.done.join(' ').trim();
    if (!words) {
      end(s, 'No speech detected. Try again or type.');
      return;
    }
    const input = s.input;
    if (!input.isConnected || input.disabled) {
      end(s, 'Recording discarded.');
      return;
    }
    // If typing continued during capture, append instead of replacing edits.
    const unchanged = input.value === s.original;
    const from = unchanged ? s.from : input.value.length,
      to = unchanged ? s.to : from;
    const before = input.value.slice(0, from),
      after = input.value.slice(to);
    const text =
      (before && !/\s$/.test(before) ? ' ' : '') +
      words +
      (after && !/^\s|^[,.;?!]/.test(after) ? ' ' : '');
    const value = before + text + after;
    if (
      (input.maxLength >= 0 && value.length > input.maxLength) ||
      (['compose', 'spc-prompt'].includes(input.id) && new TextEncoder().encode(value).length > 8000)
    ) {
      end(s, 'The draft is full. Copy the words you want to keep below.');
      s.preview.textContent = words;
      s.preview.hidden = false;
      return;
    }
    input.setRangeText(text, from, to, 'end');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    end(s, 'Added to draft. Review before sending.');
    input.focus();
  }
  function deliver(s, block) {
    s.engine.postMessage({ type: 'audio', audio: block }, [block.buffer]);
  }
  function sample(s, block) {
    if (active !== s || s.flushed) return;
    if (!block) {
      flush(s);
      return;
    }
    const ctx = s.graph.getContext('2d'),
      w = s.graph.width,
      h = s.graph.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = getComputedStyle(s.start).color;
    for (let i = 0; i < 34; i++) {
      let peak = 0;
      const len = Math.floor(block.length / 34);
      for (let k = i * len; k < (i + 1) * len; k++) peak = Math.max(peak, Math.abs(block[k]));
      const size = Math.min(h, Math.max(2, peak * h * 3));
      ctx.fillRect(i * 4, (h - size) / 2, 2, size);
    }
    if (s.ready) deliver(s, block);
    else {
      s.buffered += block.length;
      if (s.buffered > 20 * s.rate) {
        end(s, 'Speech engine took too long. Try again.');
        return;
      }
      s.pending.push(block);
    }
  }
  function flush(s) {
    if (active !== s || s.flushed) return;
    s.flushed = true;
    releaseMic(s);
    if (s.ready) s.engine.postMessage({ type: 'finish' });
  }
  function finish(s) {
    if (active !== s || s.finishing || !s.node) return;
    s.finishing = true;
    clearInterval(s.tick);
    s.start.disabled = true;
    s.status.textContent = 'Finishing on device…';
    clearTimeout(s.timeout);
    s.timeout = setTimeout(() => end(s, 'Could not finish. Try a shorter recording.'), 20000);
    for (const track of s.stream.getTracks()) track.stop();
    if (s.node.port) {
      s.node.port.postMessage('flush');
      s.flush = setTimeout(() => flush(s), 250);
    } else flush(s);
  }
  function receive(s, { data }) {
    if (s !== active) return;
    switch (data.type) {
      case 'ready':
        s.engine.postMessage({ type: 'start', rate: s.rate });
        break;
      case 'listening':
        s.ready = true;
        for (const samples of s.pending) deliver(s, samples);
        s.pending = [];
        if (s.flushed) s.engine.postMessage({ type: 'finish' });
        if (!s.finishing && s.node) s.update();
        break;
      case 'partial':
      case 'phrase':
        if (data.type === 'phrase' && data.text) s.done.push(data.text);
        s.preview.textContent = [...s.done, data.type === 'partial' ? data.text : ''].join(' ').trim();
        s.preview.hidden = !s.preview.textContent;
        break;
      case 'done':
        insert(s);
        break;
      case 'error':
        end(s, 'Offline dictation unavailable. Check the installation or type.');
        break;
    }
  }
  async function begin(box) {
    const input = document.getElementById(box.dataset.voice);
    if (!input || input.disabled || input.readOnly) return;
    const s = (active = {
      box,
      input,
      from: input.selectionStart,
      to: input.selectionEnd,
      original: input.value,
      start: box.querySelector('[data-mic]'),
      cancel: box.querySelector('[data-voice-cancel]'),
      status: box.querySelector('.voice-status'),
      preview: box.querySelector('.spoken'),
      graph: box.querySelector('canvas'),
      pending: [],
      buffered: 0,
      done: [],
    });
    if (!navigator.mediaDevices?.getUserMedia || !window.AudioContext || !window.Worker) {
      end(s, 'Microphone unavailable here. Use system dictation or type.');
      return;
    }
    s.start.disabled = true;
    s.preview.hidden = true;
    s.box.dataset.recording = 'true';
    s.start.setAttribute('aria-pressed', 'true');
    s.cancel.hidden = false;
    s.status.textContent = 'Allow the microphone to dictate in English.';
    s.timeout = setTimeout(() => end(s, 'Microphone request timed out. Try again or type.'), 45000);
    try {
      s.context = new AudioContext();
      s.rate = s.context.sampleRate;
      const resumed = s.context.resume().catch(() => {});
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1 },
        video: false,
      });
      if (active !== s) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      s.stream = stream;
      stream.getAudioTracks()[0].onended = () => {
        if (!s.finishing) end(s, 'Microphone disconnected. Draft unchanged.');
      };
      await resumed;
      if (active !== s) return;
      if (s.context.state !== 'running') throw Error();
      s.status.textContent = 'Preparing microphone…';
      s.engine = new Worker('/voice/recognizer.js');
      s.engine.onmessage = (e) => receive(s, e);
      s.engine.onerror = (e) => {
        e.preventDefault();
        end(s, 'Speech files unavailable. Use the complete app or type.');
      };
      const c = s.context;
      s.source = c.createMediaStreamSource(stream);
      if (c.audioWorklet && window.AudioWorkletNode) {
        try {
          await c.audioWorklet.addModule('/dictation-worklet.js');
          if (active !== s) return;
          s.node = new AudioWorkletNode(c, 'bridge-input');
          s.node.port.onmessage = (e) => sample(s, e.data);
        } catch {
          /* older WebKit builds still expose the script processor */
        }
      }
      if (active !== s) return;
      if (!s.node) {
        s.node = c.createScriptProcessor(2048, 1, 1);
        s.node.onaudioprocess = (e) => sample(s, e.inputBuffer.getChannelData(0).slice());
      }
      s.source.connect(s.node);
      s.node.connect(c.destination);
      s.start.disabled = false;
      s.start.querySelector('span').textContent = 'Finish';
      s.graph.hidden = false;
      s.start.focus({ preventScroll: true });
      clearTimeout(s.timeout);
      const start = performance.now();
      s.update = () => {
        const remaining = Math.max(0, 90 - Math.floor((performance.now() - start) / 1000));
        s.status.textContent = s.ready
          ? `Listening · ${remaining}s left`
          : 'Listening · Loading offline English…';
      };
      s.update();
      s.tick = setInterval(s.update, 1000);
      s.limit = setTimeout(() => finish(s), 90000);
    } catch (error) {
      const denied = ['NotAllowedError', 'SecurityError'].includes(error.name);
      end(
        s,
        denied
          ? 'Microphone access denied. Allow it in privacy settings or type.'
          : error.name === 'NotFoundError'
            ? 'No microphone found. Connect one or type.'
            : 'Microphone unavailable. Check input settings or type.',
      );
    }
  }
  function cancel() {
    if (active) end(active, 'Recording discarded. Draft unchanged.');
  }
  document.addEventListener('click', (e) => {
    const box = e.target.closest('[data-voice]');
    if (!box) return;
    if (e.target.closest('[data-voice-cancel]')) {
      cancel();
      return;
    }
    if (!e.target.closest('[data-mic]')) return;
    if (active?.box === box) {
      finish(active);
      return;
    }
    cancel();
    begin(box);
  });
  document.addEventListener(
    'keydown',
    (e) => {
      if (active && e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        cancel();
      }
    },
    true,
  );
  document.addEventListener(
    'submit',
    (e) => {
      if (active?.input.form === e.target) {
        e.preventDefault();
        e.stopImmediatePropagation();
        active.status.textContent = 'Finish or cancel dictation before sending.';
        active.start.focus();
      }
    },
    true,
  );
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) cancel();
  });
  document.addEventListener(
    'close',
    (e) => {
      if (active && e.target.contains(active.input)) cancel();
    },
    true,
  );
  window.addEventListener('pagehide', cancel);
  new MutationObserver(() => {
    if (active && (!active.input.isConnected || active.input.disabled || active.input.readOnly))
      cancel();
  }).observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['disabled', 'readonly'],
  });
  return { controls, cancel };
})();
