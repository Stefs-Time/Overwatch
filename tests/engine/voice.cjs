// 4.1 beta 6: the voice models list (electron/voice.cjs). Whisper small stays the first listening model; Whisper
// large v3 turbo is offered beside it as "best", counts as downloaded only when every file it needs on the graphics
// card is there, and can be removed on its own. Nothing is downloaded: the files are empty stand-ins in a temp folder.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const voice = require('../../electron/voice.cjs');

let failures = 0;
const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + extra : ''}`); if (!ok) failures++; };

(async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'testdata-voice-'));
  voice.init({ dataDir, prefs: {}, savePrefs: async () => {}, privacy: { check: async () => { throw new Error('a test must not download'); }, record() {} } });
  const put = (id, files) => { for (const f of files) { const p = path.join(dataDir, 'voice-models', ...id.split('/'), ...f.split('/')); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, 'x'); } };
  const best = voice.CATALOG.find(m => m.best);

  let s = await voice.status();
  check('Whisper small is still the first listening model', s.models.length === 1 && s.models[0].id === voice.STT_ID && s.prefs.sttModel === voice.STT_ID);
  check('Whisper large v3 turbo is offered beside it, not downloaded', s.best && s.best.id === voice.STT_BEST_ID && s.best.id === 'onnx-community/whisper-large-v3-turbo' && !s.best.installed && s.best.bytes === 0, JSON.stringify(s.best));
  check('it needs the graphics-card pair: half-precision encoder and 4-bit decoder', best.files.includes('onnx/encoder_model_fp16.onnx') && best.files.includes('onnx/decoder_model_merged_q4.onnx') && !best.files.some(f => /quantized/.test(f)), best.files.join());

  put(voice.STT_BEST_ID, best.files.filter(f => !/decoder/.test(f)));
  s = await voice.status();
  check('with a file missing it does not count as downloaded', !s.best.installed);
  check('…and the file check names what is missing', voice.verify().missing.some(m => /whisper-large-v3-turbo\/onnx\/decoder_model_merged_q4\.onnx/.test(m)), voice.verify().missing.join());
  put(voice.STT_BEST_ID, best.files);
  s = await voice.status();
  check('with every file there it counts as downloaded, with its size', s.best.installed && s.best.bytes === best.files.length, JSON.stringify(s.best));
  check('Whisper small is not touched by that', !s.models[0].installed);
  check('a model that is already there is not fetched again', (await voice.download(voice.STT_BEST_ID, () => {})).best.installed);

  s = await voice.remove(voice.STT_BEST_ID);
  check('Remove takes only that model away', !s.best.installed && !fs.existsSync(path.join(dataDir, 'voice-models', 'onnx-community', 'whisper-large-v3-turbo')));
  let refused = '';
  try { await voice.download('someone/else', () => {}); } catch (e) { refused = e.message; }
  check('a model that is not in the list is refused', /Unknown speech model/.test(refused), refused);

  fs.rmSync(dataDir, { recursive: true, force: true });
  console.log(failures ? `${failures} FAILED` : 'ALL PASS');
  process.exit(failures ? 1 : 0);
})();
