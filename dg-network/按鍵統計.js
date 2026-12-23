// ===== all.html 每個按鍵的點擊統計＋每週報表（2026-12-23）=====
// 前端（all.html 最前面的 <script>）把點擊次數累積後 POST {action:'recordButtonClicks', id, days, catalog}：
//   days = { 'yyyy-MM-dd': { 按鍵代碼: 次數 } }，catalog = { 按鍵代碼: 名稱 }（全部按鍵，報表才列得出 0 次的）
// 放在 dg-network 是因為這個專案本來就有寄信與觸發器的授權（每日禱告報表），不用重新授權。
// 每週一早上寄上週（週一～週日）的報表；觸發器在第一次收到統計時自動建立。
const BUTTON_STATS_SHEET_ = '按鍵統計';       // A 日期 B 按鍵代碼 C 次數（一天一個按鍵一列）
const BUTTON_CATALOG_SHEET_ = '按鍵清單';     // A 按鍵代碼 B 名稱
const BUTTON_REPORT_EMAIL_ = '528david@gmail.com';
const BUTTON_REPORT_HANDLER_ = 'sendWeeklyButtonReport';
const BUTTON_REPORT_READY_PROP_ = 'BUTTON_REPORT_TRIGGER_READY';
const BUTTON_STATS_BATCH_PROP_ = 'BUTTON_STATS_BATCH_IDS';
const BUTTON_STATS_KEEP_DAYS_ = 366;
const BUTTON_KEY_RE_ = /^[A-Za-z][\w:-]{0,59}$/;

function buttonStatsSheet_(name, header) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, header.length).setValues([header]);
    sh.setFrozenRows(1);
  }
  return sh;
}

// 以今天（台灣時間）為準往前／後 n 天的 yyyy-MM-dd
function buttonStatsDay_(offset, base) {
  const d = new Date((base || Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd')) + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}

function readButtonStats_() {
  const sh = buttonStatsSheet_(BUTTON_STATS_SHEET_, ['日期', '按鍵', '次數']);
  const n = sh.getLastRow() - 1;
  if (n < 1) return [];
  return sh.getRange(2, 1, n, 3).getValues().map(r => [
    r[0] instanceof Date ? Utilities.formatDate(r[0], 'Asia/Taipei', 'yyyy-MM-dd') : String(r[0]),
    String(r[1]), Number(r[2]) || 0
  ]);
}

function writeButtonStats_(rows) {
  const sh = buttonStatsSheet_(BUTTON_STATS_SHEET_, ['日期', '按鍵', '次數']);
  const old = sh.getLastRow() - 1;
  if (rows.length) {
    sh.getRange(2, 1, rows.length, 2).setNumberFormat('@');
    sh.getRange(2, 1, rows.length, 3).setValues(rows);
  }
  if (old > rows.length) sh.getRange(rows.length + 2, 1, old - rows.length, 3).clearContent();
}

// 網址公開：格式不對的代碼／日期直接略過，次數設上限
function recordButtonClicks_(body) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const props = PropertiesService.getScriptProperties();
    ensureButtonReportTrigger_(props);

    let ids = [];
    try { ids = JSON.parse(props.getProperty(BUTTON_STATS_BATCH_PROP_) || '[]'); } catch (err) { ids = []; }
    const id = String(body.id || '').slice(0, 40);
    if (id && ids.indexOf(id) !== -1) return { ok: true, duplicate: true }; // 上次其實有存到，只是回應沒收到

    saveButtonCatalog_(body.catalog);

    const min = buttonStatsDay_(-60);
    const max = buttonStatsDay_(1);
    const days = body.days && typeof body.days === 'object' ? body.days : {};
    const add = [];
    Object.keys(days).forEach(day => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day < min || day > max) return;
      Object.keys(days[day] || {}).slice(0, 200).forEach(key => {
        const n = Math.min(Math.floor(Number(days[day][key])) || 0, 5000);
        if (n > 0 && BUTTON_KEY_RE_.test(key)) add.push([day, key, n]);
      });
    });
    if (add.length) {
      const rows = readButtonStats_();
      const index = {};
      rows.forEach((r, i) => { index[r[0] + '|' + r[1]] = i; });
      add.forEach(a => {
        const k = a[0] + '|' + a[1];
        if (index[k] === undefined) { index[k] = rows.length; rows.push(a); }
        else rows[index[k]][2] += a[2];
      });
      writeButtonStats_(rows);
      SpreadsheetApp.flush();
    }
    if (id) {
      ids.push(id);
      props.setProperty(BUTTON_STATS_BATCH_PROP_, JSON.stringify(ids.slice(-50)));
    }
    return { ok: true, saved: add.length };
  } finally {
    lock.releaseLock();
  }
}

function readButtonCatalog_() {
  const sh = buttonStatsSheet_(BUTTON_CATALOG_SHEET_, ['按鍵', '名稱']);
  const n = sh.getLastRow() - 1;
  return n < 1 ? [] : sh.getRange(2, 1, n, 2).getValues().map(r => [String(r[0]), String(r[1])]);
}

// 清單以最後收到的那份為準（按鈕拿掉後就不再列 0 次；有點擊紀錄的照樣會列）
function saveButtonCatalog_(catalog) {
  if (!catalog || typeof catalog !== 'object') return;
  const rows = Object.keys(catalog).slice(0, 200)
    .filter(k => BUTTON_KEY_RE_.test(k))
    .map(k => [k, String(catalog[k]).replace(/^[=+\-@\s]+/, '').slice(0, 60) || k]);
  if (!rows.length) return;
  const old = readButtonCatalog_();
  if (JSON.stringify(old) === JSON.stringify(rows)) return;
  const sh = buttonStatsSheet_(BUTTON_CATALOG_SHEET_, ['按鍵', '名稱']);
  sh.getRange(2, 1, rows.length, 2).setNumberFormat('@').setValues(rows);
  if (old.length > rows.length) sh.getRange(rows.length + 2, 1, old.length - rows.length, 2).clearContent();
}

// 沒有觸發器就建一個，並寄一封「已開始統計」確認信（只寄一次）。失敗不影響記錄，下次再試。
function ensureButtonReportTrigger_(props) {
  if (props.getProperty(BUTTON_REPORT_READY_PROP_)) return;
  try {
    setupButtonReportTrigger();
    props.setProperty(BUTTON_REPORT_READY_PROP_, '1');
    MailApp.sendEmail(BUTTON_REPORT_EMAIL_, '📊 all.html 按鍵統計已開始',
      '已開始統計 all.html 每個按鍵的點擊次數，每週一早上 7～8 點寄出上週（週一～週日）的報表。\n\n此信件為系統自動發送，請勿直接回覆。');
  } catch (err) {
    console.error('建立按鍵週報觸發器／寄確認信失敗：' + err);
  }
}

// 觸發器被刪掉時，可在編輯器手動執行這個重建
function setupButtonReportTrigger() {
  ScriptApp.getProjectTriggers().forEach(t => {
    if (t.getHandlerFunction() === BUTTON_REPORT_HANDLER_) ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger(BUTTON_REPORT_HANDLER_)
    .timeBased().onWeekDay(ScriptApp.WeekDay.MONDAY).atHour(7).inTimezone('Asia/Taipei').create();
}

// 每週一自動執行；手動執行也會寄出最近一個完整的週一～週日
function sendWeeklyButtonReport() {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  let rows, catalog;
  try {
    const all = readButtonStats_();
    const keepFrom = buttonStatsDay_(-BUTTON_STATS_KEEP_DAYS_);
    rows = all.filter(r => r[0] >= keepFrom);
    if (rows.length !== all.length) writeButtonStats_(rows);
    catalog = readButtonCatalog_();
  } finally {
    lock.releaseLock();
  }
  const report = buildButtonReport_(rows, catalog, buttonStatsDay_(0));
  MailApp.sendEmail({ to: BUTTON_REPORT_EMAIL_, subject: report.subject, body: report.text, htmlBody: report.html });
}

function buildButtonReport_(rows, catalog, today) {
  const dow = (new Date(today + 'T00:00:00Z').getUTCDay() + 6) % 7; // 週一＝0
  const start = buttonStatsDay_(-dow - 7, today);
  const end = buttonStatsDay_(6, start);
  const prevStart = buttonStatsDay_(-7, start);

  const names = {};
  const now = {};
  const prev = {};
  const perDay = {};
  let total = 0;
  let prevTotal = 0;
  catalog.forEach(c => { names[c[0]] = c[1]; now[c[0]] = 0; });
  rows.forEach(r => {
    if (r[0] >= start && r[0] <= end) {
      now[r[1]] = (now[r[1]] || 0) + r[2];
      perDay[r[0]] = (perDay[r[0]] || 0) + r[2];
      total += r[2];
    } else if (r[0] >= prevStart && r[0] < start) {
      prev[r[1]] = (prev[r[1]] || 0) + r[2];
      prevTotal += r[2];
    }
  });
  const keys = Object.keys(now);
  const used = keys.filter(k => now[k] > 0).sort((a, b) => now[b] - now[a]);
  const unused = keys.filter(k => !now[k]);

  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const nameOf = k => names[k] || k;
  const diff = (a, b) => a === b ? '－' : (a > b ? '▲' + (a - b) : '▼' + (b - a));
  const td = 'padding:5px 8px;border-bottom:1px solid #ddd;';
  const tr = td + 'text-align:right;';
  const week = '日一二三四五六';
  const dayList = [0, 1, 2, 3, 4, 5, 6].map(i => {
    const d = buttonStatsDay_(i, start);
    return '週' + week[(i + 1) % 7] + ' ' + (perDay[d] || 0);
  });
  const range = start.replace(/-/g, '/') + '～' + end.slice(5).replace('-', '/');
  const summary = '總點擊 ' + total + ' 次（前一週 ' + prevTotal + ' 次），用到 ' + used.length + ' 個按鍵，' + unused.length + ' 個沒用到。';
  const note = '說明：只算手指點的，語音指令不算；要按兩下確認的按鈕，兩下各算一次。';

  const html = '<div style="font-family:sans-serif;font-size:14px;color:#222;">'
    + '<h2 style="font-size:18px;">📊 all.html 按鍵點擊週報</h2>'
    + '<p>' + range + '<br>' + summary + '</p>'
    + '<p>每天：' + dayList.join('、') + '</p>'
    + (used.length ? '<table style="border-collapse:collapse;"><tr>'
      + ['#', '按鍵', '次數', '每天平均', '佔比', '前一週', '增減'].map(h => '<th style="' + td + 'text-align:left;">' + h + '</th>').join('') + '</tr>'
      + used.map((k, i) => '<tr><td style="' + tr + '">' + (i + 1) + '</td><td style="' + td + '">' + esc(nameOf(k)) + '</td>'
        + [now[k], (now[k] / 7).toFixed(1), (now[k] / total * 100).toFixed(1) + '%', prev[k] || 0, diff(now[k], prev[k] || 0)]
          .map(v => '<td style="' + tr + '">' + v + '</td>').join('') + '</tr>').join('')
      + '</table>' : '<p>這一週沒有點擊紀錄。</p>')
    + (unused.length ? '<h3 style="font-size:15px;">這週沒按過的按鍵（' + unused.length + '）</h3><p>' + unused.map(k => esc(nameOf(k))).join('、') + '</p>' : '')
    + '<p style="color:#777;font-size:12px;">' + note + '</p></div>';
  const text = 'all.html 按鍵點擊週報\n' + range + '\n' + summary + '\n每天：' + dayList.join('、') + '\n\n'
    + used.map((k, i) => (i + 1) + '. ' + nameOf(k) + '：' + now[k] + ' 次（前一週 ' + (prev[k] || 0) + '）').join('\n')
    + '\n\n這週沒按過：' + unused.map(nameOf).join('、') + '\n\n' + note;
  return { subject: '📊 all.html 按鍵點擊週報 ' + range + '（' + total + ' 次）', html: html, text: text };
}
