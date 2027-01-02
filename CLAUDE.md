# prayer-card

## PR 自動 merge 規則

在這個 repo 開的 PR，預設**不用每次先問過使用者，開完就直接 merge**。例外：CI 沒過（紅字）或 PR 有 merge conflict 時，維持原本規則，先跟使用者確認再處理，不要自動 merge。

Google Sheets + Apps Script 禱告卡片工具。`.clasp.json`、`.github/workflows/deploy.yml` 讓 merge 進 `main` 後自動 `clasp push` 到 Apps Script。

## 自動發布新版本（2026-11-17 起）

`deploy.yml` 在 push 之後，主要 prayer-card 專案與 dg-network 各自跑 `.github/scripts/redeploy.sh`：用 `clasp deploy -i <部署ID>` 把**編輯器 UI 建立的既有部署**更新到新版本（網址不變；不用 API 新建部署，因為 API 新建的 web app 部署對 `executeAs: USER_DEPLOYING` 有已知的授權限制）。更新後打 `?action=getPrayerProgress` 冒煙測試（最多 4 次、每次隔 10 秒），回的不是正常 JSON 就自動改回原本的版本、workflow 標紅。部署 ID 寫在 `deploy.yml` 的 `MAIN_DEPLOYMENT_ID`／`DG_NETWORK_DEPLOYMENT_ID`；找不到該部署就只 push、跳警告。這次 merge 沒改到該專案用得到的檔案就不發布：主專案只看根目錄的 `.gs`、`appsscript.json` 和 `doGet` 會服務的 `query.html`／`add-item.html`（2026-12-22 起；index／home／all／person 等 GitHub Pages 頁面不再觸發發布，`doGet` 多服務新的 html 時要加進 `deploy.yml` 的清單），dg-network 看 `.gs/.js/.html/appsscript.json`（每次發布用掉一個版本號，每個專案上限 200 個版本，快滿時要到編輯器刪舊版本）；手動執行 workflow（workflow_dispatch）兩個專案一律發布。舊的 `linelog/` 專案不自動發布。

所以下面各段寫的「要手動發布新版本才生效」，現在 merge 後等 workflow 跑完（約 1～2 分鐘）就生效；workflow 紅字時再看 Actions 的 log。例外：新增了需要新授權範圍的功能（例如第一次用 `UrlFetchApp`），還是要先在編輯器手動執行一次授權，否則冒煙測試可能過、但新功能執行時報授權錯誤。

## 正確的 Apps Script scriptId

```
1xh1RZ3UG79qlw7-uYbB_ahH52ilKz9CF-UEw-j7hr-rjtz3TeDK4NJFu
```

**注意**：這個帳號下還有另一個同名（也叫「禱告卡」，或顯示為「google task亂數排序」，標題會變）但完全無關的專案，scriptId 是 `1FsqwjFIXabMnRieznVINMBAX1RJJC4nz-2C0aZnnqQhHUwxA95KkqxHz`——**這個是錯的，2026-07-25 曾經被誤用，導致這個無關專案的程式碼被覆蓋**（詳見 `Davycmg/apps-script-projects` repo 的事故記錄，已在該 repo 修復還原）。

如果之後要重新確認 scriptId 是否正確，**不要**只憑網址、截圖或專案標題判斷（Apps Script 編輯器是 SPA，切換專案時畫面可能顯示混合的舊資料）。唯一保證正確的方法：從實際的 Google 試算表（有「表單回覆 1」、「禱告卡片」分頁那份，標題「PUSH (回覆)」）用「擴充功能 → Apps Script」打開，並先做一次完整的網頁重新整理，再看網址列的 scriptId。

## 靜態頁面（home.html／calendar.html／today.html／index.html／query.html／add-item.html）的兩種服務方式

這幾個根目錄的 `.html` 檔案雖然都會被 `clasp push` 推到同一個 Apps Script 專案裡，但實際被瀏覽的方式分兩種，不要搞混：

1. **Apps Script `doGet` 路由**（`禱告卡部署.gs`）：目前只有 `query.html`（`?page=query`）、`add-item.html`（`?page=add-item`）是透過 Apps Script 部署網址（`.../exec?...`）直接服務的；不帶 `page` 參數時回 JSON API，`index.html` 走 GitHub Pages。
2. **GitHub Pages 靜態網站**：`home.html`、`calendar.html`、`today.html` 這幾個是透過 GitHub Pages 開啟的，網址是 `https://davycmg.github.io/prayer-card/<檔名>.html`（例如 `.../calendar.html`、`.../today.html`）。GitHub Pages 直接從 repo 的 `main` 分支同步靜態檔案，**只要 merge 進 main 就會自動更新**，不需要額外部署步驟（跟 Apps Script 那邊「還要手動發布新版本」不一樣）。這些頁面本身不含資料，開啟後單純用 JS `fetch` 打 Apps Script 部署網址（`API_URL` 常數）當後端 API 抓資料、寫資料。

新增這類「純前端＋打 API」的新頁面時，兩件事都要做：檔案本身推到 Apps Script 專案（`clasp push`，走 workflow 自動做）、以及讓它同時存在於 `main` 分支給 GitHub Pages 抓（同一份檔案，不用另外處理，只是要記得 merge 進 main 才會生效）。

## today.html（Google Tasks 預設清單版的「每日待辦」代禱卡片）

跟 `calendar.html`（抓 Google 日曆今天的行程）並列的另一個「即時抓資料」頁面，抓的是 Google Tasks 預設清單裡「還沒完成」的項目。

- 網址：`https://davycmg.github.io/prayer-card/today.html`
- 沒有排程／定時任務，「每天自動更新」是靠**每次載入頁面都即時查詢**達成的（跟 `calendar.html` 的 `getTodayCalendarEvents` 機制一致）：後端 `getTodayTasksList()`（`禱告卡部署.gs`）每次被呼叫都直接呼叫 Google Tasks API 抓當下未完成的項目，不會把資料存到試算表或其他地方快取。
- 相關 action（`禱告卡部署.gs` 的 `doGet`）：`getTodayTasksList`（列出未完成項目）、`updateTaskTitle`（編輯標題會同步回 Google Tasks）、`completeTaskItem`（標記完成＝從清單移除，Google Tasks 裡仍保留完成紀錄，不是真的刪除）。
- 前端沿用 `calendar.html` 的翻頁／隨機／朗讀邏輯，但拿掉「週期」欄位（Tasks 沒有週期概念），刪除鈕改成「標記完成」。

## nonwork.html（為非工作事務禱告）

`today.html` 的姊妹頁：同樣抓 Google Tasks 預設清單未完成項目，但只留標題以 `H` 開頭的任務（後端 action `getPrefixTasksList`，`prefix` 預設 `H`；比對不分大小寫、全形半形視為相同、標題開頭空白忽略）。網址：`https://davycmg.github.io/prayer-card/nonwork.html`。跟 today.html 一樣進頁面預設隨機打亂、記憶已看過（localStorage key `nonworkHtml_drawnKeys`）。

## dg-network（另一個獨立的代禱表單／卡片專案）

`dg-network/` 是同一套代禱表單＋代禱卡片工具的**另一份獨立部署**，給「DG網絡」這個群組用，跟根目錄的 prayer-card 是各自獨立的 Google 試算表 + Apps Script 專案（各自的 scriptId、各自的資料），**不要混用**。

- scriptId（`dg-network/.clasp.json`）：`1deOb0Nu0u8gEPDjaEwaWC3FxKmW3z62yewT3x7R2hkJxFX4tHz5cr4mu`
- 檔案：`Code.js`（主程式）、`Form.html`（代禱表單）、`FormNoCycle.html`（代禱表單，不顯示 DG 週期欄位的簡化版）、`CardIndex.html`（代禱卡片網頁版）、`appsscript.json`
- 資料來源分頁：`表單回覆 1`（Google 表單回覆），卡片操作用分頁：`代禱卡片`
- 部署網址：`https://script.google.com/macros/s/AKfycbxVIblgOu-oH0viw2Poowfda4a_feDaySi0bU5IQzVC_IDbKIm0oOEDhoVaqfmQuBfe/exec`
- 網址用法（同一個部署網址，用參數區分）：
  - `.../exec` → 代禱表單（依姓名帶出舊資料編輯）
  - `.../exec?form=simple` → 代禱表單簡化版（不顯示 DG 週期，有舊資料就沿用原週期，沒有就預設「每月」）
  - `.../exec?view=card` → 代禱卡片網頁（今日待代禱名單，可翻頁、朗讀）
  - `.../exec?view=all` → 為網絡禱告（`AllCard.html`，2026-11-12）：根目錄 all.html 的版面，但只有「網絡」這個來源，拿掉所有 Google Tasks／日曆／多方禱告相關的按鈕（篩選列、AI整理、標籤、複製到 Tasks、加入日曆、垃圾桶、LINE 等）。保留：翻頁／隨機／跳到、完成（含防誤觸）、刪除、改週期、改備註、朗讀（姓名＋備註）、一鍵輸出、操作歷程（重送／復原）。API 打同一個部署網址（`tmpl.apiUrl`）。要手動發布新版本才生效。
    - **朗讀用 Gemini TTS「Zephyr」語音（2026-11-17，`dg-network/Zephyr朗讀.js`）**：瀏覽器內建語音沒有 Zephyr，所以前端 POST（`text/plain`，`{action:'tts',text}`）到 dg-network 的 `doPost` → 後端呼叫 Gemini API（預設模型 `gemini-2.5-flash-preview-tts`，可用指令碼屬性 `GEMINI_TTS_MODEL` 覆寫）回傳 24kHz PCM base64，前端包成 WAV 播放。同一段文字只抓一次（7 遍共用），遍數「1、2…」另外抓並快取，唸目前這項時預抓下一項。API key 存指令碼屬性 `GEMINI_API_KEY`（不進 repo）；部署公開所以每段最多 2000 字、每天 1000 次（`ZEPHYR_TTS_USAGE`）。取不到 Zephyr 時該遍改用瀏覽器語音，連續失敗 3 次就整個頁面改用瀏覽器語音。第一次要在編輯器手動執行 `checkZephyrTts()` 授權外部連線，再發布新版本。短文字（例如遍數「1」）Gemini 會當提問回 400「Model tried to generate text」，所以送出前加英文朗讀指示＋遇錯重試 3 次（2026-11-17）。`doPost` 的 `tts` 也接受 `voice`（`GEMINI_TTS_VOICES` 30 個預設語音之一）和 `model`（`GEMINI_TTS_MODELS` 白名單），給試聽其他聲音用；頁面目前固定 Zephyr。
    - **分眾（2026-11-17，`dg-network/分眾負責.js`）**：試算表新分頁「分眾負責」（第一次用自動建立），一列＝代禱對象（姓名，對「表單回覆 1」B 欄）× 負責人，C／D 欄是這位負責人自己的本次／下次代禱。一位代禱對象可有多位負責人，**各自完成、各自算日期**（`completeForAssignee`，不動主表 F／G）；週期、備註仍以主表為準。頁面上方「我是 [負責人▼]」＋三個模式：「👤 我的」（`getGroupItems&who=`，依自己的 D 欄）、「❓ 未分配」（沒有負責人的，依主表 F／G）、「🌐 全部」（管理者總覽，依主表 F／G）；後兩者的完成照舊打 `completeByRow`。卡片上「負責人」列：✕ 移除（按兩下確認）、🙋 我來負責、➕ 指派（`assignPerson`／`unassignPerson`）。完成／指派／移除都進操作歷程、可復原（`undoCompleteForAssignee`／`reassignPerson` 會把原本日期放回）。`?view=all&who=名字` 直接開某人的「我的」；選的人與模式存 localStorage（`dgAllCard_who`／`dgAllCard_mode`）。用姓名對應不用列號，主表刪列不影響；主表已刪掉的人在「我的」裡自動略過。要手動發布新版本。
  - `.../exec?form=fixed`／`fixed2`～`fixed7`／`family`／`leader` → 各個 RPG（中午RPG、家庭RPG、領袖班RPG…，一次列出固定名單每人的「新增內容」）。**名單存在文件屬性 `RPG_ROSTERS`**（2026-12-08，`dg-network/RPG名單.js`，`[{key,title,names,file}]`；還沒存過時用 `RPG_DEFAULTS_` ＝原本寫死的名單），所有 RPG 共用 `中午RPG.html` 範本（固定名單 2 用 `FormFixedRoster2.html`），`?form=<key>` 由 `serveRpgPage_()` 找名單。原本 `中午RPG2～6.html`、`家庭RPG.html`、`領袖班RPG.html` 已刪。代禱表單（`Form.html`／`FormNoCycle.html`，共用 `RpgPicker.html`）多一個「加入 RPG（選填）」選單：送出成功後把這個人（多人輸入就全部）加進現有 RPG（`addPersonToRpg`，已在名單略過）或開新 RPG（`createRpg`，key 隨機 `rpgxxxxxx`，名稱不能重複），結果附「打開」連結；加入失敗只重試加入，不要整張表單重送（新的人會多一列）。成員增減與改名稱用 RPG紀錄表產生器。
  - `.../exec?view=rpg` → **RPG紀錄表產生器**（2026-12-14，`dg-network/RPG產生器.html`）：輸入 RPG 名稱＋幾個姓名（一行一位，或逗號／頓號／空白分開）→ `createRpg` 建立，顯示 `?form=rpgxxxxxx` 永久網址（可複製／打開）。下方列出所有現有 RPG 的網址，可「✏️ 編輯名單」整份改名稱與成員（`setRpgNames`，可移除成員）。靠 workflow 自動發布 dg-network。
  - `.../exec?action=xxx` → 代禱卡片專用資料 API（前端 fetch 用）
- 也內建 Google Sheet 內操作版的代禱卡片（`onOpen` 選單「🙏 代禱卡片」），含自動合併同名重複資料、朗讀連禱等功能。

## 一次性匯入腳本（不在這個 repo 版本控制內）

`importReminders()`（匯入「提醒事項」PDF 內容到「表單回覆 1」，327 筆資料以 Base64 內嵌）這類一次性用途的 Apps Script 程式碼，**不會**存在這個 GitHub repo 裡（`git grep` 全歷史都找不到），因為是直接在 Apps Script 編輯器貼上執行一次、沒有透過 `clasp push` 推回 repo。

`importReminders()` 這份 code 的原始出處：https://claude.ai/chat/82f4e06a-80c2-409e-8f49-563f0fddb7db

2026-08-07 有一份更新版 `importReminders260807()`（同樣寫入同一份試算表／「表單回覆 1」，65 筆資料，標籤規則改成排除 `#安祺禱告` 與週期標籤）。跟舊版不同，這份**有**存進這個 repo（`importReminders260807.gs`），會隨 `clasp push` 一起推到主要 prayer-card 專案。注意：推上去只是把函式定義推過去，**不會自動執行**——匯入試算表仍要到 Apps Script 編輯器手動執行一次 `importReminders260807()`，執行完建議把這個檔案刪掉（避免不小心重複執行造成重複匯入）。主要 prayer-card 專案：https://script.google.com/home/projects/1xh1RZ3UG79qlw7-uYbB_ahH52ilKz9CF-UEw-j7hr-rjtz3TeDK4NJFu/edit

## LINE通知記錄（linelog）接收端：`LINE通知記錄.gs`

`Davycmg/APK` 的 linelog App（監聽 LINE 通知 → 寫進 Google Tasks 預設清單）的 Apps Script 接收端，2026-10 從獨立專案併進這個專案（`doPost`）。原因：其他 Apps Script 專案建立的 Google Tasks 任務，這個專案的完成／改標題／移到工作日會收到「The caller does not have permission」，同一個專案建立的才改得動。

- 這個專案的部署網址公開寫在 GitHub Pages 頁面裡，所以 `doPost` 必須帶 `?key=金鑰`；金鑰存在指令碼屬性 `LINELOG_KEY`（不進 repo）。第一次在編輯器執行 `setupLinelogKey()`，執行記錄會印出要貼進 App 的網址。
- App 的網址要改成 `<禱告卡部署網址>/exec?key=<金鑰>`；舊的獨立 linelog 專案先留著，有問題可以把 App 網址改回去。
- 舊專案建立、這個專案改不動的任務：收到同一個人的新訊息時會改開新任務（舊的留著，需手動完成）。
- **黑名單（`B` 前綴，2026-10-28）**：把任務標題改成 `B名字：…`（最簡單是把 LINE 任務的 `1 ` 改成 `B`），下一次 `doPost` 收到通知時會把 `B` 到第一個冒號之間的名字（不分大小寫、全形半形相同、群組可寫 `[群組]` 或不加括號）加進指令碼屬性 `LINELOG_BLACKLIST`（JSON 陣列），B 任務與該對象現有的未完成 LINE 任務都標記完成；之後好友名／群組名／群組內寄件者在黑名單上的訊息直接丟掉不建任務。處理時機是「下一則 LINE 通知進來時」（沿用 doPost 本來就會抓的未完成清單，不多打 API），不是排程。B 任務自己馬上勾完成也有效：每次 `doPost` 會另外抓「上次檢查後才更新、已完成」的任務（`updatedMin`，時間點存在指令碼屬性 `LINELOG_RULES_SINCE`）。解除黑名單：任務標題打 `UB名字：`（同樣可直接勾完成），規則依任務更新時間先後套用。也可以在 `all.html`「🚫 LINE 黑名單（查詢／解除）」面板查詢名單、按「解除」立即移出（action `getLinelogBlacklist`／`removeLinelogBlacklist`，後者跟 doPost 共用 ScriptLock），或直接編輯指令碼屬性 `LINELOG_BLACKLIST`。名單裡存的是正規化後的名字（小寫、全形轉半形）。注意：任何 `B` 開頭且含冒號的任務都會被當成黑名單規則。

### 舊的獨立 linelog 專案（`linelog/`）與「合併 LINE 通知待辦」按鈕

舊的獨立專案（scriptId `1c_A0sMVRFrtbGa3hFvHUTNnB_sD-NxehM8tRa5mm6hK_Sk0cMXreGohT`，部署 `AKfycbxwHrhj…`）2026-10-25 用一次性 workflow `clasp pull` 抓進 `linelog/`（`deploy.yml` 的 `push-linelog` job 自動 push，`.claspignore` 排除避免主專案多一個 `doPost`）。它在併進禱告卡之後還被改過（一個群組一個任務、CacheService 記任務 ID、`mergeExisting()`），所以同天把這些邏輯搬進 `LINE通知記錄.gs`（函式加 `linelog` 前綴）。

- LINE App 目前的網址是禱告卡的（帶 `?key=`，2026-10-25 使用者截圖確認），新任務都由禱告卡建立。
- `all.html`「🔗 合併 LINE 通知待辦」按鈕打禱告卡的 `?action=mergeLinelogTasks` → `linelogMergeExisting()`。舊專案建立的任務禱告卡改不動：保留的任務選「由新到舊第一個改得動的」，刪不掉的留著並回報數量，請使用者手動完成。不要再把按鈕改回打舊專案（它改不動禱告卡建立的任務，2026-10-25 實際踩過）。

## home.html「今天的 Highlight」

取代原本首頁的「今日待辦禱告」卡片（today.html 連結移到下方按鈕列）。「設定」（在頁面下方按鈕列）可輸入最多 7 個 Highlight（第 1 個固定是 Google Task，可取消勾選）和每次計時分鐘數，存在後端 PropertiesService（action `getHighlightSettings`／`saveHighlightSettings`，各裝置同步；頁面載入時抓最新的，localStorage `homeHtml_highlightSettings` 只當快取）。卡片上兩個按鈕：「指定」自己選一個、「Highlight 抽籤」隨機抽一個（抽到 Google Task 會再從預設清單未完成待辦隨機抽一個），開始倒數計時；時間到後只有「有進度」一個按鈕（2026-11-17 拿掉「沒做到」），「提前結束」也直接視為有進度；兩者按下後都會自動再抽下一個 Highlight 開始計時，**按下有進度／提前結束按鈕時才**記錄到「隨機抽待辦任務」同一個日曆（`DRAW_TASK_CALENDAR_ID`），結束時間＝按下按鈕的時間。記錄放背景做（不用等就能再抽）：先存進 localStorage `homeHtml_highlightPendingLogs`，再依序呼叫 `startHighlightSession`（建事件）＋`finishHighlightSession`（回填結束時間和結果），失敗的下次打開首頁自動重送（已建好的事件 ID 會存著，不會重複建）。計時中狀態存在 `homeHtml_highlightSession`，重新整理頁面可接續。

「🔁 同一個事項再 7 分鐘」（2026-12-22，計時中與時間到都有）：目前這段照樣記成有進度寫進日曆，同一個事項（抽到的 Google Task 待辦也不換）馬上重新計時，固定 7 分鐘（`HIGHLIGHT_AGAIN_MINUTES`，不看設定的分鐘數）。純前端。

計時卡片「📝 移到候選區」「📤 移到 PUSH」「🗑 完全刪除」（2026-12-22，`moveRunningHighlight()`，前兩顆按一下就移，刪除要 2.5 秒內按兩下、沒有復原、Google Task 時不顯示）：從 Highlight 拿掉、放進候選區（`moveHighlightEntry`）或新增到「表單回覆 1」（`addItem`，週期每月、沒有標籤／備註，再 `removeHighlightEntry`），成功後這段時間記進日曆（結果寫「移到候選區／移到 PUSH／刪除」）、自動抽下一個。Google Task 抽到的待辦：移的是待辦標題，Google Tasks 裡的待辦不動、Google Task 那格也留著；沒抽到待辦時不顯示這兩顆。移失敗就不動、繼續計時；PUSH 已新增但拿掉失敗時再按一次不會重複新增（session 的 `pushed`）。純前端。

「目前 Highlight N 個，還有 M 個空格」＋「🎲 補足 Highlight」（2026-12-22，計時卡片與設定面板都有）：N 含有勾選的 Google Task。按下從候選區隨機抽，補到 12 格滿或候選用完，抽中的從候選區拿掉並立即存檔（`fillHighlightFromCandidates()`）；跟 Highlight 文字重複的候選不抽、留著。設定面板開著時以面板內容為準（連同未儲存的修改一起存），沒開時先抓後端最新設定再補。沒空格或沒候選時按鈕反灰。純前端。

設定面板（2026-11-24）：Highlight 7 格與新增的「📝 候選區」7 格（`candidates`，不參加抽籤、只是先記著，跟設定一起存後端）都改成緊湊排列（同一排並列、不逐行換行，手機會自動折成幾排）。後端 `saveHighlightSettings` 會保存 `candidates`，靠 workflow 自動發布。

候選區 30 格（2026-12-03，`HIGHLIGHT_CANDIDATE_MAX`／`HIGHLIGHT_MAX_CANDIDATES`，每格最多 80 字）。all.html 每種來源的卡片都有「⭐ 進入 Highlight 候選區」按鈕：打禱告卡 action `addHighlightCandidate`（`text`＝卡片文字）放進第一個空格，已在候選區不重複加、30 格滿了回錯誤（ScriptLock）。不提供復原，到首頁設定刪掉即可。首頁要重新整理才會看到新加的候選。

候選區的格子點兩下（2026-12-03，手機用兩次 click 間隔 400ms 判斷，`attachDoubleTap`）＝移到 Highlight 第一個空格參加抽籤、從候選區拿掉，並立即存檔（`moveCandidateToHighlight`，面板不關）；Highlight 已有同樣文字就只從候選區拿掉；Highlight 滿了就提示先清一格。純前端，merge 進 main 就生效。

Highlight 改成 12 格（2026-12-04，第 1 格仍是 Google Task；前端 `HIGHLIGHT_MAX`、後端 `HIGHLIGHT_MAX_ITEMS`=11）。點擊改成 `attachMultiTap` 數次數（每下間隔 400ms 內算連續，停 400ms 後才執行，才分得出兩下／三下）：Highlight 點兩下＝移回候選區第一個空格（`moveHighlightToCandidate`，候選區已有就只拿掉）；候選區點兩下＝移到 Highlight、點三下＝刪除（`removeCandidate`）。都立即存檔。

候選區點三下改成「輸出到 PUSH」（2026-12-09，`exportCandidateToPush`）：打 `addItem` 新增到「表單回覆 1」（週期每月、沒有標籤／備註，不重試避免重複），成功後才從候選區拿掉並存檔、重抓「🆕 最新輸入的禱告」；失敗就留在候選區。不再提供點三下刪除（要刪就清空那格）。純前端，merge 進 main 就生效。

Highlight／候選區自動補位（2026-12-07）：清單不留空格，刪掉、移走或清空一格，後面的自動往前補（首頁 `compactHighlightForm()`，打開設定、改完離開格子、儲存時都會整理；後端 `saveHighlightSettings`／`addHighlightCandidate` 也用 `compactHighlightList_()` 去掉空格）。

all.html「⭐ Highlight」來源（2026-12-07）：篩選列最後一顆，把 Highlight（第 1 格 Google Task 不算）與候選區每一格當一張卡片（標示「⭐ Highlight」或「📝 Highlight 候選區」），**沒有週期**。後端 `getHighlightEntries`；改文字＝`updateHighlightEntry`（`kind` item／cand、`index`、`expect` 舊文字，對不上改找同文字）、刪除＝`removeHighlightEntry`（拿掉後往前補位），都進操作歷程可復原（刪除的復原是插回原位置）。「完成」＝今天先不看，只記這台裝置 localStorage `allHtml_highlightDone`，隔天又出現。這種卡片不顯示「⭐ 進入 Highlight 候選區」。後端靠 workflow 自動發布。

Highlight 卡片的搬移／輸出（2026-12-07）：卡片下方一排按鈕——Highlight 卡片「📝 移到候選區」、候選區卡片「⭐ 移到 Highlight」（後端 `moveHighlightEntry`：從原本那邊拿掉、加到另一邊最後面，另一邊已有同文字就只拿掉，滿了回錯誤；進操作歷程可復原＝搬回去）；「📤 輸出到 PUSH 並刪除」（點兩下確認）＝打 `addItem` 新增到「表單回覆 1」（週期固定每月、沒有標籤／備註），成功後再 `removeHighlightEntry` 從 Highlight／候選區刪掉；新增那一列沒有復原，刪除可以在操作歷程復原。

## 日曆記錄的長度上限（隨機抽待辦任務／Highlight）

「隨機抽待辦任務」是用下一次點擊的時間回填上一筆的結束時間，所以隔夜才再抽會產生跨夜的行程。`DRAW_TASK_MAX_DURATION_MINUTES`（`禱告卡部署.gs`，預設 60 分鐘）限制一筆最長只記到「開始 + 60 分鐘」；Highlight 則最多記到「預計結束 + 60 分鐘」。

## all.html「📜 操作歷程」

每個寫入動作（完成／刪除／改文字／改週期／標籤…）在 `apiCallWithRetry` 統一記進 localStorage `allHtml_opLog`（最多 500 筆，只記這台裝置）：排隊中→已送出→成功／失敗。起因（2026-10-29）：列號類動作是排隊一個一個送、每個要等 Apps Script 幾秒，連續處理幾十項後馬上重新整理，排隊中的請求根本沒送出，數字就不會減少。現在：還有沒送完的會在按鈕上顯示筆數、`beforeunload` 攔住關頁面；下次載入時「排隊中」的標成「沒送出」、「已送出」的標成「沒等到回應」並跳紅字提醒。「沒送出／失敗」且帶 `expect`／`taskId`／`eventId` 的可以按「重送」（網絡禱告只有列號，重送可能對錯列，所以不提供）。

2026-10-29 晚上使用者回報：歷程顯示「完成 成功」，重新整理後項目又出現。查試算表確認那些列的 E 欄日期確實沒被推進，但 `getPrayerProgress` 顯示今天伺服器有記到 43 次完成、部署版本也是最新程式碼，**原因（2026-10-30 確認）：「表單回覆 1」是 Google 試算表的「表格」，使用者在標籤欄套了篩選（藏了 1411 列），Apps Script 寫入被篩選藏起來的列會被默默丟掉、不報錯；拿掉篩選就恢復正常。** 要看特定標籤請用「篩選器檢視畫面」。當時加的兩道檢查：前端每次載入後，把今天回報成功的「完成」跟到期清單比對，還在的標成「⚠️ 回報成功但沒生效」；後端 `completeByRow` 寫完 `flush()` 後讀回 E 欄，日期不在今天之後就丟錯（不再回成功），並 `console.log` 列號與舊→新日期，回傳 `row`／`newDate` 讓歷程顯示「下次 yyyy/MM/dd（第 N 列）」。之後再遇到，看 Apps Script「執行項目」的 log 對照。

## all.html「📅 校正週清單」按鈕（`週清單校正.gs`）

補救 `Davycmg/apps-script-projects` 的 `google-task-weekday-scheduler`（另一個專案，每晚 23:50 把 `E週X` 任務收進「週X」清單、每天 03:50 把今天的週清單搬回預設清單）漏搬的任務。起因 2026-10-29 23:44 那一輪 9 個 `E週四` 任務 Quota Exceeded 被跳過，週五還留在預設清單。按鈕打 action `fixWeekdayTaskLists`：預設清單／「工作區」裡非今天的 `E週X` → 搬回「週X」；今天的「週X」清單還有任務 → 搬回預設清單。前綴比對跟 weekday-scheduler 一致（直接 `startsWith('E週X')`）。重跑安全；後端每批 4.5 分鐘，回 `more` 時前端自動接著跑。別的專案建立、這個專案沒權限搬的任務會列在「失敗」裡。

2026-11-03 手機上一堆「排隊中」永遠不送：`pagehide` 設了 `pageUnloading = true` 就沒改回來，頁面從 bfcache 還原（切去別頁再按返回）後，排隊的請求一跑到就被擋、錯誤又因為 `pageUnloading` 不記，全部停在「排隊中」。現在 `pageshow`（`persisted`）時改回 false，暫停期間擋下的請求接著送（`afterPageRestore`）。

### 操作歷程的「復原」（2026-10-30）

歷程裡成功的動作旁有「復原」鈕（按兩下確認）。後端回傳復原需要的資料、存進歷程的 `result`：`completeByRow` 回 `oldDate`（原本空白回空字串）→ 復原打 `undoCompleteByRow`（把 E 欄改回、今日完成數減一）；`deleteByRow` 回 `trashRow` → `undoDeleteByRow`（先用文字確認垃圾桶列號，對不上從下往上找同文字，救回附加到最後一列）；`updateFieldByRow`（改文字／週期／標籤）回 `oldValue` → 再打同一個 update 改回去（改文字時 `expect` 用新文字）；`completeTaskItem` 回 `listId` → `uncompleteTaskItem`（改回 needsAction）。不能復原：習慣（日曆）、改待辦標題、改版前的舊記錄。後端部分要手動發布新版本才生效。

歷程裡的「復原完成」，以及已經被復原的「完成」（2026-12-06）：點文字（綠色底線）就關掉歷程、跳到那張卡片（`jumpToOpLogEntry()`，用 `taskId` 或「文字＋列號」在目前清單裡找）。那個來源的篩選沒開的話會自動加進去；剛復原、清單還在重新載入時找不到，會提示稍後再點。純前端，merge 進 main 就生效。

網絡禱告（2026-10-31，`dg-network/Code.js`）：all.html 打 dg-network 的列號動作現在都帶 `expect`（姓名），`handleCardApi_` 用 `resolveRowByName_` 確認／找回列號。`completeByRow_` 回 `oldThis`／`oldNext`（F／G 欄完成前的值，`serializeCell_` 序列化，日期存成 `{"d":ISO}`）→ 復原打 `undoCompleteByRow`；dg-network 沒有垃圾桶，`deleteByRow_` 回整列 `rowValues` → 復原打 `restoreRow`（加回最後一列）；`updateFieldByRow_`（週期／備註）回 `oldValue`。dg-network 也要另外手動發布新版本（部署網址 `AKfycbxVIblg…`）。

## query.html「引號標籤」（2026-10-30）

事項文字（B欄）裡用雙引號（半形 `"`、全形 `“ ”`、`＂`、`〝 〞`、`‟ „` 都算，前後不必成對，`“詞“`、`”詞”` 也可以，2026-11-22）包起來、1～15 字的詞（例如 `"祈願牆"`），會出現在 query.html「依標籤查詢」選單裡（顯示成 `"祈願牆"（文字）`）。選了之後 `getItemsByTag` 會找出 H 欄標籤相同、**或事項文字含這個詞**的所有項目——其他沒加引號、但文字裡有這個詞的也會一起被找到。前端用 `getTagList&withQuoted=true` 取得引號詞清單（`getQuotedWords_()`），其他頁面的 `getTagList` 不受影響。**引號標籤記憶（2026-12-22）**：詞被引號包過一次就記在指令碼屬性 `QUOTED_TAG_MEMORY`（`collectQuotedWords_()` 每次列清單時更新）；之後加引號的那條刪掉或拿掉引號，只要還有任何一條事項文字含這個詞，標籤都留著，所有事項都不含這個詞才從記憶拿掉。記憶是部署後第一次列標籤清單時才開始記，之前就已沒有引號的詞不會回來。後端部分要手動發布新版本才生效。

## home.html「隨機抽待辦任務」上班時間不抽 H（2026-11-02）

平日（週一～週五）台灣時間 08:00–16:00（16:00 起不算）按「抽一個」時，`drawNextTask()` 會先排除標題 `H` 開頭的任務（比對規則同 nonwork.html：不分大小寫、全形半形相同、忽略開頭空白），進度數字也只算排除後的清單。其他時間照舊全部抽。純前端改動，merge 進 main 就生效；Highlight 抽到 Google Task 時不套用這個規則。

all.html 也套用同一規則（2026-11-02）：上班時間 `applyFilter()` 把「待辦」來源（Google Tasks）裡 `H` 開頭的任務排除，「全部」「待辦」篩選、隨機一項、翻頁、朗讀、上方 📋 數字都不含它們；多方禱告等其他來源不受影響。頁面開著跨過 08:00／16:00 時，每分鐘檢查一次會自動重新套用（朗讀中先不動）。

## all.html「習慣」納入額外日曆（2026-11-04）

除了 primary 日曆今天的行程，all.html 的「習慣」另外納入 `HABIT_EXTRA_CALENDAR_IDS`（`禱告卡部署.gs`，目前是 `4a3fca26…@group.calendar.google.com`）：重複行程只列今天那一次（2026-11-12 起，兩個日曆的重複行程都要「開始日期是今天」才列，前一天開始、跨到今天的不列；後端比對 item 的 `startDate`）；不重複行程從過去到今天（開始時間在今天結束前）全部列出。all.html 打 `getTodayCalendarEvents&withExtra=true`，calendar.html 不帶參數不受影響。額外日曆的項目帶 `calendarId`，改標題／週期／刪除會帶著它打到正確日曆。標題含 `🍅` 或「任務進度」的行程（兩個日曆都算）會被排除（`HABIT_EXCLUDE_TITLE_KEYWORDS`）。後端部分要手動發布新版本才生效。

## all.html 完成按鈕防誤觸（2026-11-04）

使用者在捷運上（手機晃動／口袋誤觸）兩次一口氣完成幾十項（11/4 一次 29＋12 項）。原因：「✅ 完成」位置固定，完成後下一項立刻出現在同一位置，連續誤觸就連續完成。現在 `completionAllowed()` 擋兩件事：新項目顯示未滿 2 秒按完成不算；30 秒內已完成 4 項就暫停完成到視窗過去。「完成」「禱告更多／更少」都經過它。誤觸完成的可用「📜 操作歷程」的「復原」還原。

**真正原因（2026-11-04 下午確認）**：使用者說沒誤觸，操作歷程顯示同一秒（13:31:07–08）完成好幾項——是「🔊 開始朗讀」連禱（純朗讀模式關掉時會邊唸邊完成）。手機語音引擎出錯／被打斷時 `onerror`／`onend` 立刻觸發，以前一律當唸完，迴圈一秒完成好幾項，而且不經過 `completionAllowed()`。現在 `speakOnePass()` 回傳是否真的唸出來（要有 `onstart` 且唸超過 `SPEAK_MIN_MS` 800ms），沒唸出來就停止連禱、這項不標記完成。index.html 的連禱同日一起改成同樣規則。

## home.html「🆕 最新輸入的禱告」（2026-11-05）

首頁最下面的區塊（2026-11-05 移到按鈕列下方，上面是嵌入的 PUSH Google 表單 iframe `1FAIpQLSf9mM8…/viewform?embedded=true`，送出後 iframe 重新載入時 3 秒後自動重抓清單）：掃描「表單回覆 1」全部列，**依 A 欄時間戳記由新到舊**排序取前 100 筆（2026-11-05 使用者指定，不要改回依列號；沒有時間戳記的排最後），畫面一次顯示 5 條（每條固定高度 84px，最多兩行文字），其餘在框內捲動。每條下方顯示時間戳記（沒有的話顯示列號）、週期、標籤、備註。`addItem`（add-item.html 等）新增時也會寫 A 欄時間戳記（同日起；之前新增的那些沒有時間）。後端 action `getRecentItems&limit=100`（上限 100），要手動發布新版本才生效。

2026-11-14：清單每一條可以點一下，就在原地展開編輯（事項／週期／標籤／備註），按「儲存」只送有改的欄位：`updateTextByRow`／`updateCycleByRow`／`updateTagByRow`／新增的 `updateNoteByRow`（D 欄），都帶 `expect`（目前文字）讓後端確認列號。編輯中時表單送出後的自動重抓會跳過。`updateNoteByRow` 是後端新 action，要手動發布新版本才能改備註（其他三欄現有版本就能用）。

## all.html「✨ AI整理」（2026-11-06，`AI整理.gs`）

卡片文字框右上方的小按鈕（只在文字可編輯的來源顯示）：打 action `aiTidyText` → 後端用 Claude API（`claude-opus-5-5`、effort `low`、`fallbacks: "default"`）整理文字（加標點、去口語贅字、修語音辨識錯字，不改原意），前端 `confirm` 預覽後才套用，套用走一般改文字流程（可在操作歷程復原）。旁邊「💳 查儲值」打 `checkClaudeCredit`：Claude API 沒有查餘額的端點，是送一個最小請求，回 400「credit balance is too low」就是沒儲值；實際餘額要到 platform.claude.com → Billing 看。API key 存指令碼屬性 `CLAUDE_API_KEY`（不進 repo）。部署網址公開，所以限制每段 3000 字、每天 100 次（`AI_TIDY_USAGE`）。`appsscript.json` 加了 `script.external_request` scope：第一次要在編輯器手動執行 `checkClaudeCredit()` 授權，再發布新版本才生效。

## all.html「💬 LINE」篩選（2026-11-09）

篩選列在「📋 待辦」右邊多一顆「💬 LINE」：把 Google Tasks 裡 linelog 建立的任務（標題符合 `^1 名字：`，即 `LINELOG_PREFIX` + 名字 + `LINELOG_SEP`）從「待辦」分出來。純前端：項目的 `source` 仍是 `task`（完成／改標題等動作不變），只有篩選與上方計數用 `filterKeyOf()` 分成 `task`／`line`（📋／💬 各自計數）。標題被手動改掉 `1 ` 前綴的會回到「待辦」。

## all.html 篩選鈕點擊規則（2026-11-11）

「全部」狀態下點任一來源（習慣／網絡／多方／待辦／LINE）＝只顯示那一項；接著再點別的來源＝加進去（接連點兩項＝只顯示這兩項），再點已選的＝拿掉（至少留一項）。按「全部」回到全選。純前端，merge 進 main 就生效。

## all.html「習慣」時間標示（2026-11-11）

卡片白框右上角（跟左上「為習慣禱告」同一排），目前卡片是「習慣」時顯示一個標籤：`🔁 重複行程`（有 `recurringEventId`）、`⏪ 過去（yyyy/MM/dd，N 天前）`、`📍 今天`、`⏩ 未來`。純前端判斷（`habitWhenOf()`）：額外日曆的不重複行程 `time` 帶日期（`yyyy/MM/dd HH:mm`），拿來跟今天比；primary 日曆的 `time` 只有時間，一定是今天。不用重新發布 Apps Script。

## all.html 朗讀含備註（2026-11-12）

「🔊 開始朗讀」唸的是卡片文字＋備註（`speakTextOfCard()`：文字。備註，再接遍數）。備註取畫面上的備註框（有顯示才唸），所以網絡禱告的姓名後面會接著唸備註。純前端，merge 進 main 就生效。

## all.html 朗讀改用 Zephyr（2026-11-17）

all.html（GitHub Pages）的「🔊 開始朗讀」也改用 Gemini TTS Zephyr：程式跟 dg-network `AllCard.html` 同一套（同一段文字只抓一次、遍數另外快取、預抓下一項、取不到就該遍改用瀏覽器語音、連續失敗 3 次整頁改回瀏覽器語音），語音直接 POST 到 dg-network 的部署網址（`ZEPHYR_TTS_URL = NETWORK_API_URL`，用那邊的 `GEMINI_API_KEY`，主要專案不用另外設 key）。從 github.io 跨網域 POST `text/plain` 可行（2026-11-17 實測）。兩個頁面共用每天次數上限，所以 `ZEPHYR_DAILY_LIMIT` 調成 3000。

加速（同日）：文字依句號切段（`splitForTts`，第一段 ≤24 字先產生先播，其餘 ≤120 字一段同時在背景產生）；卡片停留 1.2 秒就背景預抓這張卡的語音（`scheduleZephyrPrefetch`，在 `renderFromView` 呼叫），朗讀中也預抓下一張；抓過的語音存在瀏覽器 IndexedDB `zephyrTts`（以文字為 key，最多 300 段，超過刪最舊），遍數 1～7 開頁面 3 秒後就備好。實測（模擬）按下到出聲：沒預抓約 0.9 秒、有預抓／已存 0.05 秒。all.html 與 `AllCard.html` 的 Zephyr 區塊是同一份程式，改一邊要同步另一邊。注意：預抓會多用一些每日次數（翻過停留的卡片都會抓）。

**改用 Google Cloud Text-to-Speech（2026-11-18）**：Gemini TTS 在 Tier 1 每天只能 100 次（`generate_requests_per_model_per_day`，11/17 晚上用完後全部退回內建聲音，使用者聽起來「不是 Zephyr」）。`Zephyr朗讀.js` 現在優先用 Cloud TTS Chirp 3 HD `cmn-CN-Chirp3-HD-Zephyr`（中文只有 cmn-CN；每月前 100 萬字免費，之後每 100 萬字 30 美元；每次請求 ≤5000 bytes，所以截 1500 字），回 MP3（`format: 'mp3'`，前端直接當 audio/mpeg 播）；指令碼屬性 `CLOUD_TTS_API_KEY` 沒設或 Cloud 失敗才退回 Gemini（`engine: 'gemini'` 可強制 Gemini）。設好 key 後在 dg-network 編輯器執行 `checkCloudTts()` 確認。前端遇到 429／額度錯誤就整頁改用內建聲音並顯示「今天 Zephyr 語音額度用完了」。

**聲音改成 Gacrux（2026-11-18）**：使用者聽過 Google Cloud 大陸版 8 種聲音後選 Gacrux（成熟、播音員感）。前端常數 `TTS_VOICE`（all.html／AllCard.html 各一份）送 `voice` 給後端，IndexedDB／記憶體快取的 key 是「聲音|文字」，換聲音後舊聲音的快取不會再用到；後端預設 `ZEPHYR_VOICE_NAME` 也改成 Gacrux。程式裡的 Zephyr 字樣（函式名、`Zephyr朗讀.js`）是沿用舊名，實際聲音以 `TTS_VOICE` 為準。

**朗讀字數記錄（2026-12-08）**：`Zephyr朗讀.js` 每次成功產生語音就把字數／次數記進 dg-network 指令碼屬性 `ZEPHYR_TTS_MONTHLY`（台灣時間月份，保留 24 個月；`chirp`＝Cloud Chirp 3 HD（Gacrux），`cloudTw`＝台灣試聽聲音，`gemini`＝備援）。查詢 `<dg-network 部署網址>?action=getTtsUsage`（預設是排版好的網頁 `renderTtsUsagePage_()`，`&format=json` 回原始 JSON）：每月字數、次數、Chirp 免費額度剩多少、超過時估計美金（牌價每月前 100 萬字免費、之後每 100 萬字 US$30，只是估算，以 Google Cloud 帳單為準）。之前的用量沒有記錄。前端有 IndexedDB 快取，快取命中的不會打後端、不計費也不計數。

## all.html LINE 任務重要性 A／B／C（2026-12-07，`LINE重要性.gs`）

LINE 任務（💬）用 Claude Haiku（`claude-haiku-5-5`，effort `low`，structured outputs JSON）判斷重要性。**基準（2026-12-29 使用者指定）＝對方有沒有提出需要禱告的事情**：A＝有（明確請代禱，或說出生病、家庭、工作等具體需要）；B＝隱約有需要但沒說清楚；C＝沒有（約時間、問問題、通知、貼圖、廣告、閒聊；要不要回覆、急不急都不算）。改基準時把 `LINE_IMPORTANCE_CRITERIA_VERSION` 加一，全部任務會重新分級。後端 action `getLinelogImportance`：抓預設清單的 LINE 任務，跟試算表分頁「LINE重要性」（第一次自動建立；taskId、標題＋備註雜湊、等級、理由）比對，只有新任務或內容變了（收到新訊息）才送 Haiku，25 則一個請求、`UrlFetchApp.fetchAll` 同時送；已完成的從分頁拿掉。用 `AI整理.gs` 同一把 `CLAUDE_API_KEY`（`buildClaudeRequest_`／`parseClaudeResponse_` 共用；Haiku 沒有伺服器端 fallback）。公開網址的保護：每天最多 200 個請求、一次最多分 300 則。

前端：等級先用 localStorage `allHtml_lineImportance`（上次的結果），待辦載入時另外打 `getLinelogImportance`（90 秒逾時、不重試，不擋卡片載入），回來有變化且還停在第一項、沒在朗讀就重排。隨機排序時 `orderLineItemsByDate()` 照舊交替：第 1、3、5…個 LINE 位置取「A 全部→B→C，同級裡最新訊息較早的先」剩下最前面的，第 2、4、6…個從剩下的完全隨機。還沒分級的當 B。卡片右上顯示「重要性 A・理由」（紅／橘／灰）。後端靠 workflow 自動發布（`script.external_request` 授權已在 AI整理時做過）。

## all.html 網絡禱告「📋 輸出到 Tasks」「🎲 抉擇」（2026-11-16）

網絡卡片（`source === 'network'`）在「匯出到表單回覆1」下方多一排兩顆按鈕：「📋 輸出到 Tasks」（按兩下確認）把姓名加前綴 `1`（跟多方禱告「複製到 Tasks」一樣，`1` 後面沒有空格）當標題、備註框內容當 notes，複製到 Google Tasks 預設清單；只複製，網絡那邊的項目不完成、不刪除。後端是禱告卡的新 action `copyTextToTasks`（`title`、`note`，任務由禱告卡專案建立，之後改得動），不重試（避免重複建任務），**要手動發布新版本才生效**。「🎲 抉擇」純前端 50-50 抽「✅ 輸出／❌ 不輸出」，只顯示結果，換項目就清掉。

**完成時自動抉擇＋輸出（2026-12-20）**：網絡卡片完成成功後（完成鈕、批次面板、連禱、禱告更多／更少、語音週期指令都算）自動 50-50 抽籤（`networkAutoDecideExport()`），抽到「輸出」就打 `copyTextToTasks`（「1姓名」＋備註）到 Google Tasks 預設清單，輸出進操作歷程（顯示「輸出到 Tasks｜🎲 姓名（網絡）」，2026-12-20 起；之前是「(無文字)」）。結果先收集、最後一筆出來 0.8 秒後一起顯示在狀態列（`reportNetworkDecide()`，例如「🎲 抉擇：人3 ✅ 已輸出到 Tasks、人2 ❌ 不輸出」），批次整組完成也看得到。手動的「📋 輸出到 Tasks」「🎲 抉擇」按鈕同日拿掉。純前端。

## all.html 篩選記憶（2026-11-16）

篩選列選了哪些來源（`activeSources`）存在 localStorage `allHtml_activeSources`，重新整理後接續同樣的篩選（只記這台裝置）。按「全部」也會記成全選。純前端，merge 進 main 就生效。

## all.html 待辦／LINE「🌐 加入禱告網絡」（2026-11-17）

待辦（含 💬 LINE）卡片的按鈕列多一顆「🌐 加入禱告網絡」：把這個人加進 dg-network 的「表單回覆 1」。姓名自動取標題裡第一段引號（`"呂信偉"`、`“呂信偉”`、`「呂信偉」`），沒有引號就取去掉 `1 ` 前綴後第一個冒號前的文字，按下會跳視窗讓使用者確認／修改；其餘資訊（標題去掉 `1 `＋待辦備註）放 D 欄備註。後端 dg-network 新 action `addNetworkItem`（`name`、`note`、`cycle` 預設每月）：本次＝現在、下次依週期算（同代禱表單）；姓名已存在就不新增，只把備註接在原備註後面（內容已在就不重複接）。待辦本身不動。操作歷程記為「加入禱告網絡」，不提供復原。2026-12-21 起多方禱告卡片也有這顆（同一排按鈕；沒有引號／冒號時姓名預設整段文字，在視窗裡改成人名；多方文字＋備註放網絡備註，多方那一列不動）。

## all.html 網絡禱告可改姓名（2026-11-18）

網絡卡片的姓名（卡片大字）現在可以直接編輯（停 1 秒自動存，跟其他來源改文字一樣），備註本來就可編輯。後端 dg-network 新 action `updateNameByRow`（`expect`＝改之前的姓名，`resolveRowByName_` 確認列號），同時把「分眾負責」分頁裡同名的負責紀錄改成新姓名（分眾用姓名對應）。姓名清空不送出；網絡卡片不顯示「✨ AI整理」。操作歷程記為「改姓名」，可復原。後端靠 workflow 自動發布 dg-network 新版本。

## 「📅 加入日曆」一律不重複行程（2026-11-19）

all.html／index.html／query.html／today.html／nonwork.html 的「加入日曆」都改成固定建立**不重複**行程：不再依週期帶 `recur`（RRULE），today／nonwork／all 的待辦也不再跳視窗問週期，index／query 週期沒設定也能加入。要重複的話在 Google 日曆編輯畫面自己設。純前端，merge 進 main 就生效。

## all.html 朗讀時語音指令（2026-11-20）

「純朗讀模式」下面多一個開關「🎤 朗讀時聽語音指令」（**預設開啟**，關掉才在 localStorage `allHtml_voiceCmd` 記 `0`）。打開後按「🔊 開始朗讀」會同時開麥克風（藍牙耳機的麥克風）聽：「更多」「更少」「完成」「下一項」＝按禱告更多／禱告更少／完成／下一項按鈕（按鈕沒顯示就不做），「停止」（或「暫停」）＝按停止朗讀鈕、麥克風一起關，「安祺」＝把這項標籤設成 `A安祺禱告`（多方禱告本來就不顯示這個標籤，所以設完直接從清單移走、接著唸下一項；「安琪」等同音字也算）。只在朗讀進行中才執行，同一指令 2.5 秒內不重複。2026-11-20 改成短指令（更多／更少／完成／下一項／安祺／停止），句子裡出現這些詞就算，舊的長說法也還認得。用瀏覽器 `SpeechRecognition`（`zh-TW`，Android Chrome），**沒用 Gemini Live**：Live API 要把 key／臨時 token 放進公開網頁、且 Gemini 免費層每天次數很少。Android 辨識沒聲音幾秒會自己結束，`onend` 時朗讀還在就重開。**一陣子後不聽了（2026-11-20 修）**：`start()` 重開時丟錯被吞掉就不再重開、或 Android 卡住不觸發 `onend`、或螢幕暗掉時回 `not-allowed` 就把開關關掉。現在有看門狗（每 3 秒）：沒在跑就重開，「在跑」但 20 秒沒任何事件就 `abort()` 重開；`start()` 丟錯 1 秒後重試；`not-allowed` 只有 `navigator.permissions` 查到麥克風是 denied 才關開關；回到前景（`visibilitychange`）也會重開。開關下面顯示「🎤 聆聽指令中…／重新聆聽中…」。純前端，merge 進 main 就生效。注意：用藍牙麥克風時耳機會切到通話模式（音質變差），喇叭外放時朗讀內容若含「完成」可能被聽成指令。

## 朗讀不唸網址（2026-11-20）

all.html 與 dg-network `AllCard.html` 朗讀時，卡片文字／備註裡的網址（`http(s)://…`、`www.…`）不唸出來，改唸「有網址」（`speakableText()`，`speakTextOfCard()`／`textOfItem()` 都套用）。all.html 純前端 merge 進 main 就生效；AllCard.html 靠 workflow 自動發布 dg-network。

## 長內容朗讀（2026-11-20）

all.html 與 `AllCard.html`（同一份 Zephyr 程式）：備註很長時以前會把十幾段同時打 Apps Script，部分逾時／失敗就把剩下整段改用內建聲音。現在 `zephyrEnqueue()` 同時最多 3 個 TTS 請求（`ZEPHYR_MAX_INFLIGHT`），正在唸的段落（`getZephyrClip(text, true)`）優先於預抓；每段失敗自動重試一次（額度錯誤不重試）；仍失敗只有那一段改用內建聲音，後面照樣 Zephyr。`splitForTts` 另外把超過 120 字的單句依逗號／空白再切、還太長就硬切。

長內容「卡住」（同日）：Android Chrome 內建語音唸很長一段時常常唸到一半就停、永遠不觸發 `onend`，連禱就一直等。現在 `speakOnePassBrowser` 也用 `splitForTts` 切短段逐段唸（`speakUtterOnce`），每段看門狗＝8 秒＋每字 0.45 秒，超過就 `cancel()` 當這段結束；`playClip` 也有看門狗（15 秒沒開始播放棄、開始後超過音檔長度＋5 秒當播完）；TTS 請求逾時從 60 秒改 25 秒；等語音超過 3 秒畫面顯示「語音準備中…（第 i／n 段）」。

跟語音指令互相干擾（同日）：Android 每次重開語音辨識會搶一下音訊（藍牙切通話模式），正在播的音檔被系統暫停（沒有 ended／error）或 `play()` 被拒絕，朗讀就停住或中斷。`playClip` 現在：`onpause` 不是自己停的就 0.4 秒後接著播（最多 8 次），`play()` 被拒絕重試 3 次，看門狗依剩餘長度重算；內建語音 `interrupted` 錯誤若已開始唸就當這段唸過（不讓連禱停掉）。all.html 語音辨識重開至少間隔 2 秒（`VOICE_MIN_RESTART_MS`）。要判斷是不是語音指令造成的，可以先關掉「🎤 朗讀時聽語音指令」比較。

## query.html 依標籤查詢：複選＋清單（2026-11-21）

標籤膠囊改成可複選（點一下選、再點一下取消），按「查詢」才查；旁邊「清除」取消全部。多個標籤是「或」：前端每個標籤各打一次 `getItemsByTag&all=true`，依列號去重、依日期排序（後端不用改）。預設像關鍵字查詢一樣列出清單（含未到期，顯示標籤・日期，點一下進編輯面板），上方「🃏 用卡片瀏覽已到期的 N 筆」＝原本點標籤直接進卡片的行為；「全部輸出」「全部查詢」兩個勾選照舊（套用在所有選取的標籤）。純前端，merge 進 main 就生效。

## home.html「禱告卡片查詢」移到上方卡片（2026-11-22）

上方卡片區原本「🎲 隨機抽待辦任務」的位置改成「🔍 禱告卡片查詢」（連到 query.html）；隨機抽待辦任務改成下方按鈕列的一顆按鈕（同樣 `id="drawTaskBtn"`，功能不變，抽到的結果仍顯示在按鈕列上方）。純前端，merge 進 main 就生效。

## 週期新增「每三年」「每十年」（2026-11-24）

週期多了 `3Y每三年`（完成後推 1095 天）、`10Y每十年`（3650 天），接在 `Y每年` 後面：all.html／index.html／query.html／add-item.html／home.html 的週期選單、「禱告更多／更少」的 `CYCLE_ORDER`、後端 `CYCLE_MAP`／`CYCLE_PERIOD_DAYS`、Sheet 版卡片（`程式碼.gs`）都有；日曆 RRULE 對應 `FREQ=YEARLY;INTERVAL=3／10`。網絡禱告（dg-network）沒加。後端靠 workflow 自動發布。

## 朗讀唸週期、遍數改在前面（2026-11-24）

all.html 與 `AllCard.html`：朗讀內容＝遍數（1～7）→ 卡片文字 → 備註 → 週期「每兩週」（2026-11-28 起不唸「週期」兩個字；`speakableCycle()`，週期值前面的英文代碼如 `DW` 不唸；只有畫面上週期欄有顯示且有值才唸）。遍數以前接在最後，現在 `speakOnePass` 先播遍數再播內容；內建語音也是「N。內容」。`textOfItem()`（預抓下一張）同樣含週期。

## share.html「存到 PUSH」：LINE 分享 → 表單回覆 1（2026-11-24）

不用 APK，用 PWA 的 Web Share Target：`share.html`＋`share.webmanifest`（`share_target` GET，參數 title／text／url）＋`share-sw.js`（空的 service worker，只為了可安裝；scope 只限 share.html；已加進 `.claspignore`）＋`share-icons/`。使用方式：Android Chrome 開 `https://davycmg.github.io/prayer-card/share.html` →「加到主畫面／安裝應用程式」，之後 LINE 長按訊息 →「分享」→「其他應用程式」→「存到PUSH」，確認後一鍵送出。分享內容放「事項」（B 欄），可選週期（預設每月）、標籤（預設無）、備註，週期／標籤記在 localStorage `shareHtml_prefs`；送失敗的存 `shareHtml_pending`，下次打開自動重送。後端走禱告卡 `doPost` 的 `{action:'addItem'}`（`LINE通知記錄.gs` 開頭，不用金鑰，跟公開的 GET `addItem` 一樣；用 POST 是因為長訊息塞網址太長），靠 workflow 自動發布。

### share.html 改成「存成禱告」：四條路徑（2026-12-08）

上方四顆路徑鈕（記住上次選的，localStorage `shareHtml_prefs.dest`），分享進來的內容同一份、可換路徑再存（完成畫面「同一則再存到別處」）：
- 🙏 **PUSH**：同上（`addItem`，週期／標籤／備註）。
- ⭐ **候選區**：打禱告卡 `doPost` 的 `{action:'addHighlightCandidate',text}`，換行變空白、最多 80 字（超過要先刪短才送，畫面有字數）。
- 📅 **日曆**：不打後端，跟 all.html「加入日曆」一樣開 Google 日曆新增畫面（FT 日曆、不重複、Android 用 intent），標題預設第一行、說明＝全文、開始時間預設下一個 15 分鐘整點可改；要在日曆裡按儲存才算存好。
- 🌐 **代禱表單**：打 dg-network `doPost` 的 `{action:'addNetworkItem',name,note,cycle}`（`Zephyr朗讀.js` 的 doPost），姓名預設取第一段引號或第一行冒號前（可改），訊息放備註；姓名已在就只接備註。週期用網絡的選項（只對新加入的人有效）。
送失敗（逾時／網路）的存 `shareHtml_pending`（`{dest,payload}`，舊格式當 PUSH），下次打開重送；後端明確拒絕（例如候選區滿了）直接顯示不排隊。App 名稱改成「存成禱告」（manifest `id` 不變，已安裝的 Chrome 會自己更新名稱，可能要過一陣子或重裝）。兩邊後端靠 workflow 自動發布。

## 待辦超過 100 筆只抓到前 100 筆（2026-11-26 修）

Google Tasks API 一次最多回 100 筆，`getTodayTasksList`／`getDrawState` 以前只抓第一頁：未完成超過 100 筆時，all.html 的 📋＋💬 加起來永遠是 100，完成幾十項後重新整理，後面沒抓到的補上來，看起來像「完成沒生效、又變回 14／86」（其實完成都有成功）。現在改用 `listAllOpenTasks_()` 依 `nextPageToken` 翻頁抓全部（上限 2000）。today.html／nonwork.html／home.html 抽任務也一起受惠。後端靠 workflow 自動發布。

## all.html 備註下「七重祝福」小按鈕（2026-11-27）

備註可編輯的卡片（目前是網絡禱告）在備註欄下面多一排七顆小按鈕：醫治、平安、和樂、富足、赦免、永生、聖靈（滿福寶七重祝福的縮寫，同一行並排）。按鈕顯示兩個字，點一下把完整四個字（病得醫治、心靈平安、家庭和樂、凡事富足、罪得赦免、得著永生、聖靈充滿）加到備註**最前面**（後面接「、」，所以後點的排在前面），備註已有這四個字的按鈕會反白，再點一下就拿掉；改完走一般備註自動儲存（可在操作歷程復原）。純前端，merge 進 main 就生效。

## all.html LINE 任務隨機排序：早發來的優先（2026-11-27；2026-12-07 起先依重要性 A→B→C，見上方）

「隨機排序」開著時，LINE 任務（`isLinelogTask`）先跟大家一起洗牌，再由 `orderLineItemsByDate()` 只重排 LINE 任務佔的位置：依備註裡最後（最新）一則 `MM-dd HH:mm` 的日期由舊到新（使用者指定用最新訊息，不是最早那則）（沒有年份，比今天晚的當成去年；找不到日期排最後），同一天的維持洗牌後的隨機順序。**2026-12-01 改成交替**：第 1、3、5…個 LINE 位置照上面的日期規則取剩下最早的，第 2、4、6…個位置從剩下的 LINE 任務完全隨機抽一則。其他來源的位置不動，所以「全部」篩選時 LINE 仍跟其他來源交錯。純前端，merge 進 main 就生效。

## 廢棄「task預設清單」標籤（2026-11-28）

使用者嫌這個標籤太多，整個廢棄：
- 週末 05:00 的 `importGoogleTasksToday_()` 照樣把 Google Tasks 預設清單匯入「表單回覆 1」（新增列／把既有列日期改成今天），但**不再打標籤**。
- 標籤改成 `task預設清單` 不再自動複製到 Google Tasks（`copyToDefaultTaskListIfTagged_` 一律回 false）；要複製用 index.html 的「📋 複製到 Google Tasks 預設清單」按鈕（`copyCurrentRowToTasks`，跟標籤無關）。
- 既有的標籤由 `clearDeprecatedTagsOnce_()` 清空：部署後第一次有人打 `doGet`（workflow 冒煙測試就會）自動跑一次，指令碼屬性 `DEPRECATED_TAGS_CLEARED_KEY_` 記錄已跑過（之後再加廢棄標籤要換 key）。清完後沒有列在用，自訂標籤清單會由 `pruneUnusedCustomTags_()` 自動拿掉。「表單回覆 1」有套篩選的話，被藏起來的列清不到（log 會印剩幾格），拿掉篩選後在編輯器手動執行 `clearDeprecatedTags()` 再清一次。

同日再廢棄「G工作日」「W週末」（原本是內建標籤，從所有頁面的 `TAG_MAP`、home.html `RECENT_TAGS`、share.html 選單、`程式碼.gs` Sheet 版的資料驗證／對照表／縮寫都拿掉，打 `G`／`W` 不再轉成標籤）和自訂標籤「進網絡」，清空方式同上（`DEPRECATED_TAGS_`）。注意：「💼 工作日」「🛌 週末」按鈕（搬 Google Tasks 清單，`工作日清單.gs`）和週期「W每週」跟這兩個標籤無關，照舊。

引號標籤 `"/content/drive"`（事項文字裡的程式碼片段）同日也廢棄：不是 H 欄標籤，所以不清試算表，而是在 `extractQuotedWords_()` 用 `DEPRECATED_QUOTED_WORDS_` 排除，不再出現在 query.html 標籤選單；事項文字本身不動。之後要廢棄其他引號標籤就加進這個陣列。

## all.html 網絡禱告也有「禱告更多／更少」（2026-11-29）

使用者回報網絡卡片說「更多」「更少」沒反應：原因是這兩顆按鈕以前只在多方禱告顯示，語音指令遇到按鈕沒顯示就不做。現在網絡卡片也顯示，`shiftCycleAndComplete()` 依來源選週期順序（網絡用 `NETWORK_CYCLE_OPTIONS`，多方用 `CYCLE_ORDER`）與 API（網絡打 dg-network 的 `updateCycleByRow`→`completeByRow`）。純前端，merge 進 main 就生效。

## all.html「✂️ 分割」多方禱告（2026-11-29）

多方禱告卡片文字框右上（AI整理旁）多一顆「✂️ 分割」：依句點（全形「。」「．」、半形「.」但後面接英數字的不算，避免切到網址／小數）把文字拆成多個禱告，先 `confirm` 預覽。第 1 句留在原本那一列（走一般改文字，可在操作歷程復原），其餘每句打後端既有的 `addItem`（沿用原本的週期、標籤、備註）新增一列，並插在目前這項後面、接著就會看到。新增的那幾列沒有提供復原，要拿掉就用刪除。純前端，merge 進 main 就生效。

## all.html 網絡禱告預設不唸備註、語音「完整」才唸（2026-11-29）

網絡卡片朗讀預設只唸遍數＋姓名＋週期，不唸備註（`noteSpoken()`；其他來源照舊唸備註）。朗讀中說「完整」（語音指令 `voiceSpeakFull`）＝這一張設成 `speakFullItem`、打斷目前這遍，連禱從這張第 1 遍重新唸、這次含備註；只對那一張有效，沒有備註就提示。純前端，merge 進 main 就生效。dg-network `AllCard.html` 沒有語音指令，沒改。

## 事項文字是日期的列刪不掉（2026-11-30 修）

all.html 多方禱告出現一張文字是 `2026-12-15T16:00:00.000Z` 的卡片，完成／刪除都沒效、一直留著：「表單回覆 1」某列 B 欄被試算表自動轉成日期，`getValues()` 回 Date，列清單時 JSON 變成 ISO 字串，但 `resolveRowByText_` 用 `String(Date)` 比對（另一種長字串），永遠對不上 → 動作丟錯。現在統一用 `cellText_()` 把日期格式化成 `yyyy/MM/dd`（有時間加 `HH:mm`），列清單（`getAllItems`／`getRecentItems`／`getItemsByTag`／關鍵字查詢／垃圾桶）與列號確認（`resolveRowByText_`、`undoDeleteByRow`、`trashMultiDuplicatesOfTasks`）都用它。後端靠 workflow 自動發布。

## LINE 任務同一人分成兩張卡片 → 收到新訊息時自動合併（2026-12-02）

使用者回報 all.html 同一個人（`1 呂信偉TONY-AI應用教練25：…`）出現兩張 LINE 卡片：一張是 11-20～11-21 的訊息，另一張從 11-26 開始。原因：`doPost` 只在**預設清單的未完成任務**裡找同一個人的任務，原本那張暫時不在（被「💼 工作日／🛌 週末」搬到別的清單、或被完成）時有新訊息，就只能開新任務；之後原本那張又回到預設清單（搬回來、操作歷程「復原」完成）就變成兩張。現在 `doPost` 處理完訊息後呼叫 `linelogMergeTouched_()`：這次有新訊息的對象如果有 2 個以上未完成任務，用 `linelogMergeGroup_()` 合併（訊息依 `MM-dd HH:mm` 時間排序、去重，標題用最新訊息那個任務的，優先保留最新的任務，其餘刪除），用 doPost 一開始抓的清單、不多打 list API，失敗只記 log。「🔗 合併 LINE 通知待辦」按鈕（`linelogMergeExisting()`）也改用同一個 `linelogMergeGroup_()`（訊息改成依時間排序）。已經分成兩張的，下一則該對象的 LINE 訊息進來時就會自動合併，或直接按合併按鈕。後端靠 workflow 自動發布。

## all.html 過去的不重複習慣排最前面（2026-12-03）

「習慣」裡標示 `⏪ 過去` 的不重複行程（`isPastOneOffHabit()`，用 `habitWhenOf()` 判斷）在 `applyFilter()` 排序完後一律移到最前面，不管隨機排序開或關；這幾項彼此之間維持原本排好的順序（隨機或依週期）。重複行程、今天、未來的照舊。純前端，merge 進 main 就生效。

## all.html「📋 複製」主條目（2026-12-03）

卡片文字框右下那一排（查儲值／分割／AI整理）多一顆「📋 複製」：把卡片主條目（大字）複製到剪貼簿，所有來源（習慣／網絡／多方／待辦／LINE）都有，所以那一排現在一律顯示，查儲值／AI整理仍只在可編輯且非 `noAi` 的來源顯示。用 `navigator.clipboard`，不支援時退回 `execCommand('copy')`。純前端，merge 進 main 就生效。

2026-12-07 起「📋 複製」改放在那一排**最右邊**（卡片右下角），多方禱告等有查儲值／分割／AI整理的來源也一樣固定在右下角，跟經文卡片位置一致。

## all.html 語音指令：每個週期兩字指令（2026-12-04）

朗讀中說週期的兩字名稱＝把這項週期改成那個、然後完成（跟「更多／更少」一樣走 `setCycleAndComplete()`）：兩天、三天、四天、五天、每天、每週、兩週、每月、兩月、每季、半年、每年、三年、十年（`VOICE_COMMANDS` 裡帶 `cycle` 的項目，`voiceSetCycle()`；簡體、數字、「每兩週」「兩個月」等說法也認得）。只對多方禱告、網絡禱告有效；網絡沒有三年／十年。說的週期跟目前一樣就不處理（朗讀本身會唸週期，避免喇叭外放被自己的聲音觸發），要完成就說「完成」。純前端，merge 進 main 就生效。

## all.html「📖 經文」：和合本上帝版＋台北真理堂讀經進度（2026-12-04）

篩選列在「💬 LINE」右邊多一顆「📖 經文」：今天的讀經進度（`bible/plan-2026.txt`，照台北真理堂 2026 讀經進度表圖片轉錄，含詩篇／箴言）一節一個項目。經文是 eBible.org 的「新標點和合本」上帝版（`cmn-cu89t`，public domain，原檔 `bible/cmn-cu89t_vpl.txt`；`[ ]` 補充字的括號、詩體空白已拿掉）。`python3 bible/build_days.py bible/cmn-cu89t_vpl.txt` 產生 `bible/days/MM-DD.json`（365 天，只看月日，明年沿用；2/29 沒有），同時檢查詩篇／箴言以外每一章剛好讀一次。純靜態檔，GitHub Pages 提供，不打 Apps Script（`bible/**` 已加進 `.claspignore`）。

- 「完成」記在 localStorage `allHtml_bibleProgress`（2026-12-13 起跨裝置同步，見下）（`start`＝最早還沒讀完的一天、`done`＝各天已讀的節、`finished`＝已讀完的天），不經過防誤觸，不進操作歷程、沒有復原。**沒讀完的留到隔天**（同日改）：載入時從 `start` 到今天每天的檔案都抓、扣掉已讀的，舊的排前面，卡片右上標「（12/2 進度）」；一天讀完 `start` 就往後推。最多往回 60 天（`BIBLE_MAX_BACKLOG_DAYS`）。上一版的 `allHtml_bibleDone` 會自動轉過來。
- **跨裝置同步（2026-12-13，`經文進度.gs`）**：進度除了 localStorage，也存到禱告卡試算表分頁「經文進度」A1（JSON，第一次自動建立）。前端 POST（`text/plain`）`{action:'syncBibleProgress',progress}` 到禱告卡 `doPost`（`LINE通知記錄.gs` 開頭，公開不用金鑰），後端跟已存的合併（`start` 取較晚的、`done`／`finished` 取聯集、比 start 早的丟掉，ScriptLock）後回傳，前端再跟本機合併。時機：載入時（最多等 6 秒，等不到先用本機的，晚回來再拿掉）、每次完成後 1.5 秒（連續完成合併一次）、回到前景時；別台讀過的節從清單拿掉（朗讀中先不動）。同步失敗只記 console，下次再送。後端靠 workflow 自動發布。
- 合併節：和合本有 70 處兩節印成一節（例如詩135:1-2），`bible/verse-bridges.txt`（從 eBible USFM 抽出）讓 build 把 ref 標成 `1-2`（JSON 的 `vl`）。徒8:37 等和合本正文本來就沒有的節不會出現。
- 篩選鈕「📖 經文」沒選時朗讀不會唸經文（開始朗讀時會提示）；上一版只有「全部」才自動選經文，所以 2026-12-04 一次性幫所有篩選加上經文（`allHtml_bibleFilterOn` 記已做過）。
- 經文卡片文字下方顯示統計（`renderBibleStats()`，2026-12-04）：「📊 今天（該1-2；詩137）已讀 4／47 節（9%），剩 43 節；前幾天還有 N 節沒讀」，上方 📖 數字是剩下要讀的總節數。今天已讀完的那天也會抓檔案（只為了總節數），`finished` 裡的日子不再列出。
- 卡片右上顯示「書卷 章:節」；朗讀時每章第 1 節前先唸「哈該書第1章。」。
- 經文朗讀次數另外設定（「📖 經文朗讀次數」，localStorage `allHtml_bibleRepeatCount`，預設 1 次；1 次時不唸遍數）。
- `applyFilter()` 把經文（照章節順序，不隨機）跟其他所選來源一項一項交錯：經文、其他、經文、其他…，所以朗讀＝一次經文、一次經文以外所選的標籤；某一邊用完剩下的接在後面。只選經文就照順序唸。
- 經文卡片「📤 存到 PUSH」（2026-12-11，在「⭐ 進入 Highlight 候選區」旁邊，點兩下確認）：把「經文（書卷 章:節）」用 `addItem` 新增到「表單回覆 1」（週期每三天（2026-12-11 使用者指定）、沒有標籤／備註），經文本身不標記完成。沒有復原，要拿掉到多方禱告刪除。
- 舊的篩選記憶如果是「全部」（舊的 5 個來源都選），自動補上經文。純前端，merge 進 main 就生效。

## all.html 點文字框小鍵盤沒出來（2026-12-04）

使用者回報多方禱告卡片點文字框有游標但沒有小鍵盤。推測：載入中（空白卡片）或經文卡片時文字框是唯讀，被點到會拿到焦點但不叫鍵盤；資料載入後換成可編輯的項目，焦點還留著，Android 再點也不叫鍵盤。`setTextareaEditable()`：唯讀→可編輯時如果正在焦點上就先 `blur()`（卡片文字與網絡備註都套用），已經可編輯的不動（打字中不會被收起鍵盤）。純前端，merge 進 main 就生效。

上面那招沒解決（使用者：還是沒有小鍵盤，經文整合後才發生；但 Playwright 模擬 Pixel 7 點下去焦點、可編輯都正常，比對 #291～#296 的 all.html 也沒有碰焦點／觸控的程式）。同日再加 `setupManualKeyboard()`：支援 VirtualKeyboard API（Android Chrome）時，卡片文字框／備註框設 `virtualKeyboardPolicy = 'manual'`，點一下（可編輯時）自己呼叫 `navigator.virtualKeyboard.show()`，離開時 `hide()`；不支援的瀏覽器不動。如果之後鍵盤反而在別的情況叫不出來，先拿掉這段。

2026-12-07 使用者回報：在 all.html 打字時 Gboard 注音異常（選了注音卻顯示英文鍵盤、跳出選擇輸入法），12/04 後才開始、其他 App 正常。原因是上面那段一律 `manual`＋每點一下就 `show()`，Gboard 輸入連線一直被重設。改成 `setupKeyboardFallback()`：平常維持瀏覽器預設（auto），點了 0.4 秒後鍵盤真的沒出來（`visualViewport` 高度沒變小）才臨時切 `manual` 叫一次，離開文字框改回 auto。

## all.html 刪除鈕：放大、點兩下就刪（2026-12-04）

「🗑 刪除此項」改成整排寬的大按鈕，不再跳 `confirm` 視窗：點第一下變紅「再按一次刪除」，2.5 秒內（`DELETE_ARM_MS`）再點一下才刪；逾時或換項目就取消。所有來源一樣（原本 `confirmBeforeDelete` 設定不再使用）。刪錯可在操作歷程復原。純前端，merge 進 main 就生效。

## all.html「⭐ 進入 Highlight 候選區」點兩下＋加前綴（2026-12-06）

按鈕改成點兩下才送出：第一下變黃「⭐ 再按一次進入候選區」，2.5 秒內（`CAND_ARM_MS`）再按才打 `addHighlightCandidate`；換項目就要重來。成功（含已在候選區）後，這一項文字前面加 `已進候選區：`（`CAND_PREFIX`，走一般改文字，可在操作歷程復原；已有前綴不重複加）。網絡禱告（文字是姓名）、經文等不能改文字的來源不加前綴。送去候選區的文字不含前綴。純前端，merge 進 main 就生效。

## all.html「🌿 事項」：網絡備註拆成卡片（2026-12-06，`dg-network/代禱事項.js`）

網絡禱告的備註（主表 D 欄）依**換行**拆成一張一張獨立卡片（篩選列「🌿 事項」，卡片標示「為「姓名」的事項禱告」，朗讀唸姓名＋事項＋週期）。**備註是事項文字的唯一來源**，所以雙向聯動：網絡卡片改備註 → 事項卡片跟著增減（只加這次新打的行，今天已完成的不會跑回來）；事項卡片改文字／刪除 → 直接改備註裡那一行（同名多列都改）；改姓名 → 事項紀錄一起改名。每個事項的週期與日期存在 dg-network 試算表新分頁「代禱事項」（第一次用自動建立；A 姓名、B 事項、C 週期（空白＝沿用此人週期）、D 本次、E 下次），用姓名＋事項文字對應。還沒紀錄的事項跟著這個人的下次代禱（主表 G 欄）出現；事項完成不動主表 F／G。備註刪掉的行紀錄會留著但不顯示。action：`getNoteItems`、`completeNoteItem`／`undoCompleteNoteItem`、`setNoteItemCycle`、`renameNoteItem`、`deleteNoteItem`／`restoreNoteItem`，都可在操作歷程復原。前端這些寫入走同一條佇列依序送、不重試（`noteItemMutation`）；支援禱告更多／更少與語音週期指令。後端靠 workflow 自動發布 dg-network。

### 只有選定的人進 all.html，其他人用個人禱告頁（2026-12-06）

使用者不要全部的人都整合進 all.html：**預設沒有人**的事項進 all.html，選定的人才進；名單存 dg-network 文件屬性 `NOTE_ITEM_SELECTED`（JSON 陣列，改姓名時跟著改）。all.html 打 `getNoteItems&scope=selected`。選的方式：all.html 網絡卡片「🌿 事項進 all.html」（點兩下加入／移出，`setNoteItemSelected`，進操作歷程可復原）、或個人頁的「進 all.html」勾選。網絡卡片和事項卡片都有「🔗 個人禱告頁」連結。

個人禱告頁 `person.html`（GitHub Pages，`https://davycmg.github.io/prayer-card/person.html`）：
- 不帶參數＝名單：有備註的每個人、事項數、今天到期幾項，勾選「進 all.html」（`getNoteItemPeople`）。
- `?name=王銓興`＝這個人自己的系統：「🙏 今天」到期事項翻頁（隨機順序）、完成、改文字、改週期、刪除（點兩下）、朗讀（瀏覽器內建語音，每項唸 3 遍、唸完一輪停，不自動完成）；「📋 全部事項」列出全部含下次日期、可改文字／刪除；下方「＋ 新增」在備註最後加一行（`addNoteItem`）。資料跟 all.html「🌿 事項」同一份（`getNoteItems&name=&all=1`）。寫入依序送、不重試；沒有操作歷程。

## all.html「📖 完整」按鈕（2026-12-06）

網絡卡片的「禱告更少／更多」那一排多一顆「📖 完整」＝語音指令「完整」（`voiceSpeakFull()`）：朗讀中按＝打斷、從這張第 1 遍重新唸並含備註；沒在朗讀時按＝直接從這張開始朗讀（含備註）。只對這一張有效，沒有備註就提示。純前端，merge 進 main 就生效。

### person.html 群組（2026-12-07）

幾個人合成一個群組一起禱告：名單頁上方「👥 群組」→「＋ 建立群組」，輸入群組名、在下面名單勾「選入群組」，「💾 儲存群組」；每個群組有「✏️ 編輯」（改名、增減成員）和 🗑（點兩下刪除，只刪群組、不動成員的事項）。打開 `person.html?group=群組名`＝群組頁：成員今天到期的事項合成同一疊卡片（隨機順序），卡片旁標示是誰的（點名字進他的個人頁），「全部事項」每條前面標姓名，「＋ 新增」先選要加給哪位成員。完成／改文字／改週期／刪除跟個人頁一樣，各自寫回那個人的備註與「代禱事項」分頁；群組頁沒有「進 all.html」勾選（到個人頁或名單頁設）。群組存 dg-network 文件屬性 `NOTE_ITEM_GROUPS`（`[{name, members}]`），action `getNoteItemGroups`／`saveNoteItemGroup`（`group`、`members` JSON、`oldName`）／`deleteNoteItemGroup`，`getNoteItems&group=` 回成員的事項；改姓名時群組成員跟著改。

### 自禱頁：person.html 給本人的專屬連結（2026-12-07）

**名稱：「自禱頁」**（2026-12-08 使用者指定命名）＝`person.html?k=代碼`，給被代禱的本人（例如李淼星）自己禱告用的頁面，只看得到他自己的事項。使用者之後說「自禱頁」就是指這個。

把個人頁給本人（例如李淼星）自己禱告時，不能讓他看到名單或別人的事項：
- 管理者在 `?name=` 個人頁按「🔗 給本人的連結」→ 產生 `person.html?k=代碼`（`getNoteItemShareToken`，每人一組 20 字隨機代碼，存 dg-network 文件屬性 `NOTE_ITEM_SHARE_TOKENS` `{姓名: 代碼}`；改姓名時跟著改），可「📋 複製連結」、「🔄 重設」（點兩下，換新代碼、舊連結立刻失效）。
- `?k=` 頁只有這個人的事項：沒有「← 名單」、沒有「進 all.html」、沒有分享鈕；完成／改文字／改週期／刪除／新增照常。後端 `handleNoteItemApi_` 看到 `k` 就把姓名換成代碼對應的人，且只允許 `getNoteItems`／`addNoteItem`／`completeNoteItem`／`setNoteItemCycle`／`renameNoteItem`／`deleteNoteItem`（名單、群組、進 all.html 等一律拒絕）。
- 名單頁、`?name=`、`?group=` 只在開過 all.html 的裝置能用（all.html 載入時設 localStorage `personHtml_admin=1`）；其他裝置打開只看到「需要專屬連結」。
- **朗讀**（2026-12-08）：person.html 改用 Gacrux（同 all.html，POST dg-network `{action:'tts',voice:'Gacrux'}`，同一段文字只抓一次、預抓下一項，失敗該段改用內建語音、連續 3 次失敗整頁改內建）。每項唸三遍「遍數→事項。週期」，個人頁／自禱頁不唸姓名，群組頁才唸。
- **自禱頁預設週期每天**（2026-12-08，`SELF_PRAY_DEFAULT_CYCLE_`）：`?k=` 模式下，沒有自己週期的事項一律當「每天」（不沿用這個人在網絡的週期），還沒有紀錄的事項今天就出現（不跟著主表 G 欄）；完成時也照每天算下次。`?name=`／群組頁／all.html 照舊沿用這個人的週期。改過週期的事項（「代禱事項」C 欄有值）各頁都用自己的週期。
- **Google 網址（2026-12-09）**：`<dg-network 部署網址>?view=self&k=代碼`（`serveSelfPrayPage_()`，`代禱事項.js`）用 UrlFetchApp 抓 GitHub Pages 的 person.html（CacheService 快取 10 分鐘＋6 小時備份），把 `?k=` 注入成 `window.__PERSON_QS` 再回傳，所以只維護 person.html 一份；改了 person.html，Google 網址最多 10 分鐘後跟上。「🔗 給本人的連結」現在產生 Google 網址，舊的 `github.io/…/person.html?k=` 照樣能用。頁面上方會有 Apps Script 的灰字提示，拿不掉。
- **👥 為人禱告（2026-12-16，`dg-network/自禱名單.js`）**：午餐會來賓名單（`davycmg/lunch-list` 的 `index-grouped.html`，資料來自它的 Apps Script `AKfycbyHbArS…/exec`，GET 回 `{guests:[{id,name,parentId}]}`）裡，最上層、底下有成員的人是「小天使」，對應網絡姓名（`LUNCH_LEADER_NAMES_`：銓興→王銓興、豪雷→陳豪雷、天維→張天維、秀華→賴秀華、大衛→郭大衛；沒列的用「網絡姓名結尾＝`-` 前那段且唯一」自動對應）。這些人的自禱頁／`?name=` 個人頁多一個「👥 為人禱告」分頁：一張卡片一位成員（大字＝`-` 前的名字，小字＝後面的單位），完成／改週期／朗讀（唸名字＋週期），跟原本的事項（備註）完全分開、不寫進備註。名單每次從 lunch-list 讀（快取 10 分鐘＋6 小時備份），不複製；每位成員的週期／日期存 dg-network 試算表「自禱名單」分頁（A 禱告者、B 成員名字、C 週期（空白＝預設 `PRAY_PEOPLE_DEFAULT_CYCLE_`＝每週）、D 本次、E 下次），還沒紀錄的今天就出現。action：`getPrayPeople`／`completePrayPerson`／`setPrayPersonCycle`（`label`＝lunch-list 上的完整名字），`?k=` 也允許。lunch-list 改了成員名字，那位的日期紀錄會對不上（當新的人，今天出現）。群組頁沒有這個分頁。
- **禱告更多／更少（2026-12-17）**：person.html 事項卡片與「👥 為人禱告」卡片都有「🔻 禱告更少／🔺 禱告更多」（`shiftAndComplete()`）：週期在 `CYCLES` 裡拉長／縮短一格再完成（先送改週期、再送完成，同一條寫入佇列依序送），已經是每天／每年就只完成。純前端。
- **🙏 多方禱告分頁一次抽三項（2026-12-17）**：person.html 原本的「🙏 今天」分頁改名「🙏 多方禱告」，到期事項洗牌後一次只拿 3 項（`BATCH_SIZE`／`batch`），這 3 項完成（或刪除）完才顯示「今天還有 N 項到期，要再抽 3 項嗎？」＋「🎲 再抽」鈕；朗讀也只唸這一輪。個人頁、群組頁、自禱頁都一樣；「👥 為人禱告」不套用，照舊整份翻頁。純前端。
- **👥 為人禱告可新增（2026-12-18）**：「👥 為人禱告」分頁每個人（不是群組頁）都有，下方「新增要禱告的人」＝`addPrayPerson`，存「自禱名單」F 欄＝`手動`（不寫回午餐會名單）；自己新增的人在「全部名單」有「移除」（點兩下，`removePrayPerson`，只能移除手動的）。不是午餐會小天使的人也能用。
- **📢 公禱（2026-12-18，`dg-network/公禱.js`）**：自禱頁／個人頁第四個分頁。「🙏 多方禱告」與「👥 為人禱告」的卡片下方勾「📢 公禱」（`setPublicPrayer`，`kind` 事項／人）→ 出現在**每個人**的「📢 公禱」分頁（自己的也算），卡片標「來自 某某」。試算表「公禱」分頁（A 代碼、B 提出者、C 類型、D 內容、E 加入時間）；每個人對每張公禱自己的週期／日期存「公禱紀錄」（A 禱告者、B 公禱代碼、C 週期（空白＝每天）、D、E），各自完成、各自算（`getPublicPrayers`／`completePublicPrayer`／`setPublicPrayerCycle`，`?k=` 也允許）。事項改文字／刪除、移除手動的人、改姓名時公禱跟著改；事項已不在備註、人已不在名單的公禱自動不顯示。群組頁沒有為人禱告／公禱分頁、也不顯示公禱勾選。分頁改成兩排（2×2）。**週期與完成統一（2026-12-23）**：公禱不再每人各算各的，一律用來源那一條的週期／日期（事項＝提出者「代禱事項」那列，沒紀錄＝每天、今天出現；為人禱告＝提出者「自禱名單」那列；PUSH＝禱告卡「表單回覆 1」那列的 C 週期／E 日期）。只有來源的人（PUSH 是郭大衛）能完成／改週期（`mine`），完成就是完成來源那一條（PUSH 打禱告卡 `completeByRow`／`updateCycleByRow`＋`expect`），大家的公禱分頁一起收起；其他人只看到「🔁 週期・由某某完成和改週期」、可朗讀。來源的人在公禱分頁卡片上有「📢 取消公禱」（2026-12-23，`bindUnpublic()`，2.5 秒內點兩下）：事項／為人禱告＝`setPublicPrayer` on=0；PUSH＝把文字裡的「公禱」（連同包住它的引號）拿掉寫回 PUSH（`updatePushPublicText`）。卡片標「📢 公禱・來自 某某的禱告小幫手／PUSH（郭大衛）」。「公禱紀錄」分頁現在只給指定代禱用（舊的公禱個人紀錄不再使用）。**每週五 18:00 清空（2026-12-29，`clearPublicPrayersIfDue_()`）**：「公禱」分頁裡不是指定代禱的列搬到「公禱封存」分頁（代碼、提出者、類型、內容、加入時間、清空時間）後刪掉；PUSH 的公禱**不改 PUSH 文字**（2026-12-29 使用者指定），只把當時在的 PUSH 公禱代碼（`push｜文字`）記進指令碼屬性 `PUBLIC_PUSH_CLEARED`，之後不再出現在公禱分頁；之後新加「公禱」的（或文字改過的）照常出現，每次清空整份換掉。每次讀公禱都檢查上一個週五 18:00（台灣）之後清過沒（指令碼屬性 `PUBLIC_PRAYER_LAST_CLEAR`），沒清就馬上清；另有每週五 18～19 點觸發器 `weeklyClearPublicPrayers`（第一次自動建立，`PUBLIC_PRAYER_CLEAR_TRIGGER_V1`；被刪掉在編輯器執行 `setupPublicPrayerClearTrigger()`）。第一次部署只記時間不清。卡片 meta 顯示「MM/dd HH:mm 加入」（「公禱」分頁 E 欄；PUSH 的沒有加入時間）。
- **➡️ 指定代禱（2026-12-18，2026-12-19 改成整個人指定，`dg-network/公禱.js`）**：管理者在 `?name=蔡政宏` 個人頁（不是 `?k=`、不是群組頁），標題下「➡️ 把蔡政宏指定給：」＋「＋ 指定」（輸入網絡姓名）／✕ 取消（`assignPrayerPerson`，`on` 1／0，管理者限定，`?k=` 不允許）。存在「公禱」分頁同一張表：C 類型＝`全人`、D＝本人姓名、F「指定給」＝被指定的人（F 有值的列不是公禱、不會出現在公禱分頁）。被指定的人（例如陳豪雷）的禱告小幫手「👥 為人禱告」多一張「➡️ 指定代禱」卡片：大字＝蔡政宏、下面列出蔡政宏目前全部事項（備註每行，跟著備註變），朗讀「為蔡政宏禱告。事項…。週期」；自己完成／改週期（預設每天，記在「公禱紀錄」，`getAssignedPrayers`／`completePublicPrayer`／`setPublicPrayerCycle`）。改姓名跟著改。**2026-12-21 起拆成每行一張卡片**：被指定的人那邊，蔡政宏的備註每一行各一張「➡️ 指定代禱」卡片，各自完成、各自週期（卡片代碼＝公禱代碼＋`｜`＋事項文字，`ASSIGNED_LINE_SEP_`，「公禱紀錄」B 欄存這個組合代碼；之前整張卡片的紀錄不再使用，每行今天都會出現）。12/18 第一版是單一事項指定（`assignPrayerItem`，類型＝事項），後端還認得，但頁面已經拿掉按鈕。管理者頁用 `getPrayerAssignments`（`whole:true`＝整個人）讀這個人指定給了誰。資安說明 Google 文件：https://docs.google.com/document/d/1T9JLtrKtajUgTdfgl616BajDaRC2-jyRUvLdLVxmQlM/edit
- **PUSH 的公禱（2026-12-22，`dg-network/公禱.js` 底部）**：禱告卡 PUSH「表單回覆 1」事項文字含「公禱」兩個字的（`PUSH_PUBLIC_WORD_`），出現在每個人的「📢 公禱」分頁（卡片標「PUSH」、「來自 PUSH」）。不複製：dg-network 每次用 UrlFetchApp 打禱告卡 `getItemsByTag&tag=公禱&all=true`（`readPushPublicPrayers_()`，快取 5 分鐘），所以**清除機制＝PUSH 那列刪掉或文字拿掉「公禱」**就自動消失。卡片代碼＝`push｜事項文字`；週期／完成跟 PUSH 那一列同一份（2026-12-23 起，見上）。只有 `PUSH_PUBLIC_OWNER_`（郭大衛）自己的自禱頁／個人頁卡片可直接改文字（`updatePushPublicText`，離開文字框才送，經禱告卡 `updateTextByRow`＋`expect` 寫回 PUSH；拿掉「公禱」＝卡片收起），其他人只能看。
- **分享自禱頁 `share-self.html`（2026-12-17）**：`https://davycmg.github.io/prayer-card/share-self.html`，列出幾個人（預設王銓興、陳豪雷、賴亮宇、張天維、郭大衛、賴秀華；可在「✏️ 名單與訊息內容」改，存 localStorage `shareSelfHtml_names`／`shareSelfHtml_template`）的 Google 網址自禱頁（`getNoteItemShareToken`，不重設），每人「💬 LINE」（`https://line.me/R/share?text=`）、「📋 複製」、手機「📤 其他」（`navigator.share`），另有「全部連結一起複製」。連結記在 localStorage `shareSelfHtml_links`，打開馬上顯示、背景再確認（重設過就更新）。只在 `personHtml_admin=1` 的裝置能用。純前端。
- **名稱「🌿某某的禱告小幫手」（2026-12-18）**：自禱頁／個人頁的大標題、分頁標題（含 Google 網址 `setTitle`）都改成「🌿姓名的禱告小幫手」；share-self.html 分享訊息預設只有「🌿姓名的禱告小幫手」＋網址（拿掉「這是你專屬的自禱頁…」那句，存著舊預設內容的裝置自動換新）。
- **Prayerbook 版面（2026-12-19）**：person.html（自禱頁／個人頁／群組頁／名單）改成仿 Facebook 的版面、主色紫色（`--brand #7b3fe4`）：頂端紫色色條＋白色粗體字標「Prayerbook」（sticky）、灰底白卡片、分頁底線式；個人頁標題改成頭像（姓名第一個字）＋姓名的資料卡。分頁標題 `Prayerbook・姓名`（Google 網址 `setTitle` 同步）。share-self.html 分享訊息仍是「🌿姓名的禱告小幫手」。**動態牆（同日改）**：使用者給 Facebook 截圖說要「連續感」，所以拿掉上滑／下滑翻頁（`setSwipeNav` 整段刪掉），多方禱告／為人禱告／公禱三個分頁改成卡片一張接一張往下排、直接捲（`postCard()`）：每張像 FB 貼文（頭像＋姓名＋小字、內容、週期膠囊＋公禱勾選、「🔻 更少／✅ 完成／🔺 更多」一排、「🔊 從這裡朗讀／🗑 刪除」一排）。完成／刪除的卡片淡出收起（`dropCard()`，不整頁重畫，捲動位置不跳），清單空了才重畫。上方「🔊 從頭朗讀」；朗讀一路往下唸，唸到的卡片紫框＋捲到畫面中間（`markReading()`）。多方禱告仍一次 3 項、唸完再抽。純前端（Google 網址最多 10 分鐘跟上）。**左滑／右滑切換分頁**（2026-12-20，`setupTabSwipe()`／`switchTabBy()`）：左滑＝下一個 tab、右滑＝上一個（順序同分頁按鈕：多方禱告→全部事項→為人禱告→公禱，到頭不循環）；水平距離 ≥60px、比垂直大 1.8 倍、0.8 秒內才算，從螢幕左右 20px 邊緣起手的不算（留給系統返回手勢），在下拉選單／輸入框、編輯中的文字框起手也不算。**改週期＝改週期並完成**（2026-12-21，`setCycleAndComplete()`）：多方禱告／為人禱告／公禱動態牆卡片的週期選單一改，就先送改週期、再送完成，卡片收起（同 all.html 多方禱告）；「全部事項」清單的週期選單只改週期。
- **📖 經文（2026-12-30）**：自禱頁／個人頁／群組頁多一個「📖 經文」分頁，抓跟 all.html 同一份今天的讀經進度（`https://davycmg.github.io/prayer-card/bible/days/MM-DD.json`，Google 網址打開也抓這裡），一節一張卡片：「✅ 讀完」、「🔊 從這裡朗讀」（每節唸一遍，每章第 1 節前唸「書卷第N章」）、下方「✅ 全部讀完」（點兩下）。頁面最下面開關「📖 顯示經文」（localStorage `personHtml_bibleOn`，預設開）。讀完哪幾節只記這台裝置今天（`personHtml_bibleDone`），隔天重新開始，跟 all.html 的進度不相通、沒有補前幾天沒讀的。純前端。
- 限制：這是擋一般使用者，不是真的登入保護——dg-network 的 API 本來就是公開網址（all.html 的 `getAllItems` 等也一樣），懂技術的人直接打 API 仍可讀到資料。

## all.html「🧺 批次禱告」：多方／習慣一次三項（2026-12-19）

篩選有選「🙏 多方」或「🔁 習慣」時（可以同時選其他來源，含經文；2026-12-19 同日放寬），卡片上方出現批次面板（開關「🧺 批次禱告」在隨機排序上方，預設開，關掉記 localStorage `allHtml_batchMode`=`0`）。`applyFilter()` 改用 `buildBatchOrder()` 排序：同「來源＋週期」的先洗牌、三項一組；湊不滿的自成一組（2026-12-21 起不再合成「混合週期」組）；組的順序隨機，但相鄰兩組不同週期（某週期多到不得不連續時才連續）。習慣：不重複的行程（`recurringEventId` 空的，過去的再更前面）一律排最前面。📖 經文照章節順序三節一組，跟其他組一組一組交錯（批次模式時不走原本的一項一項交錯）；LINE 沿用 `shuffleItems()` 的重要性順序再分組。每項帶 `_batchGid`。
- **不重複的習慣在面板上是「🗑 刪除」**（點兩下，打 `deleteCalendarEvent` 刪日曆行程，2026-12-19 使用者指定）；整組裡有它時按鈕叫「整組刪除」或「整組完成／刪除」。重複的習慣不能這樣刪（會刪掉整個系列），維持「完成＝今天先不看」。
- 面板列出目前這組三項（點文字＝主卡片跳到那項）：每項可獨立改週期、獨立「✅ 完成」；下方「整組改週期」「✅ 整組完成（點兩下）」、「◀ 上一組／下一組 ▶」（一次跳三項）。完成過的項目留在原位顯示「✅ 已完成」（不會被下一項補上來，所以只擋這組出現 2 秒內，不套 30 秒 4 項的限制）。
- 多方：改週期＝改週期並完成（同主卡片規則）。其他有週期的來源（習慣、網絡、事項）：改週期只改週期、不完成；整組混了不同來源或沒有週期時不顯示「整組改週期」。
- **習慣現在有「完成」**＝今天先不看（只記這台裝置 localStorage `allHtml_habitDone`，隔天又出現；日曆行程本身不動，沒有操作歷程／復原）。主卡片的「✅ 完成」與連禱（非純朗讀模式）也會這樣標記習慣。
- **刪除／完成一項不打亂這組**（2026-12-19）：`removeItemsKeepCurrent()` 目前這項被移除時留在同組剩下的項目，整組都沒了才換下一組（主卡片的完成／刪除在批次模式也走這裡）；失敗加回來時 `restoreRemovedItem()`／`batchRollback()` 插回原位置（`batchRemovedAt`），不重新洗牌分組。
- **連續朗讀＝123123**（2026-12-19，`runBatchGroupPass()`）：一組三項 1→2→3 唸一輪，重複「每項朗讀次數」輪（經文組用經文朗讀次數），每一輪只在第一項前唸一次第幾輪；整組週期都一樣時，週期也只在每一輪第一項的尾巴唸（後兩項不唸週期）；唸完整組（非純朗讀）才一起完成，接下一組。不重複的習慣朗讀時不刪除，只當今天先不看。中途按了別的按鈕就從畫面上那項、第 1 輪重來。純前端，merge 進 main 就生效。
- **「🔊 開始朗讀」移到篩選列正下方**（2026-12-20，批次面板上面）；「🎲 隨機一項」留在原處。批次面板顯示時，面板下方也有一顆（`#speakBtn2`，按下＝按上面那顆、文字同步）。
- **每組幾項可選 3～7**（2026-12-20）：批次開關下面「🧺 每組幾項」，存 localStorage `allHtml_batchSize`（預設 3）；分組、面板、123123 朗讀都照這個數字。開關「🔀 強制混合週期」（2026-12-28，localStorage `allHtml_batchForceMix`，預設開）：開＝每組從不同週期各拿一項（依剩最多的週期優先，週期種類不夠才重複，組標「混合」）；關＝#375 之前的做法，同來源＋同週期一組，湊不滿就少幾項自成一組（例如 7 個一組但同週期只剩 5 個就顯示 5 個）。#375 那版「湊不滿時混合湊滿」的開關已取代。
- **整組完整朗讀**（2026-12-21）：批次模式下按「📖 完整」（或語音「完整」）＝這組所有有備註的網絡都唸備註（`speakFullSet`），朗讀中會從這組第 1 項重唸。面板上每位有備註的網絡多一顆「📖 唸備註／不唸備註」，可個別關掉或單獨打開；換到別組自動清掉。組裡只有一位有備註時照舊只對那一張。純前端。已經是完整朗讀時再按「完整」（或語音辨識從喇叭聽到「完整」）不做事，以免從組頭重唸、聽起來像跳到別人的備註（2026-12-21 使用者回報楊寧亞的長備註唸到一半變成郭義光的）。

## 朗讀中斷不再跳到別人（2026-12-22）

使用者回報網絡備註「完整」朗讀到第三行就跳到另一個人（偶發）。音檔播到一半被系統中斷（語音辨識重開搶音訊、藍牙切換等）時，`playClip` 放棄後整張被當成結束，純朗讀模式就直接換下一張（非純朗讀會停下來，但「暫停 8 次／15 秒播不起來」那兩條路會當成播完）。這是從程式推定並用模擬中斷重現的，沒有手機上的記錄。all.html 與 `AllCard.html`：`playClipFully()` 從斷掉的秒數（退 1 秒）接著播，重試 3 次，仍失敗那一段改用內建聲音；都失敗設 `speakBroken`，連禱停在這張（純朗讀模式也停），不會換到別人。

## all.html 按鍵點擊統計＋每週報表（2026-12-23，`dg-network/按鍵統計.js`）

all.html 每個按鈕、下拉選單、開關被手指按一次就記一次（語音指令等程式觸發的不算；要按兩下確認的兩下各算一次；只記按鍵名稱與次數，不記卡片內容）。程式是 all.html 最前面獨立的 `<script>`：document capture 監聽，先累積在 localStorage `allHtml_btnStats`，點擊後 60 秒／切到背景／開頁 8 秒後送出，沒成功的那批（`allHtml_btnStatsBatch`）用同一個 id 重送，後端去重。所有裝置合計。
- **放在 dg-network**：那個專案本來就有寄信與觸發器授權（每日禱告報表），主專案沒有寄信 scope、加了要重新授權。前端 POST `{action:'recordButtonClicks',id,days,catalog}` 到 dg-network `doPost`；存試算表分頁「按鍵統計」（日期、按鍵、次數，保留 366 天）與「按鍵清單」（代碼、名稱，報表靠它列出 0 次的按鍵），第一次自動建立。
- **週報**：`sendWeeklyButtonReport` 每週一 07:00～08:00 寄上週（週一～週日）到 `BUTTON_REPORT_EMAIL_`：次數、每天平均、佔比、跟前一週比、沒按過的按鍵。觸發器在第一次收到統計時自動建立（指令碼屬性 `BUTTON_REPORT_TRIGGER_READY`）並寄一封「已開始統計」確認信；觸發器不見了就在編輯器執行 `setupButtonReportTrigger()`，要馬上寄一份就執行 `sendWeeklyButtonReport()`。
- **新增按鈕時**：有 `id` 的自動納入；JS 產生、沒有 `id` 的要設 `dataset.stat`（英文代碼）並加進那段 script 的 `DYNAMIC`，否則記成 `other`。

## query.html 卡片上的標籤點一下就移除（2027-01-01，`移除引號標籤.gs`）

卡片瀏覽與編輯面板的文字框下方列出這一項目前的標籤，點一下（✕）就移除，8 秒內可按「↩ 復原」（星期標籤沒有復原，因為重新套用會再複製到 Google Tasks）。取代原本的「🏷️ 移除標籤」按鈕（它只清 H 欄，對引號標籤沒作用）。一般標籤＝清空 H 欄。引號標籤（`"哥哥"`）＝後端 `removeQuotedTagByRow` 拿掉引號，並記進指令碼屬性 `QUOTED_TAG_EXCLUDED`（`{詞:[事項文字雜湊]}`），之後 `getItemsByTag` 不再把這一項算進這個標籤；**事項的字不刪**。改文字時記錄跟著走（`carryQuotedExclusions_`），文字裡重新用引號包這個詞就恢復。從標籤查詢來的卡片，不再符合所查標籤才離開這疊。後端靠 workflow 自動發布。

## all.html 習慣：今天的排最前面（2027-01-02）

不重複的習慣順序改成 `📍 今天` → `⏪ 過去` → 其他（`todayThenPastHabits()`，批次與非批次模式都用），取代 2026-12-03「過去的最前面」。隨機排序只影響同一類裡面的先後，不會打破這個順序；重複行程（`🔁`）排在後面照舊隨機。純前端，merge 進 main 就生效。
