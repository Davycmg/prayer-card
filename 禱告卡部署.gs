/**
 * 禱告卡片 - Apps Script Web App 後端
 * 部署方式：擴充功能 → Apps Script → 部署 → 新增部署作業 → 網頁應用程式
 *   執行身份：我（你的帳號）
 *   誰能存取：任何人
 * 部署後複製「網頁應用程式網址」，貼到 index.html 裡的 API_URL
 */

const SHEET_NAME = '表單回覆 1';
const CARD_SHEET_NAME = '禱告卡片';
const TRASH_SHEET_NAME = '垃圾桶';

// 欄位對應（1-indexed，跟 getRange 的欄位編號一致）
const COL = {
  TEXT: 2,   // B欄：事項
  CYCLE: 3,  // C欄：DG 週期
  NOTE: 4,   // D欄：備註
  DATE: 5,   // E欄：本次禱告時間
  DONE: 6,   // F欄：本次禱告完成
  TAG: 8     // H欄：標籤
};

const CYCLE_MAP = {
  'D': 'D每天', '2': '2每兩天', '3': '3每三天', '4': '4每四天', '5': '5每五天',
  'W': 'W每週', 'DW': 'DW每兩週',
  'M': 'M每月', '2M': '2M每兩個月', 'S': 'S每季', 'HY': 'HY每半年', 'Y': 'Y每年',
  '3Y': '3Y每三年', '10Y': '10Y每十年'
};

const TAG_MAP = {
  // G工作日／W週末 2026-11-28 廢棄
  'F': 'F家庭會議', 'A': 'A安祺禱告', 'AI': 'A安祺輸入'
};

// 各週期對應的天數區間，用來把同週期的項目均勻分散到不同天
const CYCLE_PERIOD_DAYS = {
  'D每天': 1,
  '2每兩天': 2,
  '3每三天': 3,
  '4每四天': 4,
  '5每五天': 5,
  'W每週': 7,
  'DW每兩週': 14,
  'M每月': 30,
  '2M每兩個月': 60,
  'S每季': 90,
  'HY每半年': 182,
  'Y每年': 365,
  '3Y每三年': 1095,
  '10Y每十年': 3650
};

/**
 * 掃描「表單回覆 1」，回傳「E欄是空白，或日期 <= 今天」的實際工作表列號清單（依原本列順序）。
 * 禱告卡片（手機版 + Google Sheet 版）都只在這份清單裡翻頁，
 * 已經完成、E欄被推到未來日期的項目會暫時消失，直到排定日期到了才會再出現。
 */
function getFilteredList_(sheet) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];

  const numRows = lastRow - 1;
  const dates = sheet.getRange(2, COL.DATE, numRows, 1).getValues();

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const rows = [];
  for (let i = 0; i < dates.length; i++) {
    const val = dates[i][0];

    if (val === '' || val === null || val === undefined) {
      rows.push(i + 2); // E欄空白 → 算需要禱告
      continue;
    }

    if (val instanceof Date && !isNaN(val.getTime())) {
      const d = new Date(val);
      d.setHours(0, 0, 0, 0);
      if (d.getTime() <= today.getTime()) {
        rows.push(i + 2); // 日期 <= 今天 → 算需要禱告
      }
    }
  }
  return rows;
}

/**
 * 把 E 欄的日期依照該列 C 欄的週期往後推進一個週期天數。
 * 例如 Y每年 就 +365 天。若 E 欄原本沒有有效日期，就用今天當基準。
 */
function advancePrayerDate_(sheet, row) {
  const cycle = sheet.getRange(row, COL.CYCLE).getValue().toString().trim();
  const period = CYCLE_PERIOD_DAYS[cycle] || 1;

  const dateCell = sheet.getRange(row, COL.DATE);
  let baseDate = dateCell.getValue();
  const wasBlank = !(baseDate instanceof Date) || isNaN(baseDate.getTime());
  if (!(baseDate instanceof Date) || isNaN(baseDate.getTime())) {
    baseDate = new Date();
    baseDate.setHours(0, 0, 0, 0);
  }

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  let newDate = new Date(baseDate);
  newDate.setDate(newDate.getDate() + period);

  // 新日期一定要嚴格晚於今天（不能等於今天）：因為「今天待辦」清單的篩選條件是「日期 <= 今天」，
  // 如果推進後剛好等於今天，這項會立刻又被算成「今天待辦」，等於完成完全沒有效果
  // （沒有週期、或週期是「每天」的項目最容易踩到這個狀況：原日期拖欠越久，加完週期天數越可能剛好落在今天）。
  let guard = 0;
  while (newDate <= today && guard < 1000) {
    newDate.setDate(newDate.getDate() + period);
    guard++;
  }

  dateCell.setValue(newDate);
  dateCell.setNumberFormat('yyyy/MM/dd');
  return { oldDate: baseDate, newDate: newDate, wasBlank: wasBlank };
}

/**
 * 標記某一列「本次禱告完成」：F 欄打上 Y → 推進 E 欄日期 → 清空 F 欄。
 * row 是「表單回覆 1」實際的工作表列號。
 */
function markDone_(sheet, row) {
  sheet.getRange(row, COL.DONE).setValue('Y');
  const dates = advancePrayerDate_(sheet, row);
  sheet.getRange(row, COL.DONE).setValue('');
  recordPrayerCompleted_();
  return dates;
}

// 今日完成計數器：存在 PropertiesService（跟試算表綁定），日期不是今天就視同歸零重算
const PRAYER_PROGRESS_DATE_KEY_ = 'PRAYER_PROGRESS_DATE';
const PRAYER_PROGRESS_COUNT_KEY_ = 'PRAYER_PROGRESS_COUNT';

function recordPrayerUndone_() {
  const props = PropertiesService.getDocumentProperties();
  const today = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
  if (props.getProperty(PRAYER_PROGRESS_DATE_KEY_) !== today) return;
  const count = parseInt(props.getProperty(PRAYER_PROGRESS_COUNT_KEY_) || '0', 10);
  props.setProperty(PRAYER_PROGRESS_COUNT_KEY_, String(Math.max(0, count - 1)));
}

function recordPrayerCompleted_() {
  const props = PropertiesService.getDocumentProperties();
  const today = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
  const storedDate = props.getProperty(PRAYER_PROGRESS_DATE_KEY_);
  const count = (storedDate === today ? parseInt(props.getProperty(PRAYER_PROGRESS_COUNT_KEY_) || '0', 10) : 0) + 1;

  props.setProperty(PRAYER_PROGRESS_DATE_KEY_, today);
  props.setProperty(PRAYER_PROGRESS_COUNT_KEY_, String(count));
}

/**
 * 今日禱告完成率：已完成數（今天累計標記完成的次數）÷（已完成數 + 目前還待禱告的項目數）。
 * 待禱告項目數沿用 getAllItems() 的邏輯，避免跟卡片畫面上看到的數字不一致。
 */
function getPrayerProgress_() {
  const props = PropertiesService.getDocumentProperties();
  const today = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
  const storedDate = props.getProperty(PRAYER_PROGRESS_DATE_KEY_);
  const completed = storedDate === today ? parseInt(props.getProperty(PRAYER_PROGRESS_COUNT_KEY_) || '0', 10) : 0;
  const remaining = getAllItems().total;
  const total = completed + remaining;

  return {
    completed: completed,
    remaining: remaining,
    total: total,
    rate: total > 0 ? Math.round((completed / total) * 100) : 100
  };
}

// 注意：這個函式故意不叫 onEdit，改用安裝式觸發器綁定（見下方 installEditTrigger），
// 因為簡易觸發器（函式剛好叫 onEdit）沒辦法存取 Tasks API 這種需要額外授權的服務。
function handleSpreadsheetEdit_(e) {
  const sheet = e.range.getSheet();
  const name = sheet.getName();

  if (name === CARD_SHEET_NAME) {
    handleCardEdit_(e);
    return;
  }

  if (name === SHEET_NAME) {
    handleDataSheetEdit_(e);   // F欄完成標記（只改儲存格值，不刪列，安全，先跑）
    handleTagExportEdit_(e);   // H欄週幾標籤複製到Google Tasks（不刪列）
    return;
  }
}

/**
 * 「表單回覆 1」分頁：偵測 F 欄是否被打上 Y。
 * 支援單格編輯，也支援一次貼上多列。
 * 改成批次讀取/寫入（一次 getValues + 一次 setValues），
 * 避免大量貼上（例如上百列）時，一列一列個別呼叫 API 導致簡易觸發器 30 秒逾時、只處理到一半。
 */
function handleDataSheetEdit_(e) {
  const range = e.range;
  const startCol = range.getColumn();
  const numCols = range.getNumColumns();

  if (COL.DONE < startCol || COL.DONE > startCol + numCols - 1) return;

  const sheet = range.getSheet();
  const startRow = range.getRow();
  const numRows = range.getNumRows();

  const firstDataRow = Math.max(startRow, 2); // 跳過標題列
  const lastDataRow = startRow + numRows - 1;
  if (firstDataRow > lastDataRow) return;

  const rowCount = lastDataRow - firstDataRow + 1;

  // 一次讀取整個範圍需要的三個欄位，取代逐列個別讀取
  const fValues = sheet.getRange(firstDataRow, COL.DONE, rowCount, 1).getValues();
  const cValues = sheet.getRange(firstDataRow, COL.CYCLE, rowCount, 1).getValues();
  const eValues = sheet.getRange(firstDataRow, COL.DATE, rowCount, 1).getValues();

  let changed = false;
  const newE = [];
  const newF = [];

  for (let i = 0; i < rowCount; i++) {
    const fVal = (fValues[i][0] || '').toString().trim().toUpperCase();

    if (fVal !== 'Y') {
      newE.push([eValues[i][0]]);
      newF.push([fValues[i][0]]);
      continue;
    }

    const cycle = (cValues[i][0] || '').toString().trim();
    const period = CYCLE_PERIOD_DAYS[cycle] || 1;

    let baseDate = eValues[i][0];
    if (!(baseDate instanceof Date) || isNaN(baseDate.getTime())) {
      baseDate = new Date();
      baseDate.setHours(0, 0, 0, 0);
    }

    const nextDate = new Date(baseDate);
    nextDate.setDate(nextDate.getDate() + period);

    newE.push([nextDate]);
    newF.push(['']); // 處理完清空這一列的F欄
    changed = true;
  }

  if (!changed) return;

  // 一次寫入整個範圍，取代逐列個別寫入
  const dateRange = sheet.getRange(firstDataRow, COL.DATE, rowCount, 1);
  dateRange.setValues(newE);
  dateRange.setNumberFormat('yyyy/MM/dd');
  sheet.getRange(firstDataRow, COL.DONE, rowCount, 1).setValues(newF);
}

// 標籤文字對應要複製到哪個 Google Tasks 清單（清單名稱可自行修改，兩邊要一致）
const WEEKDAY_TASK_LISTS = {
  '週一': '週一', '週二': '週二', '週三': '週三', '週四': '週四',
  '週五': '週五', '週六': '週六', '週日': '週日'
};

/**
 * 「表單回覆 1」分頁：偵測 H 欄（標籤）是否被打上「週一」～「週日」（人工在Sheet介面編輯時觸發）。
 * 支援單格編輯，也支援一次貼上多列。
 * 需要先在 Apps Script 專案啟用 Google Tasks API 服務，詳見部署說明。
 */
function handleTagExportEdit_(e) {
  const range = e.range;
  const startCol = range.getColumn();
  const numCols = range.getNumColumns();

  if (COL.TAG < startCol || COL.TAG > startCol + numCols - 1) return;

  const sheet = range.getSheet();
  const startRow = range.getRow();
  const numRows = range.getNumRows();

  const firstDataRow = Math.max(startRow, 2); // 跳過標題列
  const lastDataRow = startRow + numRows - 1;
  if (firstDataRow > lastDataRow) return;

  const rowCount = lastDataRow - firstDataRow + 1;
  const hValues = sheet.getRange(firstDataRow, COL.TAG, rowCount, 1).getValues();

  // 先找出這次編輯範圍裡，哪些列的標籤符合「週一」～「週日」
  const matchedRows = [];
  for (let i = 0; i < rowCount; i++) {
    const tagVal = (hValues[i][0] || '').toString().trim();
    if (WEEKDAY_TASK_LISTS[tagVal]) {
      matchedRows.push(firstDataRow + i);
    }
  }

  if (matchedRows.length === 0) return;

  matchedRows.forEach(row => {
    exportWeekdayTagIfMatched_(sheet, row);
  });
}

/**
 * 檢查某一列的H欄是否為週幾標籤，若是則複製到對應Google Tasks清單。
 * 不會刪除原始列——這一列會繼續保留在「表單回覆1」，也會繼續正常出現在禱告卡片清單裡。
 * 這是共用邏輯：不管是人工在Sheet編輯觸發的onEdit，還是手機版API寫入標籤，都呼叫這裡，
 * 確保兩邊行為一致（因為程式碼寫入儲存格不會觸發onEdit，手機版必須主動呼叫這個函式才會生效）。
 * 回傳 true 代表已成功複製到對應的 Google Tasks 清單。
 */
/**
 * 組出複製到 Google Tasks 時要用的標題：原本的「週期-事項」規則，再加上最前面固定的「1」前綴。
 * 「選擇星期標籤」跟「複製到 Tasks」按鈕這兩個匯出路徑都共用這個規則。
 */
function buildTaskExportTitle_(cycle, text) {
  const base = cycle ? (cycle + '-' + text) : text;
  return '1' + base;
}

function exportWeekdayTagIfMatched_(sheet, row) {
  const tagVal = sheet.getRange(row, COL.TAG).getValue().toString().trim();
  const listName = WEEKDAY_TASK_LISTS[tagVal];
  if (!listName) return false; // 不是週幾標籤，不用處理

  const cycle = sheet.getRange(row, COL.CYCLE).getValue().toString().trim();
  const text = sheet.getRange(row, COL.TEXT).getValue().toString();
  const title = buildTaskExportTitle_(cycle, text);
  const notes = sheet.getRange(row, COL.NOTE).getValue().toString();

  try {
    exportToGoogleTask_(listName, title, notes);
    return true;
  } catch (err) {
    Logger.log('複製到 Google Task 失敗（列 ' + row + '）：' + err.toString());
    return false;
  }
}

function exportToGoogleTask_(listName, title, notes) {
  const list = findOrCreateTaskList_(listName);
  Tasks.Tasks.insert({
    title: title || '（無標題）',
    notes: notes || ''
  }, list.id);
}

function findOrCreateTaskList_(name) {
  const lists = Tasks.Tasklists.list({ maxResults: 100 });
  const found = (lists.items || []).find(l => l.title === name);
  if (found) return found;
  return Tasks.Tasklists.insert({ title: name }); // 清單不存在就自動建立，不用你自己先手動開好
}

/**
 * 實際執行複製動作：把指定列的事項複製到 Google Tasks 預設清單（不檢查標籤、不刪除原始列）。
 * 這是共用的底層邏輯，被「標籤自動觸發」（copyToDefaultTaskListIfTagged_）
 * 跟「手機版手動按鈕」（copyCurrentRowToTasks）兩種情境呼叫。
 */
function copyRowToDefaultTaskList_(sheet, row) {
  const text = sheet.getRange(row, COL.TEXT).getValue().toString();
  const cycle = sheet.getRange(row, COL.CYCLE).getValue().toString().trim();
  const title = buildTaskExportTitle_(cycle, text);
  const notes = sheet.getRange(row, COL.NOTE).getValue().toString();
  return copyTextToDefaultTaskList_(title, notes, '列 ' + row);
}

/**
 * 共用底層邏輯：把任意標題／備註複製到 Google Tasks 預設清單（第一個清單），不依賴試算表的列。
 * 給 copyRowToDefaultTaskList_（禱告卡片）跟 exportCalendarEventToTasks（為習慣禱告的日曆行程）共用。
 */
function copyTextToDefaultTaskList_(title, notes, logLabel) {
  try {
    const taskLists = Tasks.Tasklists.list({ maxResults: 1 });
    if (!taskLists.items || taskLists.items.length === 0) {
      Logger.log('找不到任何 Google Tasks 清單，無法複製（' + logLabel + '）');
      return false;
    }
    const defaultListId = taskLists.items[0].id;

    Tasks.Tasks.insert({
      title: title || '（無標題）',
      notes: notes || ''
    }, defaultListId);

    return true;
  } catch (err) {
    Logger.log('複製到 Google Tasks 預設清單失敗（' + logLabel + '）：' + err.toString());
    return false;
  }
}

/**
 * 檢查某一列的H欄是否為「task預設清單」，若是則複製到 Google Tasks 的預設清單（不刪除原始列）。
 * 由標籤變更時自動觸發（updateFieldByRow）。
 * 注意：<select> 的 change 事件只有在「值真的改變」時才會觸發，
 * 所以這個自動複製只在「從其他標籤切換成task預設清單」的那一刻生效；
 * 如果標籤本來就已經是task預設清單，要用下方 copyCurrentRowToTasks 的手動按鈕才能再次複製。
 */
function copyToDefaultTaskListIfTagged_(sheet, row) {
  // 2026-11-28 廢棄「task預設清單」標籤：改成這個標籤不再自動複製，要複製用 copyCurrentRowToTasks 的按鈕
  return false;
}

/**
 * 廢棄的標籤：H 欄是這些值的格子全部清空。
 * 2026-11-28 先廢棄「task預設清單」（太多了），同日再廢棄「G工作日」「W週末」「進網絡」。
 * 部署後第一次有人打 API（例如 workflow 的冒煙測試）時自動跑一次（指令碼屬性 DEPRECATED_TAGS_CLEARED_KEY_ 記錄已跑過，
 * 之後再加廢棄標籤要換一個 key 才會再跑），也可以在編輯器手動執行 clearDeprecatedTags()。
 * 注意：「表單回覆 1」若套了篩選，被藏起來的列寫入會被默默丟掉，清不到的數量會印在 log。
 */
const DEPRECATED_TAGS_ = ['task預設清單', 'G工作日', 'W週末', '進網絡'];
const DEPRECATED_TAGS_CLEARED_KEY_ = 'DEPRECATED_TAGS_CLEARED_20261128B';

function clearDeprecatedTags() {
  const sheet = getSheet_();
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return { cleared: 0, remaining: 0 };
  const colLetter = String.fromCharCode(64 + COL.TAG);
  const read = () => sheet.getRange(2, COL.TAG, lastRow - 1, 1).getValues()
    .map((r, i) => (DEPRECATED_TAGS_.indexOf((r[0] || '').toString().trim()) !== -1 ? colLetter + (i + 2) : null))
    .filter(Boolean);
  const cells = read();
  if (cells.length > 0) {
    sheet.getRangeList(cells).clearContent();
    SpreadsheetApp.flush();
  }
  const remaining = cells.length > 0 ? read().length : 0;
  console.log('清除廢棄標籤（' + DEPRECATED_TAGS_.join('、') + '）：找到 ' + cells.length + ' 格，剩 ' + remaining + ' 格沒清掉');
  return { cleared: cells.length - remaining, remaining: remaining };
}

function clearDeprecatedTagsOnce_() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty(DEPRECATED_TAGS_CLEARED_KEY_)) return;
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    if (props.getProperty(DEPRECATED_TAGS_CLEARED_KEY_)) return;
    props.setProperty(DEPRECATED_TAGS_CLEARED_KEY_, new Date().toISOString());
    clearDeprecatedTags();
  } catch (err) {
    console.log('清除廢棄標籤失敗：' + err);
  } finally {
    lock.releaseLock();
  }
}

/**
 * 手動觸發版：不管H欄標籤目前是什麼值，都直接複製這一列到 Google Tasks 預設清單。
 * 給手機版前端「📋 複製到 Google Tasks 預設清單」按鈕使用，
 * 解決「標籤本來就已經是task預設清單、change事件不會觸發」的限制，可以隨時重複按、重複複製。
 */
function copyCurrentRowToTasks(row) {
  if (!row || row < 2) return { success: false };
  const sheet = getSheet_();
  const copied = copyRowToDefaultTaskList_(sheet, row);
  return { success: copied, copied: copied };
}

/**
 * 診斷用函式：確認 Tasks API 本身有沒有正確啟用、帳號授權有沒有問題。
 * 這個函式手動執行沒問題，但不代表 onEdit 就能用（見下方 installEditTrigger 的說明）。
 * 執行方式：函式下拉選單選 authorizeTasksAccess → 執行 ▶
 */
function authorizeTasksAccess() {
  const lists = Tasks.Tasklists.list({ maxResults: 10 });
  safeAlert('✅ Tasks API 本身運作正常！目前你的 Google Tasks 清單數量：' + ((lists.items || []).length));
}

/**
 * 【必須執行一次】安裝「安裝式觸發器」，取代原本的簡易觸發器。
 * 簡易觸發器（函式剛好叫 onEdit）沒辦法存取 Tasks API 這種需要額外授權的服務，
 * 這是 Google Apps Script 的硬性限制，不管手動授權幾次都沒用。
 * 安裝式觸發器則是帶著完整授權運作，才能真正呼叫 Tasks API。
 *
 * 執行方式：函式下拉選單選 installEditTrigger → 執行 ▶
 * 第一次執行會跳出完整授權畫面（包含 Tasks 權限），照樣點繼續 → 允許。
 * 只需要執行這一次，之後不用再跑。
 */
function installEditTrigger() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  // 先清掉舊的同名觸發器，避免重複安裝造成同一次編輯觸發兩次
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === 'handleSpreadsheetEdit_')
    .forEach(t => ScriptApp.deleteTrigger(t));

  ScriptApp.newTrigger('handleSpreadsheetEdit_')
    .forSpreadsheet(ss)
    .onEdit()
    .create();

  safeAlert('✅ 安裝式觸發器已建立完成！現在 H欄週幾標籤自動複製到 Google Tasks 的功能應該可以正常運作了，請重新測試。');
}

/**
 * 「禱告卡片」分頁：G1（跳項）、B10（上一項）、B12（下一項）。
 * 「下一項」會先把目前這項標記完成，可能因此離開今日清單，再依新的清單前進。
 */
function handleCardEdit_(e) {
  const a1 = e.range.getA1Notation();
  const cardSheet = e.range.getSheet();

  if (a1 === 'G1') {
    const dataSheet = getSheet_();
    const rows = getFilteredList_(dataSheet);
    const total = rows.length;

    if (total === 0) {
      refreshCardText_(cardSheet, dataSheet, 0);
      return;
    }

    let idx = e.range.getValue();
    if (!idx || idx < 1) {
      idx = 1;
      e.range.setValue(1);
    } else if (idx > total) {
      idx = total;
      e.range.setValue(total);
    }

    refreshCardText_(cardSheet, dataSheet, idx);
    return;
  }

  if (a1 === 'B10') {
    if (e.range.getValue() === true) {
      goPrevCard_(cardSheet);
      e.range.setValue(false);
    }
    return;
  }

  if (a1 === 'B12') {
    if (e.range.getValue() === true) {
      goNextCard_(cardSheet);
      e.range.setValue(false);
    }
    return;
  }

  // B20：刪除目前這項（不可復原），需要二次確認，避免誤觸
  if (a1 === 'B20') {
    if (e.range.getValue() === true) {
      e.range.setValue(false); // 先取消勾選，避免殘留勾選狀態
      const ui = SpreadsheetApp.getUi();
      const response = ui.alert(
        '確定要刪除這一項嗎？',
        '這個動作無法復原，會直接從「表單回覆 1」刪除這筆資料。',
        ui.ButtonSet.YES_NO
      );
      if (response === ui.Button.YES) {
        deleteCurrentCardItem_(cardSheet);
      }
    }
    return;
  }

  // B4 手動編輯 → 同步寫回表單回覆1對應列的 B 欄（用篩選後清單找出正確的實際列號）
  if (a1 === 'B4') {
    const dataSheet = getSheet_();
    const rows = getFilteredList_(dataSheet);
    const idx = cardSheet.getRange('G1').getValue();
    if (idx >= 1 && idx <= rows.length) {
      dataSheet.getRange(rows[idx - 1], COL.TEXT).setValue(e.range.getValue());
    }
    return;
  }

  // D6 週期欄位自動校正 → 寫回 C 欄（用篩選後清單找出正確的實際列號）
  if (a1 === 'D6') {
    let newValue = e.range.getValue();
    if (!newValue) return;
    newValue = newValue.toString().trim().toUpperCase();

    const matched = CYCLE_MAP[newValue];
    if (matched) {
      if (matched !== e.range.getValue()) e.range.setValue(matched);
      newValue = matched;
    } else {
      newValue = e.range.getValue().toString();
    }

    const dataSheet = getSheet_();
    const rows = getFilteredList_(dataSheet);
    const idx = cardSheet.getRange('G1').getValue();
    if (idx >= 1 && idx <= rows.length) {
      dataSheet.getRange(rows[idx - 1], COL.CYCLE).setValue(newValue);
      refreshCardText_(cardSheet, dataSheet, idx); // 同步刷新 B6 顯示
    }
    return;
  }

  // D13 標籤欄位自動校正 → 寫回 H 欄（用篩選後清單找出正確的實際列號）
  if (a1 === 'D13') {
    let newValue = e.range.getValue();
    if (!newValue) return;
    newValue = newValue.toString().trim().toUpperCase();

    const matched = TAG_MAP[newValue];
    if (matched) {
      if (matched !== e.range.getValue()) e.range.setValue(matched);
      newValue = matched;
    } else {
      newValue = e.range.getValue().toString();
    }

    const dataSheet = getSheet_();
    const rows = getFilteredList_(dataSheet);
    const idx = cardSheet.getRange('G1').getValue();
    if (idx >= 1 && idx <= rows.length) {
      dataSheet.getRange(rows[idx - 1], COL.TAG).setValue(newValue);
      refreshCardText_(cardSheet, dataSheet, idx); // 同步刷新 B13 顯示
    }
    return;
  }
}

function goNextCard_(cardSheet) {
  const dataSheet = getSheet_();
  const rowsBefore = getFilteredList_(dataSheet);
  const idxCell = cardSheet.getRange('G1');
  let idx = idxCell.getValue() || 0;

  if (idx >= 1 && idx <= rowsBefore.length) {
    markDone_(dataSheet, rowsBefore[idx - 1]); // 離開前先標記目前這項完成
  }

  const rowsAfter = getFilteredList_(dataSheet);
  const total = rowsAfter.length;

  if (total === 0) {
    idxCell.setValue(0);
    refreshCardText_(cardSheet, dataSheet, 0);
    return;
  }

  // 目前這項離開清單後，原本排在它後面的項目會自然往前遞補到同一個位置，
  // 所以沿用同一個 idx 就等於自動前進到下一項；超出範圍就繞回開頭
  const newIdx = idx > total || idx < 1 ? 1 : idx;

  idxCell.setValue(newIdx);
  refreshCardText_(cardSheet, dataSheet, newIdx);
}

function goPrevCard_(cardSheet) {
  const dataSheet = getSheet_();
  const rows = getFilteredList_(dataSheet);
  const total = rows.length;
  const idxCell = cardSheet.getRange('G1');

  if (total === 0) {
    idxCell.setValue(0);
    refreshCardText_(cardSheet, dataSheet, 0);
    return;
  }

  let idx = idxCell.getValue() || 1;
  idx = idx - 1 < 1 ? total : idx - 1;
  idxCell.setValue(idx);
  refreshCardText_(cardSheet, dataSheet, idx);
}

/**
 * 刪除目前這項（B20觸發，經過確認對話框後才會呼叫）。
 * 直接從「表單回覆1」刪除該列，刪除後今日清單自然位移，沿用同一個 idx 就會對應到下一項。
 */
function deleteCurrentCardItem_(cardSheet) {
  const dataSheet = getSheet_();
  const rows = getFilteredList_(dataSheet);
  const idxCell = cardSheet.getRange('G1');
  const idx = idxCell.getValue() || 0;

  if (idx >= 1 && idx <= rows.length) {
    dataSheet.deleteRow(rows[idx - 1]);
  }

  const rowsAfter = getFilteredList_(dataSheet);
  const total = rowsAfter.length;

  if (total === 0) {
    idxCell.setValue(0);
    refreshCardText_(cardSheet, dataSheet, 0);
    return;
  }

  const newIdx = idx > total || idx < 1 ? 1 : idx;
  idxCell.setValue(newIdx);
  refreshCardText_(cardSheet, dataSheet, newIdx);
}

function refreshCardText_(cardSheet, dataSheet, idx) {
  const rows = getFilteredList_(dataSheet);

  // 每次刷新（翻頁）都清空輸入格，避免殘留舊值讓下次選同樣的值時 onEdit 判斷沒有變動而不觸發
  cardSheet.getRange('D6').setValue('');
  cardSheet.getRange('D13').setValue('');

  if (rows.length === 0) {
    cardSheet.getRange('B2').setValue('今天沒有待禱告的事項');
    cardSheet.getRange('B4').setValue('🎉 今天沒有需要禱告的事項');
    cardSheet.getRange('B6').setValue('目前週期：');
    cardSheet.getRange('B13').setValue('目前標籤：');
    return;
  }

  if (idx < 1) idx = 1;
  if (idx > rows.length) idx = ((idx - 1) % rows.length) + 1;

  const row = rows[idx - 1];
  const rowData = dataSheet.getRange(row, 1, 1, 8).getValues()[0];

  cardSheet.getRange('B2').setValue('第 ' + idx + ' 項 / 共 ' + rows.length + ' 項（今日待禱告）');
  cardSheet.getRange('B4').setValue(rowData[COL.TEXT - 1] || '');
  cardSheet.getRange('B6').setValue('目前週期：' + (rowData[COL.CYCLE - 1] || ''));
  cardSheet.getRange('B13').setValue('目前標籤：' + (rowData[COL.TAG - 1] || ''));
}

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('🙏 禱告卡片')
    .addItem('🔊 開始連禱（自動朗讀＋跳下一項）', 'openReadAloudDialog')
    .addItem('📅 重新分配禱告日期（E欄）', 'assignPrayerDates')
    .addItem('📤 掃描並複製既有週幾標籤資料', 'exportExistingWeekdayTags')
    .addToUi();
}

/**
 * 補跑用：掃描整份「表單回覆1」，找出所有H欄已經是「週一」～「週日」但還沒被處理過的既有資料
 * （這些是功能上線之前就存在的舊資料，不會被onEdit自動偵測到，需要手動觸發一次）。
 * 符合的資料會複製到對應的 Google Tasks 清單，原始資料保留在表單回覆1不會被刪除。
 * 執行方式：選單「🙏 禱告卡片 → 📤 掃描並複製既有週幾標籤資料」
 */
function exportExistingWeekdayTags() {
  const sheet = getSheet_();
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) {
    safeAlert('沒有資料可以掃描。');
    return;
  }

  const numRows = lastRow - 1;
  const hValues = sheet.getRange(2, COL.TAG, numRows, 1).getValues();

  const matchedRows = [];
  for (let i = 0; i < hValues.length; i++) {
    const tagVal = (hValues[i][0] || '').toString().trim();
    if (WEEKDAY_TASK_LISTS[tagVal]) {
      matchedRows.push(i + 2);
    }
  }

  if (matchedRows.length === 0) {
    safeAlert('沒有找到任何符合「週一」～「週日」標籤的資料。');
    return;
  }

  let successCount = 0;
  let failCount = 0;
  matchedRows.forEach(row => {
    const exported = exportWeekdayTagIfMatched_(sheet, row);
    if (exported) {
      successCount++;
    } else {
      failCount++;
    }
  });

  const msg = '✅ 掃描完成！成功複製 ' + successCount + ' 筆到對應Tasks清單' +
    (failCount > 0 ? '，失敗 ' + failCount + ' 筆（詳情請看執行記錄）。' : '（原始資料皆保留在表單回覆1）。');
  safeAlert(msg);
}

/**
 * 提供給朗讀彈出視窗查詢目前狀態（透過 google.script.run 呼叫）。
 */
function dialogGetState() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const cardSheet = ss.getSheetByName(CARD_SHEET_NAME);
  const dataSheet = getSheet_();
  const rows = getFilteredList_(dataSheet);
  const idx = cardSheet.getRange('G1').getValue() || 0;
  const text = cardSheet.getRange('B4').getValue().toString();
  return { text: text, index: idx, total: rows.length };
}

/**
 * 提供給朗讀彈出視窗使用：標記目前這項完成（同步更新表單回覆1的F、E欄），
 * 並依「今日待辦清單」前進到下一項，回傳新的狀態給前端繼續朗讀。
 */
function dialogAdvance() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const cardSheet = ss.getSheetByName(CARD_SHEET_NAME);
  goNextCard_(cardSheet); // 內部已經處理：標記完成 → 前進 → 刷新 B2/B4/B6/B13
  return dialogGetState();
}

/**
 * 跳出一個小視窗，用瀏覽器內建語音朗讀（跟手機版同一種技術）連續朗讀。
 * 每項唸三次 → 標記完成 → 自動跳下一項 → 繼續，直到今日待辦清單唸完為止。
 * 因為 Google Sheets 本身沒有朗讀功能，必須透過 HtmlService 開一個實際的瀏覽器頁面來執行，
 * 並透過 google.script.run 跟 Apps Script 後端即時溝通（每唸完一項才請伺服器給下一項）。
 */
function openReadAloudDialog() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const html = `
    <!DOCTYPE html>
    <html>
    <head><meta charset="UTF-8"></head>
    <body style="font-family: -apple-system, sans-serif; padding: 24px; text-align:center;">
      <div id="itemInfo" style="font-size:13px; color:#999;"></div>
      <div id="status" style="font-size:16px; color:#674ea7; font-weight:bold; margin-top:8px;">準備連禱中...</div>
      <div id="progress" style="margin-top:10px; font-size:14px; color:#666;"></div>
      <button id="stopBtn" style="margin-top:20px; padding:8px 20px; border-radius:8px; border:1px solid #674ea7; background:white; color:#674ea7; font-size:14px;">⏹ 停止連禱</button>
      <script>
        const REPEATS = 3;
        let voice = null;
        let stopped = false;

        document.getElementById('stopBtn').addEventListener('click', () => {
          stopped = true;
          if (window.speechSynthesis) window.speechSynthesis.cancel();
          document.getElementById('status').textContent = '已停止';
          setTimeout(() => google.script.host.close(), 500);
        });

        function pickVoice() {
          const voices = window.speechSynthesis ? window.speechSynthesis.getVoices() : [];
          voice = voices.find(v => v.lang === 'zh-TW')
               || voices.find(v => v.lang && v.lang.toLowerCase().startsWith('zh'))
               || null;
        }
        if (window.speechSynthesis) {
          pickVoice();
          window.speechSynthesis.onvoiceschanged = pickVoice;
        }

        function speakOnce(t) {
          return new Promise((resolve) => {
            if (!window.speechSynthesis || !t || !t.trim()) { resolve(); return; }
            const utter = new SpeechSynthesisUtterance(t);
            utter.lang = 'zh-TW';
            if (voice) utter.voice = voice;
            utter.rate = 0.95;
            utter.onend = resolve;
            utter.onerror = resolve;
            window.speechSynthesis.speak(utter);
          });
        }

        function callServer(fnName) {
          return new Promise((resolve, reject) => {
            google.script.run
              .withSuccessHandler(resolve)
              .withFailureHandler(reject)
              [fnName]();
          });
        }

        async function run() {
          let state = await callServer('dialogGetState');

          if (!state || state.total === 0) {
            document.getElementById('status').textContent = '🎉 今天沒有需要禱告的事項';
            setTimeout(() => google.script.host.close(), 1800);
            return;
          }

          while (!stopped) {
            document.getElementById('itemInfo').textContent = '第 ' + state.index + ' 項 / 共 ' + state.total + ' 項';

            for (let i = 0; i < REPEATS; i++) {
              if (stopped) return;
              document.getElementById('progress').textContent = '朗讀中（' + (i + 1) + ' / ' + REPEATS + ' 次）';
              await speakOnce(state.text);
            }
            if (stopped) return;

            document.getElementById('status').textContent = '標記完成，前進下一項...';
            state = await callServer('dialogAdvance');

            if (!state || state.total === 0) {
              document.getElementById('status').textContent = '🎉 今天的禱告事項都完成了';
              document.getElementById('progress').textContent = '';
              setTimeout(() => google.script.host.close(), 2000);
              return;
            }

            document.getElementById('status').textContent = '連禱中...';
          }
        }

        setTimeout(run, 300); // 稍微延遲，等瀏覽器語音清單載入
      </script>
    </body>
    </html>
  `;

  const output = HtmlService.createHtmlOutput(html).setWidth(340).setHeight(220);
  SpreadsheetApp.getUi().showModalDialog(output, '🔊 連禱中');
}

/**
 * 掃描 C 欄（DG 週期），只針對 E 欄「還沒有日期」的資料補上日期。
 * 已經有日期的列完全不動；同週期的計數會延續之前已排定的筆數繼續往下算。
 * 例如 3每三天：第1筆→今天、第2筆→明天、第3筆→後天、第4筆→繞回今天…以此類推。
 * 注意：這個函式掃描全部資料（不受今日待辦篩選影響），純粹是補日期用的。
 */
function assignPrayerDates() {
  const sheet = getSheet_();
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) {
    safeAlert('沒有資料可以分配。');
    return;
  }

  const numRows = lastRow - 1;
  const cycles = sheet.getRange(2, COL.CYCLE, numRows, 1).getValues();
  const existingDates = sheet.getRange(2, COL.DATE, numRows, 1).getValues();

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const groupCounters = {};
  for (let i = 0; i < cycles.length; i++) {
    const cycle = (cycles[i][0] || '').toString().trim();
    const hasDate = existingDates[i][0] !== '' && existingDates[i][0] !== null;
    if (cycle && hasDate) {
      groupCounters[cycle] = (groupCounters[cycle] || 0) + 1;
    }
  }

  let filledCount = 0;
  const writes = [];

  for (let i = 0; i < cycles.length; i++) {
    const cycle = (cycles[i][0] || '').toString().trim();
    const hasDate = existingDates[i][0] !== '' && existingDates[i][0] !== null;

    if (!cycle || hasDate) continue;

    const period = CYCLE_PERIOD_DAYS[cycle] || 1;
    const idx = groupCounters[cycle] || 0;
    groupCounters[cycle] = idx + 1;

    const offset = idx % period;
    const date = new Date(today);
    date.setDate(date.getDate() + offset);

    writes.push({ row: i + 2, date: date });
    filledCount++;
  }

  writes.forEach(w => {
    const cell = sheet.getRange(w.row, COL.DATE);
    cell.setValue(w.date);
    cell.setNumberFormat('yyyy/MM/dd');
  });

  if (filledCount === 0) {
    safeAlert('沒有需要補日期的資料，E欄都已經有值了。');
  } else {
    safeAlert('✅ 已補上 ' + filledCount + ' 筆資料的禱告日期（E欄），原有日期未變動。');
  }
}

/**
 * 一次性設定函式：在「禱告卡片」分頁自動建立「刪除此項」的核取方塊按鈕（B20）。
 * 只需要執行一次：Apps Script編輯器上方函式下拉選單選 setupDeleteButton → 執行 ▶
 * 執行後 B20 會出現核取方塊，C20 會有紅色警示文字，不用手動在 Sheet 介面操作。
 */
function setupDeleteButton() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const cardSheet = ss.getSheetByName(CARD_SHEET_NAME);
  if (!cardSheet) {
    safeAlert('找不到「禱告卡片」分頁，請確認分頁名稱是否一致。');
    return;
  }

  cardSheet.getRange('B20').insertCheckboxes();
  cardSheet.getRange('C20').setValue('🗑 刪除此項（不可復原）').setFontSize(13).setFontColor('#b0413e');
  cardSheet.getRange('B20:C20').setBackground('#fdeceb');
  cardSheet.setRowHeight(20, 32);

  safeAlert('✅ 已在 B20 建立刪除按鈕。平常操作時請留意，這個勾選框打勾後會跳出確認對話框，確認才會真的刪除資料。');
}

function safeAlert(msg) {
  try {
    SpreadsheetApp.getUi().alert(msg);
  } catch (err) {
    Logger.log(msg);
  }
}

function doGet(e) {
  // ?page=query → 直接由這個網頁應用程式服務查詢頁（query.html），
  // 不帶 page 參數時維持原本行為（JSON API，給 index.html／query.html 的 fetch 呼叫用）。
  if (e.parameter.page === 'query') {
    return HtmlService.createHtmlOutputFromFile('query')
      .setTitle('禱告卡片 - 查詢');
  }
  if (e.parameter.page === 'add-item') {
    return HtmlService.createHtmlOutputFromFile('add-item')
      .setTitle('禱告卡片 - 新增事項');
  }

  const action = (e.parameter.action || 'getAllItems');
  clearDeprecatedTagsOnce_();
  let result;
  try {
    // 用列號操作「表單回覆 1」的動作：前端有帶 expect（它看到的事項文字）時，先用文字確認／找回正確的列，
    // 避免頁面開著期間試算表被刪列（例如清除重複、自動合併）導致列號位移，改到別人那一列。
    if (ROW_TEXT_CHECKED_ACTIONS_.indexOf(action) !== -1 && e.parameter.expect) {
      e.parameter.row = String(resolveRowByText_(getSheet_(), parseInt(e.parameter.row, 10), e.parameter.expect));
    }
    switch (action) {
      case 'getAllItems':
        result = getAllItems();
        break;
      case 'getInitData':
        result = getInitData();
        break;
      case 'completeByRow':
        result = completeByRow(parseInt(e.parameter.row, 10), e.parameter.expect);
        break;
      case 'deleteByRow':
        result = deleteByRow(parseInt(e.parameter.row, 10), e.parameter.expect);
        break;
      case 'trashMultiDuplicatesOfTasks':
        result = trashMultiDuplicatesOfTasks(e.parameter.dryRun === 'true');
        break;
      case 'getTrashList':
        result = getTrashList();
        break;
      case 'restoreFromTrash':
        result = restoreFromTrash(parseInt(e.parameter.trashRow, 10));
        break;
      case 'deleteTrashItem':
        result = deleteTrashItem(parseInt(e.parameter.trashRow, 10));
        break;
      case 'emptyTrash':
        result = emptyTrash();
        break;
      case 'updateTextByRow':
        result = updateFieldByRow(parseInt(e.parameter.row, 10), COL.TEXT, e.parameter.value);
        break;
      case 'removeQuotedTagByRow':
        result = removeQuotedTagByRow(parseInt(e.parameter.row, 10), e.parameter.word);
        break;
      case 'restoreQuotedTagByRow':
        result = restoreQuotedTagByRow(parseInt(e.parameter.row, 10), e.parameter.word, e.parameter.value);
        break;
      case 'updateCycleByRow':
        result = updateFieldByRow(parseInt(e.parameter.row, 10), COL.CYCLE, normalizeCode(e.parameter.value, CYCLE_MAP));
        break;
      case 'updateTagByRow':
        result = updateFieldByRow(parseInt(e.parameter.row, 10), COL.TAG, normalizeCode(e.parameter.value, TAG_MAP));
        break;
      case 'updateNoteByRow':
        // home.html「最新輸入的禱告」編輯備註（D欄）用
        result = updateFieldByRow(parseInt(e.parameter.row, 10), COL.NOTE, (e.parameter.value || '').toString());
        break;
      case 'setDateToNearestWeekday':
        result = setDateToNearestWeekday(parseInt(e.parameter.row, 10));
        break;
      case 'setDateToNearestWeekend':
        result = setDateToNearestWeekend(parseInt(e.parameter.row, 10));
        break;
      case 'getTagList':
        result = getTagList();
        if (e.parameter.withQuoted === 'true') result.quoted = getQuotedWords_();
        break;
      case 'addCustomTag':
        result = addCustomTag(e.parameter.value);
        break;
      case 'copyToTasks':
        result = copyCurrentRowToTasks(parseInt(e.parameter.row, 10));
        break;
      case 'getItemsByTag':
        result = getItemsByTag(e.parameter.tag, e.parameter.all === 'true');
        break;
      case 'searchItems':
        result = searchItems(e.parameter.keyword);
        break;
      case 'getTodayCalendarEvents':
        result = getTodayCalendarEvents(e.parameter.withExtra === 'true');
        break;
      case 'updateCalendarEventCycle':
        result = updateCalendarEventCycle(e.parameter.eventId, e.parameter.recurringEventId, e.parameter.value, e.parameter.calendarId);
        break;
      case 'deleteCalendarEvent':
        result = deleteCalendarEvent(e.parameter.eventId, e.parameter.recurringEventId, e.parameter.calendarId);
        break;
      case 'updateCalendarEventTitle':
        result = updateCalendarEventTitle(e.parameter.eventId, e.parameter.recurringEventId, e.parameter.value, e.parameter.calendarId);
        break;
      case 'exportCalendarEventToPrayerSheet':
        result = exportCalendarEventToPrayerSheet(e.parameter.value, e.parameter.cycle, e.parameter.note);
        break;
      case 'copyTextToTasks':
        // all.html 網絡禱告「輸出到 Tasks」：標題（前端已加前綴 1）＋備註複製到預設清單
        result = (function () {
          if (!e.parameter.title) throw new Error('缺少標題');
          const copied = copyTextToDefaultTaskList_(e.parameter.title, e.parameter.note || '', 'all.html 網絡禱告');
          return { success: copied, copied: copied };
        })();
        break;
      case 'exportCalendarEventToTasks':
        result = exportCalendarEventToTasks(e.parameter.value);
        break;
      case 'getTodayTasksList':
        result = getTodayTasksList();
        break;
      case 'getPrefixTasksList':
        result = getPrefixTasksList(e.parameter.prefix);
        break;
      case 'updateTaskTitle':
        result = updateTaskTitle(e.parameter.taskId, e.parameter.value, e.parameter.listId);
        break;
      case 'completeTaskItem':
        result = completeTaskItem(e.parameter.taskId, e.parameter.listId);
        break;
      case 'uncompleteTaskItem':
        result = uncompleteTaskItem(e.parameter.taskId, e.parameter.listId);
        break;
      case 'undoCompleteByRow':
        result = undoCompleteByRow(parseInt(e.parameter.row, 10), e.parameter.value);
        break;
      case 'undoDeleteByRow':
        result = undoDeleteByRow(parseInt(e.parameter.trashRow, 10), e.parameter.expect);
        break;
      case 'moveTaskToWorkdayList':
        result = moveTaskToWorkdayList(e.parameter.taskId);
        break;
      case 'moveTaskToWeekendList':
        result = moveTaskToWeekendList(e.parameter.taskId);
        break;
      case 'searchGoogleTasks':
        result = searchGoogleTasks(e.parameter.keyword);
        break;
      case 'getAllGoogleTasksAllLists':
        result = getAllGoogleTasksAllLists();
        break;
      case 'getDrawState':
        result = getDrawState();
        break;
      case 'recordDrawnTask':
        result = recordDrawnTask(e.parameter.taskId, e.parameter.text, e.parameter.reset);
        break;
      case 'startHighlightSession':
        result = startHighlightSession(e.parameter.text, e.parameter.startMs, e.parameter.minutes);
        break;
      case 'finishHighlightSession':
        result = finishHighlightSession(e.parameter.eventId, e.parameter.endMs, e.parameter.minutes, e.parameter.outcome);
        break;
      case 'getHighlightSettings':
        result = getHighlightSettings();
        break;
      case 'saveHighlightSettings':
        result = saveHighlightSettings(e.parameter.settings);
        break;
      case 'addHighlightCandidate':
        result = addHighlightCandidate(e.parameter.text);
        break;
      case 'getHighlightEntries':
        result = getHighlightEntries();
        break;
      case 'updateHighlightEntry':
        result = updateHighlightEntry(e.parameter.kind, e.parameter.index, e.parameter.expect, e.parameter.value);
        break;
      case 'removeHighlightEntry':
        result = updateHighlightEntry(e.parameter.kind, e.parameter.index, e.parameter.expect, '');
        break;
      case 'moveHighlightEntry':
        result = moveHighlightEntry(e.parameter.kind, e.parameter.expect);
        break;
      case 'mergeLinelogTasks':
        result = mergeLinelogTasks();
        break;
      case 'fixWeekdayTaskLists':
        result = fixWeekdayTaskLists();
        break;
      case 'getLinelogBlacklist':
        result = getLinelogBlacklist();
        break;
      case 'removeLinelogBlacklist':
        result = removeLinelogBlacklist(e.parameter.name);
        break;
      case 'getPrayerProgress':
        result = getPrayerProgress_();
        break;
      case 'getRecentItems':
        result = getRecentItems(e.parameter.limit);
        break;
      case 'aiTidyText':
        result = aiTidyText(e.parameter.text);
        break;
      case 'getLinelogImportance':
        result = getLinelogImportance();
        break;
      case 'checkClaudeCredit':
        result = checkClaudeCredit();
        break;
      case 'addItem':
        result = addItem(e.parameter.text, e.parameter.cycle, e.parameter.note, e.parameter.tag);
        break;
      default:
        result = { error: 'unknown action: ' + action };
    }
  } catch (err) {
    result = { error: err.toString() };
  }

  return ContentService
    .createTextOutput(JSON.stringify(result))
    .setMimeType(ContentService.MimeType.JSON);
}

/**
 * 自訂標籤永久儲存在 PropertiesService（跟這份試算表綁定，不受手機瀏覽器資料清除或重新部署網頁影響，
 * 換裝置、換瀏覽器登入都能看到同一份清單）。
 */
const CUSTOM_TAGS_PROP_KEY = 'CUSTOM_TAGS';

function getCustomTags_() {
  const raw = PropertiesService.getDocumentProperties().getProperty(CUSTOM_TAGS_PROP_KEY);
  return raw ? JSON.parse(raw) : [];
}

function saveCustomTags_(tags) {
  PropertiesService.getDocumentProperties().setProperty(CUSTOM_TAGS_PROP_KEY, JSON.stringify(tags));
}

/**
 * 自動剔除機制：掃描「表單回覆 1」H欄目前實際使用中的標籤，
 * 把自訂標籤清單裡「沒有任何一列在用」的項目移除並存回去。
 * 每次讀標籤清單（getTagList，也就是每次開 index.html／query.html）都會順便清一次，
 * 不需要另外手動維護——標籤只要曾經被移到最後一列用完/清空，下次載入頁面就會自動從清單消失。
 */
function pruneUnusedCustomTags_() {
  const tags = getCustomTags_();
  if (tags.length === 0) return tags;

  const sheet = getSheet_();
  const lastRow = sheet.getLastRow();
  const usedTags = new Set();
  if (lastRow >= 2) {
    const hValues = sheet.getRange(2, COL.TAG, lastRow - 1, 1).getValues();
    hValues.forEach(row => {
      const tagVal = (row[0] || '').toString().trim();
      if (tagVal) usedTags.add(tagVal);
    });
  }

  const kept = tags.filter(t => usedTags.has(t));
  if (kept.length !== tags.length) saveCustomTags_(kept);
  return kept;
}

/**
 * 回傳完整標籤清單：內建（TAG_MAP）+ 自訂（永久儲存的，且已剔除沒有任何項目在用的舊標籤）。
 */
function getTagList() {
  return { builtIn: Object.values(TAG_MAP), custom: pruneUnusedCustomTags_() };
}

/**
 * 事項文字（B欄）裡被雙引號包起來的詞（例如 "祈願牆"），當作「引號標籤」用：
 * query.html 的標籤選單會列出來，選了之後 getItemsByTag 會找出 H 欄標籤相同、
 * 或事項文字裡含有這個詞的所有項目（不管那一條有沒有加引號）。
 * 半形 " 跟全形 “ ” ＂ 〝 〞 ‟ „ 都算，前後不必成對（“詞“、”詞”、"詞” 都可以）；
 * 只收 1～15 字、不跨行的詞，避免整段引號句子變成標籤。
 */
const QUOTED_WORD_REGEX_ = /["“”＂〝〞‟„]([^"“”＂〝〞‟„\r\n]{1,15})["“”＂〝〞‟„]/g;

// 廢棄的引號標籤：事項文字裡有引號包起來，但不要當成標籤列出（文字本身不動）
const DEPRECATED_QUOTED_WORDS_ = ['/content/drive'];

function extractQuotedWords_(text, set) {
  const str = (text || '').toString();
  QUOTED_WORD_REGEX_.lastIndex = 0;
  let m;
  while ((m = QUOTED_WORD_REGEX_.exec(str)) !== null) {
    const w = m[1].trim();
    if (w && DEPRECATED_QUOTED_WORDS_.indexOf(w) === -1) set.add(w);
  }
}

// 引號標籤記憶（2026-12-22）：某個詞被引號包過一次，就記在指令碼屬性 QUOTED_TAG_MEMORY_KEY_；
// 之後就算加引號的那條刪掉或拿掉引號，只要還有任何一條事項文字含這個詞（不管有沒有引號），標籤都留著；
// 所有事項文字都不再含這個詞，才從記憶拿掉。
const QUOTED_TAG_MEMORY_KEY_ = 'QUOTED_TAG_MEMORY';

function collectQuotedWords_(textValues) {
  const set = new Set();
  textValues.forEach(row => extractQuotedWords_(row[0], set));
  try {
    const props = PropertiesService.getScriptProperties();
    let memory = [];
    try { memory = JSON.parse(props.getProperty(QUOTED_TAG_MEMORY_KEY_) || '[]'); } catch (e) { memory = []; }
    if (!Array.isArray(memory)) memory = [];
    const texts = textValues.map(row => cellText_(row[0]).toLowerCase());
    const excluded = getQuotedExclusions_();
    memory.forEach(w => {
      w = String(w || '').trim();
      if (!w || set.has(w) || DEPRECATED_QUOTED_WORDS_.indexOf(w) !== -1) return;
      const lw = w.toLowerCase();
      if (texts.some((t, i) => t.indexOf(lw) !== -1 && !isQuotedExcluded_(excluded, textValues[i][0], w))) set.add(w);
    });
    const next = Array.from(set).sort();
    if (JSON.stringify(next) !== JSON.stringify(memory.slice().sort())) {
      props.setProperty(QUOTED_TAG_MEMORY_KEY_, JSON.stringify(next));
    }
  } catch (err) {
    console.log('引號標籤記憶讀寫失敗：' + err);
  }
  return set;
}

function getQuotedWords_() {
  const sheet = getSheet_();
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];
  const textValues = sheet.getRange(2, COL.TEXT, lastRow - 1, 1).getValues();
  return Array.from(collectQuotedWords_(textValues)).sort((a, b) => a.localeCompare(b, 'zh-Hant'));
}

/**
 * index.html 開啟頁面時用：把「今日待辦清單」跟「標籤清單」合併成一次 API 呼叫，
 * 省掉一趟 Apps Script 網路來回（loadTagList + loadAllItems 分兩次打API是頁面初次載入變慢的主因）。
 */
function getInitData() {
  const itemsResult = getAllItems();
  const tagListResult = getTagList();
  return {
    items: itemsResult.items,
    total: itemsResult.total,
    builtIn: tagListResult.builtIn,
    custom: tagListResult.custom
  };
}

/**
 * 新增一個自訂標籤並永久儲存（如果已存在，不重複加入），回傳更新後的完整清單。
 */
function addCustomTag(value) {
  if (!value) return getTagList();
  const trimmed = value.toString().trim();
  if (!trimmed) return getTagList();

  const tags = getCustomTags_();
  const builtIn = Object.values(TAG_MAP);
  if (!tags.includes(trimmed) && !builtIn.includes(trimmed)) {
    tags.push(trimmed);
    saveCustomTags_(tags);
  }
  return getTagList();
}

function getSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) throw new Error('找不到分頁：' + SHEET_NAME);
  return sheet;
}

function normalizeCode(value, map) {
  if (!value) return value;
  const key = value.toString().trim().toUpperCase();
  return map[key] || value;
}

/**
 * 從 Google 帳號的預設日曆（primary），抓出「今天」的所有行程，
 * 每筆附上時間、備註（說明文字）跟依重複規則換算出來的週期文字（跟 CYCLE_MAP 顯示格式一致）。
 * 需要 appsscript.json 啟用 Calendar 進階服務（Advanced Calendar Service）才能讀到重複規則（RRULE）。
 */
function getTodayCalendarEvents(withExtra) {
  const now = new Date();
  const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0);
  const endOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59);

  const resp = Calendar.Events.list('primary', {
    timeMin: startOfDay.toISOString(),
    timeMax: endOfDay.toISOString(),
    singleEvents: true,
    orderBy: 'startTime',
    maxResults: 250
  });

  let items = (resp.items || []).map(function (ev) { return calendarEventToItem_(ev, 'primary', false); });

  // all.html 的「習慣」另外納入 HABIT_EXTRA_CALENDAR_IDS：重複行程只列今天那一次，
  // 不重複的行程則從過去到今天全部列出（calendar.html 不帶 withExtra，不受影響）
  if (withExtra) {
    const todayKey = Utilities.formatDate(now, Session.getScriptTimeZone(), 'yyyy/MM/dd');
    HABIT_EXTRA_CALENDAR_IDS.forEach(function (calId) {
      Array.prototype.push.apply(items, getExtraHabitCalendarItems_(calId, startOfDay, endOfDay));
    });
    // all.html 的「習慣」排除標題含 🍅 或「任務進度」的行程（兩個日曆都套用）
    items = items.filter(function (it) {
      // 重複行程只留「開始日期就是今天」的那一次（跨日／前一天延續到今天的不算，2026-11-12）
      if (it.recurringEventId && it.startDate !== todayKey) return false;
      return !HABIT_EXCLUDE_TITLE_KEYWORDS.some(function (kw) { return it.text.indexOf(kw) !== -1; });
    });
  }

  return { items: items, total: items.length };
}

const HABIT_EXCLUDE_TITLE_KEYWORDS = ['🍅', '任務進度'];

// all.html「習慣」額外納入的日曆（2026-11-04）
const HABIT_EXTRA_CALENDAR_IDS = [
  '4a3fca26ef63c8c76efbc13cac22e4320d3448f271cdd3933273b496d055146a@group.calendar.google.com'
];

function calendarEventToItem_(ev, calendarId, withDate) {
  const isAllDay = !!(ev.start && ev.start.date);
  const tz = Session.getScriptTimeZone();
  let time = isAllDay ? '全天' : formatEventTime_(ev.start.dateTime);
  const d = isAllDay ? ev.start.date.replace(/-/g, '/') : Utilities.formatDate(new Date(ev.start.dateTime), tz, 'yyyy/MM/dd');
  if (withDate) time = d + ' ' + time;
  const item = {
    id: ev.id,
    recurringEventId: ev.recurringEventId || '',
    text: ev.summary || '(無標題)',
    time: time,
    note: ev.description ? stripHtml_(ev.description) : '',
    cycle: getRecurrenceLabel_(ev, calendarId),
    startDate: d
  };
  if (calendarId !== 'primary') item.calendarId = calendarId;
  return item;
}

/**
 * 額外日曆：今天的重複行程（singleEvents 展開後有 recurringEventId 的）＋
 * 開始時間在今天結束前的所有不重複行程（singleEvents=false，沒有 recurrence 也沒有 recurringEventId 的）。
 */
function getExtraHabitCalendarItems_(calendarId, startOfDay, endOfDay) {
  const items = [];
  const seen = {};

  const today = Calendar.Events.list(calendarId, {
    timeMin: startOfDay.toISOString(),
    timeMax: endOfDay.toISOString(),
    singleEvents: true,
    orderBy: 'startTime',
    maxResults: 250
  });
  (today.items || []).forEach(function (ev) {
    if (!ev.recurringEventId || ev.status === 'cancelled') return;
    seen[ev.id] = true;
    items.push(calendarEventToItem_(ev, calendarId, false));
  });

  const once = [];
  let pageToken;
  do {
    const resp = Calendar.Events.list(calendarId, {
      timeMax: endOfDay.toISOString(),
      singleEvents: false,
      showDeleted: false,
      maxResults: 2500,
      pageToken: pageToken
    });
    (resp.items || []).forEach(function (ev) {
      if (ev.status === 'cancelled' || ev.recurringEventId || (ev.recurrence && ev.recurrence.length) || seen[ev.id]) return;
      if (!ev.start) return;
      seen[ev.id] = true;
      once.push(ev);
    });
    pageToken = resp.nextPageToken;
  } while (pageToken);

  const startKey = function (ev) { return ev.start.dateTime || ev.start.date || ''; };
  once.sort(function (a, b) { return new Date(startKey(a)) - new Date(startKey(b)); });
  once.forEach(function (ev) { items.push(calendarEventToItem_(ev, calendarId, true)); });
  return items;
}

function formatEventTime_(dateTimeStr) {
  return Utilities.formatDate(new Date(dateTimeStr), Session.getScriptTimeZone(), 'HH:mm');
}

function stripHtml_(html) {
  return html.toString().replace(/<[^>]*>/g, '').trim();
}

// 週期文字 → RRULE，跟 parseRRuleLabel_ 互為反向對照，維持顯示格式跟 CYCLE_MAP 一致
const CALENDAR_CYCLE_RRULE_MAP_ = {
  'D每天': 'RRULE:FREQ=DAILY',
  '2每兩天': 'RRULE:FREQ=DAILY;INTERVAL=2',
  '3每三天': 'RRULE:FREQ=DAILY;INTERVAL=3',
  '4每四天': 'RRULE:FREQ=DAILY;INTERVAL=4',
  '5每五天': 'RRULE:FREQ=DAILY;INTERVAL=5',
  'W每週': 'RRULE:FREQ=WEEKLY',
  'DW每兩週': 'RRULE:FREQ=WEEKLY;INTERVAL=2',
  'M每月': 'RRULE:FREQ=MONTHLY',
  '2M每兩個月': 'RRULE:FREQ=MONTHLY;INTERVAL=2',
  'S每季': 'RRULE:FREQ=MONTHLY;INTERVAL=3',
  'HY每半年': 'RRULE:FREQ=MONTHLY;INTERVAL=6',
  'Y每年': 'RRULE:FREQ=YEARLY',
  '3Y每三年': 'RRULE:FREQ=YEARLY;INTERVAL=3',
  '10Y每十年': 'RRULE:FREQ=YEARLY;INTERVAL=10'
};

/**
 * 修改一個日曆行程的重複規則。如果原本就是重複行程（有 recurringEventId），
 * 改的是整個系列（用 recurringEventId 對應的主行程）；如果原本是單次行程，
 * 直接在這個行程本身加上重複規則（等於把它變成一個新的重複系列）。
 * cycleLabel 給「不重複」或空值時，會移除重複規則。
 */
function updateCalendarEventCycle(eventId, recurringEventId, cycleLabel, calendarId) {
  const targetId = recurringEventId || eventId;
  if (!targetId) throw new Error('缺少行程 ID');

  const rrule = cycleLabelToRRule_(cycleLabel);
  Calendar.Events.patch({ recurrence: rrule ? [rrule] : [] }, calendarId || 'primary', targetId);
  return { success: true };
}

// 中文星期文字 → RRULE 的 BYDAY 代碼，跟 getByDaySuffix_ 的 dayLabel 互為反向對照
const DAY_LABEL_TO_CODE_ = { 一: 'MO', 二: 'TU', 三: 'WE', 四: 'TH', 五: 'FR', 六: 'SA', 日: 'SU' };

/**
 * 把週期文字換算成 RRULE，支援「W每週（平日）」「W每週（週末）」「W每週（三）」這種
 * 帶星期限定的週期文字（跟 parseRRuleLabel_／getByDaySuffix_ 的顯示格式對稱）。
 */
function cycleLabelToRRule_(cycleLabel) {
  if (!cycleLabel || cycleLabel === '不重複') return '';

  const match = cycleLabel.match(/^(.*?)（(.+)）$/);
  const baseLabel = match ? match[1] : cycleLabel;
  const daySuffix = match ? match[2] : '';

  const baseRRule = CALENDAR_CYCLE_RRULE_MAP_[baseLabel];
  if (!baseRRule || !daySuffix) return baseRRule || '';

  let byDayCodes;
  if (daySuffix === '平日') {
    byDayCodes = ['MO', 'TU', 'WE', 'TH', 'FR'];
  } else if (daySuffix === '週末') {
    byDayCodes = ['SA', 'SU'];
  } else {
    byDayCodes = daySuffix.split('、').map(function (d) { return DAY_LABEL_TO_CODE_[d]; }).filter(Boolean);
  }

  return byDayCodes.length ? (baseRRule + ';BYDAY=' + byDayCodes.join(',')) : baseRRule;
}

/**
 * 修改一個日曆行程的標題。如果是重複行程，改的是整個系列（用 recurringEventId 對應的
 * 主行程），所有次的標題都會一起更新；不是重複行程的話，就只改這一筆本身。
 */
function updateCalendarEventTitle(eventId, recurringEventId, value, calendarId) {
  const targetId = recurringEventId || eventId;
  if (!targetId) throw new Error('缺少行程 ID');
  Calendar.Events.patch({ summary: value }, calendarId || 'primary', targetId);
  return { success: true };
}

/**
 * 把「為習慣禱告」（calendar.html）的一個行程連同週期，匯出成「表單回覆 1」的一筆新資料，
 * 讓它從此也出現在禱告卡片（index.html）的清單裡。只新增一列，不會動到原本的日曆行程。
 * 欄位對照：A時間戳記（現在時間）、B事項（value）、C DG 週期（cycle）、D備註（note，選填）、
 * E~H留白（本次禱告時間留白＝立刻出現在待禱告清單）。
 */
function exportCalendarEventToPrayerSheet(value, cycle, note) {
  if (!value) throw new Error('缺少事項內容');
  const sheet = getSheet_();
  sheet.appendRow([new Date(), value, cycle || '', note || '', '', '', '', '']);
  return { exported: true };
}

/**
 * 把「為習慣禱告」（calendar.html）的一個行程直接複製到 Google Tasks 預設清單，
 * 不會動到原本的日曆行程，可以重複按、重複複製。
 */
function exportCalendarEventToTasks(value) {
  if (!value) throw new Error('缺少事項內容');
  const copied = copyTextToDefaultTaskList_(value, '', '為習慣禱告日曆行程');
  return { success: copied, copied: copied };
}

/**
 * 抓某個清單「全部」未完成任務（Tasks API 一次最多回 100 筆，要用 nextPageToken 翻頁）。
 * 2026-11-26：以前只抓第一頁，未完成超過 100 筆時，完成幾十項後重新整理，
 * 後面原本沒抓到的任務補上來，數字看起來「又變回 100」（例如 📋14＋💬86）。
 */
function listAllOpenTasks_(listId) {
  const all = [];
  let pageToken;
  do {
    const opts = { showCompleted: false, showHidden: false, maxResults: 100 };
    if (pageToken) opts.pageToken = pageToken;
    const res = Tasks.Tasks.list(listId, opts);
    (res.items || []).forEach(function (t) { all.push(t); });
    pageToken = res.nextPageToken;
  } while (pageToken && all.length < 2000);
  return all;
}

/**
 * 給 today.html 用：從 Google Tasks 預設清單（第一個清單）抓出所有未完成的項目，
 * 當作「今天」的臨時清單——這份清單本身就是即時抓取，不額外存檔，
 * 所以每次打開 today.html 都會自動反映當下 Google Tasks 預設清單的最新內容（等同「每天更新」）。
 */
function getTodayTasksList() {
  const defaultListId = getDefaultTaskListIdOrNull_();
  if (!defaultListId) {
    return { items: [], total: 0 };
  }

  const items = listAllOpenTasks_(defaultListId).map(function (t) {
    return {
      id: t.id,
      text: t.title || '(無標題)',
      note: t.notes || ''
    };
  });

  return { items: items, total: items.length };
}

/**
 * 列出 Google Tasks 預設清單裡「未完成」且標題以指定前綴開頭的任務（nonwork.html「為非工作事務禱告」用，前綴預設 H）。
 * 跟 getTodayTasksList 一樣即時抓取、不存檔；標題原樣回傳（含前綴），編輯時才不會弄掉前綴。
 */
function getPrefixTasksList(prefix) {
  // 放寬比對：不分大小寫、全形半形視為相同（NFKC，例如「Ｈ」＝「H」），標題開頭的空白（含全形空格）忽略
  const norm = function (str) { return String(str).normalize('NFKC').replace(/^\s+/, '').toLowerCase(); };
  const p = norm(prefix || 'H');
  const all = getTodayTasksList().items;
  const items = all.filter(function (t) { return norm(t.text).indexOf(p) === 0; });
  return { items: items, total: items.length };
}

/**
 * 修改 Google Tasks 裡一個項目的標題。
 * listId 不指定的話預設用第一個清單（跟 today.html 抓的清單一致），
 * 但關鍵字查詢找到的任務可能在其他清單，所以需要能指定 listId。
 */
function updateTaskTitle(taskId, value, listId) {
  if (!taskId) throw new Error('缺少 Task ID');
  const targetListId = resolveTaskListId_(taskId, listId || getDefaultTaskListId_());
  patchTaskFriendly_({ title: value }, targetListId, taskId);
  return { success: true };
}

/**
 * 找出任務實際所在的清單：先試 preferredListId，不在那裡（頁面開著期間被移到「工作日」、
 * 在手機上搬了清單、預設清單快取變動…）就掃所有清單找同一個 taskId。
 * 找不到代表已經在別處完成／刪除，回報看得懂的訊息，不丟 Google 原始的「Task not found」。
 */
function resolveTaskListId_(taskId, preferredListId) {
  if (preferredListId) {
    try {
      Tasks.Tasks.get(preferredListId, taskId);
      return preferredListId;
    } catch (err) { /* 不在這個清單，往下找 */ }
  }
  const lists = Tasks.Tasklists.list({ maxResults: 100 }).items || [];
  for (let i = 0; i < lists.length; i++) {
    if (lists[i].id === preferredListId) continue;
    try {
      Tasks.Tasks.get(lists[i].id, taskId);
      return lists[i].id;
    } catch (err) { /* 繼續找下一個清單 */ }
  }
  throw new Error('找不到這個待辦，可能已經在別處完成、刪除或移走了，請重新整理頁面');
}

// 從 Google 文件／Chat 指派來的任務，Tasks API 不允許修改（會回「The caller does not have permission」），
// 改成看得懂的說明
function patchTaskFriendly_(resource, listId, taskId) {
  try {
    return Tasks.Tasks.patch(resource, listId, taskId);
  } catch (err) {
    if (String(err).indexOf('permission') !== -1) {
      throw new Error('Google 不允許程式修改這個待辦（通常是從 Google 文件或 Chat 指派來的任務），請到原本的文件／Chat 或 Google Tasks 裡直接完成');
    }
    throw err;
  }
}

/**
 * 把 Google Tasks 裡的一個項目標記為完成（不是真的刪除，Tasks 裡還留著已完成的紀錄）。
 * listId 不指定的話預設用第一個清單，理由同 updateTaskTitle。
 */
function completeTaskItem(taskId, listId) {
  if (!taskId) throw new Error('缺少 Task ID');
  const targetListId = resolveTaskListId_(taskId, listId || getDefaultTaskListId_());
  patchTaskFriendly_({ status: 'completed' }, targetListId, taskId);
  return { success: true, listId: targetListId };
}

/**
 * all.html 操作歷程「復原完成」：把 Google Tasks 的任務改回未完成。
 */
function uncompleteTaskItem(taskId, listId) {
  if (!taskId) throw new Error('缺少 Task ID');
  const targetListId = resolveTaskListId_(taskId, listId || getDefaultTaskListId_());
  patchTaskFriendly_({ status: 'needsAction', completed: null }, targetListId, taskId);
  return { success: true };
}

// Google Tasks 預設清單的 id 幾乎不會變動，用 CacheService 快取起來（6 小時，CacheService 允許的上限），
// 省掉每次操作（抽任務、列清單、編輯標題...）都要先打一次 Tasks.Tasklists.list 的來回時間——
// 「隨機抽一個待辦任務」會明顯變快就是靠這個快取。
const DEFAULT_TASK_LIST_ID_CACHE_KEY = 'defaultTaskListId_v1';
const DEFAULT_TASK_LIST_ID_CACHE_SECONDS = 21600;

function getDefaultTaskListIdOrNull_() {
  const cache = CacheService.getScriptCache();
  const cached = cache.get(DEFAULT_TASK_LIST_ID_CACHE_KEY);
  if (cached) return cached;

  const taskLists = Tasks.Tasklists.list({ maxResults: 1 });
  if (!taskLists.items || taskLists.items.length === 0) return null;

  const id = taskLists.items[0].id;
  cache.put(DEFAULT_TASK_LIST_ID_CACHE_KEY, id, DEFAULT_TASK_LIST_ID_CACHE_SECONDS);
  return id;
}

/**
 * 診斷用：手動在 Apps Script 編輯器選這個函式執行，測試 Google Tasks 的「寫入」權限夠不夠。
 * 跟 getTodayTasksList 這種唯讀操作不一樣，這裡會真的新增一筆任務再刪掉（不會留下垃圾資料），
 * 如果 oauthScopes 的 tasks 寫入權限沒有正確授權，這一步才會觸發授權畫面或丟出權限錯誤。
 * 確認權限問題解決後，這個函式可以刪掉。
 */
function testTasksWritePermission() {
  const listId = getDefaultTaskListIdOrNull_();
  if (!listId) {
    Logger.log('找不到 Google Tasks 清單');
    return;
  }
  const created = Tasks.Tasks.insert({ title: '__permission_test__，可以刪掉' }, listId);
  Logger.log('新增測試任務成功，id=' + created.id);
  Tasks.Tasks.remove(listId, created.id);
  Logger.log('刪除測試任務成功，寫入權限正常');
}

function getDefaultTaskListId_() {
  const id = getDefaultTaskListIdOrNull_();
  if (!id) throw new Error('找不到 Google Tasks 清單');
  return id;
}

/**
 * query.html 關鍵字查詢用：掃描使用者「所有」Google Tasks 清單（不只預設清單）裡還沒完成的項目，
 * 標題包含指定關鍵字的都回傳（不分大小寫）。只用來查詢呈現，不會把這些任務寫回「表單回覆 1」，
 * 也不會動 Google Tasks 本身的資料——單純多一個資料來源讓查詢結果一起顯示。
 */
function searchGoogleTasks(keyword) {
  const trimmedKeyword = (keyword || '').toString().trim().toLowerCase();
  if (!trimmedKeyword) return { items: [] };

  const taskLists = Tasks.Tasklists.list({ maxResults: 100 });
  const items = [];

  (taskLists.items || []).forEach(list => {
    const tasksResult = Tasks.Tasks.list(list.id, { showCompleted: false, maxResults: 100 });
    (tasksResult.items || []).forEach(t => {
      const title = t.title || '';
      if (title.toLowerCase().indexOf(trimmedKeyword) === -1) return;
      items.push({
        source: 'googleTasks',
        listId: list.id,
        listTitle: list.title || '',
        taskId: t.id,
        text: title,
        note: t.notes || ''
      });
    });
  });

  return { items: items };
}

/**
 * all.html「綜合禱告卡片」判斷重複用：列出使用者「所有」Google Tasks 清單（不只預設清單）裡
 * 還沒完成的項目。跟 searchGoogleTasks 共用同一個「掃全部清單」邏輯，差別是這裡不用關鍵字篩選、
 * 全部回傳——前端會拿這份清單跟習慣/網絡/多方/待辦四個來源的文字比對找重複，不會把這些項目
 * 顯示成卡片本身（預設清單的項目已經是「待辦」來源的卡片了，這裡主要是抓「預設清單以外」的重複）。
 */
function getAllGoogleTasksAllLists() {
  const taskLists = Tasks.Tasklists.list({ maxResults: 100 });
  const items = [];

  (taskLists.items || []).forEach(list => {
    const tasksResult = Tasks.Tasks.list(list.id, { showCompleted: false, maxResults: 100 });
    (tasksResult.items || []).forEach(t => {
      items.push({
        listId: list.id,
        listTitle: list.title || '',
        taskId: t.id,
        text: t.title || '(無標題)',
        note: t.notes || ''
      });
    });
  });

  return { items: items };
}

// 禱告首頁「隨機抽任務」用：已抽過的 Task ID 清單，存在 PropertiesService（跟這份試算表綁定）
const DRAWN_TASK_IDS_PROP_KEY = 'drawnTaskIds';

// 禱告首頁「隨機抽任務」用：把每次抽到的任務記錄到這個日曆，當作實際花費時間的紀錄
const DRAW_TASK_CALENDAR_ID = '84bd77a44cae8733190797728561b22f16a8458aa1ea4e012c4e6c3fc847d5ec@group.calendar.google.com';
const DRAW_TASK_DEFAULT_DURATION_MINUTES = 1;
// 上一筆「抽任務」事件的 ID，存在 PropertiesService，讓下一次點擊可以回填它的結束時間
const LAST_DRAW_TASK_EVENT_ID_PROP_KEY = 'lastDrawTaskEventId';
// 上一筆「抽任務」事件的開始時間（毫秒），回填結束時間時用來判斷是不是隔太久
const LAST_DRAW_TASK_EVENT_START_PROP_KEY = 'lastDrawTaskEventStart';
// 一筆記錄最長多久：下一次點擊離開始時間超過這個長度（例如隔夜才再抽），
// 上一筆就只記到「開始 + 這個分鐘數」，不會變成跨好幾個小時、甚至隔夜的行程
const DRAW_TASK_MAX_DURATION_MINUTES = 60;

/**
 * 把這次點擊「隨機抽任務」的時間記錄到 DRAW_TASK_CALENDAR_ID：
 * 這個時間是新任務的開始時間，同時也是「上一個任務」事件的結束時間（回填上一筆事件的 end）。
 * 新事件預設結束時間是開始時間 + 1 分鐘，等下一次點擊時會被回填成真正的結束時間；
 * 如果之後都沒有再點擊，最後一筆事件就會維持這個預設 1 分鐘的長度；
 * 隔太久才點擊（超過 DRAW_TASK_MAX_DURATION_MINUTES，例如隔夜）時，上一筆只記到開始 + 這個上限。
 */
function logDrawnTaskToCalendar_(taskText) {
  const now = new Date();
  const props = PropertiesService.getDocumentProperties();
  const lastEventId = props.getProperty(LAST_DRAW_TASK_EVENT_ID_PROP_KEY);

  if (lastEventId) {
    try {
      // patch 是局部更新，不用先 get 整筆事件再改欄位送回去——省一次來回，「隨機抽任務」明顯變快
      let lastStart = Number(props.getProperty(LAST_DRAW_TASK_EVENT_START_PROP_KEY));
      // 舊版沒存開始時間：只有這一次多 get 一次事件
      if (!lastStart) lastStart = new Date(Calendar.Events.get(DRAW_TASK_CALENDAR_ID, lastEventId).start.dateTime).getTime();
      const maxEnd = lastStart + DRAW_TASK_MAX_DURATION_MINUTES * 60 * 1000;
      const end = new Date(Math.min(now.getTime(), maxEnd));
      Calendar.Events.patch({ end: { dateTime: end.toISOString() } }, DRAW_TASK_CALENDAR_ID, lastEventId);
    } catch (err) {
      // 上一筆事件可能已被刪除或找不到，忽略，直接建立新的一筆
    }
  }

  const defaultEnd = new Date(now.getTime() + DRAW_TASK_DEFAULT_DURATION_MINUTES * 60 * 1000);
  const newEvent = Calendar.Events.insert({
    summary: taskText,
    start: { dateTime: now.toISOString() },
    end: { dateTime: defaultEnd.toISOString() }
  }, DRAW_TASK_CALENDAR_ID);

  props.setProperties({
    [LAST_DRAW_TASK_EVENT_ID_PROP_KEY]: newEvent.id,
    [LAST_DRAW_TASK_EVENT_START_PROP_KEY]: String(now.getTime())
  });
}

/**
 * 禱告首頁「隨機抽任務」用：回傳 Google Tasks 預設清單的未完成項目，以及目前這一輪已抽過的 Task ID。
 * 前端載入頁面時先抓一次，之後點按鈕直接在前端抽（不用等 Apps Script 來回），
 * 抽完再呼叫 recordDrawnTask 把結果存回來。
 */
function getDrawState() {
  const defaultListId = getDefaultTaskListIdOrNull_();
  if (!defaultListId) return { items: [], drawnIds: [] };

  const items = listAllOpenTasks_(defaultListId).map(function (t) {
    return { id: t.id, text: t.title || '(無標題)', note: t.notes || '' };
  });

  let drawnIds = [];
  try {
    drawnIds = JSON.parse(PropertiesService.getDocumentProperties().getProperty(DRAWN_TASK_IDS_PROP_KEY) || '[]');
  } catch (err) {
    drawnIds = [];
  }
  // 只保留仍然存在於目前清單裡的已抽 ID，避免任務被刪除後永遠佔著「已抽過」的名額
  const currentIds = items.map(function (t) { return t.id; });
  drawnIds = drawnIds.filter(function (id) { return currentIds.indexOf(id) !== -1; });

  return { items: items, drawnIds: drawnIds };
}

/**
 * 前端抽完任務後呼叫：把抽到的 Task ID 記進已抽清單（reset=true 代表整輪抽完、重新開始一輪），
 * 並把這次抽選記錄到 DRAW_TASK_CALENDAR_ID（見 logDrawnTaskToCalendar_）。
 */
function recordDrawnTask(taskId, text, reset) {
  if (!taskId) throw new Error('缺少 Task ID');
  const props = PropertiesService.getDocumentProperties();
  let drawnIds = [];
  if (reset !== 'true') {
    try {
      drawnIds = JSON.parse(props.getProperty(DRAWN_TASK_IDS_PROP_KEY) || '[]');
    } catch (err) {
      drawnIds = [];
    }
  }
  if (drawnIds.indexOf(taskId) === -1) drawnIds.push(taskId);
  props.setProperty(DRAWN_TASK_IDS_PROP_KEY, JSON.stringify(drawnIds));

  logDrawnTaskToCalendar_(text || '');
  return { success: true };
}

/**
 * 禱告首頁「今天的 Highlight」抽籤計時：開始計時時先在 DRAW_TASK_CALENDAR_ID 建一筆事件，
 * 結束時間先填預計結束（開始 + 計時分鐘數），計時結束再用 finishHighlightSession 回填實際結束時間和結果。
 * 這樣就算計時中途關掉頁面，日曆上也至少留著預計的那段時間。
 */
function startHighlightSession(text, startMs, minutes) {
  if (!text) throw new Error('缺少 Highlight 內容');
  const mins = Math.max(1, parseInt(minutes, 10) || 1);
  const start = startMs ? new Date(Number(startMs)) : new Date();
  const end = new Date(start.getTime() + mins * 60 * 1000);
  const event = Calendar.Events.insert({
    summary: '⭐ ' + text,
    description: '計時 ' + mins + ' 分鐘（進行中）',
    start: { dateTime: start.toISOString() },
    end: { dateTime: end.toISOString() }
  }, DRAW_TASK_CALENDAR_ID);
  return { success: true, eventId: event.id };
}

// 「今天的 Highlight」設定（Highlight 清單、是否含 Google Task、計時分鐘數），存在 PropertiesService 讓各裝置同步
const HIGHLIGHT_SETTINGS_PROP_KEY = 'highlightSettings';
const HIGHLIGHT_MAX_ITEMS = 11; // 另外第 1 個固定是 Google Task，合計最多 12 個（2026-12-04 從 7 改 12）
const HIGHLIGHT_MAX_CANDIDATES = 30; // 候選區（不參加抽籤，2026-12-03 從 7 改 30）
const HIGHLIGHT_CANDIDATE_MAX_CHARS = 80; // 每個候選最多字數（PropertiesService 單一值上限約 9KB）

function compactHighlightList_(arr) {
  return (Array.isArray(arr) ? arr : []).map(function (t) { return String(t || '').trim(); })
    .filter(function (t) { return t !== ''; });
}

/** 回傳已存的 Highlight 設定；還沒存過時 settings 是 null（前端會改用自己的預設值）。 */
function getHighlightSettings() {
  const raw = PropertiesService.getDocumentProperties().getProperty(HIGHLIGHT_SETTINGS_PROP_KEY);
  return { settings: raw ? JSON.parse(raw) : null };
}

function saveHighlightSettings(json) {
  let input;
  try {
    input = JSON.parse(json || '');
  } catch (err) {
    throw new Error('設定格式錯誤');
  }
  const settings = {
    googleTask: input.googleTask !== false,
    // 自動補位（2026-12-07）：空格拿掉，後面的往前補
    items: compactHighlightList_(input.items).slice(0, HIGHLIGHT_MAX_ITEMS),
    candidates: compactHighlightList_(input.candidates).slice(0, HIGHLIGHT_MAX_CANDIDATES).map(function (t) {
      return t.slice(0, HIGHLIGHT_CANDIDATE_MAX_CHARS);
    }),
    minutes: Math.min(240, Math.max(1, parseInt(input.minutes, 10) || 25))
  };
  PropertiesService.getDocumentProperties().setProperty(HIGHLIGHT_SETTINGS_PROP_KEY, JSON.stringify(settings));
  return { success: true, settings: settings };
}

/**
 * all.html「⭐ Highlight」來源（2026-12-07）：Highlight（第 1 格 Google Task 不算）與候選區的每一格當成一張卡片，沒有週期。
 * kind：'item'＝Highlight（settings.items）、'cand'＝候選區（settings.candidates）；index 是在該陣列裡的位置。
 */
function getHighlightEntries() {
  const raw = PropertiesService.getDocumentProperties().getProperty(HIGHLIGHT_SETTINGS_PROP_KEY);
  const settings = raw ? JSON.parse(raw) : {};
  const out = [];
  [['item', settings.items], ['cand', settings.candidates]].forEach(function (pair) {
    compactHighlightList_(pair[1]).forEach(function (text, i) {
      out.push({ kind: pair[0], index: i, text: text });
    });
  });
  return { items: out };
}

/**
 * 改／刪除 Highlight 或候選區的某一格（value 空字串＝刪除，後面的往前補位）。
 * expect 是前端看到的舊文字：index 那格對不上就改找同文字的格子，都找不到丟錯（首頁可能已經改過）。
 * 回傳 index、oldValue 給操作歷程復原用。
 */
function updateHighlightEntry(kind, index, expect, value) {
  const key = kind === 'item' ? 'items' : kind === 'cand' ? 'candidates' : '';
  if (!key) throw new Error('kind 錯誤');
  const max = key === 'items' ? HIGHLIGHT_MAX_ITEMS : HIGHLIGHT_MAX_CANDIDATES;
  const v = String(value || '').replace(/\s+/g, ' ').trim().slice(0, HIGHLIGHT_CANDIDATE_MAX_CHARS);
  const want = String(expect || '').trim();
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const props = PropertiesService.getDocumentProperties();
    const raw = props.getProperty(HIGHLIGHT_SETTINGS_PROP_KEY);
    const settings = raw ? JSON.parse(raw) : { googleTask: true, items: [], candidates: [], minutes: 25 };
    // 自動補位：清單沒有空格，刪除＝拿掉後面往前補；expect 空字串＝插回 index 那個位置（復原刪除用）
    const arr = compactHighlightList_(settings[key]).slice(0, max);
    let i = parseInt(index, 10);
    let oldValue;
    if (want === '') {
      if (!v) throw new Error('缺少內容');
      if (arr.length >= max) throw new Error('已經滿了（' + max + ' 格），請先清掉一格');
      i = (i >= 0 && i <= arr.length) ? i : arr.length;
      arr.splice(i, 0, v);
      oldValue = '';
    } else {
      if (!(i >= 0 && arr[i] === want)) i = arr.indexOf(want);
      if (i === -1) throw new Error('找不到「' + want + '」，可能已在首頁改過，請重新整理');
      oldValue = arr[i];
      if (v) arr[i] = v; else arr.splice(i, 1);
    }
    settings[key] = arr;
    props.setProperty(HIGHLIGHT_SETTINGS_PROP_KEY, JSON.stringify(settings));
    return { success: true, index: i, oldValue: oldValue };
  } finally {
    lock.releaseLock();
  }
}

/**
 * all.html Highlight 卡片「移到候選區／移到 Highlight」（2026-12-07）：kind 是目前所在（item／cand），
 * 從那邊拿掉、加到另一邊最後面（另一邊已有同文字就只拿掉；滿了丟錯）。復原＝用另一邊的 kind 再搬一次。
 */
function moveHighlightEntry(kind, expect) {
  const fromKey = kind === 'item' ? 'items' : kind === 'cand' ? 'candidates' : '';
  if (!fromKey) throw new Error('kind 錯誤');
  const toKey = fromKey === 'items' ? 'candidates' : 'items';
  const toMax = toKey === 'items' ? HIGHLIGHT_MAX_ITEMS : HIGHLIGHT_MAX_CANDIDATES;
  const want = String(expect || '').trim();
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const props = PropertiesService.getDocumentProperties();
    const raw = props.getProperty(HIGHLIGHT_SETTINGS_PROP_KEY);
    const settings = raw ? JSON.parse(raw) : { googleTask: true, items: [], candidates: [], minutes: 25 };
    const from = compactHighlightList_(settings[fromKey]);
    const to = compactHighlightList_(settings[toKey]);
    const i = from.indexOf(want);
    if (i === -1) throw new Error('找不到「' + want + '」，可能已在首頁改過，請重新整理');
    const already = to.indexOf(want) !== -1;
    if (!already && to.length >= toMax) {
      throw new Error((toKey === 'items' ? 'Highlight' : '候選區') + ' 已經滿了（' + toMax + ' 格），請先清掉一格');
    }
    from.splice(i, 1);
    if (!already) to.push(want.slice(0, HIGHLIGHT_CANDIDATE_MAX_CHARS));
    settings[fromKey] = from;
    settings[toKey] = to;
    props.setProperty(HIGHLIGHT_SETTINGS_PROP_KEY, JSON.stringify(settings));
    return { success: true, toKind: toKey === 'items' ? 'item' : 'cand', already: already, index: to.indexOf(want) };
  } finally {
    lock.releaseLock();
  }
}

/**
 * all.html「⭐ 進入 Highlight 候選區」（2026-12-03）：把一段文字放進 Highlight 候選區第一個空格。
 * 已經在候選區就不重複加；30 格都滿了丟錯。用 ScriptLock 避免跟 saveHighlightSettings 同時寫互相蓋掉。
 */
function addHighlightCandidate(text) {
  const t = String(text || '').replace(/\s+/g, ' ').trim().slice(0, HIGHLIGHT_CANDIDATE_MAX_CHARS);
  if (!t) throw new Error('缺少內容');
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const props = PropertiesService.getDocumentProperties();
    const raw = props.getProperty(HIGHLIGHT_SETTINGS_PROP_KEY);
    const settings = raw ? JSON.parse(raw) : { googleTask: true, items: [], candidates: [], minutes: 25 };
    const cands = compactHighlightList_(settings.candidates).slice(0, HIGHLIGHT_MAX_CANDIDATES);
    const existing = cands.indexOf(t);
    if (existing !== -1) return { success: true, status: 'existing', index: existing + 1, text: t };
    if (cands.length >= HIGHLIGHT_MAX_CANDIDATES) throw new Error('Highlight 候選區 ' + HIGHLIGHT_MAX_CANDIDATES + ' 格都滿了，請先到首頁設定清掉一些');
    const idx = cands.length;
    cands.push(t);
    settings.candidates = cands;
    props.setProperty(HIGHLIGHT_SETTINGS_PROP_KEY, JSON.stringify(settings));
    return { success: true, status: 'added', index: idx + 1, text: t };
  } finally {
    lock.releaseLock();
  }
}

/**
 * 「今天的 Highlight」計時結束（或提前結束）：回填實際結束時間，描述寫上計時／實際分鐘數和這階段的結果。
 */
function finishHighlightSession(eventId, endMs, minutes, outcome) {
  if (!eventId) throw new Error('缺少事件 ID');
  const event = Calendar.Events.get(DRAW_TASK_CALENDAR_ID, eventId);
  const start = new Date(event.start.dateTime);
  let end = endMs ? new Date(Number(endMs)) : new Date();
  // 結果按鈕隔很久才按（例如隔天）時，最多只記到預計結束時間再加 DRAW_TASK_MAX_DURATION_MINUTES，避免隔夜的行程
  const maxEnd = start.getTime() + ((parseInt(minutes, 10) || 0) + DRAW_TASK_MAX_DURATION_MINUTES) * 60 * 1000;
  if (end.getTime() > maxEnd) end = new Date(maxEnd);
  // 至少保留 1 分鐘，避免結束時間早於開始時間讓日曆拒絕
  if (end.getTime() - start.getTime() < 60 * 1000) end = new Date(start.getTime() + 60 * 1000);
  const actualMins = Math.round((end.getTime() - start.getTime()) / 60000);
  const lines = ['計時 ' + (parseInt(minutes, 10) || '?') + ' 分鐘，實際 ' + actualMins + ' 分鐘'];
  if (outcome) lines.push('結果：' + outcome);
  Calendar.Events.patch({
    end: { dateTime: end.toISOString() },
    description: lines.join('\n')
  }, DRAW_TASK_CALENDAR_ID, eventId);
  return { success: true };
}

/**
 * 刪除一個日曆行程。如果是重複行程，會用 recurringEventId 刪除整個系列；
 * 不是重複行程的話，就只刪除這一筆。
 */
function deleteCalendarEvent(eventId, recurringEventId, calendarId) {
  const targetId = recurringEventId || eventId;
  if (!targetId) throw new Error('缺少行程 ID');

  Calendar.Events.remove(calendarId || 'primary', targetId);
  return { success: true };
}

// 同一個重複行程系列，今天可能出現不只一筆（理論上不會，但保險起見快取，避免重複打 API）
const RECURRENCE_MASTER_CACHE_ = {};

function getRecurrenceLabel_(ev, calendarId) {
  if (!ev.recurringEventId) return '不重複';

  const calId = calendarId || 'primary';
  const cacheKey = calId + '|' + ev.recurringEventId;
  let master = RECURRENCE_MASTER_CACHE_[cacheKey];
  if (!master) {
    try {
      master = Calendar.Events.get(calId, ev.recurringEventId);
      RECURRENCE_MASTER_CACHE_[cacheKey] = master;
    } catch (err) {
      return '重複（無法讀取規則）';
    }
  }

  const rrule = (master.recurrence || []).filter(function (r) { return r.indexOf('RRULE:') === 0; })[0];
  return rrule ? parseRRuleLabel_(rrule) : '重複';
}

/**
 * 把 RRULE 換算成跟 CYCLE_MAP 顯示格式一致的週期文字，方便跟禱告卡片的週期樣式對齊；
 * 沒有對應到既有週期選項的，就直接顯示還原後的規則文字。
 */
function parseRRuleLabel_(rrule) {
  const freqMatch = rrule.match(/FREQ=([A-Z]+)/);
  const intervalMatch = rrule.match(/INTERVAL=(\d+)/);
  const freq = freqMatch ? freqMatch[1] : '';
  const interval = intervalMatch ? parseInt(intervalMatch[1], 10) : 1;

  if (freq === 'DAILY') {
    if (interval === 1) return 'D每天';
    if (interval === 2) return '2每兩天';
    if (interval === 3) return '3每三天';
    if (interval === 4) return '4每四天';
    if (interval === 5) return '5每五天';
    return '每' + interval + '天';
  }
  if (freq === 'WEEKLY') {
    const suffix = getByDaySuffix_(rrule);
    if (interval === 1) return 'W每週' + suffix;
    if (interval === 2) return 'DW每兩週' + suffix;
    return '每' + interval + '週' + suffix;
  }
  if (freq === 'MONTHLY') {
    if (interval === 1) return 'M每月';
    if (interval === 2) return '2M每兩個月';
    if (interval === 3) return 'S每季';
    if (interval === 6) return 'HY每半年';
    return '每' + interval + '個月';
  }
  if (freq === 'YEARLY') {
    if (interval === 1) return 'Y每年';
    if (interval === 3) return '3Y每三年';
    if (interval === 10) return '10Y每十年';
    return '每' + interval + '年';
  }

  return '重複（' + rrule.replace('RRULE:', '') + '）';
}

/**
 * 把 RRULE 裡的 BYDAY（星期幾限定）換算成附加說明文字，例如「（平日）」「（週末）」「（三、五）」，
 * 只用來讓週期文字更準確，沒有 BYDAY 就回傳空字串（維持跟原本一樣的顯示）。
 */
function getByDaySuffix_(rrule) {
  const match = rrule.match(/BYDAY=([A-Z,]+)/);
  if (!match) return '';

  const days = match[1].split(',');
  const dayLabel = { MO: '一', TU: '二', WE: '三', TH: '四', FR: '五', SA: '六', SU: '日' };
  const weekdayOrder = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
  const isWeekday = days.length === 5 && ['MO', 'TU', 'WE', 'TH', 'FR'].every(function (d) { return days.indexOf(d) !== -1; });
  const isWeekend = days.length === 2 && ['SA', 'SU'].every(function (d) { return days.indexOf(d) !== -1; });

  if (isWeekday) return '（平日）';
  if (isWeekend) return '（週末）';

  const sorted = days.slice().sort(function (a, b) { return weekdayOrder.indexOf(a) - weekdayOrder.indexOf(b); });
  return '（' + sorted.map(function (d) { return dayLabel[d] || d; }).join('、') + '）';
}

/**
 * 一次把「今天待禱告清單」全部抓出來（一次 getValues，不逐列讀取），
 * 每筆資料附上實際的工作表列號（row），前端存成本地暫存區，
 * 之後翻頁、隨機、跳項都直接用本地資料，不用再打 API。
 */
function getAllItems() {
  const sheet = getSheet_();
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return { items: [], total: 0 };

  const numRows = lastRow - 1;
  const allData = sheet.getRange(2, 1, numRows, 8).getValues();

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const items = [];
  for (let i = 0; i < allData.length; i++) {
    const dateVal = allData[i][COL.DATE - 1];
    let include = false;

    if (dateVal === '' || dateVal === null || dateVal === undefined) {
      include = true;
    } else if (dateVal instanceof Date && !isNaN(dateVal.getTime())) {
      const d = new Date(dateVal);
      d.setHours(0, 0, 0, 0);
      if (d.getTime() <= today.getTime()) include = true;
    }

    if (include) {
      items.push({
        row: i + 2, // 實際工作表列號，前端用這個定位，不受清單重新排序影響
        text: cellText_(allData[i][COL.TEXT - 1]),
        cycle: allData[i][COL.CYCLE - 1] || '',
        note: allData[i][COL.NOTE - 1] || '',
        tag: allData[i][COL.TAG - 1] || ''
      });
    }
  }

  return { items: items, total: items.length };
}

/**
 * home.html「最新輸入的禱告」用：掃描「表單回覆 1」全部列，依 A 欄時間戳記由新到舊排序，回傳前 limit 筆
 * （預設 100、最多 100）。沒有時間戳記的列排在最後（彼此依列號由大到小），只在有時間的不滿 limit 筆時才會出現。
 * 不套用到期篩選。
 */
function getRecentItems(limit) {
  const n = Math.max(1, Math.min(100, parseInt(limit, 10) || 100));
  const sheet = getSheet_();
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return { items: [] };

  const data = sheet.getRange(2, 1, lastRow - 1, 8).getValues();
  const tz = Session.getScriptTimeZone();

  const rows = [];
  for (let i = 0; i < data.length; i++) {
    const text = cellText_(data[i][COL.TEXT - 1]);
    if (!text.trim()) continue;
    const ts = data[i][0];
    const hasTs = ts instanceof Date && !isNaN(ts.getTime());
    rows.push({ i: i, sortTs: hasTs ? ts.getTime() : -Infinity, ts: hasTs ? ts : null });
  }
  rows.sort((x, y) => (y.sortTs - x.sortTs) || (y.i - x.i));

  const items = rows.slice(0, n).map(r => {
    const d = data[r.i];
    const dateVal = d[COL.DATE - 1];
    const isValidDate = dateVal instanceof Date && !isNaN(dateVal.getTime());
    return {
      row: r.i + 2,
      text: cellText_(d[COL.TEXT - 1]),
      cycle: d[COL.CYCLE - 1] || '',
      note: d[COL.NOTE - 1] || '',
      tag: d[COL.TAG - 1] || '',
      timeText: r.ts ? Utilities.formatDate(r.ts, tz, 'yyyy/MM/dd HH:mm') : '',
      dateText: isValidDate ? Utilities.formatDate(dateVal, tz, 'yyyy/MM/dd') : ''
    };
  });
  return { items: items };
}

/**
 * 查詢頁面用：掃描「表單回覆1」全部資料，回傳標籤（H欄）完全等於指定值的項目。
 * 預設（includeAll 為假）只回傳到期的項目（E欄「本次禱告時間」空白，或日期為
 * 今天／已過期）——跟 getAllItems()（index.html 首頁）的到期判斷邏輯完全一致，
 * 這樣標記完成、E 欄日期被推到未來後，重新查詢這個標籤就不會再看到剛完成的項目。
 * includeAll 為真時（查詢頁「全部輸出」勾選框用）不套用到期篩選，回傳整個標籤的
 * 全部成員，並附上 dateText（E欄日期文字，方便前端組成純文字輸出，空白代表未排定）。
 * 依 E 欄由舊到新排序（E欄空白視為最早，排在最前面）。
 */
function getItemsByTag(tag, includeAll) {
  const trimmedTag = (tag || '').toString().trim();
  if (!trimmedTag) return { items: [] };

  const sheet = getSheet_();
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return { items: [] };

  const numRows = lastRow - 1;
  const allData = sheet.getRange(2, 1, numRows, 8).getValues();

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  // 選的是「引號標籤」（某條事項文字裡有 "這個詞"）時，事項文字含有這個詞的也算進來
  const quotedWords = collectQuotedWords_(allData.map(r => [r[COL.TEXT - 1]]));
  const matchText = quotedWords.has(trimmedTag);
  const tagLower = trimmedTag.toLowerCase();
  const excluded = getQuotedExclusions_(); // 在卡片上按 ✕ 移除過這個引號標籤的項目不算

  const items = [];
  for (let i = 0; i < allData.length; i++) {
    const rowTag = (allData[i][COL.TAG - 1] || '').toString().trim();
    const textHit = matchText && (allData[i][COL.TEXT - 1] || '').toString().toLowerCase().indexOf(tagLower) !== -1
      && !isQuotedExcluded_(excluded, allData[i][COL.TEXT - 1], trimmedTag);
    if (rowTag !== trimmedTag && !textHit) continue;

    const dateVal = allData[i][COL.DATE - 1];
    const isValidDate = dateVal instanceof Date && !isNaN(dateVal.getTime());

    if (!includeAll && isValidDate) {
      const d = new Date(dateVal);
      d.setHours(0, 0, 0, 0);
      if (d.getTime() > today.getTime()) continue; // 還沒到期，不顯示
    }

    items.push({
      row: i + 2,
      text: cellText_(allData[i][COL.TEXT - 1]),
      cycle: allData[i][COL.CYCLE - 1] || '',
      note: allData[i][COL.NOTE - 1] || '',
      tag: allData[i][COL.TAG - 1] || '',
      noTags: excludedWordsOf_(excluded, allData[i][COL.TEXT - 1]),
      dateText: isValidDate ? Utilities.formatDate(dateVal, Session.getScriptTimeZone(), 'yyyy/MM/dd') : '',
      dateSortKey: isValidDate ? dateVal.getTime() : -1 // 空白日期排最前面
    });
  }

  items.sort((a, b) => a.dateSortKey - b.dateSortKey);
  items.forEach(it => { delete it.dateSortKey; });

  return { items: items };
}

/**
 * 查詢頁面用：掃描「表單回覆1」全部資料（不受今日待辦日期篩選影響），
 * 回傳事項文字（B欄）包含指定關鍵字的所有項目（不分大小寫）。
 */
function searchItems(keyword) {
  const trimmedKeyword = (keyword || '').toString().trim().toLowerCase();
  if (!trimmedKeyword) return { items: [] };

  const sheet = getSheet_();
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return { items: [] };

  const numRows = lastRow - 1;
  const allData = sheet.getRange(2, 1, numRows, 8).getValues();

  const excluded = getQuotedExclusions_();
  const items = [];
  for (let i = 0; i < allData.length; i++) {
    const text = cellText_(allData[i][COL.TEXT - 1]);
    if (text.toLowerCase().indexOf(trimmedKeyword) === -1) continue;

    const dateVal = allData[i][COL.DATE - 1];
    const isValidDate = dateVal instanceof Date && !isNaN(dateVal.getTime());

    items.push({
      row: i + 2,
      text: text,
      cycle: allData[i][COL.CYCLE - 1] || '',
      note: allData[i][COL.NOTE - 1] || '',
      tag: allData[i][COL.TAG - 1] || '',
      noTags: excludedWordsOf_(excluded, text),
      dateText: isValidDate ? Utilities.formatDate(dateVal, Session.getScriptTimeZone(), 'yyyy/MM/dd') : ''
    });
  }

  return { items: items };
}

/**
 * 儲存格值轉成文字（2026-11-30）：事項文字（B欄）被試算表自動轉成日期時，
 * getValues() 回 Date，JSON 會變成 "2026-12-15T16:00:00.000Z"，
 * 而列號確認用 String(Date) 又是另一種長字串，兩邊對不上 → 完成／刪除一直失敗、項目永遠留在清單。
 * 統一把 Date 格式化成 yyyy/MM/dd（有時間再加 HH:mm），列清單跟比對都用這個。
 */
function cellText_(v) {
  if (v instanceof Date && !isNaN(v.getTime())) {
    const tz = Session.getScriptTimeZone();
    const hasTime = Utilities.formatDate(v, tz, 'HH:mm:ss') !== '00:00:00';
    return Utilities.formatDate(v, tz, hasTime ? 'yyyy/MM/dd HH:mm' : 'yyyy/MM/dd');
  }
  if (v === null || v === undefined) return '';
  return String(v);
}

/**
 * 列號防呆＋自動校正：前端（all.html）會帶上它看到的列號（row）跟事項文字（expect）。
 * 該列文字跟 expect 一樣就直接用；不一樣（列號因別處刪除／排序／自動合併而位移）時，
 * 在整欄找文字完全相同的列，多個相同時取離原列號最近的一列，找不到才報錯（並附上該列現在的內容方便除錯）。
 * 沒帶 expect 就不檢查，直接用傳進來的列號（舊行為）。
 */
const ROW_TEXT_CHECKED_ACTIONS_ = [
  'completeByRow', 'undoCompleteByRow', 'deleteByRow', 'updateTextByRow', 'updateCycleByRow', 'updateTagByRow', 'updateNoteByRow',
  'removeQuotedTagByRow', 'restoreQuotedTagByRow',
  'setDateToNearestWeekday', 'setDateToNearestWeekend', 'copyToTasks'
];

function resolveRowByText_(sheet, row, expect) {
  if (expect === undefined || expect === null || expect === '') return row;
  const norm = function (s) { return cellText_(s).replace(/\s+/g, ' ').trim(); };
  const want = norm(expect);
  const lastRow = sheet.getLastRow();
  const actual = row <= lastRow ? norm(sheet.getRange(row, COL.TEXT).getValue()) : '';
  if (actual === want) return row;

  let best = -1;
  if (lastRow >= 2) {
    const texts = sheet.getRange(2, COL.TEXT, lastRow - 1, 1).getValues();
    for (let i = 0; i < texts.length; i++) {
      if (norm(texts[i][0]) !== want) continue;
      const r = i + 2;
      if (best === -1 || Math.abs(r - row) < Math.abs(best - row)) best = r;
    }
  }
  if (best === -1) {
    throw new Error('找不到內容為「' + want.slice(0, 30) + '」的項目（第 ' + row + ' 列現在是「' + actual.slice(0, 30) + '」），可能已被刪除或改過');
  }
  return best;
}

/**
 * 用實際列號標記完成（F欄打Y→推進E欄→清空F欄）。
 * 不需要重新掃描今日清單，前端可以背景呼叫，不阻塞畫面。
 */
function completeByRow(row, expect) {
  if (!row || row < 2) return { success: false };
  const sheet = getSheet_();
  row = resolveRowByText_(sheet, row, expect);
  const dates = markDone_(sheet, row);

  // 寫完立刻讀回來確認（2026-10-29：all.html 操作歷程顯示「完成 成功」，重新整理後項目卻還在、
  // E 欄日期沒變）。讀回來的日期不在今天之後就當失敗回報，不要再回「成功」騙前端。
  SpreadsheetApp.flush();
  const fmt = function (d) {
    return d instanceof Date && !isNaN(d.getTime()) ? Utilities.formatDate(d, Session.getScriptTimeZone(), 'yyyy/MM/dd') : String(d);
  };
  const saved = sheet.getRange(row, COL.DATE).getValue();
  const text = String(sheet.getRange(row, COL.TEXT).getValue() || '');
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  console.log('completeByRow 第 ' + row + ' 列「' + text.slice(0, 30) + '」：' + fmt(dates.oldDate) + ' → ' + fmt(dates.newDate) + '，讀回 ' + fmt(saved));
  if (!(saved instanceof Date) || saved.getTime() <= today.getTime()) {
    throw new Error('寫入後讀回第 ' + row + ' 列日期仍是 ' + fmt(saved) + '（應為 ' + fmt(dates.newDate) + '），完成沒有生效');
  }
  // oldDate 給 all.html 操作歷程的「復原」用：原本 E 欄空白就回空字串，復原時改回空白
  return { success: true, row: row, oldDate: dates.wasBlank ? '' : fmt(dates.oldDate), newDate: fmt(saved) };
}

/**
 * all.html 操作歷程「復原完成」：把 E 欄改回完成前的日期（value 是 yyyy/MM/dd，空字串＝改回空白），
 * 今日完成計數減一。列號跟其他列號類動作一樣，先在 doGet 用 expect 文字確認／找回。
 */
function undoCompleteByRow(row, value) {
  if (!row || row < 2) return { success: false };
  const sheet = getSheet_();
  const cell = sheet.getRange(row, COL.DATE);
  const m = String(value || '').match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})$/);
  if (m) {
    cell.setValue(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
    cell.setNumberFormat('yyyy/MM/dd');
  } else if (!value) {
    cell.setValue('');
  } else {
    throw new Error('日期格式不對：' + value);
  }
  recordPrayerUndone_();
  return { success: true, row: row };
}

/**
 * all.html 操作歷程「復原刪除」：從垃圾桶救回。trashRow 是刪除當下的垃圾桶列號，
 * 之後垃圾桶有別的列被永久刪除時會位移，所以先用事項文字確認，對不上就從下往上找同文字的最後一筆。
 */
function undoDeleteByRow(trashRow, expect) {
  const trashSheet = getTrashSheet_();
  const lastRow = trashSheet.getLastRow();
  const norm = function (s) { return cellText_(s).replace(/\s+/g, ' ').trim(); };
  const want = norm(expect);
  let row = trashRow;
  if (!(row >= 2 && row <= lastRow && norm(trashSheet.getRange(row, COL.TEXT).getValue()) === want)) {
    row = -1;
    if (lastRow >= 2) {
      const texts = trashSheet.getRange(2, COL.TEXT, lastRow - 1, 1).getValues();
      for (let i = texts.length - 1; i >= 0; i--) {
        if (norm(texts[i][0]) === want) { row = i + 2; break; }
      }
    }
  }
  if (row === -1) throw new Error('垃圾桶裡找不到「' + want.slice(0, 30) + '」，可能已被永久刪除或救回過了');
  return restoreFromTrash(row);
}

/**
 * 用實際列號「軟刪除」該列資料：整列搬到「垃圾桶」分頁最後一列（附上刪除時間戳記），
 * 再從主分頁移除，讓刪除可以即時執行、不用等使用者確認。
 * 刪除後，該列以下所有列號會往前移一位，前端收到成功回應後，
 * 會自動校正本地暫存區裡所有列號 > 這個 row 的項目（各減1）。
 * 真的要永久刪除，要另外對垃圾桶呼叫 deleteTrashItem 或 emptyTrash。
 */
function deleteByRow(row, expect) {
  if (!row || row < 2) return { success: false };
  const sheet = getSheet_();
  row = resolveRowByText_(sheet, row, expect);
  const lastCol = sheet.getLastColumn();
  const rowValues = sheet.getRange(row, 1, 1, lastCol).getValues()[0];

  const trashSheet = getTrashSheet_();
  const trashRow = trashSheet.getLastRow() + 1;
  trashSheet.getRange(trashRow, 1, 1, lastCol).setValues([rowValues]);
  trashSheet.getRange(trashRow, lastCol + 1).setValue(new Date());

  sheet.deleteRow(row);
  return { success: true, deletedRow: row, trashRow: trashRow };
}

/**
 * 多方禱告（表單回覆1）裡，事項文字跟 Google Tasks 預設清單「未完成」任務標題一樣的項目，
 * 一次全部丟進垃圾桶（軟刪除，可從垃圾桶救回），Google Tasks 那邊保留不動。
 * 比對方式跟 all.html 的「重複，也在」提示一致：連續空白視為一個、忽略前後空白，其餘要完全相同。
 * dryRun 為真時只回報會被丟掉的項目，不實際刪除（前端先給使用者確認用）。
 * 由下往上刪，避免刪掉一列後後面的列號位移。
 */
function trashMultiDuplicatesOfTasks(dryRun) {
  const norm = function (s) { return cellText_(s).replace(/\s+/g, ' ').trim(); };
  const taskTitles = {};
  getTodayTasksList().items.forEach(function (t) {
    const n = norm(t.text);
    if (n) taskTitles[n] = true;
  });

  const sheet = getSheet_();
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return { success: true, count: 0, items: [] };

  const texts = sheet.getRange(2, COL.TEXT, lastRow - 1, 1).getValues();
  const matches = [];
  for (let i = 0; i < texts.length; i++) {
    const n = norm(texts[i][0]);
    if (n && taskTitles[n]) matches.push({ row: i + 2, text: String(texts[i][0]) });
  }

  if (!dryRun) {
    for (let k = matches.length - 1; k >= 0; k--) {
      deleteByRow(matches[k].row);
    }
  }
  const taskDup = completeDuplicateTasksInEachList_(dryRun, norm);
  return {
    success: true,
    count: matches.length + taskDup.items.length,
    multiCount: matches.length,
    items: matches.map(function (m) { return m.text; }),
    taskDupItems: taskDup.items,
    taskDupFailed: taskDup.failed
  };
}

/**
 * Google Tasks 每個清單各自檢查：同一個清單裡未完成、標題一樣（比對方式同上）的任務，只留一個，
 * 其餘「標記完成」（不刪除，Google Tasks 的已完成紀錄裡還找得到，可以取消勾選救回）。
 * 留哪一個：備註最長的（資訊最多），一樣長就留清單裡排最前面的。不同清單之間的同名任務不算重複。
 * 從其他 App 建立、Google 不允許這個專案修改的任務會標記失敗，回報在 failed 裡，不中斷其他項目。
 */
function completeDuplicateTasksInEachList_(dryRun, norm) {
  const items = [];
  const failed = [];
  const lists = Tasks.Tasklists.list({ maxResults: 100 }).items || [];
  lists.forEach(function (list) {
    let all = [];
    let pageToken;
    do {
      const res = Tasks.Tasks.list(list.id, { showCompleted: false, maxResults: 100, pageToken: pageToken });
      all = all.concat(res.items || []);
      pageToken = res.nextPageToken;
    } while (pageToken);

    const groups = {};
    all.forEach(function (t) {
      const n = norm(t.title);
      if (n) (groups[n] = groups[n] || []).push(t);
    });
    Object.keys(groups).forEach(function (key) {
      const g = groups[key];
      if (g.length < 2) return;
      let keep = g[0];
      g.forEach(function (t) { if ((t.notes || '').length > (keep.notes || '').length) keep = t; });
      g.forEach(function (t) {
        if (t === keep) return;
        const label = '（' + (list.title || '未命名清單') + '）' + (t.title || '');
        if (dryRun) { items.push(label); return; }
        try {
          Tasks.Tasks.patch({ status: 'completed' }, list.id, t.id);
          items.push(label);
        } catch (err) {
          failed.push(label + '：' + (String(err).indexOf('permission') !== -1 ? 'Google 不允許這個專案修改（其他 App 建立的任務）' : String(err)));
        }
      });
    });
  });
  return { items: items, failed: failed };
}

/**
 * 取得（必要時建立）「垃圾桶」分頁：欄位結構跟主分頁一致，最後多一欄「刪除時間」。
 */
function getTrashSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(TRASH_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(TRASH_SHEET_NAME);
    const mainSheet = getSheet_();
    const headerRow = mainSheet.getRange(1, 1, 1, mainSheet.getLastColumn()).getValues()[0];
    sheet.getRange(1, 1, 1, headerRow.length).setValues([headerRow]);
    sheet.getRange(1, headerRow.length + 1).setValue('刪除時間');
  }
  return sheet;
}

/**
 * 列出垃圾桶目前所有項目，給前端「批次查看垃圾桶」用。
 */
function getTrashList() {
  const sheet = getTrashSheet_();
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return { items: [] };

  const lastCol = sheet.getLastColumn();
  const allData = sheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
  const items = [];
  for (let i = 0; i < allData.length; i++) {
    const deletedAt = allData[i][lastCol - 1];
    items.push({
      trashRow: i + 2,
      text: cellText_(allData[i][COL.TEXT - 1]),
      cycle: allData[i][COL.CYCLE - 1] || '',
      note: allData[i][COL.NOTE - 1] || '',
      tag: allData[i][COL.TAG - 1] || '',
      deletedAt: deletedAt instanceof Date ? deletedAt.toISOString() : ''
    });
  }
  // 最新丟進垃圾桶的排最前面
  items.reverse();
  return { items: items };
}

/**
 * 把垃圾桶裡的一列還原回主分頁（附加到最後一列），並從垃圾桶移除。
 */
function restoreFromTrash(trashRow) {
  if (!trashRow || trashRow < 2) return { success: false };
  const trashSheet = getTrashSheet_();
  const sheet = getSheet_();
  const lastCol = sheet.getLastColumn();

  const rowValues = trashSheet.getRange(trashRow, 1, 1, lastCol).getValues()[0];
  const newRow = sheet.getLastRow() + 1;
  sheet.getRange(newRow, 1, 1, lastCol).setValues([rowValues]);

  trashSheet.deleteRow(trashRow);
  return { success: true, row: newRow };
}

/**
 * 永久刪除垃圾桶裡的單一項目，不可復原。
 */
function deleteTrashItem(trashRow) {
  if (!trashRow || trashRow < 2) return { success: false };
  getTrashSheet_().deleteRow(trashRow);
  return { success: true };
}

/**
 * 清空垃圾桶：永久刪除目前垃圾桶裡的所有項目，不可復原。
 */
function emptyTrash() {
  const sheet = getTrashSheet_();
  const lastRow = sheet.getLastRow();
  if (lastRow >= 2) {
    sheet.deleteRows(2, lastRow - 1);
  }
  return { success: true };
}

/**
 * 新增一筆事項：附加到「表單回覆 1」的最後一列，只填 B（事項）／C（週期）／D（備註）／H（標籤），
 * E（本次禱告時間）／F（本次禱告完成）留空，跟現有邏輯一致（空白＝今天就要禱告）。
 */
function addItem(text, cycle, note, tag) {
  const trimmedText = (text || '').toString().trim();
  if (!trimmedText) return { error: '事項不可空白' };

  const sheet = getSheet_();
  const newRow = sheet.getLastRow() + 1;
  sheet.getRange(newRow, 1).setValue(new Date()); // A 欄時間戳記（跟表單回覆一樣），home.html「最新輸入的禱告」靠它排序
  sheet.getRange(newRow, COL.TEXT).setValue(trimmedText);
  sheet.getRange(newRow, COL.CYCLE).setValue(normalizeCode(cycle, CYCLE_MAP));
  sheet.getRange(newRow, COL.NOTE).setValue((note || '').toString().trim());
  sheet.getRange(newRow, COL.TAG).setValue(normalizeCode(tag, TAG_MAP));

  return { success: true, row: newRow };
}

/**
 * 用實際列號更新指定欄位（事項文字／週期／標籤）。
 */
function updateFieldByRow(row, col, value) {
  if (!row || row < 2) return { success: false };
  const sheet = getSheet_();
  // 改之前的值回傳給 all.html 操作歷程，「復原」時改回去
  const oldRaw = sheet.getRange(row, col).getValue();
  const oldValue = String(oldRaw);
  sheet.getRange(row, col).setValue(value);
  if (col === COL.TEXT) carryQuotedExclusions_(oldRaw, value);

  // 如果是標籤欄位，檢查是否需要複製到 Google Tasks（兩種情況都只複製，不會刪除這一列）
  if (col === COL.TAG) {
    // 週幾標籤 → 複製到對應的週幾清單
    const exported = exportWeekdayTagIfMatched_(sheet, row);
    if (exported) {
      return { success: true, row: row, exported: true, oldValue: oldValue };
    }

    // task預設清單標籤 → 2026-11-28 已廢棄，copyToDefaultTaskListIfTagged_ 一律回 false
    const copied = copyToDefaultTaskListIfTagged_(sheet, row);
    if (copied) {
      return { success: true, row: row, copied: true, oldValue: oldValue };
    }
  }

  return { success: true, row: row, oldValue: oldValue };
}

/**
 * 「平日禱告／週末禱告」按鈕用：把 E 欄（本次禱告時間）改成最近的平日或週末，
 * 今天本身如果已經符合就直接用今天，不然往後找最近一天。
 */
function setDateToNearestWeekday(row) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return setDateByRow_(row, nearestWeekday_(today));
}

function setDateToNearestWeekend(row) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return setDateByRow_(row, nearestWeekend_(today));
}

function nearestWeekday_(fromDate) {
  const d = new Date(fromDate);
  const day = d.getDay(); // 0=週日...6=週六
  if (day >= 1 && day <= 5) return d;
  d.setDate(d.getDate() + (day === 6 ? 2 : 1)); // 週六 +2 天、週日 +1 天，都是下一個週一
  return d;
}

function nearestWeekend_(fromDate) {
  const d = new Date(fromDate);
  const day = d.getDay();
  if (day === 0 || day === 6) return d;
  d.setDate(d.getDate() + (6 - day)); // 週一～週五往後推到下一個週六
  return d;
}

function setDateByRow_(row, dateObj) {
  if (!row || row < 2) return { success: false };
  const sheet = getSheet_();
  const cell = sheet.getRange(row, COL.DATE);
  cell.setValue(dateObj);
  cell.setNumberFormat('yyyy/MM/dd');
  return { success: true, row: row };
}

// 把 CYCLE_MAP 的值（如 'S每季'）去掉開頭的代號，換成純中文（如 '每季'）當 key，
// 用來比對 Google Tasks 標題前綴（例如「每季-同工會」）該對應哪個週期代碼。
const CYCLE_PLAIN_LABEL_MAP_ = (function () {
  const map = {};
  Object.keys(CYCLE_MAP).forEach(code => {
    const label = CYCLE_MAP[code];
    const plain = label.replace(/^[A-Za-z0-9]+/, '');
    if (plain) map[plain] = label;
  });
  return map;
})();

/**
 * 解析 Google Tasks 標題開頭的「週期-」前綴（例如「每季-同工會：...」）。
 * 有對應到週期就回傳 { cycle, text }（text 是去掉前綴後的標題)，沒有就回傳 null。
 */
// 常見異體字容錯：週/周、兩/二 視為同一個字，比對前綴時先正規化再查表
function normalizeCyclePrefixText_(text) {
  return text.replace(/周/g, '週').replace(/二/g, '兩');
}

function extractCyclePrefixFromTitle_(title) {
  const match = title.match(/^([一-龥]+)-(.*)$/);
  if (!match) return null;
  const cycle = CYCLE_PLAIN_LABEL_MAP_[normalizeCyclePrefixText_(match[1])];
  if (!cycle) return null;
  const text = match[2].trim();
  if (!text) return null;
  return { cycle: cycle, text: text };
}

// 帶這些前綴的任務是 apps-script-projects 的 google-task-shuffle／google-task-weekday-scheduler 管理的常駐任務
// （1＝本來就是從這份表「複製到 Tasks」出去的、H＝非工作事務、A/E＝工作區輪替、E每天／E週X／每天＝例行），
// 每天 05:00 匯入時要跳過，否則會把同一件事又寫回多方禱告，變成跟 Google Tasks 重複
const TASK_IMPORT_SKIP_PREFIXES_ = ['1', 'H', 'A', 'E', '每天'];

function isSkippedTaskImportTitle_(title) {
  const t = String(title || '').normalize('NFKC').replace(/^\s+/, '').toUpperCase();
  return TASK_IMPORT_SKIP_PREFIXES_.some(p => t.indexOf(p) === 0);
}

function importGoogleTasksToday_() {
  const sheet = getSheet_();
  const lastRow = sheet.getLastRow();
  // 2026-11-28 起不再打「task預設清單」標籤（已廢棄）

  // 建立「事項名稱→列號」對照表，用來判斷是否已存在
  const existingMap = {};
  if (lastRow >= 2) {
    const textValues = sheet.getRange(2, COL.TEXT, lastRow - 1, 1).getValues();
    textValues.forEach((row, i) => {
      const name = (row[0] || '').toString().trim();
      if (name) existingMap[name] = i + 2;
    });
  }

  const taskLists = Tasks.Tasklists.list({ maxResults: 1 });
  if (!taskLists.items || taskLists.items.length === 0) {
    console.log('找不到任何 Google Tasks 清單。');
    return;
  }
  const defaultListId = taskLists.items[0].id;
  const tasksResult = Tasks.Tasks.list(defaultListId, { showCompleted: false, maxResults: 100 });
  const tasks = tasksResult.items || [];

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  let updatedCount = 0, addedCount = 0, skippedCount = 0;

  tasks.forEach(task => {
    const rawTitle = (task.title || '').trim();
    if (!rawTitle) return;
    if (isSkippedTaskImportTitle_(rawTitle)) { skippedCount++; return; }

    // 標題若帶「週期-」前綴（例如「每季-同工會：...」），歸檔時拆掉前綴、
    // 同步把週期欄設成對應代碼（例如 S每季），並用去掉前綴後的文字比對既有列
    const prefixInfo = extractCyclePrefixFromTitle_(rawTitle);
    const title = prefixInfo ? prefixInfo.text : rawTitle;

    if (existingMap[title]) {
      const row = existingMap[title];
      const dateCell = sheet.getRange(row, COL.DATE);
      dateCell.setValue(today);
      dateCell.setNumberFormat('yyyy/MM/dd');

      if (prefixInfo) {
        sheet.getRange(row, COL.CYCLE).setValue(prefixInfo.cycle);
      }

      updatedCount++;
    } else {
      const newRow = sheet.getLastRow() + 1;
      sheet.getRange(newRow, COL.TEXT).setValue(title);
      sheet.getRange(newRow, COL.NOTE).setValue(task.notes || '');
      const dateCell = sheet.getRange(newRow, COL.DATE);
      dateCell.setValue(today);
      dateCell.setNumberFormat('yyyy/MM/dd');
      if (prefixInfo) {
        sheet.getRange(newRow, COL.CYCLE).setValue(prefixInfo.cycle);
      }
      existingMap[title] = newRow;
      addedCount++;
    }
  });

  console.log(`✅ Google Tasks 匯入完成：更新 ${updatedCount} 筆、新增 ${addedCount} 筆、跳過前綴任務 ${skippedCount} 筆。`);
}

/**
 * 手動執行一次：建立每天 05:00 自動執行 importGoogleTasksToday_ 的時間觸發器
 */
function setupTasksImportTrigger() {
  ScriptApp.getProjectTriggers().forEach(t => {
    if (t.getHandlerFunction() === 'importGoogleTasksToday_') {
      ScriptApp.deleteTrigger(t);
    }
  });

  ScriptApp.newTrigger('importGoogleTasksToday_')
    .timeBased()
    .everyDays(1)
    .atHour(5)
    .create();

  console.log('✅ 每天05:00匯入Google Tasks的觸發器已建立完成！');
}

function testImportGoogleTasksNow() {
  importGoogleTasksToday_();
}

/*************************************************************
 * 事項自動合併 v2
 *
 * 判重：整段字元 bigram 相似度（multiset 計數）＋ 片段涵蓋率雙路徑
 *       ＋ 開頭核心句比對（剝掉週幾代號等前綴後，只比對第一句）
 * 合併：LCS 對齊，共同內容只留一次，各版本獨有片段保留在原本位置
 * 分組：every（避免模糊比對造成的鏈式併吞）
 *
 * ── 使用步驟 ──────────────────────────────────────────────
 * 1. 先執行 previewMergeDuplicateItems()，看 Log 確認分組與合併結果
 * 2. 確認無誤後，再執行 autoMergeDuplicateItems()
 * 3. MERGE_CONFIG.DRY_RUN = true 時，autoMergeDuplicateItems()
 *    也只會試算並輸出 Log，不會寫入或刪列
 *
 * ⚠️ 第一次跑之前請先複製一份試算表備份，刪列不可逆。
 * （2026-08 事故記錄：舊版用「共同子字串就算重複」的寬鬆規則＋some分組，
 * 因為分組具傳遞性，一次誤刪了868列不相關資料。這版改用「挑最佳分數歸屬」
 * 取代「碰到第一個符合的組就塞進去」，降低誤歸組風險，但請務必先跑 preview 再正式執行。）
 *************************************************************/

const MERGE_CONFIG = {
  // ── 整筆事項的判重 ──
  DUP_DICE_THRESHOLD: 0.70,       // 字元 bigram 相似度，≥ 此值視為同一事項
  DUP_MIN_LENGTH: 20,             // 正規化後短於此長度就不做模糊比對，避免短句誤判
  DUP_COVERAGE_THRESHOLD: 0.70,   // 較短那筆的片段被較長那筆涵蓋的比例
  DUP_COVERAGE_MIN_SEGMENTS: 3,   // 涵蓋率這條路徑至少要有幾個片段才生效

  // ── 開頭核心句判重（剝掉週幾代號等前綴後，只比對第一句） ──
  CORE_MIN_LENGTH: 8,             // 核心句正規化後短於此長度就不比對，避免「禱告」這種泛用開頭誤判
  CORE_DICE_THRESHOLD: 0.85,      // 核心句本身內容較短，門檻拉高避免不同問題被誤併

  // ── 片段層級的去重 ──
  SEGMENT_SIMILARITY: 0.80,       // 片段間 bigram 相似度，≥ 此值視為同一句
  SEGMENT_MIN_LENGTH: 4,          // 短於此長度的片段只接受完全相同，不做模糊比對
  FALLBACK_SPLIT_LENGTH: 40,      // 整段無空白且長於此值時，改用標點斷句

  // ── 輸出與安全 ──
  MERGE_SEPARATOR: '\n',          // 合併後片段的連接符，想維持原本外觀可改成 ' '
  MAX_CELL_LENGTH: 45000,         // 單格上限保護（Google Sheets 硬上限為 50000）
  LCS_CELL_BUDGET: 40000,         // DP 表格上限，超過就退回簡單接續合併
  DRY_RUN: false                  // true = 只試算不寫入
};

/*************************************************************
 * 主流程
 *************************************************************/

function autoMergeDuplicateItems() {
  runMergeDuplicateItems_(MERGE_CONFIG.DRY_RUN);
}

/** 只試算不寫入，用來確認門檻值與合併結果是否符合預期 */
function previewMergeDuplicateItems() {
  runMergeDuplicateItems_(true);
}

function runMergeDuplicateItems_(dryRun) {
  const sheet = getSheet_();
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return;

  const numRows = lastRow - 1;
  const allData = sheet.getRange(2, 1, numRows, 8).getValues();

  // 列號 → 該列資料，之後就不必再逐列打 API 讀取
  const dataByRow = {};
  allData.forEach((row, i) => { dataByRow[i + 2] = row; });

  // ── 分組 ──
  // 每組取「目前最完整的版本」當代表，新的一筆只跟代表比對。
  // 同一則事項會隨時間長大，第1版與第4版可能已低於門檻，但兩者都貼近最完整的那版；
  // some 會造成鏈式併吞（A像B、B像C，A與C無關卻被串成一組），every 又會擋掉正常的增長版本。
  // 另外不取「第一個命中的組」，而是從所有達標的組裡挑相似度最高的，避免靜默歸錯組。
  const groups = []; // [{ texts: [...], rows: [...] }, ...]
  allData.forEach((row, i) => {
    const text = (row[COL.TEXT - 1] || '').toString().trim();
    if (!text) return;

    let matched = null;
    let bestScore = -1;
    groups.forEach(g => {
      const rep = g.texts.reduce((longest, t) => (t.length > longest.length ? t : longest), '');
      if (!isDuplicateText_(rep, text)) return;
      const score = similarityScore_(rep, text);
      if (score > bestScore) {
        bestScore = score;
        matched = g;
      }
    });

    if (matched) {
      matched.texts.push(text);
      matched.rows.push(i + 2);
    } else {
      groups.push({ texts: [text], rows: [i + 2] });
    }
  });

  const duplicateGroups = groups.filter(g => g.rows.length > 1);
  if (duplicateGroups.length === 0) {
    const none = '沒有找到重複事項，無需合併。';
    console.log(none);
    if (!dryRun) safeAlert(none);
    return;
  }

  let mergedGroupCount = 0;
  const rowsToDelete = [];

  duplicateGroups.forEach(({ texts, rows }) => {
    // ── 文字合併 ──
    // 以最完整的版本為骨幹，用 LCS 對齊其他版本：
    // 共同片段只留一次，各版本獨有的片段插回它原本相對的位置。
    let targetText = mergeTextsBySegment_(texts);
    if (targetText.length > MERGE_CONFIG.MAX_CELL_LENGTH) {
      console.warn(`⚠️ 第 ${rows.join(',')} 列合併後長度 ${targetText.length} 超過上限，已截斷。`);
      targetText = targetText.substring(0, MERGE_CONFIG.MAX_CELL_LENGTH);
    }

    // 主列固定選組內文字最長的那一列，其他欄位的合併結果寫回這一列
    let targetRow = rows[0];
    let longestLen = texts[0].length;
    rows.forEach((r, idx) => {
      if (texts[idx].length > longestLen) {
        longestLen = texts[idx].length;
        targetRow = r;
      }
    });
    const otherRows = rows.filter(r => r !== targetRow); // 其餘的合併後刪除

    // ── 其他欄位合併 ──
    let bestCycle = '';
    let bestCyclePeriod = -1;
    let bestDate = null;
    const notesSet = [];
    let mergedTag = '';

    rows.forEach(r => {
      const rowData = dataByRow[r];
      if (!rowData) return;

      const cycle = (rowData[COL.CYCLE - 1] || '').toString().trim();
      const period = CYCLE_PERIOD_DAYS[cycle] || 0;
      if (cycle && period > bestCyclePeriod) {
        bestCyclePeriod = period;
        bestCycle = cycle;
      }

      const dateVal = rowData[COL.DATE - 1];
      if (dateVal instanceof Date && !isNaN(dateVal.getTime())) {
        if (!bestDate || dateVal.getTime() > bestDate.getTime()) bestDate = dateVal;
      }

      const note = (rowData[COL.NOTE - 1] || '').toString().trim();
      if (note && !notesSet.includes(note)) notesSet.push(note);

      const tag = (rowData[COL.TAG - 1] || '').toString().trim();
      if (tag && !mergedTag) mergedTag = tag;
    });

    // 不管是 dry-run 還是正式執行，都把每組合併的細節印出來（正式執行時執行紀錄會永久留存，
    // 事後想確認某次自動合併到底併了哪些資料，回去看 Log 就查得到，不用只靠當下彈出的 alert）。
    const sourceLines = rows.map((r, idx) => `  第 ${r} 列${r === targetRow ? '（主列）' : ''}：${texts[idx]}`).join('\n');
    console.log(
      `\n──── 第 ${mergedGroupCount + 1} 組（共 ${rows.length} 筆）${dryRun ? '' : '── 已合併'} ────\n` +
      `來源列：${rows.join(', ')}　主列：${targetRow}　${dryRun ? '將' : '已'}刪除：${otherRows.join(', ') || '無'}\n` +
      `週期：${bestCycle || '(不變)'}　日期：${bestDate ? Utilities.formatDate(bestDate, Session.getScriptTimeZone(), 'yyyy/MM/dd') : '(不變)'}　標籤：${mergedTag || '(不變)'}\n` +
      `原始內容：\n${sourceLines}\n` +
      `合併後文字：\n${targetText}`
    );

    if (!dryRun) {
      sheet.getRange(targetRow, COL.TEXT).setValue(targetText);
      if (bestCycle) sheet.getRange(targetRow, COL.CYCLE).setValue(bestCycle);
      if (bestDate) {
        const dateCell = sheet.getRange(targetRow, COL.DATE);
        dateCell.setValue(bestDate);
        dateCell.setNumberFormat('yyyy/MM/dd');
      }
      if (notesSet.length > 0) {
        sheet.getRange(targetRow, COL.NOTE).setValue(notesSet.join('\n'));
      }
      if (mergedTag) sheet.getRange(targetRow, COL.TAG).setValue(mergedTag);
    }

    otherRows.forEach(r => rowsToDelete.push(r));
    mergedGroupCount++;
  });

  if (dryRun) {
    const msg = `🔍 試算完成：找到 ${mergedGroupCount} 組重複事項，實際執行時會刪除 ${rowsToDelete.length} 列。（未寫入任何資料，細節請往上看 Log）`;
    console.log('\n' + msg);
    return;
  }

  // 由大到小刪除，避免刪除較上面的列時，讓還沒處理的列號跟著位移錯亂
  rowsToDelete.sort((a, b) => b - a);
  rowsToDelete.forEach(r => sheet.deleteRow(r));

  const msg = `✅ 自動合併完成：合併了 ${mergedGroupCount} 組重複事項，共刪除 ${rowsToDelete.length} 列多餘資料。合併了哪些內容請往上看 Log 的詳細清單。`;
  console.log(msg);
  safeAlert(msg); // 手動執行時會跳alert；觸發器自動執行時safeAlert內部會自動改寫Log，不會報錯
}

/*************************************************************
 * 判重
 *************************************************************/

/**
 * 兩段文字是否為同一事項的不同版本。
 * 依序走五條路徑：完全相同 → 互為子字串 → 字元 bigram 相似度 → 片段涵蓋率 → 開頭核心句比對。
 */
function isDuplicateText_(a, b) {
  const na = normalizeText_(a);
  const nb = normalizeText_(b);
  if (!na || !nb) return false;

  // 1. 完全相同
  if (na === nb) return true;

  // 2. 其中一段完整包含另一段
  if (na.includes(nb) || nb.includes(na)) return true;

  // 3~5：整段太短就不做整段層級的模糊比對，避免「開會」「買菜」這種誤判，
  //       但仍會往下走到第 6 條「開頭核心句比對」。
  if (Math.min(na.length, nb.length) >= MERGE_CONFIG.DUP_MIN_LENGTH) {
    // 4. 整段字元相似度：對語音轉文字的斷句差異免疫
    if (bigramDice_(na, nb) >= MERGE_CONFIG.DUP_DICE_THRESHOLD) return true;

    // 5. 片段涵蓋率：接住「舊短筆記 vs 後來的完整版」這種長度懸殊、
    //    整段相似度會被稀釋、又不構成連續子字串的情況
    const cov = segmentCoverage_(a, b);
    if (cov.coverage >= MERGE_CONFIG.DUP_COVERAGE_THRESHOLD
        && cov.minSize >= MERGE_CONFIG.DUP_COVERAGE_MIN_SEGMENTS) return true;
  }

  // 6. 開頭核心句比對：接住「同一件事，但前面掛了不同的週幾代號／驚嘆號前綴，
  //    後面又各自接了不同備註」這種情況——整段相似度會被前後不同的部分稀釋，
  //    導致 4、5 都判不出來。這裡先剝掉常見前綴，只比對第一句到問號／驚嘆號
  //    為止的核心內容，忽略後面接的備註文字。門檻拉高（CORE_DICE_THRESHOLD）
  //    且要求核心句本身有一定長度（CORE_MIN_LENGTH），避免不同問題被誤併。
  return isCoreSentenceDuplicate_(a, b);
}

/** 剝掉常見的前綴標記：開頭的驚嘆號、以及「1週六-」「E週六-」這類週幾代號前綴 */
function stripKnownPrefix_(text) {
  let t = (text === null || text === undefined ? '' : text).toString().trim();
  t = t.replace(/^[!！]+/, '');
  t = t.replace(/^[0-9A-Za-z]{0,3}週[一二三四五六日末][-－:：]?/, '');
  t = t.replace(/^[-－:：]+/, '');
  return t;
}

/** 剝掉前綴後，取第一句（到第一個問號／驚嘆號為止，沒有的話就整段） */
function extractCoreSentence_(text) {
  const stripped = stripKnownPrefix_(text);
  const m = stripped.match(/^[^？?！!]*[？?！!]/);
  return m ? m[0] : stripped;
}

/** 兩段文字的開頭核心句是否視為同一句 */
function isCoreSentenceDuplicate_(a, b) {
  const ca = normalizeText_(extractCoreSentence_(a));
  const cb = normalizeText_(extractCoreSentence_(b));
  if (!ca || !cb) return false;
  if (Math.min(ca.length, cb.length) < MERGE_CONFIG.CORE_MIN_LENGTH) return false;
  if (ca === cb) return true;
  return bigramDice_(ca, cb) >= MERGE_CONFIG.CORE_DICE_THRESHOLD;
}

/**
 * 分組時用來挑選最佳歸屬的相似度分數（0~1）。
 * 只在 isDuplicateText_ 已經判定達標之後才呼叫，純粹用來排名。
 */
function similarityScore_(a, b) {
  const na = normalizeText_(a);
  const nb = normalizeText_(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  if (na.includes(nb) || nb.includes(na)) return 1;

  let score = Math.max(bigramDice_(na, nb), segmentCoverage_(a, b).coverage);

  const ca = normalizeText_(extractCoreSentence_(a));
  const cb = normalizeText_(extractCoreSentence_(b));
  if (ca && cb && Math.min(ca.length, cb.length) >= MERGE_CONFIG.CORE_MIN_LENGTH) {
    score = Math.max(score, ca === cb ? 1 : bigramDice_(ca, cb));
  }

  return score;
}

/** 去空白、去常見標點、統一大小寫，只留下用來比對的骨架 */
function normalizeText_(text) {
  return (text === null || text === undefined ? '' : text)
    .toString()
    .replace(/\s+/g, '')
    .replace(/[，。！？、：；,.!?;:\-—～~（）()「」『』【】\[\]“”"'‘’]/g, '')
    .toLowerCase()
    .trim();
}

/**
 * Sørensen–Dice 係數，以字元 bigram 的 multiset 計算。
 * 用計數而非集合，才能正確反映內部本來就重複多次的語音筆記。
 * 傳入的字串必須已經 normalizeText_ 過。
 */
function bigramDice_(a, b) {
  if (a === b) return a ? 1 : 0;
  if (a.length < 2 || b.length < 2) return 0;

  const counts = new Map();
  for (let i = 0; i < a.length - 1; i++) {
    const gram = a.substr(i, 2);
    counts.set(gram, (counts.get(gram) || 0) + 1);
  }

  let matches = 0;
  for (let i = 0; i < b.length - 1; i++) {
    const gram = b.substr(i, 2);
    const c = counts.get(gram) || 0;
    if (c > 0) {
      matches++;
      counts.set(gram, c - 1);
    }
  }

  return (2 * matches) / (a.length + b.length - 2);
}

/** 較短那筆的片段有多少比例出現在較長那筆裡 */
function segmentCoverage_(a, b) {
  const A = uniqueSegments_(splitSegments_(a));
  const B = uniqueSegments_(splitSegments_(b));
  if (!A.length || !B.length) return { coverage: 0, minSize: 0 };

  const shortArr = A.length <= B.length ? A : B;
  const longArr  = A.length <= B.length ? B : A;
  const longNorm = longArr.map(normalizeText_);

  let hit = 0;
  shortArr.forEach(seg => {
    const ns = normalizeText_(seg);
    if (longNorm.some(nl => isSameNormalized_(ns, nl))) hit++;
  });

  return { coverage: hit / shortArr.length, minSize: shortArr.length };
}

/*************************************************************
 * 片段處理
 *************************************************************/

/**
 * 切片段。手機語音輸入是靠停頓插入空白，所以只用空白／換行斷開，
 * 不切「，、。」——那些留在片段裡，合併後讀起來才是完整句子。
 */
function splitSegments_(text) {
  const raw = (text === null || text === undefined ? '' : text).toString();
  let segs = raw.split(/[\s　]+/).map(s => s.trim()).filter(s => s.length > 0);

  // 後備：打字輸入或語音辨識沒斷開時，整筆會變成單一巨大片段，
  // 合併層就完全失效。這種情況改用標點斷句。
  if (segs.length === 1 && normalizeText_(raw).length >= MERGE_CONFIG.FALLBACK_SPLIT_LENGTH) {
    segs = raw.split(/[，。；、！？!?;]+/).map(s => s.trim()).filter(s => s.length > 0);
  }
  return segs;
}

/** 兩個片段是否為同一句（已正規化版本） */
function isSameNormalized_(na, nb) {
  if (!na || !nb) return false;
  if (na === nb) return true;
  // 太短的片段只接受完全相同，避免「下載」被任何含「下載」的長句吸收
  if (na.length < MERGE_CONFIG.SEGMENT_MIN_LENGTH ||
      nb.length < MERGE_CONFIG.SEGMENT_MIN_LENGTH) return false;
  if (na.includes(nb) || nb.includes(na)) return true;
  // 解決「修正投影片」vs「修改投影片」這種一字之差的轉寫落差
  return bigramDice_(na, nb) >= MERGE_CONFIG.SEGMENT_SIMILARITY;
}

function isSameSegment_(a, b) {
  return isSameNormalized_(normalizeText_(a), normalizeText_(b));
}

/** 同一串片段內部去重，同一句有長短寫法時保留較完整的那個 */
function uniqueSegments_(segments) {
  const kept = [];
  const keptNorm = [];
  segments.forEach(seg => {
    const ns = normalizeText_(seg);
    if (!ns) return;
    const idx = keptNorm.findIndex(k => isSameNormalized_(k, ns));
    if (idx === -1) {
      kept.push(seg);
      keptNorm.push(ns);
    } else if (seg.length > kept[idx].length) {
      kept[idx] = seg;
      keptNorm[idx] = ns;
    }
  });
  return kept;
}

/*************************************************************
 * 合併
 *************************************************************/

/**
 * 把同一組的多個版本合併成一段文字。
 * 先各自內部去重（處理「主禮筆記…」整段重講兩遍的情況），
 * 再以最完整的版本為骨幹，逐一 LCS 對齊其餘版本。
 */
function mergeTextsBySegment_(texts) {
  const cleaned = texts
    .map(t => uniqueSegments_(splitSegments_(t)))
    .filter(arr => arr.length > 0);
  if (cleaned.length === 0) return '';

  // 由最完整的版本開始，讓它的敘事順序主導輸出
  cleaned.sort((x, y) => y.join('').length - x.join('').length);

  let merged = cleaned[0];
  for (let i = 1; i < cleaned.length; i++) {
    merged = lcsMergeSegments_(merged, cleaned[i]);
  }

  // 跨版本再掃一次，清掉對齊過程殘留的重複
  merged = uniqueSegments_(merged);

  // 丟掉已被其他較長片段完整包含的短片段
  const nm = merged.map(normalizeText_);
  const kept = merged.filter((seg, i) =>
    !merged.some((other, k) =>
      k !== i && nm[k].length > nm[i].length && nm[k].includes(nm[i])));

  return kept.join(MERGE_CONFIG.MERGE_SEPARATOR);
}

/**
 * 以最長共同子序列對齊兩串片段，做無衝突的三方合併：
 * 共同片段只輸出一次，各自獨有的片段插在它前面最近的共同錨點之後，
 * 因此新增內容會落在原本的語意位置，而不是全部被堆到結尾。
 */
function lcsMergeSegments_(a, b) {
  const n = a.length, m = b.length;
  if (n === 0) return b.slice();
  if (m === 0) return a.slice();
  // DP 表過大時退回簡單接續，避免觸發器逾時
  if (n * m > MERGE_CONFIG.LCS_CELL_BUDGET) return uniqueSegments_(a.concat(b));

  const na = a.map(normalizeText_);
  const nb = b.map(normalizeText_);

  // 先算好相等矩陣，DP 內就不必重複做模糊比對
  const eq = [];
  for (let i = 0; i < n; i++) {
    const rowEq = new Array(m);
    for (let j = 0; j < m; j++) rowEq[j] = isSameNormalized_(na[i], nb[j]);
    eq.push(rowEq);
  }

  // dp[i][j] = a[i..] 與 b[j..] 的 LCS 長度
  const dp = [];
  for (let i = 0; i <= n; i++) dp.push(new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = eq[i][j]
        ? dp[i + 1][j + 1] + 1
        : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const out = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (eq[i][j]) {
      out.push(a[i].length >= b[j].length ? a[i] : b[j]); // 同一句取較完整的寫法
      i++; j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push(a[i++]); // 骨幹版本獨有
    } else {
      out.push(b[j++]); // 另一版本獨有
    }
  }
  while (i < n) out.push(a[i++]);
  while (j < m) out.push(b[j++]);

  return out;
}

/**
 * 手動執行一次：建立每天清晨3:00自動執行 autoMergeDuplicateItems 的時間觸發器
 */
function setupDailyMergeTrigger() {
  ScriptApp.getProjectTriggers().forEach(t => {
    if (t.getHandlerFunction() === 'autoMergeDuplicateItems') {
      ScriptApp.deleteTrigger(t);
    }
  });

  ScriptApp.newTrigger('autoMergeDuplicateItems')
    .timeBased()
    .everyDays(1)
    .atHour(3)
    .create();

  console.log('✅ 每天3:00～4:00自動合併重複事項的觸發器已建立完成！');
}

/**
 * 手動執行一次：建立每週六、週日 05:00 自動執行 importGoogleTasksToday_ 的時間觸發器
 * （取代原本的「每天」觸發器，改成只在週末執行）
 */
function setupTasksImportTrigger() {
  // 先清掉舊的同名觸發器（不管原本是每天還是每週的版本，都先清乾淨再重建，避免重複觸發）
  ScriptApp.getProjectTriggers().forEach(t => {
    if (t.getHandlerFunction() === 'importGoogleTasksToday_') {
      ScriptApp.deleteTrigger(t);
    }
  });

  ScriptApp.newTrigger('importGoogleTasksToday_')
    .timeBased()
    .onWeekDay(ScriptApp.WeekDay.SATURDAY)
    .atHour(5)
    .create();

  ScriptApp.newTrigger('importGoogleTasksToday_')
    .timeBased()
    .onWeekDay(ScriptApp.WeekDay.SUNDAY)
    .atHour(5)
    .create();

  console.log('✅ 每週六、週日05:00匯入Google Tasks的觸發器已建立完成！');
}
