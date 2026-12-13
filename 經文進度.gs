// ===== all.html「📖 經文」讀經進度跨裝置同步（2026-12-13）=====
// 進度格式跟 all.html localStorage allHtml_bibleProgress 一樣：
//   { start: 'yyyy-MM-dd', done: { 'yyyy-MM-dd': [ref…] }, finished: ['yyyy-MM-dd'…] }
// 存在試算表分頁「經文進度」A1（JSON；指令碼屬性每個值只能 9KB，不夠放）。
// 合併規則：start 取比較晚的（start 只會在那天讀完時往後推，所以比較晚的 start 之前都讀完了），
// done／finished 取聯集，比 start 早的丟掉。重複送同一份進度結果不變，所以前端可以放心重送。
var BIBLE_PROGRESS_SHEET_ = '經文進度';

function bibleProgressSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(BIBLE_PROGRESS_SHEET_);
  if (!sh) sh = ss.insertSheet(BIBLE_PROGRESS_SHEET_);
  return sh;
}

function normalizeBibleProgress_(pr) {
  var re = /^\d{4}-\d{2}-\d{2}$/;
  if (!pr || typeof pr !== 'object' || !re.test(String(pr.start || ''))) return null;
  var done = {};
  if (pr.done && typeof pr.done === 'object') {
    Object.keys(pr.done).forEach(function (k) {
      if (re.test(k) && Array.isArray(pr.done[k])) done[k] = pr.done[k].map(String).slice(0, 500);
    });
  }
  var finished = Array.isArray(pr.finished) ? pr.finished.map(String).filter(function (x) { return re.test(x); }) : [];
  return { start: pr.start, done: done, finished: finished };
}

function mergeBibleProgress_(a, b) {
  if (!a) return b;
  if (!b) return a;
  var start = a.start > b.start ? a.start : b.start;
  var finished = {};
  a.finished.concat(b.finished).forEach(function (x) { if (x >= start) finished[x] = true; });
  var done = {};
  [a.done, b.done].forEach(function (src) {
    Object.keys(src).forEach(function (k) {
      if (k < start || finished[k]) return;
      var list = done[k] || (done[k] = []);
      src[k].forEach(function (r) { if (list.indexOf(r) < 0) list.push(r); });
    });
  });
  return { start: start, done: done, finished: Object.keys(finished).sort() };
}

// progress 沒給（或格式不對）＝只讀取伺服器上的進度
function syncBibleProgress(progress) {
  var incoming = normalizeBibleProgress_(progress);
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var cell = bibleProgressSheet_().getRange('A1');
    var stored = null;
    try { stored = normalizeBibleProgress_(JSON.parse(String(cell.getValue() || ''))); } catch (e) {}
    var merged = mergeBibleProgress_(stored, incoming);
    if (incoming && merged) {
      var json = JSON.stringify(merged);
      if (json !== JSON.stringify(stored)) {
        if (json.length > 45000) throw new Error('經文進度太大（' + json.length + ' 字）');
        cell.setNumberFormat('@').setValue(json);
      }
    }
    return { progress: merged };
  } finally {
    lock.releaseLock();
  }
}
