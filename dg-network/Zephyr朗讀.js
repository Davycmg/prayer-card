// ========== AllCard.html（?view=all）朗讀用：Gemini TTS「Zephyr」語音 ==========
// 瀏覽器內建的 speechSynthesis 沒有 Zephyr，這是 Gemini API 的預設語音之一，
// 所以由後端呼叫 Gemini TTS 產生語音（24kHz、16-bit、單聲道 PCM，base64），前端包成 WAV 播放。
//
// 設定：指令碼屬性 GEMINI_API_KEY（到 aistudio.google.com 建 API key，不進 repo）。
// 第一次要在編輯器手動執行 checkZephyrTts() 授權「連線到外部服務」並確認 key 可用，再發布新版本。
// 可選：指令碼屬性 GEMINI_TTS_MODEL 覆寫模型名稱（預設 gemini-2.5-flash-preview-tts）。
//
// 部署網址是公開的（ANYONE_ANONYMOUS），所以限制每段長度與每天次數，避免被濫用燒 API 額度。
//
// 2026-11-18：Gemini TTS 在目前的付費等級（Tier 1）每天只能 100 次（generate_requests_per_model_per_day），
// 不夠用，所以優先改用 Google Cloud Text-to-Speech 的 Chirp 3 HD「Zephyr」（cmn-CN-Chirp3-HD-Zephyr，
// 每月前 100 萬字免費，之後每 100 萬字 30 美元）。指令碼屬性 CLOUD_TTS_API_KEY 有設才用 Cloud，
// Cloud 失敗或沒設就退回 Gemini。設好 key 後在編輯器執行一次 checkCloudTts() 確認。

const ZEPHYR_VOICE_NAME = 'Gacrux'; // 沒指定 voice 時的預設聲音（2026-11-18 使用者選 Gacrux；變數名稱沿用舊名）
// 可以指定的 Gemini TTS 預設語音（試聽／之後換聲音用；不在清單裡的一律用 Zephyr）
const GEMINI_TTS_VOICES = [
  'Zephyr', 'Puck', 'Charon', 'Kore', 'Fenrir', 'Leda', 'Orus', 'Aoede', 'Callirrhoe', 'Autonoe',
  'Enceladus', 'Iapetus', 'Umbriel', 'Algieba', 'Despina', 'Erinome', 'Algenib', 'Rasalgethi', 'Laomedeia', 'Achernar',
  'Alnilam', 'Schedar', 'Gacrux', 'Pulcherrima', 'Achird', 'Zubenelgenubi', 'Vindemiatrix', 'Sadachbia', 'Sadaltager', 'Sulafat'
];
// 可以指定的模型（白名單，避免公開網址被拿去打別的模型）
const GEMINI_TTS_MODELS = ['gemini-2.5-flash-preview-tts', 'gemini-2.5-pro-preview-tts'];
const ZEPHYR_DEFAULT_MODEL = 'gemini-2.5-flash-preview-tts';
const ZEPHYR_MAX_CHARS = 2000;
const ZEPHYR_DAILY_LIMIT = 3000; // dg-network ?view=all 和 GitHub Pages 的 all.html 共用

// 用 POST（text/plain）送文字：備註可能很長，放在 GET 網址參數會超過長度限制
function doPost(e) {
  let result;
  try {
    const body = JSON.parse((e.postData && e.postData.contents) || '{}');
    if (body.action === 'tts') {
      result = zephyrTts_(body.text, body.voice, body.model, body.engine);
    } else if (body.action === 'addNetworkItem') {
      // share.html「🙏 代禱表單」路徑（2026-12-08）：LINE 長訊息放備註，用 POST 避免網址太長；
      // 跟 GET ?action=addNetworkItem 一樣公開
      result = addNetworkItem_(body.name, body.note, body.cycle);
    } else if (body.action === 'recordButtonClicks') {
      result = recordButtonClicks_(body); // all.html 按鍵點擊統計（按鍵統計.js）
    } else {
      result = { error: 'unknown action: ' + body.action };
    }
  } catch (err) {
    result = { error: err.message || String(err) };
  }
  return ContentService
    .createTextOutput(JSON.stringify(result))
    .setMimeType(ContentService.MimeType.JSON);
}

function zephyrTts_(text, voice, modelOverride, engine) {
  text = String(text || '').trim();
  if (!text) throw new Error('沒有文字可以朗讀');
  if (text.length > ZEPHYR_MAX_CHARS) text = text.slice(0, ZEPHYR_MAX_CHARS);

  const props = PropertiesService.getScriptProperties();
  zephyrCountUsage_();
  const voiceName = GEMINI_TTS_VOICES.indexOf(voice) !== -1 ? voice : ZEPHYR_VOICE_NAME;
  // Google Cloud 的台灣國語聲音（cmn-TW-Standard/Wavenet-A～C），試聽用
  const twVoice = /^cmn-TW-(Standard|Wavenet)-[A-C]$/.test(String(voice || '')) ? voice : '';

  // 優先用 Google Cloud Text-to-Speech（engine: 'gemini' 可以強制用 Gemini，比較聲音用）
  const cloudKey = props.getProperty('CLOUD_TTS_API_KEY');
  let cloudErr = null;
  if (cloudKey && engine !== 'gemini' && !modelOverride) {
    try {
      const r = cloudTts_(cloudKey, text, voiceName, twVoice);
      zephyrRecordChars_(twVoice ? 'cloudTw' : 'chirp', Math.min(text.length, 1500));
      return r;
    } catch (err) {
      cloudErr = err;
    }
  }

  const apiKey = props.getProperty('GEMINI_API_KEY');
  if (!apiKey) throw cloudErr || new Error('還沒設定 CLOUD_TTS_API_KEY 或 GEMINI_API_KEY（指令碼屬性）');
  if (cloudErr) console.log('Cloud TTS 失敗，改用 Gemini：' + cloudErr.message);
  try {
    const r = zephyrGeminiTts_(apiKey, props, text, voiceName, modelOverride);
    zephyrRecordChars_('gemini', text.length);
    return r;
  } catch (err) {
    // 兩邊都失敗：把 Cloud 的錯誤也帶上，不然只看得到 Gemini 的錯誤
    if (cloudErr) throw new Error(cloudErr.message + '；Gemini 也失敗：' + err.message);
    throw err;
  }
}

function zephyrGeminiTts_(apiKey, props, text, voiceName, modelOverride) {

  const model = GEMINI_TTS_MODELS.indexOf(modelOverride) !== -1
    ? modelOverride
    : (props.getProperty('GEMINI_TTS_MODEL') || ZEPHYR_DEFAULT_MODEL);
  // TTS 模型遇到很短的文字（例如「測試」「1」）會當成提問、想回文字而回 400
  // （Model tried to generate text…）。前面加明確的朗讀指示（指示本身不會被唸出來），
  // 而且這個錯誤是隨機的，遇到就再試，最多 3 次。
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return zephyrCallGemini_(apiKey, model, text, voiceName);
    } catch (err) {
      lastErr = err;
      if (!/should only be used for TTS|generate text/i.test(err.message)) throw err;
    }
  }
  throw lastErr;
}

function zephyrCallGemini_(apiKey, model, text, voiceName) {
  const prompt = 'Read the following Traditional Chinese text aloud, word for word, in a warm and calm voice. '
    + 'Do not add, answer, or translate anything:\n' + text;
  const res = UrlFetchApp.fetch(
    'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent',
    {
      method: 'post',
      contentType: 'application/json',
      headers: { 'x-goog-api-key': apiKey },
      muteHttpExceptions: true,
      payload: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voiceName } } }
        }
      })
    }
  );
  const code = res.getResponseCode();
  const data = JSON.parse(res.getContentText() || '{}');
  if (code !== 200) {
    throw new Error('Gemini TTS 錯誤 ' + code + '：' + ((data.error && data.error.message) || res.getContentText().slice(0, 200)));
  }
  const parts = (((data.candidates || [])[0] || {}).content || {}).parts || [];
  const audioPart = parts.find(p => p.inlineData && p.inlineData.data);
  if (!audioPart) throw new Error('Gemini TTS 沒有回傳語音');
  const mime = audioPart.inlineData.mimeType || '';
  const rateMatch = mime.match(/rate=(\d+)/);
  return { audio: audioPart.inlineData.data, sampleRate: rateMatch ? Number(rateMatch[1]) : 24000 };
}

// Google Cloud Text-to-Speech：Chirp 3 HD 的中文只有 cmn-CN。回傳 MP3（比 PCM 小，傳輸快）。
// 每次請求上限 5000 bytes（中文一字 3 bytes），所以截到 1500 字。
function cloudTts_(apiKey, text, voiceName, twVoice) {
  if (text.length > 1500) text = text.slice(0, 1500);
  const res = UrlFetchApp.fetch(
    'https://texttospeech.googleapis.com/v1/text:synthesize',
    {
      method: 'post',
      contentType: 'application/json',
      headers: { 'x-goog-api-key': apiKey },
      muteHttpExceptions: true,
      payload: JSON.stringify({
        input: { text: text },
        voice: twVoice
          ? { languageCode: 'cmn-TW', name: twVoice }
          : { languageCode: 'cmn-CN', name: 'cmn-CN-Chirp3-HD-' + voiceName },
        audioConfig: { audioEncoding: 'MP3' }
      })
    }
  );
  const code = res.getResponseCode();
  const data = JSON.parse(res.getContentText() || '{}');
  if (code !== 200 || !data.audioContent) {
    throw new Error('Cloud TTS 錯誤 ' + code + '：' + ((data.error && data.error.message) || res.getContentText().slice(0, 200)));
  }
  return { audio: data.audioContent, format: 'mp3', engine: 'cloud' };
}

// 在編輯器手動執行：確認 CLOUD_TTS_API_KEY 可以產生 Zephyr 語音
function checkCloudTts() {
  const key = PropertiesService.getScriptProperties().getProperty('CLOUD_TTS_API_KEY');
  if (!key) throw new Error('還沒設定指令碼屬性 CLOUD_TTS_API_KEY');
  const r = cloudTts_(key, '平安，這是 Google Cloud 的 ' + ZEPHYR_VOICE_NAME + ' 語音測試。', ZEPHYR_VOICE_NAME);
  Logger.log('OK，取得 MP3 語音 ' + r.audio.length + ' 字元（base64）');
}

function zephyrCountUsage_() {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const props = PropertiesService.getScriptProperties();
    const today = Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd');
    let usage = {};
    try { usage = JSON.parse(props.getProperty('ZEPHYR_TTS_USAGE') || '{}'); } catch (err) { usage = {}; }
    const count = usage.date === today ? usage.count : 0;
    if (count >= ZEPHYR_DAILY_LIMIT) throw new Error('今天 Zephyr 朗讀次數已達上限（' + ZEPHYR_DAILY_LIMIT + ' 次）');
    props.setProperty('ZEPHYR_TTS_USAGE', JSON.stringify({ date: today, count: count + 1 }));
  } finally {
    lock.releaseLock();
  }
}

// 在編輯器手動執行：授權 UrlFetchApp，並確認 GEMINI_API_KEY 可以產生 Zephyr 語音
function checkZephyrTts() {
  const r = zephyrTts_('平安，這是 Zephyr 語音測試。');
  Logger.log('OK，取得語音 ' + r.audio.length + ' 字元（base64），取樣率 ' + r.sampleRate);
}

// ========== 朗讀字數記錄（2026-12-08）==========
// 每次成功產生語音就把字數記進指令碼屬性 ZEPHYR_TTS_MONTHLY（台灣時間的月份），保留最近 24 個月：
// { "2026-12": { chirp: {c: 字數, r: 次數}, cloudTw: {...}, gemini: {...} } }
// chirp＝Google Cloud Chirp 3 HD（Gacrux／Zephyr），cloudTw＝cmn-TW 試聽聲音，gemini＝Gemini TTS（Cloud 失敗時的備援）。
// 查詢：?action=getTtsUsage。記錄失敗不影響朗讀。
const TTS_MONTHLY_PROP_ = 'ZEPHYR_TTS_MONTHLY';
// Chirp 3 HD 牌價（2026-11 設定時查的）：每月前 100 萬字免費，之後每 100 萬字 30 美元。只當估算，實際以 Google Cloud 帳單為準
const CHIRP_FREE_CHARS_ = 1000000;
const CHIRP_USD_PER_MILLION_ = 30;

function zephyrRecordChars_(kind, chars) {
  try {
    const lock = LockService.getScriptLock();
    if (!lock.tryLock(3000)) return;
    try {
      const props = PropertiesService.getScriptProperties();
      const month = Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM');
      let all = {};
      try { all = JSON.parse(props.getProperty(TTS_MONTHLY_PROP_) || '{}'); } catch (err) { all = {}; }
      const m = all[month] || (all[month] = {});
      const k = m[kind] || (m[kind] = { c: 0, r: 0 });
      k.c += chars;
      k.r += 1;
      const months = Object.keys(all).sort();
      while (months.length > 24) delete all[months.shift()];
      props.setProperty(TTS_MONTHLY_PROP_, JSON.stringify(all));
    } finally {
      lock.releaseLock();
    }
  } catch (err) {
    console.log('朗讀字數記錄失敗：' + err);
  }
}

function getTtsUsage_() {
  let all = {};
  try { all = JSON.parse(PropertiesService.getScriptProperties().getProperty(TTS_MONTHLY_PROP_) || '{}'); } catch (err) { all = {}; }
  const months = Object.keys(all).sort().reverse().map(month => {
    const m = all[month];
    const chirp = (m.chirp && m.chirp.c) || 0;
    const usd = Math.max(0, chirp - CHIRP_FREE_CHARS_) / 1000000 * CHIRP_USD_PER_MILLION_;
    return {
      month: month,
      chirpChars: chirp, chirpRequests: (m.chirp && m.chirp.r) || 0,
      geminiChars: (m.gemini && m.gemini.c) || 0, geminiRequests: (m.gemini && m.gemini.r) || 0,
      cloudTwChars: (m.cloudTw && m.cloudTw.c) || 0,
      chirpFreeLeft: Math.max(0, CHIRP_FREE_CHARS_ - chirp),
      chirpEstimatedUsd: Math.round(usd * 100) / 100,
      summary: month + '：Gacrux（Chirp 3 HD）' + chirp.toLocaleString() + ' 字／' + ((m.chirp && m.chirp.r) || 0) + ' 次，'
        + (chirp <= CHIRP_FREE_CHARS_ ? '免費額度還剩 ' + (CHIRP_FREE_CHARS_ - chirp).toLocaleString() + ' 字' : '超過免費額度，估計 US$' + usd.toFixed(2))
        + ((m.gemini && m.gemini.c) ? '；Gemini 備援 ' + m.gemini.c.toLocaleString() + ' 字' : '')
    };
  });
  return {
    since: '2026-12-08 起才開始記錄',
    note: '估算用 Chirp 3 HD 牌價（每月前 100 萬字免費，之後每 100 萬字 US$30）；實際以 Google Cloud 帳單為準',
    months: months
  };
}

// ?action=getTtsUsage 預設的網頁版（排版好的表格）
function renderTtsUsagePage_() {
  const u = getTtsUsage_();
  const esc = v => String(v).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const n = v => Number(v || 0).toLocaleString();
  const rows = u.months.map(m => {
    const over = m.chirpChars > CHIRP_FREE_CHARS_;
    const pct = Math.min(100, Math.round(m.chirpChars / CHIRP_FREE_CHARS_ * 100));
    return '<div class="card"><div class="month">' + esc(m.month) + '</div>'
      + '<div class="big">' + n(m.chirpChars) + ' <small>字</small></div>'
      + '<div class="sub">Gacrux（Chirp 3 HD）・' + n(m.chirpRequests) + ' 次</div>'
      + '<div class="bar"><div style="width:' + pct + '%;background:' + (over ? '#c0392b' : '#5f8f3e') + '"></div></div>'
      + '<div class="sub">' + (over
          ? '已超過免費額度，估計 <b>US$' + m.chirpEstimatedUsd.toFixed(2) + '</b>'
          : '免費額度用了 ' + pct + '%，還剩 ' + n(m.chirpFreeLeft) + ' 字（估計 US$0）') + '</div>'
      + (m.geminiChars ? '<div class="sub">Gemini 備援：' + n(m.geminiChars) + ' 字／' + n(m.geminiRequests) + ' 次</div>' : '')
      + (m.cloudTwChars ? '<div class="sub">台灣試聽聲音：' + n(m.cloudTwChars) + ' 字</div>' : '')
      + '</div>';
  }).join('') || '<div class="card sub">還沒有紀錄</div>';
  const html = '<!DOCTYPE html><html><head><meta charset="utf-8"><style>'
    + 'body{font-family:"Noto Sans TC",sans-serif;background:#f3f1ec;color:#333;max-width:520px;margin:0 auto;padding:20px 16px}'
    + 'h1{font-size:22px;margin:4px 0 4px}.note{color:#777;font-size:13px;margin-bottom:14px}'
    + '.card{background:#fff;border-radius:14px;padding:16px;margin-bottom:12px;box-shadow:0 1px 3px rgba(0,0,0,.08)}'
    + '.month{font-weight:700;color:#3d4a5c}.big{font-size:30px;font-weight:700;margin:4px 0}.big small{font-size:15px;font-weight:400}'
    + '.sub{color:#666;font-size:14px;margin-top:6px}.bar{height:10px;background:#e6e2da;border-radius:5px;overflow:hidden;margin-top:10px}.bar div{height:100%}'
    + '</style></head><body><h1>🔊 朗讀字數</h1>'
    + '<div class="note">' + esc(u.since) + '。' + esc(u.note) + '。</div>' + rows + '</body></html>';
  return HtmlService.createHtmlOutput(html).setTitle('朗讀字數').addMetaTag('viewport', 'width=device-width, initial-scale=1');
}
