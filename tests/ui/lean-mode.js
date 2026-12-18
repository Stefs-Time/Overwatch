// "Leave the most for AI models": the switch saves, the look turns lean (no blur, no rain, no glow, no motion), and
// the app reports whether it is using the graphics card. Run against mock Ollama on a test profile (port 9335).
(async () => {
  const wait = ms => new Promise(r => setTimeout(r, ms));
  if (!(await ollamaDesktop.appInfo()).dataFolder.includes('testdata-mock')) return 'WRONG PROFILE';
  const results = [];
  const check = (label, ok, extra = '') => results.push(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + extra : ''}`);
  try {
    window.confirm = () => false;   // do not restart during the test
    await openSettings(); await wait(300);
    check('the switch is there and off by default', !!document.querySelector('#setLeanMode') && !document.querySelector('#setLeanMode').checked);
    document.querySelector('#setLeanMode').checked = true; document.querySelector('#settingsForm').requestSubmit(); await wait(800);
    const s = await ollamaDesktop.getSettings();
    check('it saves', s.leanMode === true);
    check('the look turns lean and calm', document.body.classList.contains('lean') && document.body.classList.contains('calm'));
    const composer = getComputedStyle(document.querySelector('.composer'));
    check('no blurred glass behind the message box', composer.backdropFilter === 'none' || composer.backdropFilter === '', composer.backdropFilter);
    VoiceEngine.savePrefs({ volume: 0 }); await openVoiceMode(); await wait(1500);
    check('voice mode: no code rain', getComputedStyle(document.querySelector('#voiceRain')).display === 'none');
    check('voice mode: no glow on the face', getComputedStyle(document.querySelector('.voice-face')).filter === 'none');
    check('voice mode: nothing animating', document.getAnimations().filter(a => a.playState === 'running').length === 0, document.getAnimations().map(a => a.animationName).join(','));
    closeVoiceMode();
    const info = await ollamaDesktop.appInfo();
    check('the app says whether it uses the graphics card (restart needed to change)', typeof info.graphicsCard === 'boolean', String(info.graphicsCard));
    await openSettings(); await wait(300);
    document.querySelector('#setLeanMode').checked = false; document.querySelector('#settingsForm').requestSubmit(); await wait(800);
    check('switching it off restores the normal look', !document.body.classList.contains('lean') && !document.body.classList.contains('calm'));
  } catch (e) { results.push('FAIL crashed — ' + e.message); }
  return JSON.stringify(results, null, 1);
})()
