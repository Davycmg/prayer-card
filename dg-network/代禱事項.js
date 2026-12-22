// ========== 代禱事項：網絡禱告的備註依換行拆成一張一張卡片（all.html「🌿 事項」，2026-12-06） ==========
// 備註（「表單回覆 1」D 欄）是事項文字的唯一來源：備註每一行（去掉空白行、同一人重複的行只算一次）＝一個事項。
// 所以在網絡卡片改備註，事項卡片下次載入就跟著變；在事項卡片改文字／刪除，也是直接改備註裡那一行。
//
// 每個事項自己的週期與日期存在「代禱事項」分頁（第一次用自動建立），一列＝姓名 × 事項：
//   A 代禱對象（姓名）  B 事項（備註裡那一行）  C 週期（空白＝沿用這個人的週期）  D 本次代禱  E 下次代禱
// - 還沒有紀錄的事項：跟著這個人的「下次代禱」（主表 G 欄）出現，第一次完成／改週期才建這一列。
// - 事項完成只改這個分頁，不動主表 F／G 欄（姓名卡片照舊自己完成）。
// - 備註裡已經刪掉的行，這裡的紀錄會留著但不再顯示（之後同一行文字加回來會接續原本的日期）。
// - 只有選定的人（NOTE_ITEM_SELECTED）的事項進 all.html；每個人都有自己的個人頁 person.html?name=姓名。

const NOTE_ITEM_SHEET_NAME = '代禱事項';
const NOTE_ITEM_COL = { NAME: 1, TEXT: 2, CYCLE: 3, THIS: 4, NEXT: 5 };

function getNoteItemSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(NOTE_ITEM_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(NOTE_ITEM_SHEET_NAME);
    sheet.getRange(1, 1, 1, 5).setValues([['代禱對象', '事項', '週期（空白＝沿用此人週期）', '本次代禱', '下次代禱']]);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function noteItemNorm_(s) {
  return String(s || '').replace(/\s+/g, ' ').trim();
}

// 備註 → 事項清單（依出現順序、去掉空白行與重複）
function splitNoteLines_(note) {
  const out = [];
  String(note || '').split(/\r?\n/).forEach(line => {
    const t = noteItemNorm_(line);
    if (t && out.indexOf(t) === -1) out.push(t);
  });
  return out;
}

function noteItemKey_(name, text) {
  return noteItemNorm_(name) + '\u0001' + noteItemNorm_(text);
}

// 讀「代禱事項」分頁：key → { r, name, text, cycle, thisVal, nextVal }
function readNoteItemRows_(sheet) {
  const map = {};
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return map;
  sheet.getRange(2, 1, lastRow - 1, 5).getValues().forEach((v, i) => {
    const name = noteItemNorm_(v[0]);
    const text = noteItemNorm_(v[1]);
    if (!name || !text) return;
    const key = noteItemKey_(name, text);
    if (map[key]) return; // 重複的列只認第一列
    map[key] = { r: i + 2, name: name, text: text, cycle: noteItemNorm_(v[2]), thisVal: v[3], nextVal: v[4] };
  });
  return map;
}

// 主表每個人（同名合併）：姓名 → { row（第一列）, name, cycle（最短）, lines, nextVal（各列最早的下次代禱） }
function readNotePersons_() {
  const sheet = getSheet_();
  const lastRow = sheet.getLastRow();
  const persons = {};
  const order = [];
  if (lastRow < 2) return { persons: persons, order: order };
  sheet.getRange(2, 1, lastRow - 1, 7).getValues().forEach((v, i) => {
    const name = noteItemNorm_(v[COL.NAME - 1]);
    if (!name) return;
    let p = persons[name];
    if (!p) {
      p = persons[name] = { row: i + 2, name: name, cycles: [], lines: [], nextVal: v[COL.NEXT - 1] };
      order.push(name);
    } else if (isDueToday_(v[COL.NEXT - 1])) {
      p.nextVal = v[COL.NEXT - 1]; // 同名的列只要有一列到期，這個人就算到期（跟 getAllItems_ 一致）
    }
    const cycle = noteItemNorm_(v[COL.CYCLE - 1]);
    if (cycle && p.cycles.indexOf(cycle) === -1) p.cycles.push(cycle);
    splitNoteLines_(v[COL.NOTE - 1]).forEach(t => { if (p.lines.indexOf(t) === -1) p.lines.push(t); });
  });
  order.forEach(name => {
    const p = persons[name];
    p.cycle = p.cycles.length > 1 ? pickShortestCycle_(p.cycles) : (p.cycles[0] || '');
  });
  return { persons: persons, order: order };
}

function formatNoteItemDate_(v) {
  return v instanceof Date && !isNaN(v.getTime()) ? Utilities.formatDate(v, Session.getScriptTimeZone(), 'yyyy/MM/dd') : '';
}

// ===== 哪些人的事項進 all.html（2026-12-06）=====
// 預設沒有人：只有選定的人，事項卡片才出現在 all.html；其他人用自己的個人頁（person.html?name=姓名）禱告整理。
// 名單存在文件屬性 NOTE_ITEM_SELECTED（JSON 陣列，正規化後的姓名）。
const NOTE_ITEM_SELECTED_KEY_ = 'NOTE_ITEM_SELECTED';
function getNoteItemSelected_() {
  try {
    const list = JSON.parse(PropertiesService.getDocumentProperties().getProperty(NOTE_ITEM_SELECTED_KEY_) || '[]');
    return Array.isArray(list) ? list.map(noteItemNorm_).filter(Boolean) : [];
  } catch (e) {
    return [];
  }
}
function saveNoteItemSelected_(list) {
  PropertiesService.getDocumentProperties().setProperty(NOTE_ITEM_SELECTED_KEY_, JSON.stringify(list));
}
// on：'1'／'true' 加入，其他拿掉。回傳原本有沒有選（復原用）與最新名單
function setNoteItemSelected_(name, on) {
  name = noteItemNorm_(name);
  if (!name) throw new Error('姓名不能空白');
  const want = on === true || on === '1' || on === 'true';
  return withGroupLock_(() => {
    const list = getNoteItemSelected_();
    const was = list.indexOf(name) !== -1;
    if (want && !was) list.push(name);
    if (!want && was) list.splice(list.indexOf(name), 1);
    saveNoteItemSelected_(list);
    return { success: true, name: name, selected: want, oldValue: was ? '1' : '0', list: list };
  });
}

// ===== 群組（2026-12-07）：幾個人合成一組，person.html?group=群組名 一起禱告 =====
// 存在文件屬性 NOTE_ITEM_GROUPS：[{ name: 群組名, members: [姓名…] }]（依建立順序）
const NOTE_ITEM_GROUPS_KEY_ = 'NOTE_ITEM_GROUPS';
function getNoteItemGroups_() {
  try {
    const list = JSON.parse(PropertiesService.getDocumentProperties().getProperty(NOTE_ITEM_GROUPS_KEY_) || '[]');
    return Array.isArray(list) ? list.filter(g => g && noteItemNorm_(g.name)).map(g => ({
      name: noteItemNorm_(g.name),
      members: (Array.isArray(g.members) ? g.members : []).map(noteItemNorm_).filter((m, i, a) => m && a.indexOf(m) === i)
    })) : [];
  } catch (e) {
    return [];
  }
}
function saveNoteItemGroups_(groups) {
  PropertiesService.getDocumentProperties().setProperty(NOTE_ITEM_GROUPS_KEY_, JSON.stringify(groups));
}
// 建立／修改群組：members 是 JSON 陣列；oldName 有帶就是改名（找不到 oldName 當新建）。回傳原本的內容給復原用
function saveNoteItemGroup_(name, membersJson, oldName) {
  name = noteItemNorm_(name);
  oldName = noteItemNorm_(oldName) || name;
  if (!name) throw new Error('群組名稱不能空白');
  let members;
  try { members = JSON.parse(membersJson || '[]'); } catch (e) { throw new Error('成員格式錯誤'); }
  members = (Array.isArray(members) ? members : []).map(noteItemNorm_).filter((m, i, a) => m && a.indexOf(m) === i);
  if (!members.length) throw new Error('群組至少要有一個人');
  return withGroupLock_(() => {
    const groups = getNoteItemGroups_();
    const idx = groups.findIndex(g => g.name === oldName);
    if (name !== oldName && groups.some(g => g.name === name)) throw new Error('已經有叫「' + name + '」的群組');
    const old = idx === -1 ? null : groups[idx];
    if (idx === -1) groups.push({ name: name, members: members });
    else groups[idx] = { name: name, members: members };
    saveNoteItemGroups_(groups);
    return { success: true, group: { name: name, members: members }, old: old, groups: groups };
  });
}
function deleteNoteItemGroup_(name) {
  name = noteItemNorm_(name);
  return withGroupLock_(() => {
    const groups = getNoteItemGroups_();
    const old = groups.find(g => g.name === name) || null;
    saveNoteItemGroups_(groups.filter(g => g.name !== name));
    return { success: true, old: old };
  });
}

// 所有人（管理頁用）：姓名、事項數、今天到期幾項、有沒有選進 all.html
function getNoteItemPeople_() {
  const data = readNotePersons_();
  const state = readNoteItemRows_(getNoteItemSheet_());
  const selected = getNoteItemSelected_();
  const people = data.order.map(name => {
    const p = data.persons[name];
    let due = 0;
    p.lines.forEach(text => { if (noteItemIsDue_(p, state[noteItemKey_(name, text)])) due++; });
    return { name: name, total: p.lines.length, due: due, cycle: p.cycle, selected: selected.indexOf(name) !== -1 };
  });
  return { people: people, selected: selected, groups: getNoteItemGroups_() };
}

function noteItemIsDue_(p, s) {
  const nextVal = s && s.nextVal !== '' && s.nextVal !== null ? s.nextVal : p.nextVal;
  return isDueToday_(nextVal);
}

// 今天要代禱的事項。
// scope='selected'（all.html）：只回選定的人；name＝某一個人（個人頁），all='1' 時連沒到期的也回（附 due、nextDate）。
// 都沒帶：全部的人（相容舊版前端）
// groupName＝某個群組（群組頁）：成員的事項，依成員順序
// selfPrayCycle＝自禱頁（?k=）用：沒有自己週期的事項改用這個週期（預設每天），
// 還沒有紀錄的事項今天就出現（不跟著這個人的下次日期）
const SELF_PRAY_DEFAULT_CYCLE_ = '每天';

function getNoteItems_(scope, onlyName, includeAll, groupName, selfPrayCycle) {
  const data = readNotePersons_();
  const state = readNoteItemRows_(getNoteItemSheet_());
  const selected = getNoteItemSelected_();
  onlyName = noteItemNorm_(onlyName);
  if (onlyName && !data.persons[onlyName]) throw new Error('找不到「' + onlyName.slice(0, 30) + '」，可能已被刪除或改名');
  let group = null;
  if (noteItemNorm_(groupName)) {
    group = getNoteItemGroups_().find(g => g.name === noteItemNorm_(groupName));
    if (!group) throw new Error('找不到群組「' + noteItemNorm_(groupName).slice(0, 30) + '」');
  }
  const order = group ? group.members.filter(m => data.persons[m]) : data.order;
  const showAll = includeAll === true || includeAll === '1' || includeAll === 'true';
  const items = [];
  order.forEach(name => {
    if (onlyName && name !== onlyName) return;
    if (!onlyName && !group && scope === 'selected' && selected.indexOf(name) === -1) return;
    const p = data.persons[name];
    p.lines.forEach(text => {
      const s = state[noteItemKey_(name, text)];
      const hasNext = s && s.nextVal !== '' && s.nextVal !== null;
      const nextVal = hasNext ? s.nextVal : (selfPrayCycle ? new Date() : p.nextVal);
      const due = isDueToday_(nextVal);
      if (!due && !showAll) return;
      const personCycle = selfPrayCycle || p.cycle;
      items.push({
        name: name, text: text, row: p.row,
        cycle: (s && s.cycle) || personCycle, ownCycle: !!(s && s.cycle), personCycle: personCycle,
        lastDate: s ? formatNoteItemDate_(s.thisVal) : '',
        due: due, nextDate: formatNoteItemDate_(nextVal)
      });
    });
  });
  return {
    items: items, total: items.length, selected: selected,
    group: group ? { name: group.name, members: group.members, missing: group.members.filter(m => !data.persons[m]) } : undefined
  };
}

// 個人頁「新增事項」：在這個人（第一列）備註最後加一行。已經有同樣的行就不重複加
function addNoteItem_(name, text) {
  name = noteItemNorm_(name);
  text = noteItemNorm_(text);
  if (!name || !text) throw new Error('姓名和事項都要有');
  return withGroupLock_(() => {
    const p = readNotePersons_().persons[name];
    if (!p) throw new Error('找不到「' + name.slice(0, 30) + '」，可能已被刪除或改名');
    if (p.lines.indexOf(text) !== -1) return { success: true, existed: true };
    const cell = getSheet_().getRange(p.row, COL.NOTE);
    const old = String(cell.getValue() || '');
    cell.setValue(old.replace(/\s+$/, '') ? old.replace(/\s+$/, '') + '\n' + text : text);
    return { success: true, existed: false };
  });
}

// 確認這個人的備註裡真的有這一行（避免對已經改掉的事項操作）
function requireNoteItem_(name, text) {
  name = noteItemNorm_(name);
  text = noteItemNorm_(text);
  if (!name || !text) throw new Error('姓名和事項都要有');
  const p = readNotePersons_().persons[name];
  if (!p) throw new Error('找不到「' + name.slice(0, 30) + '」，可能已被刪除或改名');
  if (p.lines.indexOf(text) === -1) throw new Error('「' + name.slice(0, 20) + '」的備註裡已經沒有「' + text.slice(0, 30) + '」，可能剛被改過，請重新整理');
  return p;
}

// 找事項紀錄列，沒有就新增一列（週期空白＝沿用此人週期）
function ensureNoteItemRow_(sheet, name, text) {
  const key = noteItemKey_(name, text);
  const s = readNoteItemRows_(sheet)[key];
  if (s) return s;
  sheet.appendRow([noteItemNorm_(name), noteItemNorm_(text), '', '', '']);
  return readNoteItemRows_(sheet)[key];
}

function completeNoteItem_(name, text, selfPrayCycle) {
  return withGroupLock_(() => {
    const p = requireNoteItem_(name, text);
    const sheet = getNoteItemSheet_();
    const s = ensureNoteItemRow_(sheet, name, text);
    const cycle = s.cycle || selfPrayCycle || p.cycle;
    const now = new Date();
    let base = s.nextVal;
    if (!selfPrayCycle && (!(base instanceof Date) || isNaN(base.getTime()))) base = p.nextVal;
    if (!(base instanceof Date) || isNaN(base.getTime())) base = now;
    let next = computeNextDate_(base, cycle);
    let guard = 0;
    while (next <= now && guard < 500) {
      next = computeNextDate_(next, cycle);
      guard++;
    }
    const oldThis = serializeCell_(s.thisVal);
    const oldNext = serializeCell_(s.nextVal);
    sheet.getRange(s.r, NOTE_ITEM_COL.THIS).setValue(now).setNumberFormat('yyyy/MM/dd HH:mm:ss');
    sheet.getRange(s.r, NOTE_ITEM_COL.NEXT).setValue(next).setNumberFormat('yyyy/MM/dd HH:mm:ss');
    recordPrayerCompleted_();
    return { success: true, oldThis: oldThis, oldNext: oldNext, newDate: formatNoteItemDate_(next) };
  });
}

function undoCompleteNoteItem_(name, text, oldThis, oldNext) {
  return withGroupLock_(() => {
    const sheet = getNoteItemSheet_();
    const s = readNoteItemRows_(sheet)[noteItemKey_(name, text)];
    if (!s) throw new Error('找不到這個事項的紀錄，可能已被刪除');
    sheet.getRange(s.r, NOTE_ITEM_COL.THIS).setValue(deserializeCell_(oldThis));
    sheet.getRange(s.r, NOTE_ITEM_COL.NEXT).setValue(deserializeCell_(oldNext));
    const props = PropertiesService.getDocumentProperties();
    const today = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
    if (props.getProperty(PRAYER_PROGRESS_DATE_KEY_) === today) {
      const count = parseInt(props.getProperty(PRAYER_PROGRESS_COUNT_KEY_) || '0', 10);
      props.setProperty(PRAYER_PROGRESS_COUNT_KEY_, String(Math.max(0, count - 1)));
    }
    return { success: true };
  });
}

// 改事項週期；value 空白＝改回沿用此人週期。回傳舊值（空白＝原本沿用）給復原用
function setNoteItemCycle_(name, text, value) {
  const key = (value || '').toString().trim().toUpperCase();
  const cycle = CYCLE_MAP[key] || noteItemNorm_(value);
  return withGroupLock_(() => {
    requireNoteItem_(name, text);
    const sheet = getNoteItemSheet_();
    const s = ensureNoteItemRow_(sheet, name, text);
    sheet.getRange(s.r, NOTE_ITEM_COL.CYCLE).setValue(cycle);
    return { success: true, oldValue: s.cycle };
  });
}

// 把主表裡這個人備註中等於 text 的那一行換成 newLines（空陣列＝刪掉那一行）。
// 同名有好幾列時，每一列都改。回傳 { index（這一行在合併後清單裡的位置）, changedRows }
function rewriteNoteLine_(name, text, newLines) {
  const sheet = getSheet_();
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) throw new Error('找不到「' + name + '」');
  const want = noteItemNorm_(text);
  const names = sheet.getRange(2, COL.NAME, lastRow - 1, 1).getValues();
  const notes = sheet.getRange(2, COL.NOTE, lastRow - 1, 1).getValues();
  let changedRows = 0;
  for (let i = 0; i < names.length; i++) {
    if (noteItemNorm_(names[i][0]) !== name) continue;
    const lines = String(notes[i][0] || '').split(/\r?\n/);
    const out = [];
    let hit = false;
    lines.forEach(line => {
      if (noteItemNorm_(line) === want) {
        if (!hit) newLines.forEach(n => out.push(n));
        hit = true;
      } else {
        out.push(line);
      }
    });
    if (!hit) continue;
    sheet.getRange(i + 2, COL.NOTE).setValue(out.join('\n'));
    changedRows++;
  }
  if (!changedRows) throw new Error('「' + name.slice(0, 20) + '」的備註裡已經沒有「' + want.slice(0, 30) + '」，可能剛被改過，請重新整理');
  return changedRows;
}

// 事項卡片改文字：改備註裡那一行，紀錄列跟著改名（日期、週期保留）
function renameNoteItem_(name, oldText, newText) {
  name = noteItemNorm_(name);
  oldText = noteItemNorm_(oldText);
  newText = noteItemNorm_(newText);
  if (!newText) throw new Error('事項不能是空白（要刪掉請按刪除）');
  if (newText === oldText) return { success: true, oldValue: oldText };
  return withGroupLock_(() => {
    const p = requireNoteItem_(name, oldText);
    if (p.lines.indexOf(newText) !== -1) throw new Error('「' + name.slice(0, 20) + '」的備註裡已經有「' + newText.slice(0, 30) + '」');
    rewriteNoteLine_(name, oldText, [newText]);
    const sheet = getNoteItemSheet_();
    const rows = readNoteItemRows_(sheet);
    const s = rows[noteItemKey_(name, oldText)];
    if (s && !rows[noteItemKey_(name, newText)]) sheet.getRange(s.r, NOTE_ITEM_COL.TEXT).setValue(newText);
    renamePublicPrayerText_(name, '事項', oldText, newText); // 📢 公禱跟著改（公禱.js）
    return { success: true, oldValue: oldText };
  });
}

// 事項卡片刪除：從備註拿掉那一行、刪掉紀錄列。回傳復原需要的資料
function deleteNoteItem_(name, text) {
  name = noteItemNorm_(name);
  text = noteItemNorm_(text);
  return withGroupLock_(() => {
    const p = requireNoteItem_(name, text);
    const index = p.lines.indexOf(text);
    rewriteNoteLine_(name, text, []);
    const sheet = getNoteItemSheet_();
    const s = readNoteItemRows_(sheet)[noteItemKey_(name, text)];
    let state = '';
    if (s) {
      state = JSON.stringify([s.cycle, serializeCell_(s.thisVal), serializeCell_(s.nextVal)]);
      sheet.deleteRow(s.r);
    }
    removePublicPrayersOf_(name, '事項', text); // 📢 公禱一起拿掉（公禱.js）
    return { success: true, index: index, state: state };
  });
}

// 復原刪除：把這一行插回這個人（第一列）備註原本的位置，紀錄列加回來
function restoreNoteItem_(name, text, index, stateJson) {
  name = noteItemNorm_(name);
  text = noteItemNorm_(text);
  return withGroupLock_(() => {
    const p = readNotePersons_().persons[name];
    if (!p) throw new Error('找不到「' + name.slice(0, 30) + '」，可能已被刪除或改名');
    if (p.lines.indexOf(text) === -1) {
      const cell = getSheet_().getRange(p.row, COL.NOTE);
      const lines = String(cell.getValue() || '').split(/\r?\n/);
      if (lines.length === 1 && !noteItemNorm_(lines[0])) lines.length = 0;
      // index 是合併後（去空白行）清單的位置，換算回這一列實際的行
      let pos = lines.length;
      let count = 0;
      const want = parseInt(index, 10);
      if (!isNaN(want)) {
        for (let i = 0; i < lines.length; i++) {
          if (count === want) { pos = i; break; }
          if (noteItemNorm_(lines[i])) count++;
        }
      }
      lines.splice(pos, 0, text);
      cell.setValue(lines.join('\n'));
    }
    if (stateJson) {
      const st = JSON.parse(stateJson);
      const sheet = getNoteItemSheet_();
      if (!readNoteItemRows_(sheet)[noteItemKey_(name, text)]) {
        sheet.appendRow([name, text, st[0] || '', deserializeCell_(st[1]), deserializeCell_(st[2])]);
      }
    }
    return { success: true };
  });
}

// 改姓名時（updateNameByRow_）紀錄列一起改，不然事項的日期會掉
function renameNoteItemPerson_(oldName, newName) {
  oldName = noteItemNorm_(oldName);
  newName = noteItemNorm_(newName);
  if (!oldName || !newName || oldName === newName) return 0;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(NOTE_ITEM_SHEET_NAME) || getNoteItemSheet_();
  let n = 0;
  renameNoteItemShareToken_(oldName, newName);
  renamePublicPrayerOwner_(oldName, newName); // 📢 公禱、自禱名單（公禱.js）
  const selected = getNoteItemSelected_();
  if (selected.indexOf(oldName) !== -1) {
    selected[selected.indexOf(oldName)] = newName;
    saveNoteItemSelected_(selected.filter((x, i) => selected.indexOf(x) === i));
  }
  const groups = getNoteItemGroups_();
  let groupChanged = false;
  groups.forEach(g => g.members = g.members.map(m => {
    if (m !== oldName) return m;
    groupChanged = true;
    return newName;
  }).filter((m, i, a) => a.indexOf(m) === i));
  if (groupChanged) saveNoteItemGroups_(groups);
  if (sheet.getLastRow() < 2) return n;
  const names = sheet.getRange(2, NOTE_ITEM_COL.NAME, sheet.getLastRow() - 1, 1).getValues();
  names.forEach((v, i) => {
    if (noteItemNorm_(v[0]) !== oldName) return;
    sheet.getRange(i + 2, NOTE_ITEM_COL.NAME).setValue(newName);
    n++;
  });
  return n;
}

// ===== 給本人的專屬連結（2026-12-07）：person.html?k=代碼 =====
// 把個人頁給本人自己禱告時，不能用 ?name=（改個名字就看到別人）。每個人一組隨機代碼，
// 存文件屬性 NOTE_ITEM_SHARE_TOKENS（{ 姓名: 代碼 }）。帶 k 的請求一律只能動那個人的事項。
const NOTE_ITEM_SHARE_KEY_ = 'NOTE_ITEM_SHARE_TOKENS';
// 帶 k 時允許的 action（本人頁用得到的）；其他（名單、群組、進 all.html…）一律拒絕
const NOTE_ITEM_TOKEN_ACTIONS_ = ['getNoteItems', 'addNoteItem', 'completeNoteItem', 'setNoteItemCycle', 'renameNoteItem', 'deleteNoteItem',
  'getPrayPeople', 'completePrayPerson', 'setPrayPersonCycle', 'addPrayPerson', 'removePrayPerson', // 👥 為人禱告（自禱名單.js）
  'getPublicPrayers', 'setPublicPrayer', 'completePublicPrayer', 'setPublicPrayerCycle', 'updatePushPublicText', // 📢 公禱（公禱.js）
  'getAssignedPrayers']; // 指定代禱：只能看指定給自己的（指定／取消只有管理者）
function getNoteItemShareTokens_() {
  try {
    const m = JSON.parse(PropertiesService.getDocumentProperties().getProperty(NOTE_ITEM_SHARE_KEY_) || '{}');
    return m && typeof m === 'object' && !Array.isArray(m) ? m : {};
  } catch (e) {
    return {};
  }
}
function saveNoteItemShareTokens_(m) {
  PropertiesService.getDocumentProperties().setProperty(NOTE_ITEM_SHARE_KEY_, JSON.stringify(m));
}
function newNoteItemToken_() {
  return Utilities.getUuid().replace(/-/g, '').slice(0, 20);
}
// 取得（沒有就建立）某人的代碼；reset='1' 換一組新的（舊連結立刻失效）
function getNoteItemShareToken_(name, reset) {
  name = noteItemNorm_(name);
  if (!name) throw new Error('姓名不能空白');
  return withGroupLock_(() => {
    if (!readNotePersons_().persons[name]) throw new Error('找不到「' + name.slice(0, 30) + '」');
    const m = getNoteItemShareTokens_();
    const isReset = reset === true || reset === '1' || reset === 'true';
    if (!m[name] || isReset) {
      m[name] = newNoteItemToken_();
      saveNoteItemShareTokens_(m);
    }
    return { success: true, name: name, k: m[name], reset: isReset };
  });
}
// 一次取多人的代碼（names 用換行分開；沒有就建立）：只讀一次試算表、一次鎖，比逐人呼叫快很多
function getNoteItemShareTokensBatch_(names) {
  const list = String(names || '').split('\n').map(noteItemNorm_).filter((n, i, a) => n && a.indexOf(n) === i).slice(0, 50);
  return withGroupLock_(() => {
    const persons = readNotePersons_().persons;
    const m = getNoteItemShareTokens_();
    const tokens = {};
    const errors = {};
    let changed = false;
    list.forEach(n => {
      if (!persons[n]) { errors[n] = '找不到「' + n.slice(0, 30) + '」'; return; }
      if (!m[n]) { m[n] = newNoteItemToken_(); changed = true; }
      tokens[n] = m[n];
    });
    if (changed) saveNoteItemShareTokens_(m);
    return { success: true, tokens: tokens, errors: errors };
  });
}
function nameFromNoteItemToken_(k) {
  k = String(k || '').trim();
  const m = getNoteItemShareTokens_();
  const name = Object.keys(m).find(n => m[n] === k);
  if (!k || !name) throw new Error('這個連結已失效，請跟分享給你的人要新的連結');
  return name;
}
function renameNoteItemShareToken_(oldName, newName) {
  const m = getNoteItemShareTokens_();
  if (!m[oldName]) return;
  m[newName] = m[oldName];
  delete m[oldName];
  saveNoteItemShareTokens_(m);
}

// handleGroupApi_ 不認得的 action 交給這裡，不是的話回 undefined
function handleNoteItemApi_(e, action) {
  const p = e.parameter;
  if (p.k !== undefined && p.k !== '') {
    if (NOTE_ITEM_TOKEN_ACTIONS_.indexOf(action) === -1) return { error: '這個連結不能做這個動作' };
    p.name = nameFromNoteItemToken_(p.k);
    delete p.group;
    delete p.scope;
    if (action === 'getNoteItems') {
      const r = getNoteItems_('', p.name, p.all, '', SELF_PRAY_DEFAULT_CYCLE_);
      return { items: r.items, total: r.total, name: p.name };
    }
    if (action === 'completeNoteItem') return completeNoteItem_(p.name, p.text, SELF_PRAY_DEFAULT_CYCLE_);
  }
  switch (action) {
    case 'getNoteItemShareTokensBatch': return getNoteItemShareTokensBatch_(p.names);
    case 'getNoteItemShareToken': return getNoteItemShareToken_(p.name, p.reset);
    case 'getNoteItems': return getNoteItems_(p.scope, p.name, p.all, p.group);
    case 'getNoteItemGroups': return { groups: getNoteItemGroups_() };
    case 'saveNoteItemGroup': return saveNoteItemGroup_(p.group, p.members, p.oldName);
    case 'deleteNoteItemGroup': return deleteNoteItemGroup_(p.group);
    case 'getNoteItemPeople': return getNoteItemPeople_();
    case 'setNoteItemSelected': return setNoteItemSelected_(p.name, p.on);
    case 'addNoteItem': return addNoteItem_(p.name, p.text);
    case 'completeNoteItem': return completeNoteItem_(p.name, p.text);
    case 'undoCompleteNoteItem': return undoCompleteNoteItem_(p.name, p.text, p.oldThis, p.oldNext);
    case 'setNoteItemCycle': return setNoteItemCycle_(p.name, p.text, p.value);
    case 'renameNoteItem': return renameNoteItem_(p.name, p.text, p.value);
    case 'deleteNoteItem': return deleteNoteItem_(p.name, p.text);
    case 'getPrayPeople': return getPrayPeople_(p.name);
    case 'completePrayPerson': return completePrayPerson_(p.name, p.label);
    case 'setPrayPersonCycle': return setPrayPersonCycle_(p.name, p.label, p.value);
    case 'addPrayPerson': return addPrayPerson_(p.name, p.label);
    case 'removePrayPerson': return removePrayPerson_(p.name, p.label);
    case 'getPublicPrayers': return getPublicPrayers_(p.name);
    case 'setPublicPrayer': return setPublicPrayer_(p.name, p.kind, p.text, p.on);
    case 'completePublicPrayer': return completePublicPrayer_(p.name, p.id);
    case 'setPublicPrayerCycle': return setPublicPrayerCycle_(p.name, p.id, p.value);
    case 'updatePushPublicText': return updatePushPublicText_(p.name, p.id, p.value);
    case 'getAssignedPrayers': return getAssignedPrayers_(p.name);
    case 'assignPrayerPerson': return assignPrayerPerson_(p.name, p.target, p.on);
    case 'assignPrayerItem': return assignPrayerItem_(p.name, p.text, p.target, p.on);
    case 'getPrayerAssignments': return getPrayerAssignments_(p.name);
    case 'restoreNoteItem': return restoreNoteItem_(p.name, p.text, p.index, p.state);
    default: return undefined;
  }
}

// ── 自禱頁的 Google 網址（2026-12-09）──
// <部署網址>?view=self&k=代碼：從 GitHub Pages 抓 person.html（同一份程式，只改一處），
// 把 ?k= 用 window.__PERSON_QS 注入（HtmlService 的 iframe 讀不到外層網址參數）。
const SELF_PRAY_SOURCE_URL_ = 'https://davycmg.github.io/prayer-card/person.html';
function serveSelfPrayPage_(e) {
  const k = String((e && e.parameter && e.parameter.k) || '').trim();
  const page = (title, body) => HtmlService.createHtmlOutput(
    '<div style="font-family:sans-serif;padding:24px;text-align:center;color:#555">' + body + '</div>')
    .setTitle(title).addMetaTag('viewport', 'width=device-width, initial-scale=1');
  if (!/^[A-Za-z0-9_-]{6,64}$/.test(k)) return page('自禱頁', '這個連結不完整，請跟分享給你的人要新的連結。');
  let name;
  try { name = nameFromNoteItemToken_(k); } catch (err) { return page('自禱頁', err.message); }

  const html = fetchSelfPraySource_();
  if (!html) return page('自禱頁', '頁面暫時載入失敗，請稍後重新整理。');
  const inject = '<script>window.__PERSON_QS = ' + JSON.stringify('?k=' + k) + ';</script>';
  const out = html.replace(/<script/i, inject + '<script');
  return HtmlService.createHtmlOutput(out)
    .setTitle('Prayerbook・' + name)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}
// 快取 10 分鐘（改了 person.html 最多 10 分鐘後生效）；抓失敗時用 6 小時的備份
function fetchSelfPraySource_() {
  const cache = CacheService.getScriptCache();
  const fresh = cache.get('selfPrayHtml');
  if (fresh) return fresh;
  try {
    const res = UrlFetchApp.fetch(SELF_PRAY_SOURCE_URL_ + '?t=' + Date.now(), { muteHttpExceptions: true });
    if (res.getResponseCode() === 200) {
      const text = res.getContentText('UTF-8');
      if (text.length < 95000) {
        cache.put('selfPrayHtml', text, 600);
        cache.put('selfPrayHtmlBackup', text, 21600);
      }
      return text;
    }
    console.log('抓 person.html 失敗：HTTP ' + res.getResponseCode());
  } catch (err) {
    console.log('抓 person.html 失敗：' + err);
  }
  return cache.get('selfPrayHtmlBackup');
}
