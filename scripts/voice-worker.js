// Appended inside the packaged Vosk module by speech.py. No browser storage,
// transcript logging, dynamic script loading, network service, or audio uploads.
let engine,
  language,
  decoder,
  samples = 0,
  bytes = 0,
  rate,
  previous = '';
async function initialize() {
  engine = await LoadVosk({ print: () => {}, printErr: () => {} });
  engine.SetLogLevel(-1);
  const fs = engine.FS;
  fs.mkdir('/en');
  for (const file of modelFiles) {
    const response = await fetch('/voice/' + file + '.gz', {
      mode: 'same-origin',
      credentials: 'omit',
    });
    if (!response.ok) throw Error('Model data unavailable');
    const path = '/en/' + file;
    fs.mkdirTree(path.slice(0, path.lastIndexOf('/')));
    fs.writeFile(path, new Uint8Array(await response.arrayBuffer()), { canOwn: true });
  }
  language = new engine.Model('/en');
  postMessage({ type: 'ready' });
}
function closeDecoder() {
  if (decoder) decoder.delete();
  if (samples) engine._free(samples);
  decoder = null;
  samples = bytes = 0;
  previous = '';
}
function result(json, partial) {
  const parsed = JSON.parse(json);
  const text = String((partial ? parsed.partial : parsed.text) || '').trim();
  if (!partial || previous !== text) postMessage({ type: partial ? 'partial' : 'phrase', text });
  previous = partial ? text : '';
}
self.onmessage = ({ data }) => {
  try {
    if (data.type === 'start') {
      closeDecoder();
      rate = data.rate;
      if (!Number.isFinite(rate) || rate < 16000 || rate > 96000)
        throw Error('Unsupported sample rate');
      decoder = new engine.Recognizer(language, rate);
      decoder.SetWords(true);
      postMessage({ type: 'listening' });
    } else if (data.type === 'audio' && decoder) {
      const buf = data.audio;
      if (!(buf instanceof Float32Array) || !buf.length || buf.length > 32768) return;
      if (buf.byteLength > bytes) {
        if (samples) engine._free(samples);
        bytes = buf.byteLength;
        samples = engine._malloc(bytes);
        if (!samples) throw Error('Allocation failed');
      }
      for (let i = 0; i < buf.length; i++) buf[i] = Math.min(1, Math.max(-1, buf[i])) * 32767;
      engine.HEAPF32.set(buf, samples / 4);
      if (decoder.AcceptWaveform(samples, buf.length)) result(decoder.Result(), false);
      else result(decoder.PartialResult(), true);
    } else if (data.type === 'finish' && decoder) {
      result(decoder.FinalResult(), false);
      closeDecoder();
      postMessage({ type: 'done' });
    }
  } catch {
    postMessage({ type: 'error' });
  }
};
initialize().catch(() => postMessage({ type: 'error' }));
