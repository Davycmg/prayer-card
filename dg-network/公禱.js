// ========== 自禱頁「📢 公禱」（2026-12-18） ==========
// 每個人的「🙏 多方禱告」事項卡片、「👥 為人禱告」卡片都可以勾「📢 公禱」，
// 勾了就出現在每個人的自禱頁／個人頁「📢 公禱」分頁（自己的也算），大家一起禱告。
//
// 「公禱」分頁：一列＝一張公禱卡片
//   A 代碼（隨機）  B 提出者（網絡姓名）  C 類型（事項／人）  D 內容（事項文字，或為人禱告的成員名字）  E 加入時間
// 「公禱紀錄」分頁：每個人對每張公禱卡片自己的週期與日期（各自完成、各自算）
//   A 禱告者  B 公禱代碼  C 週期（空白＝每天）  D 本次  E 下次
// 事項改文字／刪除、移除自己新增的人、改姓名時，公禱跟著改（代禱事項.js／自禱名單.js 呼叫這裡）。
//
// 指定代禱（2026-12-18）：「公禱」分頁 F 欄「指定給」有姓名的列，不是公禱，而是把某人（B）的某個事項（D）
// 指定給另一個人（F）：只出現在 F 這個人的自禱頁「👥 為人禱告」分頁，由他各自完成（日期一樣記在「公禱紀錄」）。
// 只有管理者（?name= 個人頁，不帶 k）能指定／取消。
//
// 公禱的週期與完成統一（2026-12-23）：公禱卡片不再每個人各算各的，一律用「來源」那一條自己的週期與日期——
//   事項＝提出者「代禱事項」分頁那一列（沒紀錄＝自禱頁預設每天、今天出現），
//   為人禱告＝提出者「自禱名單」那一列，PUSH＝禱告卡「表單回覆 1」那一列（C 週期、E 日期）。
// 只有來源的人（提出者；PUSH 是 PUSH_PUBLIC_OWNER_）能完成、改週期，完成後大家的公禱分頁一起收起；
// 其他人只能看、朗讀。「公禱紀錄」分頁現在只給指定代禱用。

const PUBLIC_PRAYER_SHEET_NAME = '公禱';
const PUBLIC_PRAYER_LOG_SHEET_NAME = '公禱紀錄';
const PUBLIC_PRAYER_DEFAULT_CYCLE_ = '每天';
const PUBLIC_PRAYER_KINDS_ = ['事項', '人', '全人']; // 全人＝整個人指定代禱（D 欄＝提出者本人姓名）

function getPublicPrayerSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(PUBLIC_PRAYER_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(PUBLIC_PRAYER_SHEET_NAME);
    sheet.getRange(1, 1, 1, 6).setValues([['代碼', '提出者', '類型', '內容', '加入時間', '指定給（空白＝公禱）']]);
    sheet.setFrozenRows(1);
  } else if (!sheet.getRange(1, 6).getValue()) {
    sheet.getRange(1, 6).setValue('指定給（空白＝公禱）');
  }
  return sheet;
}

function getPublicPrayerLogSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(PUBLIC_PRAYER_LOG_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(PUBLIC_PRAYER_LOG_SHEET_NAME);
    sheet.getRange(1, 1, 1, 5).setValues([['禱告者', '公禱代碼', '週期（空白＝' + PUBLIC_PRAYER_DEFAULT_CYCLE_ + '）', '本次代禱', '下次代禱']]);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function readPublicPrayers_(sheet) {
  const out = [];
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return out;
  const width = Math.max(5, Math.min(6, sheet.getLastColumn()));
  sheet.getRange(2, 1, lastRow - 1, width).getValues().forEach((v, i) => {
    const id = noteItemNorm_(v[0]);
    const owner = noteItemNorm_(v[1]);
    const kind = noteItemNorm_(v[2]);
    const text = noteItemNorm_(v[3]);
    if (!id || !owner || !text || PUBLIC_PRAYER_KINDS_.indexOf(kind) === -1) return;
    out.push({ r: i + 2, id: id, owner: owner, kind: kind, text: text, addedAt: v[4], target: noteItemNorm_(v[5]) });
  });
  return out;
}

function normPublicKind_(kind) {
  kind = noteItemNorm_(kind);
  if (kind === 'item') kind = '事項';
  if (kind === 'person') kind = '人';
  if (PUBLIC_PRAYER_KINDS_.indexOf(kind) === -1) throw new Error('不認得的公禱類型');
  return kind;
}

// 這張卡片還在不在（事項還在備註裡、人還在名單裡）；讀不到名單時當作還在
function publicPrayerAlive_(entry, ctx) {
  if (entry.kind === '全人') {
    if (!ctx.persons) ctx.persons = readNotePersons_().persons;
    return !!ctx.persons[entry.owner] || nameHasShareToken_(entry.owner);
  }
  if (entry.kind === '事項') {
    if (!ctx.persons) ctx.persons = readNotePersons_().persons;
    const p = ctx.persons[entry.owner];
    return !!p && p.lines.indexOf(entry.text) !== -1;
  }
  if (!ctx.people) ctx.people = {};
  if (!ctx.people[entry.owner]) {
    try {
      ctx.people[entry.owner] = getPrayPeople_(entry.owner).people.map(x => x.label);
    } catch (err) {
      ctx.people[entry.owner] = null;
    }
  }
  const list = ctx.people[entry.owner];
  return !list || list.indexOf(entry.text) !== -1;
}

// 全部公禱卡片＋來源那一條的週期／日期（大家看到的一樣）
function getPublicPrayers_(viewer) {
  viewer = noteItemNorm_(viewer);
  try { clearPublicPrayersIfDue_(); } catch (err) { console.log('公禱每週清空失敗：' + err); }
  const entries = readPublicPrayers_(getPublicPrayerSheet_());
  const noteRows = readNoteItemRows_(getNoteItemSheet_());
  const peopleRows = readPrayPeopleRows_(getPrayPeopleSheet_());
  const ctx = {};
  const items = [];
  entries.forEach(en => {
    if (en.target) return; // 指定代禱不是公禱
    if (!publicPrayerAlive_(en, ctx)) return;
    const s = (en.kind === '事項' ? noteRows[noteItemKey_(en.owner, en.text)] : peopleRows[prayPeopleKey_(en.owner, en.text)]) || {};
    const hasNext = s.nextVal !== '' && s.nextVal !== null && s.nextVal !== undefined;
    let name = en.text;
    let note = '';
    if (en.kind === '人') {
      const short = lunchShortName_(en.text);
      name = short || en.text;
      note = noteItemNorm_(en.text.slice(en.text.indexOf(short) + short.length).replace(/^\s*[-－]\s*/, ''));
    }
    items.push({
      id: en.id, owner: en.owner, kind: en.kind, text: en.text, name: name, note: note,
      source: en.owner + '的禱告小幫手',
      addedAt: en.addedAt instanceof Date ? Utilities.formatDate(en.addedAt, Session.getScriptTimeZone(), 'MM/dd HH:mm') : '',
      mine: !!viewer && viewer === en.owner,
      cycle: s.cycle || (en.kind === '事項' ? SELF_PRAY_DEFAULT_CYCLE_ : PRAY_PEOPLE_DEFAULT_CYCLE_),
      due: hasNext ? isDueToday_(s.nextVal) : true,
      nextDate: hasNext ? formatNoteItemDate_(s.nextVal) : '',
      lastDate: formatNoteItemDate_(s.thisVal)
    });
  });
  const today = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy/MM/dd');
  const pushCleared = readPushCleared_();
  readPushPublicPrayers_().forEach(pu => {
    if (pushCleared[pu.id]) return;
    items.push({
      id: pu.id, owner: 'PUSH', kind: 'push', text: pu.text, name: pu.text, note: '',
      source: 'PUSH（' + PUSH_PUBLIC_OWNER_ + '）',
      mine: viewer === PUSH_PUBLIC_OWNER_,
      editable: viewer === PUSH_PUBLIC_OWNER_,
      cycle: pushCycleName_(pu.cycle),
      due: !pu.dateText || pu.dateText <= today,
      nextDate: pu.dateText || '',
      lastDate: ''
    });
  });
  return { items: items, defaultCycle: PUBLIC_PRAYER_DEFAULT_CYCLE_ };
}

// 勾／取消「📢 公禱」：只有提出者自己（或管理者用 ?name=）能設
function setPublicPrayer_(owner, kind, text, on) {
  owner = noteItemNorm_(owner);
  kind = normPublicKind_(kind);
  text = noteItemNorm_(text);
  const turnOn = on === true || on === '1' || on === 'true';
  if (!owner || !text) throw new Error('姓名和內容都要有');
  if (turnOn) {
    if (kind === '事項') requireNoteItem_(owner, text);
    else requirePrayPerson_(owner, text);
  }
  return withGroupLock_(() => {
    const sheet = getPublicPrayerSheet_();
    const hits = readPublicPrayers_(sheet).filter(en => !en.target && en.owner === owner && en.kind === kind && en.text === text);
    if (turnOn) {
      if (hits.length) return { success: true, id: hits[0].id };
      const id = Utilities.getUuid().replace(/-/g, '').slice(0, 12);
      sheet.appendRow([id, owner, kind, text, new Date()]);
      return { success: true, id: id };
    }
    hits.sort((a, b) => b.r - a.r).forEach(en => sheet.deleteRow(en.r));
    return { success: true };
  });
}

// 整個人指定代禱拆成每行一張卡片（2026-12-21）：卡片代碼＝公禱代碼＋ASSIGNED_LINE_SEP_＋事項文字，
// 「公禱紀錄」B 欄也存這個組合代碼，所以每一行各自完成、各自算週期。
const ASSIGNED_LINE_SEP_ = '｜';

function requirePublicPrayer_(id) {
  id = noteItemNorm_(id);
  if (id.indexOf(PUSH_PUBLIC_ID_PREFIX_) === 0) return requirePushPublic_(id);
  const cut = id.indexOf(ASSIGNED_LINE_SEP_);
  const baseId = cut === -1 ? id : id.slice(0, cut);
  const en = readPublicPrayers_(getPublicPrayerSheet_()).filter(x => x.id === baseId)[0];
  if (!en) throw new Error('這張公禱已經取消了，請重新整理');
  if (cut === -1) return en;
  const line = id.slice(cut + 1);
  if (en.kind !== '全人') throw new Error('不認得的卡片代碼');
  const p = readNotePersons_().persons[en.owner];
  if (!p || p.lines.indexOf(line) === -1) throw new Error('這個事項已經不在了，請重新整理');
  return { id: id, owner: en.owner, kind: en.kind, text: line, target: en.target };
}

// 公禱（不是指定代禱）：只有來源的人能完成／改週期，直接改來源那一條
function requirePublicOwner_(viewer, en) {
  const owner = en.kind === 'push' ? PUSH_PUBLIC_OWNER_ : en.owner;
  if (viewer !== owner) throw new Error('這則公禱由' + owner + '完成和改週期');
}

function completePublicPrayer_(viewer, id) {
  viewer = noteItemNorm_(viewer);
  if (!viewer) throw new Error('找不到禱告者');
  const en = requirePublicPrayer_(id);
  if (!en.target) {
    requirePublicOwner_(viewer, en);
    if (en.kind === 'push') return pushPublicCall_({ action: 'completeByRow', row: en.row, expect: en.text });
    if (en.kind === '事項') return completeNoteItem_(en.owner, en.text, SELF_PRAY_DEFAULT_CYCLE_);
    return completePrayPerson_(en.owner, en.text);
  }
  return withGroupLock_(() => {
    const sheet = getPublicPrayerLogSheet_();
    const s = ensurePrayPeopleRow_(sheet, viewer, en.id);
    const cycle = s.cycle || PUBLIC_PRAYER_DEFAULT_CYCLE_;
    const now = new Date();
    let base = s.nextVal;
    if (!(base instanceof Date) || isNaN(base.getTime())) base = now;
    let next = computeNextDate_(base, cycle);
    let guard = 0;
    while (next <= now && guard < 500) {
      next = computeNextDate_(next, cycle);
      guard++;
    }
    sheet.getRange(s.r, 4).setValue(now).setNumberFormat('yyyy/MM/dd HH:mm:ss');
    sheet.getRange(s.r, 5).setValue(next).setNumberFormat('yyyy/MM/dd HH:mm:ss');
    recordPrayerCompleted_();
    return { success: true, newDate: formatNoteItemDate_(next) };
  });
}

function setPublicPrayerCycle_(viewer, id, value) {
  viewer = noteItemNorm_(viewer);
  if (!viewer) throw new Error('找不到禱告者');
  const en = requirePublicPrayer_(id);
  const key = (value || '').toString().trim().toUpperCase();
  const cycle = CYCLE_MAP[key] || noteItemNorm_(value);
  if (!cycle) throw new Error('週期不能空白');
  if (!en.target) {
    requirePublicOwner_(viewer, en);
    if (en.kind === 'push') {
      const code = Object.keys(CYCLE_MAP).filter(k => CYCLE_MAP[k] === cycle)[0] || PUSH_EXTRA_CYCLE_CODES_[cycle];
      if (!code) throw new Error('PUSH 沒有「' + cycle + '」這個週期');
      const d = pushPublicCall_({ action: 'updateCycleByRow', row: en.row, expect: en.text, value: code });
      return { success: true, cycle: cycle, oldValue: pushCycleName_(d.oldValue || '') };
    }
    if (en.kind === '事項') return Object.assign(setNoteItemCycle_(en.owner, en.text, cycle), { cycle: cycle });
    return setPrayPersonCycle_(en.owner, en.text, cycle);
  }
  return withGroupLock_(() => {
    const sheet = getPublicPrayerLogSheet_();
    const s = ensurePrayPeopleRow_(sheet, viewer, en.id);
    sheet.getRange(s.r, 3).setValue(cycle);
    return { success: true, cycle: cycle, oldValue: s.cycle };
  });
}

// ===== 給其他功能呼叫（已經在 withGroupLock_ 裡，這裡不再鎖） =====
function removePublicPrayersOf_(owner, kind, text) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(PUBLIC_PRAYER_SHEET_NAME);
  if (!sheet) return;
  owner = noteItemNorm_(owner);
  text = noteItemNorm_(text);
  readPublicPrayers_(sheet).filter(en => en.owner === owner && en.kind === kind && en.text === text)
    .sort((a, b) => b.r - a.r).forEach(en => sheet.deleteRow(en.r));
}

function renamePublicPrayerText_(owner, kind, oldText, newText) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(PUBLIC_PRAYER_SHEET_NAME);
  if (!sheet) return;
  owner = noteItemNorm_(owner);
  oldText = noteItemNorm_(oldText);
  readPublicPrayers_(sheet).filter(en => en.owner === owner && en.kind === kind && en.text === oldText)
    .forEach(en => sheet.getRange(en.r, 4).setValue(noteItemNorm_(newText)));
}

function renamePublicPrayerOwner_(oldName, newName) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  [[PUBLIC_PRAYER_SHEET_NAME, 2], [PUBLIC_PRAYER_SHEET_NAME, 6], [PUBLIC_PRAYER_LOG_SHEET_NAME, 1], [PRAY_PEOPLE_SHEET_NAME, 1]].forEach(pair => {
    const sheet = ss.getSheetByName(pair[0]);
    if (!sheet || sheet.getLastRow() < 2) return;
    const col = pair[1];
    if (col > sheet.getLastColumn()) return;
    const vals = sheet.getRange(2, col, sheet.getLastRow() - 1, 1).getValues();
    vals.forEach((v, i) => { if (noteItemNorm_(v[0]) === oldName) sheet.getRange(i + 2, col).setValue(newName); });
  });
  const pub = ss.getSheetByName(PUBLIC_PRAYER_SHEET_NAME);
  if (pub) readPublicPrayers_(pub).filter(en => en.kind === '全人' && en.text === oldName)
    .forEach(en => pub.getRange(en.r, 4).setValue(newName));
}

// ===== 指定代禱（2026-12-18）=====
// 某人（owner）的事項 text 指定給 target：target 的「👥 為人禱告」會多一張「為 owner 禱告：text」
function assignPrayerItem_(owner, text, target, on) {
  owner = noteItemNorm_(owner);
  text = noteItemNorm_(text);
  target = noteItemNorm_(target);
  const turnOn = on === true || on === '1' || on === 'true';
  if (!owner || !text || !target) throw new Error('事項和要指定的人都要有');
  if (turnOn) {
    requireNoteItem_(owner, text);
    if (!readNotePersons_().persons[target] && !nameHasShareToken_(target)) throw new Error('禱告網絡裡找不到「' + target.slice(0, 20) + '」');
  }
  return withGroupLock_(() => {
    const sheet = getPublicPrayerSheet_();
    const hits = readPublicPrayers_(sheet).filter(en => en.target === target && en.owner === owner && en.kind === '事項' && en.text === text);
    if (turnOn) {
      if (hits.length) return { success: true, id: hits[0].id };
      const id = Utilities.getUuid().replace(/-/g, '').slice(0, 12);
      sheet.appendRow([id, owner, '事項', text, new Date(), target]);
      return { success: true, id: id };
    }
    hits.sort((a, b) => b.r - a.r).forEach(en => sheet.deleteRow(en.r));
    return { success: true };
  });
}

// 整個人指定（2026-12-19）：owner 這個人（全部事項）指定給 target，target 的「👥 為人禱告」多一張「為 owner 禱告」
function assignPrayerPerson_(owner, target, on) {
  owner = noteItemNorm_(owner);
  target = noteItemNorm_(target);
  const turnOn = on === true || on === '1' || on === 'true';
  if (!owner || !target) throw new Error('要指定的人都要有');
  if (owner === target) throw new Error('不用指定給自己');
  if (turnOn) {
    const persons = readNotePersons_().persons;
    if (!persons[owner]) throw new Error('禱告網絡裡找不到「' + owner.slice(0, 20) + '」');
    if (!persons[target] && !nameHasShareToken_(target)) throw new Error('禱告網絡裡找不到「' + target.slice(0, 20) + '」');
  }
  return withGroupLock_(() => {
    const sheet = getPublicPrayerSheet_();
    const hits = readPublicPrayers_(sheet).filter(en => en.target === target && en.owner === owner && en.kind === '全人');
    if (turnOn) {
      if (hits.length) return { success: true, id: hits[0].id };
      const id = Utilities.getUuid().replace(/-/g, '').slice(0, 12);
      sheet.appendRow([id, owner, '全人', owner, new Date(), target]);
      return { success: true, id: id };
    }
    hits.sort((a, b) => b.r - a.r).forEach(en => sheet.deleteRow(en.r));
    return { success: true };
  });
}

function nameHasShareToken_(name) {
  try { return !!getNoteItemShareTokens_()[name]; } catch (err) { return false; }
}

// 管理者看：owner 的事項各指定給了誰（[{ text, target }]）
function getPrayerAssignments_(owner) {
  owner = noteItemNorm_(owner);
  return {
    assignments: readPublicPrayers_(getPublicPrayerSheet_())
      .filter(en => en.target && en.owner === owner)
      .map(en => ({ text: en.text, target: en.target, whole: en.kind === '全人' }))
  };
}

// 指定給 viewer 的事項（＋viewer 自己的週期／日期），給「👥 為人禱告」用
function getAssignedPrayers_(viewer) {
  viewer = noteItemNorm_(viewer);
  if (!viewer) return { items: [] };
  const entries = readPublicPrayers_(getPublicPrayerSheet_()).filter(en => en.target === viewer);
  if (!entries.length) return { items: [] };
  const logs = readPrayPeopleRows_(getPublicPrayerLogSheet_());
  const ctx = {};
  const items = [];
  entries.forEach(en => {
    if (!publicPrayerAlive_(en, ctx)) return;
    const push = (id, text, whole) => {
      const s = logs[prayPeopleKey_(viewer, id)] || {};
      items.push({
        id: id, owner: en.owner, whole: whole, text: text,
        cycle: s.cycle || PUBLIC_PRAYER_DEFAULT_CYCLE_,
        ownCycle: !!s.cycle,
        due: isDueToday_(s.nextVal),
        nextDate: formatNoteItemDate_(s.nextVal),
        lastDate: formatNoteItemDate_(s.thisVal)
      });
    };
    if (en.kind === '全人') { // 整個人：備註每一行一張卡片
      const lines = (ctx.persons[en.owner] || { lines: [] }).lines;
      lines.forEach(line => push(en.id + ASSIGNED_LINE_SEP_ + line, line, true));
    } else {
      push(en.id, en.text, false);
    }
  });
  return { items: items };
}

// ===== PUSH 的公禱（2026-12-22） =====
// 禱告卡（PUSH 試算表「表單回覆 1」）事項文字裡有「公禱」兩個字的，出現在每個人的「📢 公禱」分頁。
// 不複製：每次從禱告卡 API 讀（getItemsByTag&tag=公禱，快取 5 分鐘），PUSH 那列刪掉或文字拿掉「公禱」就自動消失。
// 卡片代碼＝PUSH_PUBLIC_ID_PREFIX_＋事項文字（「公禱紀錄」B 欄），每個人各自完成、各自週期；文字改了日期會重新算。
// 只有 PUSH 的主人（PUSH_PUBLIC_OWNER_）自己的自禱頁／個人頁能改文字（updatePushPublicText，寫回 PUSH）。
const PUSH_PUBLIC_API_URL_ = 'https://script.google.com/macros/s/AKfycbyaeqMjoNHYhTSMeu6uTCHipau8egCa72-SOWIARZJ-85GE82Bc0Audu62lQS8IEgxmyw/exec';
const PUSH_PUBLIC_WORD_ = '公禱';
const PUSH_PUBLIC_OWNER_ = '郭大衛';
const PUSH_PUBLIC_ID_PREFIX_ = 'push' + ASSIGNED_LINE_SEP_;
const PUSH_PUBLIC_CACHE_KEY_ = 'PUSH_PUBLIC_V2';
const PUSH_EXTRA_CYCLE_CODES_ = { '每三年': '3Y', '每十年': '10Y' };

// PUSH 的週期「M每月」→「每月」
function pushCycleName_(v) {
  return noteItemNorm_(v).replace(/^[0-9A-Z]+(?=每)/, '') || '每月';
}

// 打禱告卡 API（完成、改週期），完成後清快取讓大家馬上看到新日期（今日完成數由禱告卡那邊記）
function pushPublicCall_(params) {
  const qs = Object.keys(params).map(k => k + '=' + encodeURIComponent(params[k])).join('&');
  const res = UrlFetchApp.fetch(PUSH_PUBLIC_API_URL_ + '?' + qs, { muteHttpExceptions: true, followRedirects: true });
  let d;
  try { d = JSON.parse(res.getContentText()); } catch (e) { throw new Error('PUSH 沒有回應，請稍後再試'); }
  if (!d || d.error || d.success === false) throw new Error('PUSH 失敗：' + ((d && d.error) || '沒有成功'));
  CacheService.getScriptCache().remove(PUSH_PUBLIC_CACHE_KEY_);
  return d;
}

function readPushPublicPrayers_(fresh) {
  const cache = CacheService.getScriptCache();
  if (!fresh) {
    const hit = cache.get(PUSH_PUBLIC_CACHE_KEY_);
    if (hit) { try { return JSON.parse(hit); } catch (e) {} }
  }
  try {
    const url = PUSH_PUBLIC_API_URL_ + '?action=getItemsByTag&all=true&tag=' + encodeURIComponent(PUSH_PUBLIC_WORD_);
    const res = UrlFetchApp.fetch(url, { muteHttpExceptions: true, followRedirects: true });
    const d = JSON.parse(res.getContentText());
    const seen = {};
    const list = (d.items || []).map(x => ({ row: x.row, text: noteItemNorm_(x.text), cycle: noteItemNorm_(x.cycle), dateText: noteItemNorm_(x.dateText) }))
      .filter(x => x.text && x.text.indexOf(PUSH_PUBLIC_WORD_) !== -1 && !seen[x.text] && (seen[x.text] = true))
      .map(x => ({ id: PUSH_PUBLIC_ID_PREFIX_ + x.text, row: x.row, text: x.text, cycle: x.cycle, dateText: x.dateText }));
    cache.put(PUSH_PUBLIC_CACHE_KEY_, JSON.stringify(list), 300);
    return list;
  } catch (err) {
    console.log('讀 PUSH 公禱失敗：' + err);
    return [];
  }
}

function requirePushPublic_(id) {
  let pu = readPushPublicPrayers_().filter(x => x.id === id)[0];
  if (!pu) pu = readPushPublicPrayers_(true).filter(x => x.id === id)[0];
  if (!pu) throw new Error('這則 PUSH 公禱已經不在了，請重新整理');
  return { id: pu.id, owner: 'PUSH', kind: 'push', text: pu.text, row: pu.row };
}

// 改 PUSH 公禱的文字（寫回 PUSH）：拿掉「公禱」兩個字＝從大家的公禱分頁清掉
function updatePushPublicText_(viewer, id, value) {
  viewer = noteItemNorm_(viewer);
  if (viewer !== PUSH_PUBLIC_OWNER_) throw new Error('只有' + PUSH_PUBLIC_OWNER_ + '能改 PUSH 的公禱');
  const text = noteItemNorm_(value);
  if (!text) throw new Error('文字不能空白');
  const pu = requirePushPublic_(noteItemNorm_(id));
  if (text === pu.text) return { success: true, id: pu.id, text: text, stillPublic: true };
  const url = PUSH_PUBLIC_API_URL_ + '?action=updateTextByRow&row=' + pu.row
    + '&expect=' + encodeURIComponent(pu.text) + '&value=' + encodeURIComponent(text);
  const res = UrlFetchApp.fetch(url, { muteHttpExceptions: true, followRedirects: true });
  let d;
  try { d = JSON.parse(res.getContentText()); } catch (e) { throw new Error('PUSH 沒有回應，請稍後再試'); }
  if (d && d.error) throw new Error('PUSH 改文字失敗：' + d.error);
  CacheService.getScriptCache().remove(PUSH_PUBLIC_CACHE_KEY_);
  const stillPublic = text.indexOf(PUSH_PUBLIC_WORD_) !== -1;
  return { success: true, id: stillPublic ? PUSH_PUBLIC_ID_PREFIX_ + text : '', text: text, stillPublic: stillPublic };
}


// ===== 每週五 18:00（台灣時間）清空公禱（2026-12-29） =====
// 清空＝「公禱」分頁裡不是指定代禱的列全部搬到「公禱封存」分頁（保留何時加入、何時清掉），
// PUSH 的公禱把文字裡的「公禱」兩個字（連同引號）拿掉寫回 PUSH。指定代禱（F 欄有值）不動。
// 時機：每次有人讀公禱時檢查「上一個週五 18:00」之後清過沒有，沒有就馬上清（所以 18:00 一過打開就是空的）；
// 另外裝一個每週五 18～19 點的觸發器（沒人打開也會清）。第一次部署只記時間、不清。
const PUBLIC_CLEAR_LAST_KEY_ = 'PUBLIC_PRAYER_LAST_CLEAR';
const PUBLIC_CLEAR_TRIGGER_KEY_ = 'PUBLIC_PRAYER_CLEAR_TRIGGER_V1';
const PUBLIC_CLEAR_HANDLER_ = 'weeklyClearPublicPrayers';
const PUBLIC_ARCHIVE_SHEET_NAME = '公禱封存';

// 現在之前最近的一個「週五 18:00（台灣時間）」
function lastPublicClearBoundary_(now) {
  const TW = 8 * 3600 * 1000;
  const t = new Date(now.getTime() + TW);
  const back = (t.getUTCDay() - 5 + 7) % 7;
  let b = Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate() - back, 18) - TW;
  if (b > now.getTime()) b -= 7 * 86400000;
  return new Date(b);
}

function ensurePublicClearTrigger_() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty(PUBLIC_CLEAR_TRIGGER_KEY_)) return;
  setupPublicPrayerClearTrigger();
  props.setProperty(PUBLIC_CLEAR_TRIGGER_KEY_, '1');
}

// 觸發器被刪掉時，可在編輯器手動執行這個重建
function setupPublicPrayerClearTrigger() {
  ScriptApp.getProjectTriggers().forEach(t => {
    if (t.getHandlerFunction() === PUBLIC_CLEAR_HANDLER_) ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger(PUBLIC_CLEAR_HANDLER_)
    .timeBased().onWeekDay(ScriptApp.WeekDay.FRIDAY).atHour(18).inTimezone('Asia/Taipei').create();
}

function weeklyClearPublicPrayers() {
  clearPublicPrayersIfDue_();
}

function clearPublicPrayersIfDue_() {
  const props = PropertiesService.getScriptProperties();
  const now = new Date();
  const lastRaw = props.getProperty(PUBLIC_CLEAR_LAST_KEY_);
  if (!lastRaw) { // 第一次：只記時間
    props.setProperty(PUBLIC_CLEAR_LAST_KEY_, now.toISOString());
    try { ensurePublicClearTrigger_(); } catch (err) { console.log('建立公禱清空觸發器失敗：' + err); }
    return { cleared: false };
  }
  // 補跑 12/25 那次（2026-12-29 使用者要求，功能 12/29 才上線）：只清 12/25 18:00 前加入的
  if (!props.getProperty(PUBLIC_CATCHUP_KEY_)) {
    return withGroupLock_(() => {
      if (props.getProperty(PUBLIC_CATCHUP_KEY_)) return { cleared: false };
      const cutoff = new Date('2026-12-25T10:00:00Z'); // 台灣 12/25 18:00
      const result = clearPublicPrayersNow_(now, cutoff);
      props.setProperty(PUBLIC_CATCHUP_KEY_, now.toISOString());
      console.log('補跑 12/25 公禱清空：Prayerbook ' + result.rows + ' 張、PUSH ' + result.push + ' 條');
      return Object.assign({ cleared: true }, result);
    });
  }
  const boundary = lastPublicClearBoundary_(now);
  if (new Date(lastRaw).getTime() >= boundary.getTime()) return { cleared: false };
  return withGroupLock_(() => {
    const again = props.getProperty(PUBLIC_CLEAR_LAST_KEY_);
    if (again && new Date(again).getTime() >= boundary.getTime()) return { cleared: false };
    const result = clearPublicPrayersNow_(now);
    props.setProperty(PUBLIC_CLEAR_LAST_KEY_, now.toISOString());
    try { ensurePublicClearTrigger_(); } catch (err) { console.log('建立公禱清空觸發器失敗：' + err); }
    console.log('公禱每週清空：Prayerbook ' + result.rows + ' 張、PUSH ' + result.push + ' 條');
    return Object.assign({ cleared: true }, result);
  });
}

function getPublicArchiveSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(PUBLIC_ARCHIVE_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(PUBLIC_ARCHIVE_SHEET_NAME);
    sheet.getRange(1, 1, 1, 6).setValues([['代碼', '提出者', '類型', '內容', '加入時間', '清空時間']]);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

// 清空時已在的 PUSH 公禱（代碼＝push｜文字），之後不再出現在公禱分頁；PUSH 那列本身不動。
// 新加「公禱」的條目（或文字改過的）代碼不同，會照常出現。每次清空整份換掉。
const PUSH_CLEARED_KEY_ = 'PUBLIC_PUSH_CLEARED';
const PUBLIC_CATCHUP_KEY_ = 'PUBLIC_PRAYER_CATCHUP_1225';
function readPushCleared_() {
  const map = {};
  try { JSON.parse(PropertiesService.getScriptProperties().getProperty(PUSH_CLEARED_KEY_) || '[]').forEach(id => { map[id] = 1; }); } catch (e) {}
  return map;
}

// 不管時間，馬上清空（手動要清也可以在編輯器執行 clearPublicPrayersNow_）
// cutoff（選填）：只清這個時間以前加入的（補跑用）；PUSH 沒有加入時間，一律清
function clearPublicPrayersNow_(now, cutoff) {
  now = now || new Date();
  const sheet = getPublicPrayerSheet_();
  const hits = readPublicPrayers_(sheet).filter(en => !en.target &&
    (!cutoff || !(en.addedAt instanceof Date) || en.addedAt.getTime() < cutoff.getTime()));
  const archive = [];
  hits.forEach(en => archive.push([en.id, en.owner, en.kind, en.text, en.addedAt, now]));
  // PUSH 的公禱不改 PUSH 文字（2026-12-29 使用者指定），只記下這些條目從公禱分頁隱藏
  const cleared = {};
  let push = 0;
  readPushPublicPrayers_(true).forEach(pu => {
    cleared[pu.id] = 1;
    archive.push([pu.id, 'PUSH', 'push', pu.text, '', now]);
    push++;
  });
  PropertiesService.getScriptProperties().setProperty(PUSH_CLEARED_KEY_, JSON.stringify(Object.keys(cleared)));
  if (archive.length) {
    const a = getPublicArchiveSheet_();
    a.getRange(a.getLastRow() + 1, 1, archive.length, 6).setValues(archive);
  }
  hits.sort((x, y) => y.r - x.r).forEach(en => sheet.deleteRow(en.r));
  CacheService.getScriptCache().remove(PUSH_PUBLIC_CACHE_KEY_);
  return { rows: hits.length, push: push };
}
