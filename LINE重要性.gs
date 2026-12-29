/**
 * all.html 💬 LINE 任務「重要性 A／B／C」分級（2026-12-07）：用 Claude Haiku 判斷。
 * 基準（2026-12-29 起）：對方有沒有提出需要禱告的事情（A 有／B 不確定／C 沒有）。
 *
 * action `getLinelogImportance`：抓 Google Tasks 預設清單裡的 LINE 任務（標題 `1 名字：…`），
 * 跟試算表分頁「LINE重要性」的快取比對（task ID＋標題/備註的雜湊），只有新的或內容變了（收到新訊息）
 * 才送 Haiku 分級；一次最多 LINE_IMPORTANCE_BATCH 則一個請求、用 UrlFetchApp.fetchAll 同時送。
 * 回傳 { grades: { taskId: { g:'A'|'B'|'C', r:'理由' } }, classified: 這次新分級幾則 }。
 *
 * 用的是 AI整理.gs 的 CLAUDE_API_KEY（同一把 key，不用另外設定）。
 * 部署網址是公開的：每天最多 LINE_IMPORTANCE_DAILY_REQUESTS 個 Claude 請求，一次最多分級 LINE_IMPORTANCE_MAX_PER_CALL 則，
 * 超過的下次打開頁面再補。
 */
const LINE_IMPORTANCE_MODEL = 'claude-haiku-5-5';
const LINE_IMPORTANCE_SHEET = 'LINE重要性';
const LINE_IMPORTANCE_BATCH = 25;
const LINE_IMPORTANCE_MAX_PER_CALL = 300;
const LINE_IMPORTANCE_DAILY_REQUESTS = 200;
const LINE_IMPORTANCE_NOTE_CHARS = 3000; // 備註只送最後（最新）這麼多字

// 判斷基準改了就把版本加一：舊基準分的等級全部作廢、重新分級（版本寫在雜湊前面）
const LINE_IMPORTANCE_CRITERIA_VERSION = 'v2:';

// 2026-12-29 使用者指定：唯一基準是「對方有沒有提出需要禱告的事情」，不看要不要回覆、有沒有時效
const LINE_IMPORTANCE_SYSTEM = [
  '你幫一位基督徒整理他手機收到的 LINE 訊息待辦。每一則待辦是同一個人或同一個群組傳來的訊息（標題是「1 名字：最新訊息」，',
  '內文是「聊天室：…」加上一行一則「MM-dd HH:mm 訊息」）。他會逐一為這些人禱告。',
  '請只用一個基準分級：訊息裡有沒有提出需要禱告的事情。要看全部訊息，不是只看最新一則。',
  'A：有。明確請人代禱，或說出自己、家人、身邊的人正面對的具體需要：生病、手術、住院、喪事、意外、情緒低落、',
  '   家庭或關係的困難、工作、經濟、考試、重大決定、信仰上的掙扎等，即使沒有說「請代禱」也算。',
  'B：不確定。隱約透露可能有需要（例如說很累、最近不太順），但沒有說清楚是什麼事。',
  'C：沒有。約時間、確認行程、問問題、交辦事情、道謝、問候、貼圖、資訊通知、廣告、轉傳文章、閒聊等。',
  '需要他回覆、有截止時間、事情緊急，都不是提高等級的理由；例如「大約 12:10 前可以到」「問 12 點到是否正確」是 C。',
  '早安圖、經文、祝福語、轉傳文章裡泛泛提到禱告，但沒有具體的人或事需要代禱，也是 C。',
  '每一則給一個 12 字以內的繁體中文理由：A、B 寫要為什麼事禱告（例如「媽媽下週開刀」），C 寫「無代禱事項」。',
  '依 JSON schema 回傳，k 對應輸入裡每一則的編號，每一則都要有。'
].join('\n');

const LINE_IMPORTANCE_SCHEMA = {
  type: 'object',
  properties: {
    results: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          k: { type: 'integer' },
          grade: { type: 'string', enum: ['A', 'B', 'C'] },
          reason: { type: 'string' }
        },
        required: ['k', 'grade', 'reason'],
        additionalProperties: false
      }
    }
  },
  required: ['results'],
  additionalProperties: false
};

function lineImportanceHash_(title, notes) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, String(title) + '\n' + String(notes), Utilities.Charset.UTF_8);
  return LINE_IMPORTANCE_CRITERIA_VERSION + Utilities.base64Encode(bytes).slice(0, 12);
}

function lineImportanceSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(LINE_IMPORTANCE_SHEET);
  if (!sh) {
    sh = ss.insertSheet(LINE_IMPORTANCE_SHEET);
    sh.getRange(1, 1, 1, 6).setValues([['taskId', '雜湊', '等級', '理由', '標題', '分級時間']]);
    sh.setFrozenRows(1);
  }
  return sh;
}

// 今天還能送幾個 Claude 請求（先扣再送，ScriptLock 保護）
function lineImportanceTakeQuota_(want) {
  const props = PropertiesService.getScriptProperties();
  const today = Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd');
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    let usage = {};
    try { usage = JSON.parse(props.getProperty('LINE_IMPORTANCE_USAGE') || '{}'); } catch (e) {}
    if (usage.date !== today) usage = { date: today, count: 0 };
    const n = Math.max(0, Math.min(want, LINE_IMPORTANCE_DAILY_REQUESTS - usage.count));
    usage.count += n;
    props.setProperty('LINE_IMPORTANCE_USAGE', JSON.stringify(usage));
    return n;
  } finally {
    lock.releaseLock();
  }
}

function getLinelogImportance() {
  const listId = getDefaultTaskListIdOrNull_();
  if (!listId) return { grades: {}, classified: 0 };
  const isLine = new RegExp('^' + LINELOG_PREFIX + '[^' + LINELOG_SEP + ']+' + LINELOG_SEP);
  const tasks = listAllOpenTasks_(listId).filter(function (t) { return isLine.test(t.title || ''); });

  const sh = lineImportanceSheet_();
  const lastRow = sh.getLastRow();
  const rows = lastRow > 1 ? sh.getRange(2, 1, lastRow - 1, 6).getValues() : [];
  const cache = {};
  rows.forEach(function (r) { if (r[0]) cache[r[0]] = { h: r[1], g: r[2], r: r[3], title: r[4], at: r[5] }; });

  const grades = {};
  const todo = [];
  tasks.forEach(function (t) {
    const h = lineImportanceHash_(t.title || '', t.notes || '');
    const c = cache[t.id];
    if (c && c.h === h && c.g) grades[t.id] = { g: c.g, r: c.r };
    else todo.push({ id: t.id, h: h, title: t.title || '', notes: t.notes || '' });
    // 內容變了：新等級出來前先用舊的（舊基準分的不用）
    if (c && String(c.h).indexOf(LINE_IMPORTANCE_CRITERIA_VERSION) === 0) grades[t.id] = grades[t.id] || { g: c.g, r: c.r };
  });

  let classified = 0;
  let error = '';
  const batches = [];
  const limited = todo.slice(0, LINE_IMPORTANCE_MAX_PER_CALL);
  for (let i = 0; i < limited.length; i += LINE_IMPORTANCE_BATCH) batches.push(limited.slice(i, i + LINE_IMPORTANCE_BATCH));
  const allowed = batches.length ? lineImportanceTakeQuota_(batches.length) : 0;
  const sending = batches.slice(0, allowed);
  if (batches.length > allowed) error = '今天 LINE 重要性分級已達上限 ' + LINE_IMPORTANCE_DAILY_REQUESTS + ' 次，剩下的明天再分';

  if (sending.length) {
    const requests = sending.map(function (batch) {
      const content = batch.map(function (t, k) {
        const notes = t.notes.length > LINE_IMPORTANCE_NOTE_CHARS ? '…' + t.notes.slice(-LINE_IMPORTANCE_NOTE_CHARS) : t.notes;
        return '#' + k + '\n標題：' + t.title + '\n內文：\n' + notes;
      }).join('\n\n---\n\n');
      return buildClaudeRequest_({
        model: LINE_IMPORTANCE_MODEL,
        max_tokens: 8000,
        output_config: { effort: 'low', format: { type: 'json_schema', schema: LINE_IMPORTANCE_SCHEMA } },
        system: LINE_IMPORTANCE_SYSTEM,
        messages: [{ role: 'user', content: content }]
      }, false); // Haiku 沒有伺服器端 fallback
    });
    const responses = UrlFetchApp.fetchAll(requests);
    const now = Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy/MM/dd HH:mm');
    const rowOf = {};
    rows.forEach(function (r, i) { if (r[0]) rowOf[r[0]] = i; });
    responses.forEach(function (resp, bi) {
      const batch = sending[bi];
      let parsed = null;
      try {
        const data = parseClaudeResponse_(resp);
        if (data.stop_reason === 'refusal') throw new Error('Claude 拒絕分級');
        const text = (data.content || []).filter(function (b) { return b.type === 'text'; }).map(function (b) { return b.text; }).join('');
        parsed = JSON.parse(text).results || [];
      } catch (e) {
        console.log('LINE 重要性分級失敗（第 ' + (bi + 1) + ' 批）：' + e.message);
        error = error || e.message;
        return;
      }
      const byK = {};
      parsed.forEach(function (p) { byK[p.k] = p; });
      batch.forEach(function (t, k) {
        const p = byK[k];
        if (!p || ['A', 'B', 'C'].indexOf(p.grade) === -1) return; // 沒回到的下次再分
        grades[t.id] = { g: p.grade, r: String(p.reason || '').slice(0, 30) };
        const row = [t.id, t.h, p.grade, grades[t.id].r, t.title.slice(0, 100), now];
        if (rowOf[t.id] !== undefined) rows[rowOf[t.id]] = row;
        else { rowOf[t.id] = rows.length; rows.push(row); }
        classified++;
      });
    });
  }

  // 已完成／刪掉的任務從快取拿掉，整份寫回
  const open = {};
  tasks.forEach(function (t) { open[t.id] = true; });
  const kept = rows.filter(function (r) { return r[0] && open[r[0]]; });
  if (classified || kept.length !== rows.length) {
    if (lastRow > 1) sh.getRange(2, 1, lastRow - 1, 6).clearContent();
    if (kept.length) sh.getRange(2, 1, kept.length, 6).setValues(kept);
  }

  return { grades: grades, classified: classified, pending: todo.length - classified, error: error };
}
