// Voice: interrupting through speakers, live (real speakers, microphone and local model). Run from tests/ui/voice-bargein.mjs.
// window.__bargeScenario: 'quiet' (nobody interrupts: the answer must finish without a false interruption) or
// 'interrupt' (another voice talks over the answer: it must stop and answer that instead).
(async () => {
  try {
    if (!/testdata/.test((await ollamaDesktop.appInfo()).dataFolder)) return 'WRONG PROFILE';
    const scenario = window.__bargeScenario || 'quiet';
    if (!state.voiceActive) await openVoiceMode();
    for (let i = 0; i < 60 && !['listening', 'idle', 'error'].includes(VoiceEngine.state); i++) await new Promise(r => setTimeout(r, 250));
    if (VoiceEngine.state === 'listening') VoiceEngine.toggleListening();
    newChat();
    VoiceEngine.savePrefs({ bargeIn: true, handsFree: false });
    const ev = { pauses: 0, resumed: 0, heard: [], spoke: 0 };
    const off = VoiceEngine.on((t, d) => { if (t === 'barge') d ? ev.pauses++ : ev.resumed++; if (t === 'heard') ev.heard.push(d); if (t === 'speak-start') ev.spoke++; });
    const t0 = Date.now();
    VoiceEngine.ask(scenario === 'quiet' ? 'Tell me a short story about a lighthouse keeper, in about eight sentences.' : 'Describe the history of the bicycle in about ten sentences.');
    window.__bargeStarted = false;
    for (let i = 0; i < 300 && VoiceEngine.state !== 'speaking'; i++) await new Promise(r => setTimeout(r, 200));
    window.__bargeStarted = Date.now();                    // the runner starts the other voice from here
    await new Promise(r => setTimeout(r, 2500));
    for (let i = 0; i < 900 && !(['idle', 'listening'].includes(VoiceEngine.state) && !state.busy); i++) await new Promise(r => setTimeout(r, 200));
    off();
    const msgs = activeChat().messages;
    return JSON.stringify({ scenario, secs: Math.round((Date.now() - t0) / 1000), pauses: ev.pauses, resumedAfterEcho: ev.resumed, heard: ev.heard, sentencesSpoken: ev.spoke, users: msgs.filter(m => m.role === 'user').map(m => m.content), lastAnswer: (msgs.at(-1)?.content || '').replace(/\s+/g, ' ').slice(0, 140) });
  } catch (e) { return 'ERR ' + e.message; }
})()
