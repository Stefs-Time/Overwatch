// Voice latency (silent, fake microphone): times from opening voice mode to hearing the question, to the words being
// known, to the first words of the answer, and to the first sound of the voice. Volume 0, so nothing is heard.
(async () => {
  try {
    if (!/testdata/.test((await ollamaDesktop.appInfo()).dataFolder)) return 'WRONG PROFILE';
    await VoiceEngine.loadStatus();
    VoiceEngine.savePrefs({ volume: 0, handsFree: false, bargeIn: false });
    await new Promise(r => setTimeout(r, 500));
    await loadModels(); newChat();
    const t0 = performance.now(), at = {};
    const mark = (k) => { if (!(k in at)) at[k] = Math.round(performance.now() - t0); };
    const offChunk = desktop.onChunk(() => mark('firstAnswerWords'));
    const off = VoiceEngine.on((t, d) => {
      if (t === 'hearing' && d) mark('startedHearing');
      if (t === 'hearing' && !d) mark('endOfSpeechDetected');
      if (t === 'heard') mark('wordsKnown');
      if (t === 'speak-start') mark('firstSound');
    });
    await openVoiceMode();
    mark('voiceModeOpen');
    for (let i = 0; i < 600 && !('firstSound' in at); i++) await new Promise(r => setTimeout(r, 100));
    for (let i = 0; i < 300 && state.busy; i++) await new Promise(r => setTimeout(r, 200));
    off(); offChunk();
    const question = activeChat()?.messages.find(m => m.role === 'user')?.content;
    closeVoiceMode();
    const gaps = { transcribe: at.wordsKnown - at.endOfSpeechDetected, answerStarts: at.firstAnswerWords - at.wordsKnown, voiceStarts: at.firstSound - at.firstAnswerWords, endOfSpeechToFirstSound: at.firstSound - at.endOfSpeechDetected };
    return JSON.stringify({ version: (await ollamaDesktop.appInfo()).version, question, at, gaps });
  } catch (e) { return 'ERR ' + e.message; }
})()
