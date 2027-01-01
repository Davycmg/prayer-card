/**
 * 引號標籤的「移除」（2027-01-01，query.html 卡片上標籤的 ✕）。
 *
 * 引號標籤是看事項文字有沒有這個詞，所以只拿掉引號，這一項還是會被找出來。
 * 這裡除了拿掉引號，還把「這一項不要算這個標籤」記進指令碼屬性 QUOTED_TAG_EXCLUDED
 * （{ 詞: [事項文字雜湊, …] }，存雜湊是因為一個屬性最多 9KB），事項的字不用刪。
 * 之後改文字會跟著換雜湊（updateFieldByRow）；文字裡又用引號包這個詞，就重新算這個標籤。
 */
const QUOTED_TAG_EXCLUDED_KEY_ = 'QUOTED_TAG_EXCLUDED';

function getQuotedExclusions_() {
  try {
    const map = JSON.parse(PropertiesService.getScriptProperties().getProperty(QUOTED_TAG_EXCLUDED_KEY_) || '{}');
    return map && typeof map === 'object' && !Array.isArray(map) ? map : {};
  } catch (e) {
    return {};
  }
}

function quotedTextHash_(text) {
  const norm = cellText_(text).replace(/\s+/g, ' ').trim();
  return Utilities.base64Encode(
    Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, norm, Utilities.Charset.UTF_8)
  ).slice(0, 10);
}

function hasQuotedWord_(text, word) {
  const set = new Set();
  extractQuotedWords_(cellText_(text), set);
  const w = word.toLowerCase();
  return Array.from(set).some(x => x.toLowerCase() === w);
}

function isQuotedExcluded_(map, text, word) {
  const list = map[word.toLowerCase()];
  return !!list && list.length > 0 && !hasQuotedWord_(text, word) && list.indexOf(quotedTextHash_(text)) !== -1;
}

// 這段文字被移除過哪些引號標籤（小寫），給前端判斷卡片上要不要顯示
function excludedWordsOf_(map, text) {
  const lower = cellText_(text).toLowerCase();
  return Object.keys(map).filter(w => lower.indexOf(w) !== -1 && isQuotedExcluded_(map, text, w));
}

function stripWordQuotes_(text, word) {
  const w = word.toLowerCase();
  return cellText_(text).replace(QUOTED_WORD_REGEX_, (m, inner) => inner.trim().toLowerCase() === w ? inner : m);
}

// 在鎖裡讀改寫；順便清掉試算表裡已經沒有的事項
function updateQuotedExclusions_(mutate, prune) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const map = getQuotedExclusions_();
    mutate(map);
    if (prune) {
      const sheet = getSheet_();
      const lastRow = sheet.getLastRow();
      const alive = new Set(lastRow < 2 ? [] :
        sheet.getRange(2, COL.TEXT, lastRow - 1, 1).getValues().map(r => quotedTextHash_(r[0])));
      Object.keys(map).forEach(w => { map[w] = map[w].filter(h => alive.has(h)); });
    }
    Object.keys(map).forEach(w => { if (!map[w].length) delete map[w]; });
    PropertiesService.getScriptProperties().setProperty(QUOTED_TAG_EXCLUDED_KEY_, JSON.stringify(map));
  } finally {
    lock.releaseLock();
  }
}

function removeQuotedTagByRow(row, word) {
  word = (word || '').toString().trim();
  if (!row || row < 2 || !word) return { success: false };
  const cell = getSheet_().getRange(row, COL.TEXT);
  const oldText = cellText_(cell.getValue());
  const newText = stripWordQuotes_(oldText, word);
  if (newText !== oldText) {
    updateFieldByRow(row, COL.TEXT, newText);
    SpreadsheetApp.flush();
  }
  const key = word.toLowerCase();
  const hash = quotedTextHash_(newText);
  updateQuotedExclusions_(map => {
    const list = map[key] || (map[key] = []);
    if (list.indexOf(hash) === -1) list.push(hash);
  }, true);
  return { success: true, row: row, text: newText, oldValue: oldText };
}

// 復原：拿掉「不算這個標籤」的記錄，文字改回移除前的樣子
function restoreQuotedTagByRow(row, word, oldText) {
  word = (word || '').toString().trim();
  if (!row || row < 2 || !word) return { success: false };
  const current = cellText_(getSheet_().getRange(row, COL.TEXT).getValue());
  const hash = quotedTextHash_(current);
  const key = word.toLowerCase();
  updateQuotedExclusions_(map => { map[key] = (map[key] || []).filter(h => h !== hash); }, false);
  if (oldText && oldText !== current) updateFieldByRow(row, COL.TEXT, oldText);
  return { success: true, row: row, text: oldText || current };
}

// 事項改文字後，移除記錄跟著換成新文字的雜湊（失敗不影響改文字本身）
function carryQuotedExclusions_(oldText, newText) {
  try {
    const words = excludedWordsOf_(getQuotedExclusions_(), oldText);
    if (!words.length) return;
    const oldHash = quotedTextHash_(oldText);
    const newHash = quotedTextHash_(newText);
    if (oldHash === newHash) return;
    updateQuotedExclusions_(map => {
      words.forEach(w => {
        const list = (map[w] || []).filter(h => h !== oldHash);
        if (!hasQuotedWord_(newText, w) && list.indexOf(newHash) === -1) list.push(newHash);
        map[w] = list;
      });
    }, false);
  } catch (err) {
    console.log('引號標籤移除記錄更新失敗：' + err);
  }
}
