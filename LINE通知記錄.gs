/**
 * LINE通知記錄（linelog App，Davycmg/APK 的 linelog 模組）的接收端，原本是獨立的 Apps Script 專案，
 * 2026-10 併進禱告卡專案：同一個專案建立的 Google Tasks 任務，禱告卡的完成／改標題／移到工作日才改得動
 * （由其他專案建立的任務，這個專案修改時會收到「The caller does not have permission」）。
 *
 * 接收 App 傳來的資料，加入 Google Tasks「預設清單」：
 * - 個人聊天：標題「1 好友：最新一則訊息」；一個好友一個任務。
 * - 群組聊天：標題「1 [群組]：寄件者：最新一則訊息」；一個群組一個任務（備註每行標示寄件者）。
 * - 清單裡已有該好友／群組「未完成」的任務就合併進去：備註累加每則訊息，標題更新為最新一則。
 *   把任務勾選完成後，下一則訊息會開新任務。
 * （以上邏輯 2026-10-25 從舊的獨立 linelog 專案（linelog/）搬過來，那邊後來改得比這裡新）
 *
 * all.html「合併 LINE 通知待辦」按鈕 → doGet action mergeLinelogTasks → linelogMergeExisting()：
 * 把同一個好友／群組的多個未完成任務合併成一個。
 *
 * 黑名單：把任務標題改成「B名字：…」（例如把「1 某某：訊息」的「1 」改成「B」），下一則 LINE 通知進來時
 * 會把「B」到第一個冒號之間的好友／群組名稱加入黑名單（指令碼屬性 LINELOG_BLACKLIST），
 * 這個 B 任務和該對象現有的未完成任務都標記完成；之後黑名單對象的訊息直接丟掉、不建任務。
 * 群組名稱可寫成「B[群組]：」或「B群組：」；寫人名的話，群組裡這個人的訊息也會被擋。
 * 打完 B 自己馬上把任務勾完成也可以（會抓上次檢查後才完成的任務）。
 * 解除：任務標題打「UB名字：」（同樣可以直接勾完成），下一則 LINE 通知進來時把名字移出黑名單；
 * 或在 all.html「🚫 LINE 黑名單」面板查詢、按「解除」（立即生效）。
 *
 * 安全：禱告卡的部署網址公開寫在 GitHub Pages 頁面裡，所以 POST 必須帶 ?key=金鑰 才會處理。
 * 第一次使用：在編輯器執行 setupLinelogKey()，執行記錄會印出完整網址，貼進 App 即可。
 */
var LINELOG_PREFIX = '1 ';
var LINELOG_SEP = '：';
var LINELOG_MAX_NOTES = 7500;
var LINELOG_KEY_PROP = 'LINELOG_KEY';
var LINELOG_BLACKLIST_PROP = 'LINELOG_BLACKLIST';
var LINELOG_BLOCK_PREFIX = 'B';
var LINELOG_UNBLOCK_PREFIX = 'UB';
var LINELOG_RULES_SINCE_PROP = 'LINELOG_RULES_SINCE';

function doPost(e) {
  // share.html（LINE 分享 → 存到 PUSH）：跟 GET ?action=addItem 一樣公開，不用金鑰；
  // 用 POST 是因為 LINE 長訊息塞進網址會太長。body 是 text/plain 的 JSON {action:'addItem',text,cycle,note,tag}
  var body = null;
  try { body = JSON.parse((e && e.postData && e.postData.contents) || ''); } catch (x) {}
  if (body && body.action === 'addItem') {
    try {
      return linelogOut_(addItem(body.text, body.cycle, body.note, body.tag));
    } catch (err) {
      return linelogOut_({ error: String(err) });
    }
  }
  // all.html 經文進度跨裝置同步（2026-12-13，經文進度.gs）：{action:'syncBibleProgress', progress}
  if (body && body.action === 'syncBibleProgress') {
    try {
      return linelogOut_(syncBibleProgress(body.progress));
    } catch (err) {
      return linelogOut_({ error: String(err) });
    }
  }
  // share.html「⭐ 候選區」路徑（2026-12-08）：跟 GET ?action=addHighlightCandidate 一樣公開
  if (body && body.action === 'addHighlightCandidate') {
    try {
      return linelogOut_(addHighlightCandidate(body.text));
    } catch (err) {
      return linelogOut_({ error: String(err) });
    }
  }

  var expectedKey = PropertiesService.getScriptProperties().getProperty(LINELOG_KEY_PROP);
  if (!expectedKey) return linelogOut_({ ok: false, done: 0, error: '尚未設定金鑰，請在 Apps Script 執行 setupLinelogKey()' });
  if (!e || !e.parameter || e.parameter.key !== expectedKey) return linelogOut_({ ok: false, done: 0, error: '金鑰錯誤' });

  var done = 0;
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(25000);
    var rows = JSON.parse(e.postData.contents).rows || [];
    var all = linelogListOpen_();
    var blacklist = linelogApplyBlockRules_(all);
    var open = linelogLoadOpenTasks_(all);
    var touched = {};
    rows.forEach(function (r) {
      if (!linelogIsBlocked_(blacklist, r)) touched[linelogAddMessage_(open, r)] = true;
      done++;                                            // 被擋的也算處理完，App 才不會重送
    });
    linelogMergeTouched_(all, open, touched);
    return linelogOut_({ ok: true, count: done });
  } catch (err) {
    // done = 已成功處理的筆數，App 會據此避免重試時重複建立
    return linelogOut_({ ok: false, done: done, error: String(err) });
  } finally {
    try { lock.releaseLock(); } catch (x) {}
  }
}

/**
 * 手動執行一次：產生金鑰存到指令碼屬性，並印出要貼進 App 的完整網址。
 * 已經有金鑰時沿用（不會讓已設定好的 App 失效）；要換金鑰就先到「專案設定 → 指令碼屬性」刪掉 LINELOG_KEY。
 */
function setupLinelogKey() {
  var props = PropertiesService.getScriptProperties();
  var key = props.getProperty(LINELOG_KEY_PROP);
  if (!key) {
    key = Utilities.getUuid().replace(/-/g, '');
    props.setProperty(LINELOG_KEY_PROP, key);
  }
  var url = ScriptApp.getService().getUrl();
  console.log('貼進 LINE通知記錄 App 的網址（等同寫入密碼，請勿外流）：\n' + url + '?key=' + key);
  console.log('如果上面的網址是 /dev 結尾，請改用「部署 → 管理部署作業」裡網頁應用程式的 /exec 網址，後面加上 ?key=' + key);
}

// 遇到頻率限制（Quota / Rate）就等一下再試；其他錯誤直接丟出
function linelogRetry_(fn, delays) {
  for (var i = 0; ; i++) {
    try {
      return fn();
    } catch (err) {
      var m = String(err);
      if (i >= delays.length || !/quota|rate|limit|backend/i.test(m)) throw err;
      Utilities.sleep(delays[i]);
    }
  }
}

// 清掉看不見的方向標記／零寬字元，空白一律壓成單一半形空格
function linelogClean_(s) {
  return String(s || '')
    .replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '')
    .replace(/[\u00a0\u3000]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// 整理寄件者：LINE 群組的寄件者常是「群組名：人名」，一律只取最後一個冒號後面的人名；
// 沒有寄件者時，內文可能是「人名：訊息」。
// key 內不可含全形冒號（標題以第一個「：」切出 key），所以一律換成半形。
function linelogNormalize_(r) {
  var chat = linelogClean_(r.chat);
  var sender = linelogClean_(r.sender);
  var message = String(r.message || '');
  if (r.type === '群組') {
    var k = Math.max(sender.lastIndexOf('：'), sender.lastIndexOf(':'));
    if (k >= 0) sender = sender.substring(k + 1).trim();
    if (!sender || sender === chat) {
      sender = '';
      var m = message.match(/^([^:：\n]{1,30}?)\s*[:：]\s*([\s\S]+)$/);
      if (m) { sender = linelogClean_(m[1]); message = m[2]; }
    }
  }
  var who = r.type === '群組' ? '[' + chat + ']' : (sender || chat);
  return { who: who.replace(/：/g, ':'), sender: r.type === '群組' ? sender : '', message: message };
}

function linelogKeyOf_(title) {
  if (!title || title.indexOf(LINELOG_PREFIX) !== 0) return null;
  var i = title.indexOf(LINELOG_SEP);
  if (i < 0) return null;
  return title.substring(LINELOG_PREFIX.length, i);
}

// 舊版的 key 是「[群組] 人名」；統一成「[群組]」，讓同一個群組的任務歸成一組
function linelogGroupKey_(key) {
  var m = /^(\[.*?\])(?: |$)/.exec(key);
  return m ? m[1] : key;
}

function linelogListOpen_() {
  var all = [];
  var token;
  do {
    var opts = { showCompleted: false, showHidden: false, maxResults: 100 };
    if (token) opts.pageToken = token;
    var res = Tasks.Tasks.list('@default', opts);
    (res.items || []).forEach(function (t) { all.push(t); });
    token = res.nextPageToken;
  } while (token);
  return all;
}

// key -> 最新（清單最上面）的未完成任務
function linelogLoadOpenTasks_(all) {
  var map = {};
  all.forEach(function (t) {
    var key = linelogKeyOf_(t.title);
    if (!key) return;
    t.__key = key;                                       // 原始 key（舊格式含人名）
    var gk = linelogGroupKey_(key);
    if (!map[gk]) map[gk] = t;
  });
  return map;
}

// 比對黑名單用：全形半形視為相同、不分大小寫、去掉群組的 []，全形冒號換成半形（同 linelogNormalize_）
function linelogBlockName_(s) {
  return linelogClean_(String(s || '').normalize('NFKC')).replace(/^\[(.*)\]$/, '$1')
    .replace(/：/g, ':').trim().toLowerCase();
}

function linelogLoadBlacklist_() {
  try {
    return JSON.parse(PropertiesService.getScriptProperties().getProperty(LINELOG_BLACKLIST_PROP) || '[]');
  } catch (err) {
    return [];
  }
}

// 解析黑名單規則任務：「B名字：…」→ { block: true }，「UB名字：…」→ { block: false }；不是規則回傳 null
function linelogParseRule_(rawTitle) {
  var title = linelogClean_(String(rawTitle || '').normalize('NFKC'));
  var head = title.substring(0, 2).toUpperCase();
  var plen = head === LINELOG_UNBLOCK_PREFIX ? 2 : (head.charAt(0) === LINELOG_BLOCK_PREFIX ? 1 : 0);
  if (!plen) return null;
  var i = title.indexOf(':');                            // NFKC 已把全形冒號轉成半形
  if (i < plen) return null;
  var name = linelogBlockName_(title.substring(plen, i));
  return name ? { name: name, block: plen === 1 } : null;
}

// 最近被勾選完成的任務（打上 B／UB 後自己馬上勾完成的也要處理），從上次檢查的時間點開始抓
function linelogListRecentCompleted_() {
  var props = PropertiesService.getScriptProperties();
  var since = props.getProperty(LINELOG_RULES_SINCE_PROP) || new Date(Date.now() - 3600000).toISOString();
  var now = new Date().toISOString();
  var out = [];
  var token;
  do {
    var opts = { showCompleted: true, showHidden: true, updatedMin: since, maxResults: 100 };
    if (token) opts.pageToken = token;
    var res = Tasks.Tasks.list('@default', opts);
    (res.items || []).forEach(function (t) { if (t.status === 'completed') out.push(t); });
    token = res.nextPageToken;
  } while (token);
  props.setProperty(LINELOG_RULES_SINCE_PROP, now);
  return out;
}

// 「B名字：…」任務：名字加進黑名單，該對象的未完成 LINE 任務標記完成；「UB名字：…」：名字移出黑名單。
// 規則任務（未完成的）處理完標記完成；自己已經勾完成的也照樣生效。回傳最新黑名單。
function linelogApplyBlockRules_(all) {
  var blacklist = linelogLoadBlacklist_();
  var before = JSON.stringify(blacklist);
  var rules = [];
  var seen = {};
  all.concat(linelogListRecentCompleted_()).forEach(function (t) {
    var rule = linelogParseRule_(t.title);
    if (!rule || seen[t.id]) return;
    seen[t.id] = true;
    rules.push({ t: t, rule: rule });
  });
  if (!rules.length) return blacklist;
  rules.sort(function (x, y) { return String(x.t.updated).localeCompare(String(y.t.updated)); });  // 依時間先後套用
  rules.forEach(function (x) {
    var k = blacklist.indexOf(x.rule.name);
    if (x.rule.block && k < 0) blacklist.push(x.rule.name);
    if (!x.rule.block && k >= 0) blacklist.splice(k, 1);
    if (x.t.status !== 'completed') x.t.__rule = true;
  });
  if (JSON.stringify(blacklist) !== before) {
    PropertiesService.getScriptProperties().setProperty(LINELOG_BLACKLIST_PROP, JSON.stringify(blacklist));
    console.log('LINE 黑名單更新為：' + (blacklist.join('、') || '（空）'));
  }
  all.forEach(function (t) {
    var key = linelogKeyOf_(t.title);
    var hit = t.__rule || (key && blacklist.indexOf(linelogBlockName_(linelogGroupKey_(key))) >= 0);
    if (!hit) return;
    try {
      linelogRetry_(function () {
        return Tasks.Tasks.patch({ status: 'completed' }, '@default', t.id);
      }, [1000, 3000]);
    } catch (err) {
      if (!linelogIsNoPermission_(err)) throw err;       // 舊專案建立的任務改不動，留著手動完成
    }
    t.__done = true;
  });
  for (var j = all.length - 1; j >= 0; j--) if (all[j].__done) all.splice(j, 1);
  return blacklist;
}

// all.html「LINE 黑名單」面板（doGet action getLinelogBlacklist／removeLinelogBlacklist）
function getLinelogBlacklist() {
  return { ok: true, names: linelogLoadBlacklist_() };
}

// 跟 doPost 共用鎖，避免剛好有新訊息進來同時改黑名單
function removeLinelogBlacklist(name) {
  var lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    var blacklist = linelogLoadBlacklist_();
    var k = blacklist.indexOf(linelogBlockName_(name));
    if (k >= 0) {
      blacklist.splice(k, 1);
      PropertiesService.getScriptProperties().setProperty(LINELOG_BLACKLIST_PROP, JSON.stringify(blacklist));
      console.log('LINE 黑名單更新為：' + (blacklist.join('、') || '（空）'));
    }
    return { ok: true, removed: k >= 0, names: blacklist };
  } finally {
    lock.releaseLock();
  }
}

// 好友名稱、群組名稱、群組裡的寄件者，任一個在黑名單上就擋
function linelogIsBlocked_(blacklist, r) {
  if (!blacklist.length) return false;
  var n = linelogNormalize_(r);
  return [n.who, n.sender].some(function (s) {
    var name = linelogBlockName_(s);
    return name && blacklist.indexOf(name) >= 0;
  });
}

// 記住「群組／好友 → 任務 ID」。短時間連續進來的訊息，Tasks 清單可能還沒反映剛建立的任務，
// 只靠清單會重複建立；這裡用快取補上（6 小時內有效）。
function linelogCacheKey_(who) {
  var d = Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, who, Utilities.Charset.UTF_8);
  return 'task:' + Utilities.base64EncodeWebSafe(d);
}

function linelogCacheGetTask_(who) {
  try {
    var id = CacheService.getScriptCache().get(linelogCacheKey_(who));
    if (!id) return null;
    var t = Tasks.Tasks.get('@default', id);
    if (!t || t.deleted || t.status === 'completed') return null;
    t.__key = linelogKeyOf_(t.title) || who;
    return t;
  } catch (err) {
    return null;                                         // 任務已被刪除等：當作沒有
  }
}

function linelogCachePutTask_(who, t) {
  try {
    CacheService.getScriptCache().put(linelogCacheKey_(who), t.id, 21600);
  } catch (err) {}
}

function linelogAddMessage_(open, r) {
  var n = linelogNormalize_(r);
  var who = n.who;
  var body = n.sender ? n.sender + LINELOG_SEP + n.message : n.message;
  var title = (LINELOG_PREFIX + who + LINELOG_SEP + body).substring(0, 1000);
  var line = String(r.time).substring(5, 16) + ' ' + body;
  // 先用快取的任務 ID 抓「最新」內容（清單可能落後，備註會是舊的）；沒有才用清單
  var t = linelogCacheGetTask_(who);
  var how = t ? '快取' : '';
  if (!t) {
    t = open[who];
    if (t) how = '清單';
  }
  console.log('收到 ' + JSON.stringify({ chat: r.chat, sender: r.sender, who: who,
    比對: how || '新建', 清單任務數: Object.keys(open).length }));
  var patched = false;
  if (t) {
    var notes = t.notes;
    if (who.charAt(0) === '[' && t.__key && t.__key !== who) {   // 併入舊格式任務：先補寄件者
      var p = linelogParseTask_(t, t.__key, who);
      notes = p.header + '\n' + p.lines.join('\n');
    }
    try {
      open[who] = linelogRetry_(function () {
        return Tasks.Tasks.patch(
          { title: title, notes: linelogAppendLine_(notes, line) }, '@default', t.id);
      }, [1000, 3000]);
      patched = true;
    } catch (err) {
      // 舊的 linelog 專案建立的任務，這個專案改不動：改成開一個新任務（之後的訊息就會累加到新任務）
      if (!linelogIsNoPermission_(err)) throw err;
    }
  }
  if (!patched) {
    var header = '聊天室：' + r.chat + '（' + r.type + '）';
    open[who] = linelogRetry_(function () {
      return Tasks.Tasks.insert(
        { title: title, notes: header + '\n' + line }, '@default');
    }, [1000, 3000]);
  }
  linelogCachePutTask_(who, open[who]);
  return who;
}

/**
 * 同一個好友／群組有兩個以上未完成的 LINE 任務時，收到新訊息後自動合併成一個（2026-12-02）。
 * 會分成兩張的情況：原本的任務暫時不在預設清單（被搬到工作日／週末等清單、或已完成）時有新訊息進來，
 * 這時只能開新任務；之後原本那個又回到預設清單（搬回來、操作歷程「復原」完成），就變成同一個人兩張卡片。
 * 只處理這次有新訊息的對象，用 doPost 一開始抓的清單（不多打 list API）。失敗只記 log，不影響訊息寫入。
 */
function linelogMergeTouched_(all, open, touched) {
  Object.keys(touched).forEach(function (who) {
    try {
      var cur = open[who];
      var g = [];
      var seenId = {};
      if (cur && cur.id) {
        g.push({ t: cur, key: linelogKeyOf_(cur.title) || who });
        seenId[cur.id] = true;
      }
      all.forEach(function (t) {
        if (seenId[t.id]) return;
        var key = linelogKeyOf_(t.title);
        if (!key || linelogGroupKey_(key) !== who) return;
        seenId[t.id] = true;
        g.push({ t: t, key: key });
      });
      if (g.length < 2) return;
      var res = linelogMergeGroup_(who, g, [1000, 3000]);
      if (res && res.keep) {
        open[who] = res.keep;
        linelogCachePutTask_(who, res.keep);
        console.log('自動合併：' + who + '（' + g.length + ' → ' + (1 + res.left) + '）');
      }
    } catch (err) {
      console.log('自動合併失敗：' + who + '：' + err);
    }
  });
}

// 保留第一行（標頭），超過長度就丟最舊的訊息
function linelogAppendLine_(notes, line) {
  var lines = (notes || '').split('\n');
  lines.push(line);
  while (lines.join('\n').length > LINELOG_MAX_NOTES && lines.length > 2) lines.splice(1, 1);
  return lines.join('\n');
}

// 讀出任務備註：回傳 {header, lines}。
// 舊版（以「[群組] 人名」為 key，或寄件者只出現在標題）建立的群組任務，備註沒有寄件者，這裡補上。
function linelogParseTask_(t, key, gk) {
  var isGroup = gk.charAt(0) === '[';
  var chatName = isGroup ? gk.slice(1, -1) : '';
  var n = t.notes || '';
  var header;
  var lines;
  if (n.indexOf('聊天室：') === 0) {                     // 新格式：第一行是聊天室
    var parts = n.split('\n');
    header = parts[0];
    lines = parts.slice(1);
  } else {                                               // 最舊格式：時間／聊天室／空行／訊息
    var tm = n.match(/時間：\d{4}-(\d\d-\d\d \d\d:\d\d)/);
    var ch = n.match(/聊天室：[^\n]*/);
    var i = n.indexOf('\n\n');
    var msg = i >= 0 ? n.substring(i + 2) : t.title;
    header = ch ? ch[0] : '聊天室：' + gk;
    lines = [(tm ? tm[1] : '') + ' ' + msg];
  }
  if (isGroup && key !== gk) {
    var person = key.substring(gk.length).trim();
    if (person === chatName) person = '';
    if (!person) {                                       // 寄件者在標題：「…群組名：人名：訊息」
      var stamped = lines.filter(function (l) { return /^\d\d-\d\d \d\d:\d\d /.test(l); });
      var rest = t.title.substring(t.title.indexOf(LINELOG_SEP) + 1);
      var j = rest.indexOf(LINELOG_SEP);
      if (stamped.length === 1 && j > 0) {
        var after = rest.substring(j + 1);
        if (stamped[0].substring(12).indexOf(after.substring(0, Math.min(10, after.length))) === 0) {
          person = rest.substring(0, j).trim();
        }
      }
    }
    if (person) {
      lines = lines.map(function (l) { return linelogPrefixLine_(l, person + LINELOG_SEP); });
    }
  }
  return { header: header, lines: lines };
}

// 在「MM-dd HH:mm 」時間後面插入寄件者（續行不加）
function linelogPrefixLine_(line, prefix) {
  var m = /^(\d\d-\d\d \d\d:\d\d )([\s\S]*)$/.exec(line);
  return m ? m[1] + prefix + m[2] : line;
}

/**
 * all.html 按鈕／編輯器手動執行：把同一個好友／同一個群組的多個未完成任務合併成一個（保留最新的一個，其餘刪除）。
 * 群組內不同人的舊任務也會合併，並在備註每行補上寄件者。
 * 可重複執行：訊息會去重；遇到頻率限制會自動等待重試，若仍失敗，等幾分鐘再執行一次即可接續。
 */
function linelogMergeExisting() {
  var groups = {};
  linelogListOpen_().forEach(function (t) {
    var key = linelogKeyOf_(t.title);
    if (!key) return;
    var gk = linelogGroupKey_(key);
    (groups[gk] = groups[gk] || []).push({ t: t, key: key });
  });
  var WAIT = [5000, 15000, 30000, 60000];
  var merged = [];
  var skipped = [];
  // Apps Script 一次最多跑 6 分鐘：超過 4.5 分鐘就先收手回傳 more: true，all.html 會自動再呼叫一次接著做
  var start = Date.now();
  var more = false;
  Object.keys(groups).forEach(function (gk) {
    if (more || Date.now() - start > 270000) { more = true; return; }
    var g = groups[gk];
    if (g.length < 2) return;
    var res = linelogMergeGroup_(gk, g, WAIT, 700);
    if (!res) {
      console.log('略過（全部都是其他專案建立的任務）：' + gk);
      skipped.push({ key: gk, count: g.length });
      return;
    }
    var left = res.left;
    console.log('已合併：' + gk + '（' + g.length + ' → ' + (1 + left) + '）');
    merged.push({ key: gk, count: g.length, left: left });
  });
  return { ok: true, merged: merged, skipped: skipped, more: more };
}

// 備註行「MM-dd HH:mm …」的排序值（沒有年份：比今天晚的當成去年）
function linelogStampSortKey_(stamp) {
  var m = /^(\d\d)-(\d\d) (\d\d):(\d\d)$/.exec(stamp || '');
  if (!m) return '';
  var now = new Date();
  var y = now.getFullYear();
  var today = Utilities.formatDate(now, Session.getScriptTimeZone(), 'MM-dd HH:mm');
  if (stamp > today) y--;
  return y + '-' + stamp;
}

/**
 * 把同一個好友／群組的多個未完成任務合併成一個：訊息依時間排序、去重，標題用最新一則訊息的那個任務的標題；
 * 優先保留最新的任務，改不動（其他專案建立）就往下找。回傳 {keep: 保留的任務, left: 刪不掉的數量}，全部改不動回 null。
 */
function linelogMergeGroup_(gk, g, WAIT, pauseMs) {
  var isGroup = gk.charAt(0) === '[';
  var chatName = isGroup ? gk.slice(1, -1) : '';
  var header = null;
  var entries = [];                                      // {stamp, text}，沒有時間的續行併進上一則
  var seen = {};
  var items = g.map(function (item, idx) {
    var p = linelogParseTask_(item.t, item.key, gk);
    header = header || p.header;
    var latest = '';
    var cur = null;
    var mine = [];
    p.lines.forEach(function (l) {
      var m = /^(\d\d-\d\d \d\d:\d\d) /.exec(l);
      if (m || !cur) {
        cur = { stamp: m ? m[1] : '', text: l };
        mine.push(cur);
      } else {
        cur.text += '\n' + l;
      }
    });
    mine.forEach(function (en) {
      var k = linelogStampSortKey_(en.stamp);
      if (k > latest) latest = k;
      en.sortKey = k;
      if (!seen[en.text]) { seen[en.text] = true; entries.push(en); }
    });
    return { item: item, latest: latest, idx: idx };
  });
  entries.forEach(function (en, i) { en.i = i; });
  entries.sort(function (a, b) {
    if (a.sortKey !== b.sortKey) return a.sortKey < b.sortKey ? -1 : 1;
    return a.i - b.i;
  });
  var lines = entries.map(function (en) { return en.text; });
  while ((header + '\n' + lines.join('\n')).length > LINELOG_MAX_NOTES && lines.length > 1) lines.shift();
  var notes = header + '\n' + lines.join('\n');

  // 最新一則訊息所在的任務排前面（同樣新就照原本順序），它的標題就是最新訊息
  items.sort(function (a, b) {
    if (a.latest !== b.latest) return a.latest > b.latest ? -1 : 1;
    return a.idx - b.idx;
  });
  var newest = items[0].item;
  var title = newest.t.title;
  if (isGroup && newest.key !== gk) {                    // 標題改成新格式「1 [群組]：寄件者：訊息」
    var rest = title.substring(title.indexOf(LINELOG_SEP) + 1);
    var kp = newest.key.substring(gk.length).trim();
    title = LINELOG_PREFIX + gk + LINELOG_SEP + (kp && kp !== chatName ? kp + LINELOG_SEP : '') + rest;
  }
  title = title.substring(0, 1000);

  var keep = null;
  var kept = null;
  for (var i = 0; i < items.length && !keep; i++) {
    var cand = items[i].item;
    try {
      kept = linelogRetry_(function () {
        return Tasks.Tasks.patch({ title: title, notes: notes }, '@default', cand.t.id);
      }, WAIT);
      keep = cand;
    } catch (err) {
      if (!linelogIsNoPermission_(err)) throw err;
    }
  }
  if (!keep) return null;
  if (kept) kept.__key = linelogKeyOf_(kept.title) || gk;
  var left = 0;
  g.forEach(function (item) {
    if (item === keep) return;
    try {
      linelogRetry_(function () { Tasks.Tasks.remove('@default', item.t.id); }, WAIT);
    } catch (err) {
      if (!linelogIsNoPermission_(err)) throw err;
      left++;                                            // 刪不掉的留著（內容已併進保留的任務），請手動完成
    }
    if (pauseMs) Utilities.sleep(pauseMs);               // 放慢速度，避免觸發限制
  });
  return { keep: kept, left: left };
}

// all.html 按鈕（doGet action mergeLinelogTasks）：跟 doPost 共用鎖，避免合併時剛好有新訊息進來改同一批任務
function mergeLinelogTasks() {
  var lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    return linelogMergeExisting();
  } finally {
    lock.releaseLock();
  }
}

function linelogIsNoPermission_(err) {
  return /does not have permission/i.test(String(err));
}

function linelogOut_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
