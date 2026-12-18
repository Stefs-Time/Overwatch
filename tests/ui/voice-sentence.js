// Voice: a question said with a pause in the middle becomes one question, and a complete question is not delayed.
// Silent: start the app with a fake microphone that plays a WAV file (see tests/README.md → Voice with a fake
// microphone). The voice volume is set to 0, so nothing is heard in the room.
// window.__expect: the words the final question must contain, e.g. ['give me a', 'recipe'].
(async () => {
  try {
    if (!/testdata/.test((await ollamaDesktop.appInfo()).dataFolder)) return 'WRONG PROFILE';
    await VoiceEngine.loadStatus();
    VoiceEngine.savePrefs({ volume: 0, handsFree: false, bargeIn: false });
    await new Promise(r => setTimeout(r, 500));
    await loadModels(); newChat();
    const events = [], t0 = Date.now();
    const off = VoiceEngine.on((t, d) => { if (t === 'heard') events.push(['heard', d, Date.now() - t0]); if (t === 'state') events.push([d.state, d.detail || '', Date.now() - t0]); });
    await openVoiceMode();
    for (let i = 0; i < 450 && !(activeChat()?.messages.some(m => m.role === 'assistant') && !state.busy); i++) await new Promise(r => setTimeout(r, 200));
    off();
    const users = activeChat()?.messages.filter(m => m.role === 'user').map(m => m.content) || [];
    closeVoiceMode();
    const expect = window.__expect || [];
    const ok = users.length === 1 && expect.every(w => users[0].toLowerCase().includes(w.toLowerCase()));
    return JSON.stringify({ result: ok ? 'PASS one question, with every expected part' : 'FAIL', users, events: events.slice(0, 12) });
  } catch (e) { return 'ERR ' + e.message; }
})()
