// ========== RPG 名單（2026-12-08）==========
// 以前每個 RPG（中午RPG、家庭RPG、領袖班RPG…）各有一份 html，名單寫死在裡面。
// 現在名單存在文件屬性 RPG_ROSTERS（JSON 陣列 [{key, title, names, file}]），所有 RPG 共用
// 中午RPG.html 這份範本（固定名單 2 用 FormFixedRoster2.html），網址照舊是 ?form=<key>。
// 屬性還沒建立時用下面的預設名單（= 原本寫死的那幾份）。代禱表單可以把人加進現有 RPG 或開新 RPG。

const RPG_ROSTERS_PROP_ = 'RPG_ROSTERS';

const RPG_DEFAULTS_ = [
  { key: 'fixed', title: '中午RPG', names: ['王銓興', '陳豪雷', '賴亮宇', '張天維', '郭大衛', '賴秀華', '江吉昇', '劉彥漢', '李麗文', '何雅雯', '關崇文', '顏志龍'] },
  { key: 'fixed2', title: '代禱表單（固定名單 2）', file: 'FormFixedRoster2', names: ['吳安祺', '郭大衛'] },
  { key: 'fixed3', title: '中午RPG2', names: ['黃姿驊', '郭大衛', '楊采綸'] },
  { key: 'fixed4', title: '中午RPG3', names: ['郭大衛', '顏志龍'] },
  { key: 'fixed5', title: '中午RPG4', names: ['郭大衛', '林仕明'] },
  { key: 'fixed6', title: '中午RPG5', names: ['郭大衛', '江吉昇', '林湛', '劉彥漢'] },
  { key: 'fixed7', title: '中午RPG6', names: ['郭大衛', '許德輝', '陳守愚', '陳德智', '林詩舜', '歐駿宏', '林君樺', '林倩妏', '李佳玲', '黃家豪', '張欽漢', '許棠為'] },
  { key: 'family', title: '家庭RPG', names: ['吳安祺', '郭慕潔', '郭敬裔', '郭義光', '郭大衛'] },
  { key: 'leader', title: '領袖班RPG', names: ['郭大衛', '章勝傑', '洪錫隆', '李允中'] }
];

// form= 已經被其他頁面用掉的值，新 RPG 不能用
const RPG_RESERVED_KEYS_ = ['simple', 'custom'];

function readRpgRosters_() {
  const raw = PropertiesService.getDocumentProperties().getProperty(RPG_ROSTERS_PROP_);
  if (raw) {
    try {
      const list = JSON.parse(raw);
      if (Array.isArray(list)) return list;
    } catch (err) {
      console.log('RPG_ROSTERS 解析失敗，改用預設：' + err);
    }
  }
  return JSON.parse(JSON.stringify(RPG_DEFAULTS_));
}

function writeRpgRosters_(list) {
  PropertiesService.getDocumentProperties().setProperty(RPG_ROSTERS_PROP_, JSON.stringify(list));
}

function rpgUrl_(key) {
  return ScriptApp.getService().getUrl() + '?form=' + encodeURIComponent(key);
}

function findRpgRoster_(key) {
  key = String(key || '');
  if (!key) return null;
  return readRpgRosters_().find(r => r.key === key) || null;
}

function cleanRpgNames_(names) {
  const out = [];
  (Array.isArray(names) ? names : [names]).forEach(n => {
    const name = String(n || '').trim();
    if (name && out.indexOf(name) === -1) out.push(name);
  });
  return out;
}

/** 代禱表單用：列出所有 RPG（名稱、成員、網址） */
function getRpgRosters() {
  return readRpgRosters_().map(r => ({
    key: r.key, title: r.title, names: r.names || [], url: rpgUrl_(r.key)
  }));
}

/** 把一位或多位加進現有 RPG（已在名單裡的略過） */
function addPersonToRpg(key, names) {
  names = cleanRpgNames_(names);
  if (!names.length) throw new Error('沒有姓名');
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const list = readRpgRosters_();
    const roster = list.find(r => r.key === String(key || ''));
    if (!roster) throw new Error('找不到這個 RPG');
    roster.names = roster.names || [];
    const added = [], already = [];
    names.forEach(n => {
      if (roster.names.indexOf(n) === -1) { roster.names.push(n); added.push(n); }
      else already.push(n);
    });
    if (added.length) writeRpgRosters_(list);
    return { key: roster.key, title: roster.title, added: added, already: already, names: roster.names, url: rpgUrl_(roster.key) };
  } finally {
    lock.releaseLock();
  }
}

/** 開新的 RPG，名單先放這幾位 */
function createRpg(title, names) {
  title = String(title || '').trim();
  if (!title) throw new Error('請輸入新 RPG 的名稱');
  if (title.length > 40) throw new Error('RPG 名稱太長（最多 40 字）');
  names = cleanRpgNames_(names);
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const list = readRpgRosters_();
    if (list.some(r => r.title === title)) throw new Error('已經有叫「' + title + '」的 RPG，請直接選它');
    let key;
    do {
      key = 'rpg' + Math.random().toString(36).slice(2, 8);
    } while (list.some(r => r.key === key) || RPG_RESERVED_KEYS_.indexOf(key) !== -1);
    const roster = { key: key, title: title, names: names };
    list.push(roster);
    writeRpgRosters_(list);
    return { key: key, title: title, added: names, already: [], names: names, url: rpgUrl_(key), created: true };
  } finally {
    lock.releaseLock();
  }
}

/** RPG紀錄表產生器（?view=rpg）用：整份換掉某個 RPG 的名稱與名單（可增減成員） */
function setRpgNames(key, title, names) {
  title = String(title || '').trim();
  if (!title) throw new Error('名稱不能空白');
  if (title.length > 40) throw new Error('RPG 名稱太長（最多 40 字）');
  names = cleanRpgNames_(names);
  if (!names.length) throw new Error('名單至少要一位');
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const list = readRpgRosters_();
    const roster = list.find(r => r.key === String(key || ''));
    if (!roster) throw new Error('找不到這個 RPG');
    if (list.some(r => r !== roster && r.title === title)) throw new Error('已經有叫「' + title + '」的 RPG');
    roster.title = title;
    roster.names = names;
    writeRpgRosters_(list);
    return { key: roster.key, title: title, names: names, url: rpgUrl_(roster.key) };
  } finally {
    lock.releaseLock();
  }
}

/** doGet 用：?view=rpg → RPG紀錄表產生器（輸入名稱＋姓名，產生永久網址） */
function serveRpgMaker_() {
  return HtmlService.createHtmlOutputFromFile('RPG產生器')
    .setTitle('RPG紀錄表產生器')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/** doGet 用：?form=<key> 是 RPG 就回傳頁面，不是就回 null */
function serveRpgPage_(key) {
  const roster = findRpgRoster_(key);
  if (!roster) return null;
  const tmpl = HtmlService.createTemplateFromFile(roster.file || '中午RPG');
  tmpl.title = roster.title;
  // 放進 <script> 裡，跳脫 < 避免名字裡有 </script>
  tmpl.namesJson = JSON.stringify(roster.names || []).replace(/</g, '\\u003c');
  return tmpl.evaluate()
    .setTitle(roster.title)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}
