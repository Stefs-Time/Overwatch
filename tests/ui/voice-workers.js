// Voice self-test (3.14): loads the listening and speaking models in their real workers, has Kokoro say a sentence
// and Whisper write it back. Run with: node tests\ui\cdp.mjs <port> - @tests/ui/voice-workers.js
// Needs the voice models in the test profile (copied, never downloaded by the test).
(async () => {
  if (!/testdata/i.test((await ollamaDesktop.appInfo()).dataFolder)) return 'WRONG PROFILE';
  const out = [];
  const check = (name, ok, detail = '') => out.push(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`);
  const s = await VoiceEngine.loadStatus();
  check('models are installed', s.models[0].installed && s.tts.installed);
  const ask = (url, msg, ms = 180000) => new Promise((resolve) => {
    const w = new Worker(url, { type: 'module' });
    const t = setTimeout(() => { w.terminate(); resolve({ ok: false, error: 'timed out' }); }, ms);
    w.onerror = (e) => { clearTimeout(t); w.terminate(); resolve({ ok: false, error: e.message || 'worker failed to start' }); };
    w.onmessage = ({ data }) => { if (data.id !== 1) return; clearTimeout(t); w.terminate(); resolve(data); };
    w.postMessage({ id: 1, ...msg });
  });
  const said = await ask('voice/tts-worker.js', { type: 'speak', model: s.tts.id, modelRoot: s.modelRoot, device: 'wasm', voice: 'af_heart', text: 'Good morning. Your photos are ready.' });
  check('Kokoro speaks (CPU)', said.ok && said.audio?.length > 8000, said.ok ? `${said.audio.length} samples in ${said.ms} ms` : said.error);
  if (said.ok) {
    // Whisper wants 16 kHz; Kokoro gives 24 kHz.
    const ratio = said.sampleRate / 16000, n = Math.floor(said.audio.length / ratio), audio = new Float32Array(n);
    for (let i = 0; i < n; i++) audio[i] = said.audio[Math.floor(i * ratio)];
    const heard = await ask('voice/stt-worker.js', { type: 'transcribe', model: s.models[0].id, modelRoot: s.modelRoot, language: 'english', audio: audio.slice() });
    check('Whisper writes it back', heard.ok && /morning/i.test(heard.text || '') && /photo/i.test(heard.text || ''), heard.ok ? `"${heard.text}" in ${heard.ms} ms` : heard.error);
    // 4.1 beta 6: Whisper large v3 turbo on the graphics card, when it is in the test profile (copied, never downloaded here).
    check('the sharper listening model is offered', s.best?.id === 'onnx-community/whisper-large-v3-turbo');
    if (s.best?.installed) {
      const sharp = await ask('voice/stt-worker.js', { type: 'transcribe', model: s.best.id, gpu: true, modelRoot: s.modelRoot, language: 'english', audio: audio.slice() }, 300000);
      check('Whisper large v3 turbo writes it back, on the graphics card', sharp.ok && sharp.device === 'webgpu' && /morning/i.test(sharp.text || '') && /photo/i.test(sharp.text || ''), sharp.ok ? `"${sharp.text}" in ${sharp.ms} ms on ${sharp.device}` : sharp.error);
      check('the app\'s own check passes and switches it on', (await voiceBestCheck()) === 'ok');
    } else out.push('SKIP Whisper large v3 turbo is not in the test profile');
  }
  return out.join('\n');
})()
