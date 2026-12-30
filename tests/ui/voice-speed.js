// Voice speed benchmark (silent): speech recognition per model and thread count, natural-voice synthesis time, and
// the local model's time to first words. Needs the voice models in the test profile (see tests/README.md) and
// window.__wavDir = folder with stt-0.wav … stt-2.wav (16 kHz mono). Nothing is played.
(async () => {
  try {
    if (!/testdata/i.test((await ollamaDesktop.appInfo()).dataFolder)) return 'WRONG PROFILE';
    const st = await desktop.voice.status();
    const wav = async (i) => { const b = await (await fetch(`file:///${window.__wavDir}/stt-${i}.wav`)).arrayBuffer(); return Float32Array.from(new Int16Array(b.slice(44)), x => x / 32768); };
    const worker = (file) => {
      const w = new Worker(file, { type: 'module' }); let id = 0;
      const call = (m) => new Promise((res, rej) => { const my = ++id; const h = ({ data }) => { if (data.id !== my) return; w.removeEventListener('message', h); data.ok ? res(data) : rej(new Error(data.error)); }; w.addEventListener('message', h); w.postMessage({ ...m, id: my, modelRoot: st.modelRoot }); });
      return { call, end: () => w.terminate() };
    };
    const out = { stt: {}, tts: {}, llm: {} };
    for (const [model, threads] of (window.__sttRuns || [['Xenova/whisper-base', 4], ['Xenova/whisper-base', 8], ['Xenova/whisper-tiny', 8]])) {
      const w = worker('voice/stt-worker.js');
      const t0 = performance.now(); const loaded = await w.call({ type: 'load', model, threads });
      const runs = [];
      for (let i = 0; i < 3; i++) { const a = await wav(i); const r = await w.call({ type: 'transcribe', audio: a, model, language: 'english' }); runs.push(`${(a.length / 16000).toFixed(1)}s→${r.ms}ms ${r.text}`); }
      out.stt[`${model.split('/')[1]} x${loaded.threads}`] = { loadMs: Math.round(performance.now() - t0), runs };
      w.end();
    }
    if (window.__tts !== false) {
      const device = st.tts.variants.gpu && navigator.gpu && await navigator.gpu.requestAdapter() ? 'webgpu' : 'wasm';
      const w = worker('voice/tts-worker.js');
      const call = (m) => w.call({ ...m, model: st.tts.id, device });
      const t0 = performance.now(); await call({ type: 'load' }); const loadMs = Math.round(performance.now() - t0);
      const sentences = ['Sure.', 'The old lighthouse keeper polished the lens every morning,', 'and every night he watched the ships pass safely through the fog.'];
      const runs = [];
      for (const text of sentences) { const r = await call({ type: 'speak', text, voice: 'af_bella', speed: 1 }); runs.push(`${text.length} chars → ${r.ms} ms for ${(r.audio.length / r.sampleRate).toFixed(1)} s of speech`); }
      out.tts = { device, loadMs, runs };
      w.end();
    }
    if (window.__llm) {
      const model = window.__llm;
      for (const label of ['first', 'second']) {
        const t0 = performance.now(); let first = 0;
        const off = desktop.onChunk(() => { if (!first) first = performance.now() - t0; });
        const r = await desktop.chat(model, [{ role: 'user', content: 'In one short sentence: what is a lighthouse for?' }], 'speed-' + label, null, [], [], { voice: true });
        off();
        out.llm[label] = { firstWordsMs: Math.round(first), totalMs: Math.round(performance.now() - t0), answer: r.answer.slice(0, 80) };
      }
    }
    return JSON.stringify(out, null, 1);
  } catch (e) { return 'ERR ' + e.message; }
})()
