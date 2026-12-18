// ========== 自禱頁「👥 為人禱告」：午餐會名單的小組成員（2026-12-16） ==========
// 名單來源：lunch-list（https://davycmg.github.io/lunch-list/index-grouped.html）的 Apps Script，
// 每個小天使（最上層、底下有成員的人，例如「豪雷-翡管局」）對應網絡裡的一個人（例如「陳豪雷」），
// 這個人的自禱頁／個人頁多一個「👥 為人禱告」分頁，一張卡片＝一位成員，跟原本的事項（備註）分開。
// 名單不複製，每次從 lunch-list 讀（快取 10 分鐘），所以在 lunch-list 拖拉分組後這裡自動跟著變。
//
// 每位成員自己的週期與日期存在「自禱名單」分頁（第一次用自動建立），一列＝禱告者 × 成員：
//   A 禱告者（網絡姓名）  B 成員（lunch-list 上的名字，例如「吉昇-資訊室」）  C 週期（空白＝預設）  D 本次  E 下次
//   F 來源（「手動」＝在自禱頁自己新增的人，不在午餐會名單裡，2026-12-18）
// 還沒有紀錄的成員今天就出現；第一次完成／改週期才建這一列。lunch-list 上移走的人紀錄留著但不顯示。

const LUNCH_LIST_API_URL_ = 'https://script.google.com/macros/s/AKfycbyHbArS5WkaOLThay9qqJwJkOJpesp9cIUbmP2ScQFjO6ATl3zoiSkDlY2xdqn1gJTOtA/exec';
const PRAY_PEOPLE_SHEET_NAME = '自禱名單';
const PRAY_PEOPLE_DEFAULT_CYCLE_ = '每週';
// 小天使名字（lunch-list 上「-」前面那段）→ 網絡姓名。沒列在這裡的，用「網絡姓名結尾是這段、而且只有一個人」自動對應。
const LUNCH_LEADER_NAMES_ = { '銓興': '王銓興', '豪雷': '陳豪雷', '天維': '張天維', '秀華': '賴秀華', '大衛': '郭大衛' };

function getPrayPeopleSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(PRAY_PEOPLE_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(PRAY_PEOPLE_SHEET_NAME);
    sheet.getRange(1, 1, 1, 6).setValues([['禱告者', '成員', '週期（空白＝' + PRAY_PEOPLE_DEFAULT_CYCLE_ + '）', '本次代禱', '下次代禱', '來源']]);
    sheet.setFrozenRows(1);
  } else if (!sheet.getRange(1, 6).getValue()) {
    sheet.getRange(1, 6).setValue('來源');
  }
  return sheet;
}

function fetchLunchList_() {
  const cache = CacheService.getScriptCache();
  const fresh = cache.get('lunchList');
  if (fresh) return JSON.parse(fresh);
  try {
    const res = UrlFetchApp.fetch(LUNCH_LIST_API_URL_, { muteHttpExceptions: true, followRedirects: true });
    if (res.getResponseCode() === 200) {
      const text = res.getContentText('UTF-8');
      const data = JSON.parse(text);
      if (data && Array.isArray(data.guests)) {
        if (text.length < 95000) {
          cache.put('lunchList', text, 600);
          cache.put('lunchListBackup', text, 21600);
        }
        return data;
      }
    }
    console.log('讀 lunch-list 失敗：HTTP ' + res.getResponseCode());
  } catch (err) {
    console.log('讀 lunch-list 失敗：' + err);
  }
  const backup = cache.get('lunchListBackup');
  if (backup) return JSON.parse(backup);
  throw new Error('讀不到午餐會名單，請稍後再試');
}

function lunchShortName_(label) {
  return noteItemNorm_(String(label || '').split(/[-－]/)[0]);
}

// 網絡姓名 → { leader: 小天使在 lunch-list 的名字, members: [成員名字…] }；不是小天使回 null
function lunchGroupOf_(owner) {
  owner = noteItemNorm_(owner);
  if (!owner) return null;
  const guests = fetchLunchList_().guests || [];
  const ids = {};
  guests.forEach(g => { if (g && g.id) ids[g.id] = g; });
  const roots = guests.filter(g => g && (!g.parentId || !ids[g.parentId]));
  let names = null; // 網絡姓名清單（需要自動對應時才讀）
  for (let i = 0; i < roots.length; i++) {
    const root = roots[i];
    const short = lunchShortName_(root.name);
    if (!short) continue;
    let mapped = LUNCH_LEADER_NAMES_[short];
    if (!mapped) {
      if (!names) names = readNotePersons_().order;
      const hits = names.filter(n => n === short || n.slice(-short.length) === short);
      mapped = hits.length === 1 ? hits[0] : '';
    }
    if (mapped !== owner) continue;
    const members = [];
    guests.forEach(g => {
      const label = noteItemNorm_(g && g.name);
      if (g && g.parentId === root.id && label && members.indexOf(label) === -1) members.push(label);
    });
    return { leader: noteItemNorm_(root.name), members: members };
  }
  return null;
}

function prayPeopleKey_(owner, label) {
  return noteItemNorm_(owner) + '\u0001' + noteItemNorm_(label);
}

function readPrayPeopleRows_(sheet) {
  const map = {};
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return map;
  const width = Math.max(5, Math.min(6, sheet.getLastColumn()));
  sheet.getRange(2, 1, lastRow - 1, width).getValues().forEach((v, i) => {
    const owner = noteItemNorm_(v[0]);
    const label = noteItemNorm_(v[1]);
    if (!owner || !label) return;
    const key = prayPeopleKey_(owner, label);
    if (map[key]) return;
    map[key] = { r: i + 2, owner: owner, label: label, cycle: noteItemNorm_(v[2]), thisVal: v[3], nextVal: v[4], manual: noteItemNorm_(v[5]) === '手動' };
  });
  return map;
}

function getPrayPeople_(owner) {
  owner = noteItemNorm_(owner);
  const group = lunchGroupOf_(owner);
  const rows = readPrayPeopleRows_(getPrayPeopleSheet_());
  const labels = group ? group.members.slice() : [];
  const manualSet = {};
  Object.keys(rows).forEach(k => {
    const s = rows[k];
    if (s.owner !== owner || !s.manual) return;
    manualSet[s.label] = true;
    if (labels.indexOf(s.label) === -1) labels.push(s.label);
  });
  const people = labels.map(label => {
    const s = rows[prayPeopleKey_(owner, label)] || {};
    const short = lunchShortName_(label);
    return {
      label: label,
      name: short || label,
      note: noteItemNorm_(label.slice(label.indexOf(short) + short.length).replace(/^\s*[-－]\s*/, '')),
      cycle: s.cycle || PRAY_PEOPLE_DEFAULT_CYCLE_,
      ownCycle: !!s.cycle,
      due: isDueToday_(s.nextVal),
      nextDate: formatNoteItemDate_(s.nextVal),
      lastDate: formatNoteItemDate_(s.thisVal),
      manual: !!manualSet[label] && !(group && group.members.indexOf(label) !== -1)
    };
  });
  return { leader: group ? group.leader : '', people: people, defaultCycle: PRAY_PEOPLE_DEFAULT_CYCLE_ };
}

function requirePrayPerson_(owner, label) {
  owner = noteItemNorm_(owner);
  label = noteItemNorm_(label);
  if (!owner || !label) throw new Error('姓名和成員都要有');
  const s = readPrayPeopleRows_(getPrayPeopleSheet_())[prayPeopleKey_(owner, label)];
  if (s && s.manual) return { owner: owner, label: label };
  const group = lunchGroupOf_(owner);
  if (!group || group.members.indexOf(label) === -1) throw new Error('名單裡已經沒有「' + label.slice(0, 30) + '」');
  return { owner: owner, label: label };
}

function ensurePrayPeopleRow_(sheet, owner, label) {
  const key = prayPeopleKey_(owner, label);
  const s = readPrayPeopleRows_(sheet)[key];
  if (s) return s;
  sheet.appendRow([owner, label, '', '', '']);
  return readPrayPeopleRows_(sheet)[key];
}

function completePrayPerson_(owner, label) {
  const t = requirePrayPerson_(owner, label);
  return withGroupLock_(() => {
    const sheet = getPrayPeopleSheet_();
    const s = ensurePrayPeopleRow_(sheet, t.owner, t.label);
    const cycle = s.cycle || PRAY_PEOPLE_DEFAULT_CYCLE_;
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

function setPrayPersonCycle_(owner, label, value) {
  const t = requirePrayPerson_(owner, label);
  const key = (value || '').toString().trim().toUpperCase();
  const cycle = CYCLE_MAP[key] || noteItemNorm_(value);
  if (!cycle) throw new Error('週期不能空白');
  return withGroupLock_(() => {
    const sheet = getPrayPeopleSheet_();
    const s = ensurePrayPeopleRow_(sheet, t.owner, t.label);
    sheet.getRange(s.r, 3).setValue(cycle);
    return { success: true, cycle: cycle, oldValue: s.cycle };
  });
}

// ===== 自己新增的人（2026-12-18）：不在午餐會名單裡，存在「自禱名單」F 欄＝手動 =====
function addPrayPerson_(owner, label) {
  owner = noteItemNorm_(owner);
  label = noteItemNorm_(label);
  if (!owner) throw new Error('找不到禱告者');
  if (!label) throw new Error('請輸入名字');
  if (label.length > 40) throw new Error('名字太長了（最多 40 字）');
  const list = getPrayPeople_(owner).people;
  if (list.some(x => x.label === label)) throw new Error('「' + label + '」已經在名單裡了');
  return withGroupLock_(() => {
    const sheet = getPrayPeopleSheet_();
    const s = readPrayPeopleRows_(sheet)[prayPeopleKey_(owner, label)];
    if (s) sheet.getRange(s.r, 6).setValue('手動');
    else sheet.appendRow([owner, label, '', '', '', '手動']);
    return { success: true };
  });
}

// 只能移除自己新增的人（午餐會名單的人要在午餐會名單那邊調整）
function removePrayPerson_(owner, label) {
  owner = noteItemNorm_(owner);
  label = noteItemNorm_(label);
  return withGroupLock_(() => {
    const sheet = getPrayPeopleSheet_();
    const s = readPrayPeopleRows_(sheet)[prayPeopleKey_(owner, label)];
    if (!s || !s.manual) throw new Error('只能移除自己新增的人');
    sheet.deleteRow(s.r);
    removePublicPrayersOf_(owner, '人', label);
    return { success: true };
  });
}
