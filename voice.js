// Voice mode: local speech recognition (Whisper large v3 turbo on the graphics card, else Whisper small; voice/stt-worker.js), one natural voice (Kokoro, made on
// this PC; 3.13 dropped Windows voices and every voice option), and a full-screen
// visual. Two independent parts:
//   VoiceEngine — microphone, speech detection, transcription, speaking, interruptions, the conversation loop.
//   VoiceScene  — Matrix-style code rain and the digital face. It only listens to engine events; if drawing ever
//                 fails it switches itself off and the conversation carries on.
// Browser speech *recognition* (webkitSpeechRecognition) is never used: it sends audio to Google.
try { delete window.webkitSpeechRecognition; delete window.SpeechRecognition; } catch {}

const VoiceEngine = (() => {
  const listeners = new Set();
  const v = {
    active: false, state: 'off', prefs: null, status: null, worker: null, pending: new Map(), seq: 0,
    stream: null, ctx: null, node: null, mode: 'off',   // mode: conversation | dictation | off
    noise: 0.004, recording: false, frames: [], preroll: [], loudFrames: 0, quietFrames: 0, level: 0,
    speakQueue: [], speaking: false, turnOpen: false, buffer: '', spokenAny: false, unsubs: [], deafUntil: 0,
    tts: null, ttsPending: new Map(), ttsDevice: '', generation: 0, prefetch: new Map(), playCtx: null, analyser: null, source: null,
    playLevels: [], coupling: 0.5, spokenRecent: [], barge: null, check: null, held: '', heldTimer: 0, transcribing: false, continued: false, early: null, approval: null, micRun: 0, session: 0
  };
  try { const saved = Number(localStorage.getItem('ollama-voice-echo')); if (saved > 0 && saved < 2) v.coupling = saved; } catch {}
  const emit = (type, data) => { for (const fn of listeners) { try { fn(type, data); } catch {} } };
  const on = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
  function setState(state, detail = '') { v.state = state; emit('state', { state, detail }); }

  // ---------- preferences & models ----------
  let unsaved = {};
  async function loadStatus() { v.status = await desktop.voice.status(); v.prefs = { ...v.status.prefs, ...unsaved }; v.status.prefs = v.prefs; return v.status; }
  let saveTimer;
  function savePrefs(change) {
    if (!v.prefs) v.prefs = {};                                 // a change before the settings have loaded
    if (Number.isFinite(change.volume)) { v.volume = change.volume; delete change.volume; }   // tests: silent playback
    Object.assign(v.prefs, change); Object.assign(unsaved, change);
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { const sent = { ...unsaved }; desktop.voice.setPrefs(v.prefs).then(() => { for (const k of Object.keys(sent)) if (unsaved[k] === sent[k]) delete unsaved[k]; }).catch(() => {}); }, 300);
  }
  // 4.1 beta 6: Whisper large v3 turbo (graphics card) hears you when it is downloaded and passed its check on this
  // PC; otherwise, or if it stops working, Whisper small (processor) does.
  function smallReady() { return !!v.status?.models.find(m => m.id === v.prefs.sttModel)?.installed; }
  function bestOk() { return !!v.status?.best?.installed && !v.bestFailed && !voiceBestFlag().startsWith('bad'); }
  function sttId() { return bestOk() ? v.status.best.id : v.prefs.sttModel; }
  function modelReady() { return bestOk() || smallReady(); }
  function voiceReady() { return modelReady() && !!v.status?.tts?.installed; }

  // ---------- speech-to-text worker ----------
  function worker() {
    if (v.worker) return v.worker;
    v.worker = new Worker('voice/stt-worker.js', { type: 'module' });
    v.worker.onmessage = ({ data }) => { const p = v.pending.get(data.id); if (p) { v.pending.delete(data.id); data.ok ? p.resolve(data) : p.reject(new Error(data.error)); } };
    v.worker.onerror = (e) => { for (const p of v.pending.values()) p.reject(new Error(e.message || 'Speech recognition stopped working.')); v.pending.clear(); v.worker = null; };
    return v.worker;
  }
  function releaseWorker() {
    // Whisper holds a few hundred MB; free it whenever voice and dictation are both off.
    if (!v.worker) return;
    for (const p of v.pending.values()) p.reject(new Error('Speech recognition was closed.'));
    v.pending.clear(); v.worker.terminate(); v.worker = null;
  }
  function callWorker(msg, transfer = []) {
    // With the graphics-card model the sound is copied, not handed over, so it can be heard again by Whisper small
    // if the graphics card lets it down.
    const post = () => new Promise((resolve, reject) => { const id = ++v.seq; v.pending.set(id, { resolve, reject }); worker().postMessage({ ...msg, id, model: sttId(), gpu: bestOk(), modelRoot: v.status.modelRoot }, bestOk() ? [] : transfer); });
    if (!bestOk()) return post();
    return post().catch((error) => {
      if (!bestOk() || !smallReady() || /was closed/.test(error.message)) throw error;
      v.bestFailed = error.message; releaseWorker(); emit('stt-fallback', { reason: error.message });
      return post();
    });
  }
  async function transcribe(samples) {
    const result = await callWorker({ type: 'transcribe', audio: samples, language: v.prefs.language }, [samples.buffer]);
    emit('timing', { sttMs: result.ms });
    return result.text;
  }
  // Whisper sometimes "hears" these in silence or noise.
  const PHANTOMS = /^(\[.*\]|\(.*\)|thank you\.?|thanks for watching!?|you|\.+|bye\.?|okay\.?)$/i;
  // Short commands that always count as interrupting, even when said too quickly to keep sounding after the pause.
  const END_QUIET_FRAMES = 17, EARLY_QUIET_FRAMES = 8, HOLD_MS = 3500;
  const STOP_WORDS =/^(ok(ay)?,? )?(stop|wait|pause|hold on|hang on|quiet|be quiet|enough|shh+|no,? stop|stop,? please|please stop|one moment|just a moment)[.!,]*$/i;

  // ---------- microphone & speech detection ----------
  async function startMic() {
    if (v.stream) return;
    // 4.1: closed while the microphone was still starting: it is let go at once (it stayed on, unseen).
    const run = v.micRun, closed = () => Object.assign(new Error('Voice was closed.'), { code: 'mic-closed' });
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch (error) {
      v.stream = null;
      const blocked = /NotAllowed|Permission|denied/i.test(`${error.name} ${error.message}`);
      const missing = /NotFound|Overconstrained/i.test(error.name);
      const e = new Error(blocked ? 'The microphone is blocked. Allow microphone access for desktop apps in Windows Settings, then try again.' : missing ? 'No microphone was found. Plug one in or check Windows sound settings.' : `The microphone could not start (${error.message}).`);
      e.code = blocked ? 'mic-blocked' : missing ? 'mic-missing' : 'mic-error';
      throw e;
    }
    if (run !== v.micRun) { stream.getTracks().forEach(t => t.stop()); throw closed(); }
    v.stream = stream;
    v.ctx = new AudioContext({ sampleRate: 16000 });
    try { await v.ctx.audioWorklet.addModule('voice/capture-worklet.js'); } catch (error) { if (run === v.micRun) throw error; }
    if (run !== v.micRun) throw closed();                        // stopMic has already let go of it
    const source = v.ctx.createMediaStreamSource(v.stream);
    v.node = new AudioWorkletNode(v.ctx, 'capture-processor');
    const mute = v.ctx.createGain(); mute.gain.value = 0;
    source.connect(v.node); v.node.connect(mute); mute.connect(v.ctx.destination);
    v.node.port.onmessage = ({ data }) => onFrame(data.samples, data.rms);
    v.stream.getAudioTracks()[0].onended = () => fail(Object.assign(new Error('The microphone was disconnected.'), { code: 'mic-error' }));
  }
  function stopMic() {
    v.micRun++;
    try { v.stream?.getTracks().forEach(t => t.stop()); } catch {}
    try { v.ctx?.close(); } catch {}
    v.stream = null; v.ctx = null; v.node = null; v.recording = false; v.frames = []; v.preroll = [];
  }
  function listeningNow() {
    // The interrupting check listens only while its test passage plays.
    if (v.mode === 'check') return !!v.source || v.recording;
    // Never treat our own voice (answers or previews) as the user speaking; the speakers reach the microphone.
    const selfTalking = !!v.source || Date.now() < v.deafUntil;
    if (selfTalking && !(v.state === 'speaking' && v.prefs.bargeIn)) return false;
    // Still listening while the last words are being transcribed, so someone who carries on talking is not cut off.
    return v.mode === 'dictation' || (v.mode === 'conversation' && (v.state === 'listening' || v.transcribing || (v.state === 'speaking' && v.prefs.bargeIn)));
  }

  // ---------- interrupting through speakers ----------
  // Echo cancellation removes most of the app's own voice from the microphone. On top of that the app knows exactly
  // what it is playing and how loud: while it speaks, only sound clearly louder than its own echo counts; the voice
  // pauses while it listens; and a transcript that just repeats what it was saying is ignored and the voice resumes.
  const ECHO_MARGIN = 3, ECHO_WINDOW = 5;           // 5 microphone frames ≈ 320 ms covers the speaker-to-mic delay
  function playLevel() {
    if (!v.analyser || !v.source || v.playCtx?.state !== 'running') return 0;
    const data = new Float32Array(v.analyser.fftSize); v.analyser.getFloatTimeDomainData(data);
    let sum = 0; for (const x of data) sum += x * x;
    return Math.sqrt(sum / data.length);
  }
  function echoGate(rms, noiseThreshold) {
    v.playLevels.push(playLevel()); if (v.playLevels.length > ECHO_WINDOW) v.playLevels.shift();
    const ref = Math.max(...v.playLevels);
    const loud = rms > Math.max(noiseThreshold, v.coupling * ref * ECHO_MARGIN);
    emit('gate', { rms, ref, coupling: v.coupling, loud });     // for the interrupting check and tests
    // Learn how much of the voice still reaches the microphone: quickly downwards, slowly upwards (so the person
    // talking over it hardly moves the estimate).
    if (ref > 0.02 && !v.recording) {
      const ratio = rms / ref;
      v.coupling = Math.min(2, Math.max(0.02, v.coupling + (ratio - v.coupling) * (ratio > v.coupling ? 0.03 : 0.08)));
    }
    return loud;
  }
  function pauseForBarge() {
    v.barge = { spoken: v.spokenRecent.join(' '), sincePause: 0, after: 0 };
    if (v.source && v.playCtx?.state === 'running') v.playCtx.suspend();
    emit('barge', true);
  }
  function resumeAfterEcho() {
    v.barge = null;
    if (v.playCtx?.state === 'suspended') v.playCtx.resume();
    emit('barge', false);
  }
  // True when the words heard are mostly the words the assistant was just saying (its own echo).
  function isEcho(heard, spoken) {
    // Compare word stems, so "important" matches "importance"; ignore the little words every sentence has.
    const SMALL = new Set(['the', 'a', 'an', 'is', 'it', 'to', 'of', 'and', 'in', 'on', 'that', 'this', 'but', 'so', 'be', 'are', 'was', 'for', 'with', 'as', 'at', 'or', 'not', 'do', 'you', 'i', 'its']);
    const stems = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}\s']/gu, ' ').replace(/'s\b|'/g, '').split(/\s+/).filter(w => w.length > 1 && !SMALL.has(w)).map(w => w.slice(0, 6));
    const h = stems(heard), said = new Set(stems(spoken));
    if (!h.length) return true;
    return h.filter(w => said.has(w)).length / h.length >= 0.5;
  }
  function onFrame(samples, rms) {
    v.level = v.level * 0.7 + rms * 0.3;
    emit('level', v.level);
    if (!listeningNow()) { v.preroll = []; v.recording = false; return; }
    const factor = [4.5, 3.6, 2.8, 2.2, 1.8][Math.round(v.prefs.sensitivity) - 1] || 2.8;
    const speakingNow = v.state === 'speaking' || (v.mode === 'check' && !!v.source);
    const natural = !!v.source;
    // With the natural voice the echo gate does most of the work; Windows voices have no reference, so a higher bar.
    const bargeBoost = speakingNow ? (natural ? 1.3 : 2.2) : 1;
    const threshold = Math.max(0.01, v.noise * factor) * bargeBoost;
    if (!v.recording) {
      if (!speakingNow) v.noise = rms < threshold ? v.noise * 0.97 + rms * 0.03 : v.noise;
      v.preroll.push(samples); if (v.preroll.length > 6) v.preroll.shift();
      const loud = speakingNow && natural ? echoGate(rms, threshold) : rms > threshold;
      v.loudFrames = loud ? v.loudFrames + 1 : 0;
      if (v.loudFrames >= (speakingNow ? 4 : 2)) {
        if (speakingNow) pauseForBarge();                        // barge-in: pause, and decide once it is clear
        clearTimeout(v.heldTimer);                               // more words for an unfinished sentence
        if (v.transcribing) v.continued = true;
        v.recording = true; v.frames = [...v.preroll]; v.quietFrames = 0; emit('hearing', true);
        if (v.barge) v.barge.pauseFrame = v.frames.length;
      }
      return;
    }
    v.frames.push(samples);
    // While the voice is paused there is no echo: what still sounds after the first ~200 ms (the room's tail) is
    // the person. Echo stops the moment the voice stops; people keep talking.
    if (v.barge) {
      v.barge.sincePause++;
      if (v.barge.sincePause > 3 && rms > threshold) v.barge.after++;
    }
    const quietBar = v.barge ? Math.max(0.01, v.noise * factor) : threshold;
    v.quietFrames = rms < quietBar * 0.65 ? v.quietFrames + 1 : 0;
    // Start transcribing after ~0.5 s of quiet, while still waiting to be sure the person has finished: if they stay
    // quiet, the words are usually ready the moment the turn ends. If they carry on, that early result is dropped.
    if (!v.barge && v.mode === 'conversation') {
      if (v.quietFrames === EARLY_QUIET_FRAMES && !v.early) {
        const audio = joinFrames(v.frames);
        v.early = { promise: audio.length / 16000 >= 0.45 ? transcribe(audio).catch(() => null) : Promise.resolve(null) };
      } else if (v.early && v.quietFrames === 0) v.early = null;
    }
    const seconds = v.frames.length * 1024 / 16000;
    // About 1.1 s of quiet ends what you said (a shorter pause cut people off mid-sentence).
    if (v.quietFrames >= END_QUIET_FRAMES || seconds > 28) finishUtterance();   // Whisper hears at most 30 s at once
  }
  function joinFrames(frames) {
    const audio = new Float32Array(frames.reduce((n, f) => n + f.length, 0)); let at = 0;
    for (const f of frames) { audio.set(f, at); at += f.length; }
    return audio;
  }
  async function finishUtterance() {
    const frames = v.frames; v.frames = []; v.recording = false; emit('hearing', false);
    const early = v.early; v.early = null;
    const length = frames.reduce((n, f) => n + f.length, 0);
    const barge = v.barge;
    if (length / 16000 < 0.45 && !barge) { if (v.held) holdOn(); return; }   // a click or a breath
    const audio = new Float32Array(length); let offset = 0;
    for (const f of frames) { audio.set(f, offset); offset += f.length; }
    if (v.mode === 'dictation') return finishDictation(audio);
    if (barge) {
      // The voice is paused: was that the person, or the assistant hearing itself?
      // Decide on what sounded after the pause (no echo is possible there); ask with the whole utterance.
      const tail = frames.slice((barge.pauseFrame || 0) + 3);
      const tailAudio = new Float32Array(tail.reduce((n, f) => n + f.length, 0)); let at = 0;
      for (const f of tail) { tailAudio.set(f, at); at += f.length; }
      let heard = '', after = '';
      try { heard = length / 16000 >= 0.3 ? await transcribe(audio) : ''; } catch {}
      if (barge.after >= 4 && tailAudio.length / 16000 >= 0.35) { try { after = await transcribe(tailAudio); } catch {} }
      if (v.barge !== barge) return;                             // stopped or restarted in the meantime
      const words = heard.trim(), afterWords = after.trim();
      const command = STOP_WORDS.test(words) || STOP_WORDS.test(afterWords);
      const spokenAfter = !!afterWords && !PHANTOMS.test(afterWords) && !isEcho(afterWords, barge.spoken);
      const real = !!words && !PHANTOMS.test(words) && (command || (spokenAfter && !isEcho(words, barge.spoken)));
      if (v.mode === 'check') {
        if (real) { v.check.triggers++; v.check.heard.push(words); } else v.check.echoes++;
        resumeAfterEcho();
        return;
      }
      if (!real) { resumeAfterEcho(); return; }
      // The person really spoke: stop the rest of the answer, then answer them ("stop" or "wait" just stops).
      interrupt(true);
      emit('heard', words);
      if (command) return;
      for (let t = 0; t < 40 && state.busy; t++) await new Promise(r => setTimeout(r, 100));
      ask(words);
      return;
    }
    setState('processing', 'Understanding…');
    let text = '';
    v.transcribing = true; v.continued = false;
    try { text = (early && await early.promise) ?? await transcribe(audio); } catch (error) { v.transcribing = false; return fail(Object.assign(error, { code: 'stt' })); }
    v.transcribing = false;
    // An approval question is waiting: what was said answers it.
    if (v.approval) { answerApproval(text || ''); return; }
    // They kept talking while this was being transcribed: it is one question, so wait for the rest.
    const more = v.continued || v.recording;
    if (!text || PHANTOMS.test(text.trim())) { if (v.held || more) holdOn(); else setState('listening'); return; }
    if (more) { v.held = joinHeld(text); emit('heard', `${v.held}…`); holdOn(); return; }
    // A pause mid-sentence ("Can you give me a...") is not the end of the question: wait for the rest.
    text = joinHeld(text);
    if (needsMore(text)) { v.held = text; emit('heard', `${text.replace(/(\.\.\.|…)$/, '')}…`); holdOn(); return; }
    emit('heard', text);
    ask(text);
  }
  // ---------- unfinished sentences ----------
  // A sentence never really ends on these, whatever punctuation Whisper adds ("Can you give me a?").
  const NEVER_LAST = /\b(a|an|the|my|your|our|their|his|her|and|or|but|because|if|than)$/i;
  // These can end a question ("Who is it for?"), so they only count when there is no full stop or question mark.
  const OFTEN_UNFINISHED = /\b(to|of|for|with|about|is|are|was|can|could|would|should|in|on|at|from|like|so|that|then|me|give|tell|show)$/i;
  function needsMore(text) {
    const t = String(text).trim();
    if (/(\.\.\.|…)$/.test(t)) return true;                     // Whisper marks a trailing-off sentence with "..."
    const bare = t.replace(/[.?!,;:]+$/, '');
    return NEVER_LAST.test(bare) || (!/[.?!]$/.test(t) && OFTEN_UNFINISHED.test(bare));
  }
  function joinHeld(text) {
    if (!v.held) return text;
    // "Can you give me a?" + "recipe…": drop the punctuation Whisper put where the person only paused.
    const joined = `${v.held.replace(/(\.\.\.|…|[.?!,])+$/, '').trim()} ${String(text).trim().replace(/^(\.\.\.|…)/, '').trim()}`;
    v.held = '';
    clearTimeout(v.heldTimer);
    return joined;
  }
  // Keep listening for the rest; if nothing more comes, answer what was said.
  function holdOn() {
    setState('listening', 'Go on, I’m listening…');
    clearTimeout(v.heldTimer);
    v.heldTimer = setTimeout(() => {
      if (!v.held || !v.active) return;
      if (v.recording || v.transcribing) return holdOn();        // the rest is still being heard or transcribed
      const text = v.held.replace(/(\.\.\.|…)$/, '').trim(); v.held = '';
      emit('heard', text); ask(text);
    }, HOLD_MS);
  }

  // ---------- conversation ----------
  function ask(text) {
    if (state.busy) { emit('notice', 'Still answering the last question…'); return; }
    v.turnOpen = true; v.buffer = ''; v.spokenAny = false; v.speakQueue = [];
    setState('processing', 'Thinking…');
    sendMessage(text);
  }
  function onChunk(delta) { if (!v.turnOpen) return; v.buffer += delta; emit('answer-delta', delta); flushSentences(false); }
  function onReset() { if (!v.turnOpen) return; v.buffer = ''; if (v.source) { try { v.source.stop(); } catch {} v.source = null; } v.generation++; v.prefetch.clear(); v.speakQueue = []; v.speaking = false; emit('answer-reset'); setState('processing', 'Working…'); }
  function turnDone(answer, ok, reason) {
    if (!v.turnOpen) return;
    v.turnOpen = false;
    if (!ok) {
      if (reason === 'aborted') { if (v.active) setState(v.prefs.handsFree ? 'listening' : 'idle'); return; }
      return fail(Object.assign(new Error(answer || 'The model could not answer.'), { code: 'answer' }));
    }
    if (!v.spokenAny && !v.buffer && answer) v.buffer = answer;   // model answered without streaming
    flushSentences(true);
    if (!v.speakQueue.length && !v.speaking) afterSpeech();
  }
  function cleanForSpeech(text) {
    return String(text)
      .replace(/```[\s\S]*?(```|$)/g, ' I have put the code on screen. ')
      .replace(/^\s*\|.*\|\s*$/gm, '').replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/https?:\/\/\S+/g, 'a link')
      .replace(/[*_`#>~]+/g, '').replace(/^\s*[-•]\s+/gm, '').replace(/^\s*\d+[.)]\s+/gm, '')
      .replace(/\s+/g, ' ').trim();
  }
  function flushSentences(final) {
    let text = v.buffer;
    const parts = [];
    const re = /[^.!?\n]+[.!?]+["')\]]*\s+|[^\n]+\n+/g;
    let match, consumed = 0;
    // The first words of an answer are spoken as soon as there is a clause (up to a comma), not a whole sentence.
    if (!v.spokenAny && !v.speaking && !v.speakQueue.length && !final) {
      const clause = /^[^.!?\n]{24,160}?[,;:]\s+/.exec(text);
      if (clause) { parts.push(clause[0]); consumed = re.lastIndex = clause[0].length; }
    }
    while ((match = re.exec(text))) { if (match[0].trim().length > 1) parts.push(match[0]); consumed = re.lastIndex; }
    if (final && consumed < text.length) { parts.push(text.slice(consumed)); consumed = text.length; }
    v.buffer = text.slice(consumed);
    for (const part of parts) { const clean = cleanForSpeech(part); if (clean && /[\p{L}\p{N}]/u.test(clean)) v.speakQueue.push(clean); }
    pump();
  }
  // ---------- natural voices (Kokoro, local neural TTS) ----------
  function ttsWorker() {
    if (v.tts) return v.tts;
    v.tts = new Worker('voice/tts-worker.js', { type: 'module' });
    v.tts.onmessage = ({ data }) => { const p = v.ttsPending.get(data.id); if (p) { v.ttsPending.delete(data.id); data.ok ? p.resolve(data) : p.reject(new Error(data.error)); } };
    v.tts.onerror = (e) => { for (const p of v.ttsPending.values()) p.reject(new Error(e.message || 'The natural voice stopped working.')); v.ttsPending.clear(); v.tts = null; };
    return v.tts;
  }
  function callTts(msg) {
    return new Promise((resolve, reject) => { const id = ++v.seq; v.ttsPending.set(id, { resolve, reject }); ttsWorker().postMessage({ ...msg, id, model: v.status.tts.id, modelRoot: v.status.modelRoot, device: v.ttsDevice }); });
  }
  function releaseTts() {
    if (!v.tts) return;
    for (const p of v.ttsPending.values()) p.reject(new Error('closed'));
    v.ttsPending.clear(); v.tts.terminate(); v.tts = null; v.ttsDevice = '';
  }
  // Graphics card (full precision, fast) when available, otherwise the 8-bit model on the CPU.
  async function pickTtsDevice() {
    const variants = v.status?.tts?.variants || {};
    // RAM mode: the voice stays off the graphics card too, when its CPU version is downloaded.
    const ramMode = await desktop?.registry?.prefs?.().then(p => p.gpuSplit === 'ram').catch(() => false);
    if (ramMode && variants.cpu) return 'wasm';
    if (variants.gpu && navigator.gpu) { try { if (await navigator.gpu.requestAdapter()) return 'webgpu'; } catch {} }
    return variants.cpu ? 'wasm' : '';
  }
  async function naturalReady() {
    if (!v.status?.tts?.installed) return false;
    if (!v.ttsDevice) v.ttsDevice = await pickTtsDevice();
    return !!v.ttsDevice;
  }
  function playbackCtx() {
    if (v.playCtx && v.playCtx.state !== 'closed') return v.playCtx;
    v.playCtx = new AudioContext();
    v.analyser = v.playCtx.createAnalyser(); v.analyser.fftSize = 512;
    v.analyser.connect(v.playCtx.destination);
    return v.playCtx;
  }
  // Mouth follows the real loudness of the voice.
  function trackMouth() {
    const data = new Uint8Array(v.analyser.fftSize);
    const tick = () => {
      if (!v.source) return;
      v.analyser.getByteTimeDomainData(data);
      let sum = 0; for (let i = 0; i < data.length; i++) { const x = (data[i] - 128) / 128; sum += x * x; }
      emit('mouth', Math.sqrt(sum / data.length));
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }
  function playAudio(result, label) {
    return new Promise(resolve => {
      const ctx = playbackCtx();
      if (ctx.state === 'suspended') ctx.resume();
      const buffer = ctx.createBuffer(1, result.audio.length, result.sampleRate);
      buffer.copyToChannel(result.audio, 0);
      const src = ctx.createBufferSource(); src.buffer = buffer;
      const gain = ctx.createGain(); gain.gain.value = v.volume ?? 1;
      src.connect(gain); gain.connect(v.analyser);
      src.onended = () => { if (v.source === src) v.source = null; saveCoupling(); resolve(); };
      if (label && !['preview', 'read', 'check'].includes(label)) { v.spokenRecent.push(label); if (v.spokenRecent.length > 3) v.spokenRecent.shift(); }
      v.source = src; src.start();
      emit('speak-start', label); trackMouth();
    });
  }
  function synth(text, voice = v.prefs.naturalVoice) { return callTts({ type: 'speak', text, voice, speed: v.prefs.rate }); }
  async function naturalPump() {
    if (v.speaking || !v.speakQueue.length) return;
    const generation = v.generation;
    const text = v.speakQueue.shift();
    v.speaking = true;
    const pending = v.prefetch.get(text) || synth(text);
    v.prefetch.delete(text);
    // Make the next sentence while this one plays, so there is no gap between sentences.
    const next = v.speakQueue[0];
    if (next && !v.prefetch.has(next)) v.prefetch.set(next, synth(next));
    let result;
    try { result = await pending; }
    catch (error) {
      if (generation !== v.generation) return;
      emit('notice', `The voice could not say a sentence (${error.message}).`);
      v.speaking = false; if (v.speakQueue.length) return naturalPump(); if (!v.turnOpen) afterSpeech(); return;
    }
    if (generation !== v.generation) return;                   // interrupted while it was being made
    v.spokenAny = true; setState('speaking');
    await playAudio(result, text);
    if (generation !== v.generation) return;
    v.speaking = false; v.deafUntil = Date.now() + 700; emit('speak-end');
    if (v.speakQueue.length) naturalPump(); else if (!v.turnOpen) afterSpeech();
  }
  function pump() {
    if (v.speaking || !v.speakQueue.length) return;
    if (v.ttsDevice) return naturalPump();
    // 3.14: the device is picked on first use, so an answer is not dropped just because it was not picked yet.
    if (!v.pickingDevice) {
      v.pickingDevice = true;
      naturalReady().then(ok => {
        v.pickingDevice = false;
        if (ok) return naturalPump();
        v.speakQueue = [];                                      // no voice set up: the answer stays on screen
        emit('notice', 'Voice is not set up, so the answer is only on screen. Admin → Voice shows what is missing.');
        if (!v.turnOpen) afterSpeech();
      }).catch(() => { v.pickingDevice = false; v.speakQueue = []; if (!v.turnOpen) afterSpeech(); });
    }
  }
  function afterSpeech() {
    if (!v.active) return;
    setState(v.prefs.handsFree ? 'listening' : 'idle', v.prefs.handsFree ? '' : 'Press Space or the microphone to talk');
  }
  function interrupt(stopAnswer = true) {
    v.generation++; v.prefetch.clear();
    // A user-initiated stop leaves a moment of audio in the room; do not hear it as a question.
    // (Barge-in calls this with stopAnswer=false because the person is talking, so it stays open.)
    if (stopAnswer) v.deafUntil = Date.now() + 600;
    v.barge = null; v.playLevels = []; v.held = ''; v.early = null; clearTimeout(v.heldTimer);
    if (v.playCtx?.state === 'suspended') v.playCtx.resume();
    if (v.source) { try { v.source.stop(); } catch {} v.source = null; }
    v.speakQueue = []; v.speaking = false;
    if (stopAnswer && v.turnOpen && state.busy) stopGenerating();
    v.turnOpen = false;
    emit('interrupted');
    if (v.active) setState('listening');
  }
  // ---------- spoken approval (an outside action needs your OK while voice mode is open) ----------
  // The question is spoken and the next thing said answers it. The dialog stays on screen as well, so a click works too.
  // Any "no" wins; actions that cannot be undone need the word "confirm"; unclear twice leaves it to the dialog.
  const YES = /\b(yes|yeah|yep|yup|sure|ok|okay|go ahead|do it|please do|allow it|allow|approve|approved|confirm|confirmed|that's fine|fine)\b/i;
  const NO = /\b(no|nope|nah|don't|do not|stop|cancel|decline|deny|never mind|not now|wait|hold on|hang on)\b/i;
  // 4.1: "I'm not sure", "that's not okay", "is that okay?" and "yes, but change it" hold a yes word without being a yes: asked again.
  const DOUBT = /\?|\b(not|never|unsure|cannot|maybe|perhaps|but|except|instead|unless|change|are you|do you|should|what|why)\b|n't\b/i;
  function spokenAnswer(text, high = false) {
    const said = String(text).replace(/[\u2018\u2019]/g, "'").trim();
    if (NO.test(said)) return 'no';
    if (!YES.test(said) || DOUBT.test(said)) return 'unclear';
    return !high || /\bconfirm/i.test(said) ? 'yes' : 'needs-confirm';
  }
  async function speakLine(text) {
    try { if (await naturalReady()) { const result = await synth(text); await playAudio(result, 'check'); } } catch {}
    v.deafUntil = Date.now() + 500;
  }
  async function askApproval(request) {
    if (!v.active || !v.stream || v.approval) return null;
    const high = request.risk === 'high';
    let resolve;
    const done = new Promise(r => { resolve = r; });
    v.approval = { high, tries: 0, resolve, timer: 0 };
    // Said in the first person: "The assistant wants to send…" becomes "I'd like to send…".
    const what = String(request.summary || request.title || 'I need your approval.').trim().replace(/^The assistant wants to /i, 'I’d like to ').replace(/[.:]?$/, '.');
    const question = `${what} ${high ? 'This cannot be undone. To go ahead, say confirm. Otherwise, say no.' : 'Shall I go ahead? Say yes or no.'}`;
    emit('approval', { asking: true, text: question });
    setState('processing', 'Asking for your approval');
    await speakLine(question);
    if (v.approval) listenForAnswer();
    return done;
  }
  function listenForAnswer() {
    if (!v.approval) return;
    setState('listening', v.approval.high ? 'Say “confirm” to go ahead, or “no”' : 'Say “yes” or “no”');
    clearTimeout(v.approval.timer);
    v.approval.timer = setTimeout(() => endApproval(null), 25000);   // no answer: it stays on screen
  }
  function endApproval(result) {
    const a = v.approval; if (!a) return;
    clearTimeout(a.timer); v.approval = null;
    emit('approval', { asking: false });
    if (v.active) setState('processing', result === true ? 'Approved' : result === false ? 'Declined' : 'Waiting for your answer on screen');
    a.resolve(result);
  }
  async function answerApproval(text) {
    const a = v.approval; if (!a) return;
    const said = String(text).trim();
    if (said) emit('heard', said);
    const answer = spokenAnswer(said, a.high);
    if (answer === 'no') return endApproval(false);
    if (answer === 'yes') return endApproval(true);
    if (answer === 'needs-confirm') {
      setState('processing', 'Asking again');
      await speakLine('This one cannot be undone, so please say confirm to go ahead, or no.');
      return listenForAnswer();
    }
    if (++a.tries >= 2) { await speakLine('I will leave the question on the screen for you.'); return endApproval(null); }
    setState('processing', 'Asking again');
    await speakLine(a.high ? 'Sorry, should I go ahead? Say confirm or no.' : 'Sorry, was that a yes or a no?');
    listenForAnswer();
  }
  function cancelApproval() { endApproval(null); }   // answered on screen, or the request was stopped

  async function preview() {
    desktop?.admin?.touch('voice');
    if (v.source) { try { v.source.stop(); } catch {} v.source = null; }
    if (!(await naturalReady())) return;
    emit('preview-busy', v.prefs.naturalVoice);
    try { const result = await synth('Hello. This is how I sound. Everything I say is made right here on this computer.'); emit('preview-ready', v.prefs.naturalVoice); await playAudio(result, 'preview'); }
    catch (error) { emit('notice', `Preview failed: ${error.message}`); }
    v.deafUntil = Date.now() + 700; emit('speak-end');
  }

  // ---------- read aloud (any chat answer, outside voice mode) ----------
  const reader = { run: 0, idleTimer: 0, onEnd: null };
  function sentencesOf(text) {
    const cleaned = String(text).replace(/```[\s\S]*?(```|$)/g, '\n(code)\n');
    const out = [];
    for (const m of cleaned.matchAll(/[^.!?\n]+[.!?]+["')\]]*|[^\n]+/g)) { const s = cleanForSpeech(m[0]).replace(/^\(code\)$/, 'There is some code here.'); if (s && /[\p{L}\p{N}]/u.test(s)) out.push(s); }
    return out;
  }
  async function readAloud(text, onEnd) {
    desktop?.admin?.touch('voice');
    stopReading();
    const run = ++reader.run;
    reader.onEnd = onEnd;
    const done = () => { if (run === reader.run) { reader.run++; readingEnded(); scheduleRelease(); } };
    if (!v.status) await loadStatus().catch(() => {});
    const parts = sentencesOf(text);
    if (!parts.length) { done(); return; }
    if (await naturalReady().catch(() => false)) {
      clearTimeout(reader.idleTimer);
      let next = synth(parts[0]);
      for (let i = 0; i < parts.length; i++) {
        let result;
        try { result = await next; } catch (error) { if (run === reader.run) toastLater(`Natural voice failed: ${error.message}`); break; }
        if (run !== reader.run) return;
        if (i + 1 < parts.length) next = synth(parts[i + 1]);   // make the next sentence while this one plays
        await playAudio(result, 'read');
        if (run !== reader.run) return;
      }
      done(); return;
    }
    toastLater('Set up voice first: open voice mode (the waveform button) and choose Set up voice.');
    done();
  }
  // 4.1: whoever started a reading always hears that it ended, also when another one (or voice mode) took over;
  // otherwise its button kept saying Stop and later tasks were never read aloud.
  function readingEnded() { const ended = reader.onEnd; reader.onEnd = null; ended?.(); }
  function stopReading() {
    if (!reader.run) return;
    reader.run++;
    if (!v.active && v.source) { try { v.source.stop(); } catch {} v.source = null; }
    readingEnded();
  }
  // Free the voice model a minute after reading, unless voice mode is using it.
  function scheduleRelease() { clearTimeout(reader.idleTimer); reader.idleTimer = setTimeout(() => { if (!v.active) releaseTts(); }, 60000); }
  function toastLater(message) { if (typeof toast === 'function') toast(message); }

  // ---------- lifecycle ----------
  function fail(error) {
    if (error.code === 'mic-closed') return;                     // you closed it yourself
    setState('error', error.message);   // 4.1: before the reason, which it wiped: "Not set up yet" never showed
    emit('error', { message: error.message, code: error.code || 'error' });
    if (/^mic-/.test(error.code)) stopMic();
  }
  async function enter() {
    stopReading(); if (v.mode === 'dictation') stopDictation();
    v.active = true; v.mode = 'conversation';
    const session = ++v.session;
    v.unsubs = [desktop.onChunk(onChunk), desktop.onReset(onReset)];
    setState('idle', 'Starting…');
    try {
      await loadStatus();
      if (session !== v.session) return;                         // closed again already
      if (!voiceReady()) { const e = new Error('Voice needs a one-time setup: the speech model and the voice, downloaded once and run on this computer.'); e.code = 'no-model'; return fail(e); }
      warmUp();                                                  // while the microphone starts
      await startMic();
      if (session === v.session) setState('listening');
    } catch (error) { fail(error); }
  }
  // Everything the first answer needs is made ready as voice mode opens, in the background:
  //  - speech recognition loads and transcribes a moment of silence (the first real run is ~0.7 s slower);
  //  - the natural voice loads and makes one short word silently (its first sound is ~0.5 s slower);
  //  - the chat model loads and reads the fixed start of the conversation (cold, the first words took ~15 s here;
  //    warm, about 0.1 s).
  async function warmUp() {
    callWorker({ type: 'load' }).then(() => transcribe(new Float32Array(16000))).catch(() => {});
    naturalReady().then(ok => { if (ok) return callTts({ type: 'load' }).then(() => synth('Hi.')); }).catch(() => { v.ttsDevice = ''; });
    try {
      const chat = typeof activeChat === 'function' ? activeChat() : null;
      if (!state.model || state.busy) return;
      const history = (chat?.messages || []).map(toModelMessage);
      desktop.chat(state.model, [...history, { role: 'user', content: 'Hello' }], chat?.id || 'voice-warmup', null, [], chat?.dataSources || [...(state.dataSelection || [])], { voice: true, prime: true }).catch(() => {});
    } catch {}
  }
  function exit() {
    v.active = false; v.mode = 'off'; v.session++;
    interrupt(false); stopMic();
    v.unsubs.forEach(u => u()); v.unsubs = [];
    releaseWorker(); releaseTts();
    try { v.playCtx?.close(); } catch {} v.playCtx = null;
    setState('off');
  }
  async function retry() { if (!v.active) return; const session = v.session; await loadStatus(); if (session !== v.session) return; if (!voiceReady()) return fail(Object.assign(new Error('Set up voice first.'), { code: 'no-model' })); try { await startMic(); if (session === v.session) setState('listening'); } catch (e) { fail(e); } }
  function toggleListening() {
    if (v.state === 'speaking' || v.state === 'processing') return interrupt(true);
    if (v.state === 'listening') return setState('idle', 'Paused. Press Space to talk');
    if (v.state === 'idle') { if (!v.stream) return retry(); return setState('listening'); }
    if (v.state === 'error') return retry();
  }

  // ---------- dictation into the message box ----------
  let dictationDone = null;
  async function dictate() {
    if (v.mode === 'dictation') { if (v.recording) finishUtterance(); else stopDictation(); return; }
    v.mode = 'dictation';                                        // from the first click, so a second one stops it
    const run = v.micRun;
    try {
      await loadStatus();
      if (run !== v.micRun) return '';
      if (!modelReady()) throw Object.assign(new Error('Dictation needs the local speech model. Open voice mode and choose Set up voice.'), { code: 'no-model' });
      await startMic();
    } catch (e) { if (e.code === 'mic-closed') return ''; v.mode = 'off'; throw e; }
    callWorker({ type: 'load' }).catch(() => {});
    emit('dictation', true);
    return new Promise(resolve => { dictationDone = resolve; });
  }
  async function finishDictation(audio) {
    emit('dictation-busy');
    let text = '';
    try { text = await transcribe(audio); } catch (e) { emit('notice', e.message); }
    stopDictation(PHANTOMS.test(text.trim()) ? '' : text);
  }
  function stopDictation(text = '') { v.mode = 'off'; stopMic(); if (!v.active) releaseWorker(); emit('dictation', false); dictationDone?.(text); dictationDone = null; }

  // ---------- Voice settings → Check interrupting ----------
  // Plays a short passage through the speakers and listens with the same detection as a real conversation.
  // "quiet": you stay silent (does the voice set itself off?). "talk": you talk over it (is your voice heard?).
  const CHECK_TEXT = {
    quiet: ['This is a check of interrupting.', 'Please stay quiet while I talk.', 'I am listening to my own voice through your speakers, to see whether I would mistake it for you.'],
    talk: ['Now talk over me, as if you wanted to interrupt.', 'Say anything you like, for example: wait, stop for a moment.', 'I will keep talking for a few more seconds, so there is plenty of time.']
  };
  function saveCoupling() { try { localStorage.setItem('ollama-voice-echo', v.coupling.toFixed(3)); } catch {} }
  async function checkInterrupt(phase) {
    if (!CHECK_TEXT[phase]) throw new Error('Unknown check.');
    if (!v.active || !v.stream) throw new Error('Open voice mode and let the microphone start first.');
    if (['speaking', 'processing'].includes(v.state) || v.turnOpen || v.mode === 'check') throw new Error('Wait until I have finished answering.');
    if (!(await naturalReady())) throw new Error('Set up voice first.');
    const before = { mode: v.mode, state: v.state };
    v.mode = 'check'; v.check = { phase, triggers: 0, echoes: 0, heard: [] }; v.playLevels = []; v.loudFrames = 0;
    setState('idle', phase === 'quiet' ? 'Checking: please stay quiet while I talk' : 'Checking: talk over me');
    const check = v.check;
    try {
      const parts = CHECK_TEXT[phase];
      let next = synth(parts[0]);
      for (let i = 0; i < parts.length; i++) {
        const result = await next;
        if (i + 1 < parts.length) next = synth(parts[i + 1]);
        if (v.mode !== 'check') break;
        await playAudio(result, 'check');
      }
      // Let the last words end and the last decision be made (it may still be transcribing).
      for (let t = 0; t < 150 && (v.recording || v.barge); t++) await new Promise(r => setTimeout(r, 100));
      return { phase, triggers: check.triggers, echoesIgnored: check.echoes, heard: [...check.heard], echo: Number(v.coupling.toFixed(3)) };
    } finally {
      // Leaving voice mode during the check sets the mode to off; keep it that way.
      v.check = null; if (v.mode === 'check') v.mode = before.mode; v.recording = false; v.frames = []; v.preroll = []; v.loudFrames = 0;
      v.deafUntil = Date.now() + 900;                            // the end of the test passage is not a question
      saveCoupling();
      if (v.active) setState(before.state === 'listening' ? 'listening' : 'idle');
    }
  }

  // 3.14: Admin and "while in use" let go of the models; they load again on next use.
  function release() { if (v.active) return false; releaseWorker(); releaseTts(); return true; }
  return { release, on, enter, exit, retry, interrupt, toggleListening, preview, readAloud, stopReading, naturalReady, voiceReady, dictate, ask, turnDone, loadStatus, savePrefs, checkInterrupt, needsMore, askApproval, cancelApproval, spokenAnswer, get prefs() { return v.prefs; }, get status() { return v.status; }, get state() { return v.state; }, get active() { return v.active; } };
})();

// ---------------------------------------------------------------------------
const VoiceScene = (() => {
  const s = { running: false, broken: false, state: 'idle', mouth: 0, level: 0, blink: 0, nextBlink: 0, columns: [], last: 0, raf: 0, look: 0 };
  const GLYPHS = 'ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜﾝ0123456789ABCDEF<>/{}=+*';
  const SPEED = { idle: 0.35, listening: 0.6, processing: 1.7, speaking: 0.95, error: 0.3, off: 0.3 };
  let canvas, ctx;

  const RAIN_SCALE = 0.5;
  function resize() {
    // The rain is drawn at half resolution and scaled up: a quarter of the pixels, and it is a soft background anyway.
    canvas.width = Math.round(innerWidth * RAIN_SCALE); canvas.height = Math.round(innerHeight * RAIN_SCALE);
    const size = 16 * RAIN_SCALE, cols = Math.ceil(canvas.width / size);
    s.columns = Array.from({ length: cols }, (_, i) => s.columns[i] ?? Math.random() * -60);
  }
  function drawRain(dt) {
    const size = 16 * RAIN_SCALE;
    const error = s.state === 'error';
    ctx.fillStyle = error ? 'rgba(14, 2, 4, 0.16)' : 'rgba(1, 8, 6, 0.14)';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.font = `${size * 0.92}px "Cascadia Mono", Consolas, monospace`;
    const speed = SPEED[s.state] * dt * 0.06;
    for (let i = 0; i < s.columns.length; i++) {
      const y = s.columns[i];
      const char = GLYPHS[(Math.random() * GLYPHS.length) | 0];
      ctx.fillStyle = error ? '#ff6b6b' : Math.random() > 0.97 ? '#e9fff4' : (i % 7 === 0 ? '#3fe0bf' : '#33e07a');
      ctx.globalAlpha = 0.55 + Math.random() * 0.45;
      ctx.fillText(char, i * size, y * size);
      s.columns[i] = y > canvas.height / size && Math.random() > 0.975 ? Math.random() * -20 : y + speed * (0.6 + (i * 7919 % 10) / 12);
    }
    ctx.globalAlpha = 1;
  }
  // Set a style value only when it changes: every change redraws the whole glowing face.
  const faceVars = {};
  function setFaceVar(face, name, value) { if (faceVars[name] !== value) { faceVars[name] = value; face.style.setProperty(name, value); } }
  // A few dots twinkle at a time, about six times a second (one CSS animation per dot redrew the face every frame).
  let twinkleAt = 0, dots = null;
  function twinkle(now) {
    if (now < twinkleAt) return;
    twinkleAt = now + 160;
    dots = dots?.length ? dots : [...document.querySelectorAll('#voiceFace .mesh-dots circle.tw')];
    for (let i = 0; i < 6 && dots.length; i++) dots[Math.floor(Math.random() * dots.length)].style.opacity = (0.15 + Math.random() * 0.85).toFixed(2);
  }
  function animateFace(now, dt) {
    const face = $('#voiceFace');
    s.mouth = Math.max(0, s.mouth - dt * 0.004);
    if (now > s.nextBlink) { s.blink = 1; s.nextBlink = now + 2500 + Math.random() * 3500; }
    s.blink = Math.max(0, s.blink - dt * 0.012);
    const eyeScale = s.state === 'error' ? 0.35 : 1 - Math.min(1, s.blink * 1.6) * 0.92;
    setFaceVar(face, '--eye', eyeScale.toFixed(2));
    // The mouth only moves while speaking; at rest it stays still (a drifting rest position redrew the face every frame).
    setFaceVar(face, '--mouth', (s.state === 'speaking' ? s.mouth : s.state === 'error' ? 0.05 : 0.02).toFixed(2));
    setFaceVar(face, '--level', (Math.round(Math.min(1, s.level * 14) * 20) / 20).toFixed(2));
    s.look = s.state === 'processing' ? Math.sin(now / 380) * 7 : s.look * 0.9;
    setFaceVar(face, '--look', `${Math.abs(s.look) < 0.05 ? 0 : s.look.toFixed(1)}px`);
    if (!document.body.classList.contains('calm')) twinkle(now);
    face.dataset.state = s.state;
  }
  const RAIN_FRAME_MS = 66;
  function frame(now) {
    if (!s.running) return;
    s.raf = requestAnimationFrame(frame);
    if (!s.last) { s.last = now; return; }
    const elapsed = now - s.last;
    // 15 fps; 10 fps while the window is not in front; no rain at all with Reduce motion.
    // The rain moves by elapsed time, so 15 fps looks the same as 30 and halves the drawing.
    if (elapsed < (document.body.classList.contains('app-inactive') ? 100 : RAIN_FRAME_MS)) return;
    if (document.body.classList.contains('lean') && elapsed < 200) return;     // lean: the face updates five times a second
    if (document.body.classList.contains('calm')) { s.last = now; try { animateFace(now, Math.min(64, elapsed)); } catch (error) { disable(error); } return; }
    const dt = Math.min(64, elapsed);
    s.last = now;
    try { drawRain(dt); animateFace(now, dt); }
    catch (error) { disable(error); }
  }
  function disable(error) {
    s.broken = true; s.running = false; cancelAnimationFrame(s.raf);
    $('#voiceOverlay').classList.add('scene-off');
    console.warn('Voice visuals switched off:', error);
  }
  // Constellation mesh: points scattered inside the head and shoulders (plus along their edges), each joined to
  // its nearest neighbours. Seeded, so the face looks the same every time.
  function buildMesh() {
    const group = $('#faceMesh');
    if (!group || group.dataset.built) return;
    let seed = 7;
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const points = [];
    for (const [id, inside, edge] of [['bustHead', 90, 34], ['bustBody', 70, 30]]) {
      const shape = $('#' + id), box = shape.getBBox(), length = shape.getTotalLength();
      for (let i = 0; i < edge; i++) { const p = shape.getPointAtLength(length * (i + rand() * 0.5) / edge); if (id === 'bustHead' || p.y > 312) points.push([p.x, p.y]); }
      for (let n = 0, tries = 0; n < inside && tries < 4000; tries++) {
        const x = box.x + rand() * box.width, y = box.y + rand() * box.height;
        if (shape.isPointInFill(new DOMPoint(x, y))) { points.push([x, y]); n++; }
      }
    }
    const lines = [];
    points.forEach(([x, y], i) => {
      points.map(([px, py], j) => [j, Math.hypot(px - x, py - y)]).filter(([j, d]) => j > i && d < 46).sort((p, q) => p[1] - q[1]).slice(0, 3)
        .forEach(([j]) => lines.push(`M${x.toFixed(1)} ${y.toFixed(1)}L${points[j][0].toFixed(1)} ${points[j][1].toFixed(1)}`));
    });
    group.querySelector('.mesh-lines').setAttribute('d', lines.join(''));
    group.querySelector('.mesh-dots').innerHTML = points.map(([x, y]) => {
      const r = 0.8 + rand() * 1.6, twinkle = rand() > 0.6;
      return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r.toFixed(2)}"${twinkle ? ` class="tw" style="--tw:${(2 + rand() * 3).toFixed(1)}s;--td:-${(rand() * 4).toFixed(1)}s"` : ''}/>`;
    }).join('');
    group.dataset.built = '1';
  }
  function start() {
    if (s.broken) return;
    try {
      try { buildMesh(); } catch (error) { console.warn('Face mesh skipped:', error); }
      canvas = $('#voiceRain'); ctx = canvas.getContext('2d');
      resize(); addEventListener('resize', resize);
      ctx.fillStyle = '#010806'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      s.running = true; s.last = 0; s.raf = requestAnimationFrame(frame);
    } catch (error) { disable(error); }
  }
  function stop() { s.running = false; cancelAnimationFrame(s.raf); removeEventListener('resize', resize); }
  VoiceEngine.on((type, data) => {
    if (type === 'state') s.state = data.state === 'off' ? 'idle' : data.state;
    if (type === 'word') s.mouth = Math.min(1, 0.45 + Math.min(data.length, 10) * 0.06);
    if (type === 'mouth') s.mouth = Math.max(s.mouth * 0.6, Math.min(1, data * 7));
    if (type === 'level') s.level = data;
  });
  return { start, stop };
})();

// ---------------------------------------------------------------------------
// Voice UI wiring
const STATE_TEXT = { idle: 'Ready', listening: 'Listening', processing: 'Thinking', speaking: 'Speaking', error: 'Something went wrong', off: '' };
function showVoiceCaption(kind, text) {
  const el = kind === 'user' ? $('#voiceYou') : $('#voiceAi');
  if (kind === 'ai-append') { $('#voiceAi').textContent += text; return; }
  el.textContent = text;
}
async function openVoiceMode() {
  if (!desktop) return;
  $('#voiceOverlay').classList.remove('hidden');
  document.body.classList.add('voice-on');
  state.voiceActive = true;
  $('#voiceYou').textContent = ''; $('#voiceAi').textContent = '';
  VoiceScene.start();
  await VoiceEngine.enter();
}
function closeVoiceMode() {
  VoiceEngine.exit(); VoiceScene.stop();
  state.voiceActive = false;
  document.body.classList.remove('voice-on');
  $('#voiceOverlay').classList.add('hidden');
  $('#voiceSettings').classList.add('hidden');
}
// 3.13: no choices. One button sets up both models (Whisper small, and the Kokoro voice for this PC: the graphics
// card build when WebGPU works, otherwise the CPU build); then only Check interrupting is left.
async function renderVoiceSettings() {
  const status = await VoiceEngine.loadStatus();
  const t = status.tts, stt = status.models[0], best = status.best;
  const gpu = !!(navigator.gpu && await navigator.gpu.requestAdapter().catch(() => null));
  const ttsOk = t.installed && (gpu ? t.variants.gpu || t.variants.cpu : t.variants.cpu);
  const flag = voiceBestFlag(), bestOn = !!best?.installed && !flag.startsWith('bad');
  const ready = (stt?.installed || bestOn) && ttsOk;
  const mb = (stt?.installed || bestOn ? 0 : 250) + (ttsOk ? 0 : gpu ? 335 : 100);
  const hears = bestOn ? 'Whisper large v3 turbo hears you (on the graphics card)' : 'Whisper small hears you';
  // 4.1 beta 6: the sharper model is offered once voice works and this PC has a graphics card WebGPU can use.
  const bestHtml = !ready || !best ? '' : bestOn
    ? ''
    : best.installed
      ? `<div class="vs-download"><strong>Sharper listening did not pass its check here</strong><small>Whisper large v3 turbo is downloaded, but on this graphics card it wrote back ${esc(flag.slice(4) || 'the wrong words')}. Whisper small is used instead.</small><button type="button" id="vsBestCheck">Check again</button></div>`
      : gpu
        ? `<div class="vs-download"><strong>Sharper listening</strong><small>Whisper large v3 turbo gets names, numbers and accents right far more often than Whisper small, and runs on your graphics card. One-time download of about 1.6 GB from Hugging Face; it is checked on this PC before it is used.</small><button type="button" id="vsBestBtn">Download</button></div>`
        : '';
  $('#vsSetup').innerHTML = (ready
    ? `<p class="vs-ready"><strong>Voice is set up.</strong> <small>${hears}, the Kokoro “Heart” voice answers${gpu ? ' (on the graphics card)' : ''}. Both run on this computer.</small> <button type="button" id="vsPreview" class="link-btn">Hear it</button></p>`
    : `<div class="vs-download"><strong>Set up voice</strong><small>One-time download of about ${mb} MB from Hugging Face: the Whisper small speech model and the Kokoro voice. After that nothing leaves this PC.</small><button type="button" id="vsSetupBtn">Set up voice</button></div>`) + bestHtml;
  $('#vsSetupBtn')?.addEventListener('click', () => setUpVoice(gpu ? 'gpu' : 'cpu'));
  $('#vsBestBtn')?.addEventListener('click', () => setUpBestListening());
  $('#vsBestCheck')?.addEventListener('click', async () => { toast('Checking…'); await voiceBestCheck(); await renderVoiceSettings(); });
  $('#vsPreview')?.addEventListener('click', () => VoiceEngine.preview());
  $('#vsCheck').classList.toggle('hidden', !ready);
}
// 4.1 beta 6: the check that decides whether the graphics-card model is used on this PC. The Kokoro voice says a
// sentence and Whisper large v3 turbo must write it back; a graphics card that gets the sums wrong writes nonsense.
// The answer is kept ("ok", or "bad:" and what it heard) so it is not asked again at every start.
function voiceBestFlag() { try { return localStorage.getItem('ollama-voice-best') || ''; } catch { return ''; } }
function voiceOneShot(url, msg, ms = 240000) {
  return new Promise((resolve, reject) => {
    const w = new Worker(url, { type: 'module' });
    const timer = setTimeout(() => { w.terminate(); reject(new Error('took too long')); }, ms);
    w.onerror = (e) => { clearTimeout(timer); w.terminate(); reject(new Error(e.message || 'the worker did not start')); };
    w.onmessage = ({ data }) => { if (data.id !== 1) return; clearTimeout(timer); w.terminate(); data.ok ? resolve(data) : reject(new Error(data.error)); };
    w.postMessage({ id: 1, ...msg });
  });
}
async function voiceBestCheck() {
  let flag = '';
  try {
    const status = await VoiceEngine.loadStatus();
    if (!status.best?.installed || !status.tts.installed) return '';
    const gpu = status.tts.variants.gpu && !!(await navigator.gpu?.requestAdapter?.().catch(() => null));
    const spoken = await voiceOneShot('voice/tts-worker.js', { type: 'speak', model: status.tts.id, modelRoot: status.modelRoot, device: gpu ? 'webgpu' : 'wasm', voice: 'af_heart', text: 'Good morning. Your photos are ready.' });
    const ratio = spoken.sampleRate / 16000, n = Math.floor(spoken.audio.length / ratio), audio = new Float32Array(n);
    for (let i = 0; i < n; i++) audio[i] = spoken.audio[Math.floor(i * ratio)];
    const heard = await voiceOneShot('voice/stt-worker.js', { type: 'transcribe', model: status.best.id, gpu: true, modelRoot: status.modelRoot, language: 'english', audio });
    flag = /morning/i.test(heard.text) && /photos/i.test(heard.text) ? 'ok' : `bad:“${String(heard.text).slice(0, 80)}”`;
  } catch (e) { flag = `bad:an error (${String(e.message || e).slice(0, 120)})`; }
  try { localStorage.setItem('ollama-voice-best', flag); } catch {}
  if (flag !== 'ok') desktop.admin?.log?.('voice', `Whisper large v3 turbo check: ${flag}`);
  return flag;
}
async function setUpBestListening() {
  const bar = $('#vsProgress'); bar.classList.remove('hidden');
  const off = desktop.voice.onProgress(p => { bar.querySelector('span').style.width = p.fileTotal ? `${Math.round(100 * p.fileDone / p.fileTotal)}%` : '30%'; bar.querySelector('small').textContent = p.finished ? 'Done' : `${p.file} · ${(p.done / 1048576).toFixed(0)} MB`; });
  try {
    const status = await VoiceEngine.loadStatus();
    await desktop.voice.download(status.best.id);
    bar.querySelector('small').textContent = 'Checking it on this PC…';
    const flag = await voiceBestCheck();
    toast(flag === 'ok' ? 'Sharper listening is on: Whisper large v3 turbo, on your graphics card.' : 'Downloaded, but it did not pass the check on this graphics card. Whisper small is used instead.');
  } catch (e) { toast(cleanError(e)); }
  off(); bar.classList.add('hidden');
  await renderVoiceSettings();
}
async function setUpVoice(variant) {
  const bar = $('#vsProgress'); bar.classList.remove('hidden');
  const off = desktop.voice.onProgress(p => { bar.querySelector('span').style.width = p.fileTotal ? `${Math.round(100 * p.fileDone / p.fileTotal)}%` : '30%'; bar.querySelector('small').textContent = p.finished ? 'Done' : `${p.file} · ${(p.done / 1048576).toFixed(0)} MB`; });
  try {
    const status = await VoiceEngine.loadStatus();
    if (!status.models[0].installed) await desktop.voice.download(status.models[0].id);
    await desktop.voice.download(status.tts.id, variant);
    toast('Voice is ready. Everything you say and hear is made on this computer.');
  } catch (e) { toast(cleanError(e)); }
  off(); bar.classList.add('hidden');
  await renderVoiceSettings();
  if (VoiceEngine.active && VoiceEngine.state === 'error') VoiceEngine.retry();
}

let lastLevel = '';
if (desktop) {
  window.voiceHooks = { done: (answer, ok, reason) => VoiceEngine.turnDone(answer, ok, reason) };
  VoiceEngine.on((type, data) => {
    if (type === 'stt-fallback') toast('The graphics-card listening model stopped working, so Whisper small is used for now.');
    if (type === 'state') {
      const overlay = $('#voiceOverlay');
      overlay.dataset.state = data.state;
      $('#voiceStatus').textContent = STATE_TEXT[data.state] || '';
      $('#voiceDetail').textContent = data.detail || (data.state === 'listening' ? 'Go ahead, I’m listening' : data.state === 'speaking' ? 'Press Space or tap to interrupt' : '');
      $('#voiceMic').classList.toggle('live', data.state === 'listening');
      $('#voiceErrorActions').classList.toggle('hidden', data.state !== 'error');
    }
    if (type === 'error') {
      $('#voiceFixModel').classList.toggle('hidden', data.code !== 'no-model');
      if (data.code === 'no-model') { $('#voiceStatus').textContent = 'Not set up yet'; $('#voiceSettings').classList.remove('hidden'); renderVoiceSettings(); }
      $('#voiceFixMic').classList.toggle('hidden', data.code !== 'mic-blocked');
    }
    if (type === 'heard') { showVoiceCaption('user', data); showVoiceCaption('ai', ''); }
    if (type === 'answer-delta') showVoiceCaption('ai-append', data);
    if (type === 'answer-reset') showVoiceCaption('ai', '');
    // The level meter changes in steps of 5%, so a quiet room does not redraw it 16 times a second.
    if (type === 'level') { const level = (Math.round(Math.min(1, data * 14) * 20) / 20).toFixed(2); if (level !== lastLevel) { lastLevel = level; $('#voiceLevel').style.setProperty('--level', level); } }
    if (type === 'notice') toast(data);
    if (type === 'barge') $('#voiceDetail').textContent = data ? 'Paused: listening to you…' : 'Press Space or tap to interrupt';
    if (type === 'dictation') { $('#micBtn').classList.toggle('recording', data); $('#micBtn').title = data ? 'Listening… click to finish' : 'Dictate (speech to text, on this computer)'; }
    if (type === 'dictation-busy') $('#micBtn').classList.add('busy');
  });
  $('#voiceBtn').onclick = openVoiceMode;
  $('#voiceExit').onclick = closeVoiceMode;
  $('#voiceMic').onclick = () => VoiceEngine.toggleListening();
  $('#voiceInterrupt').onclick = () => VoiceEngine.interrupt(true);
  $('#voiceFaceWrap').onclick = () => { if (['speaking', 'processing'].includes(VoiceEngine.state)) VoiceEngine.interrupt(true); };
  $('#voiceSettingsBtn').onclick = () => { $('#voiceSettings').classList.toggle('hidden'); if (!$('#voiceSettings').classList.contains('hidden')) renderVoiceSettings(); };
  $('#vsClose').onclick = () => $('#voiceSettings').classList.add('hidden');
  $('#voiceFixModel').onclick = () => { $('#voiceSettings').classList.remove('hidden'); renderVoiceSettings(); };
  $('#voiceFixMic').onclick = () => desktop.voice.openMicSettings?.();
  $('#voiceRetry').onclick = () => VoiceEngine.retry();
  // Check interrupting: step 1 you stay quiet (does my own voice set it off?), step 2 you talk over me (am I heard?).
  $('#vsCheckStart').onclick = async () => {
    const box = $('#vsCheckResult'), button = $('#vsCheckStart');
    button.disabled = true; box.className = 'vs-note vs-check-result';
    try {
      box.textContent = 'Step 1 of 2: please stay quiet while I talk…';
      const quiet = await VoiceEngine.checkInterrupt('quiet');
      if (quiet.triggers) {
        box.classList.add('bad');
        box.textContent = `My own voice set it off ${quiet.triggers} time${quiet.triggers === 1 ? '' : 's'}${quiet.heard.length ? ` (I heard “${quiet.heard.join(' ')}”)` : ''}. Interrupting by speaking stays off (Space or a tap still interrupts). To use it, lower the speaker volume, move the microphone away from the speakers, or use a headset, then check again. Background noise, such as a TV, can also set it off.`;
        return;
      }
      box.textContent = 'Step 2 of 2: now talk over me, as if you wanted to interrupt…';
      await new Promise(r => setTimeout(r, 700));
      const talk = await VoiceEngine.checkInterrupt('talk');
      if (!talk.triggers) { box.classList.add('bad'); box.textContent = 'My own voice did not set it off, but I did not hear you over it either. Speak a little louder or closer to the microphone, then check again.'; return; }
      VoiceEngine.savePrefs({ bargeIn: true });
      box.classList.add('good');
      box.textContent = `Works on this computer: my own voice did not set it off, and I heard you${talk.heard.length ? ` (“${talk.heard.join(' ')}”)` : ''}. Interrupting by speaking is now on.`;
    } catch (e) { box.classList.add('bad'); box.textContent = e.message; }
    finally { button.disabled = false; }
  };
  $('#micBtn').onclick = async () => {
    try {
      const text = await VoiceEngine.dictate();
      $('#micBtn').classList.remove('busy');
      if (text) { const p = $('#prompt'); p.value = (p.value ? p.value.trimEnd() + ' ' : '') + text; resizePrompt(); p.focus(); }
    } catch (e) { $('#micBtn').classList.remove('busy', 'recording'); toast(e.message); if (e.code === 'no-model') openVoiceMode().then(() => { $('#voiceSettings').classList.remove('hidden'); renderVoiceSettings(); }); }
  };
  document.addEventListener('keydown', e => {
    if (!state.voiceActive) return;
    // An approval is on screen: Esc declines it; Enter and clicks go to its buttons; Space still lets you answer by voice.
    if (!$('#screenActionModal').classList.contains('hidden')) {
      if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); resolveScreenApproval(false); }
      else if (e.code === 'Space') { e.preventDefault(); e.stopImmediatePropagation(); VoiceEngine.toggleListening(); }
      return;
    }
    if (e.target.closest?.('#voiceSettings') && e.key !== 'Escape') return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); if (!$('#voiceSettings').classList.contains('hidden')) $('#voiceSettings').classList.add('hidden'); else if (['speaking', 'processing'].includes(VoiceEngine.state)) VoiceEngine.interrupt(true); else closeVoiceMode(); }
    if (e.code === 'Space') { e.preventDefault(); VoiceEngine.toggleListening(); }
  }, true);
} else { $('#voiceBtn')?.classList.add('hidden'); $('#micBtn')?.classList.add('hidden'); }
