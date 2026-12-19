# 開票畫面觀測站｜tally.observe.tw

**電視台開票畫面上的數字，和中選會的數字，在開票夜的每一分鐘差多少？**

這個網站在 2026 九合一開票夜，同時錄下 12 家電視台與通訊社的開票直播，用 AI 每 5 秒讀一次畫面上的票數，
再和中選會網站每分鐘的公開票數並排。開票結束後，整晚的資料清洗成一條可以拖曳、播放的時間軸，
看得出電視台比中選會早多久、在哪裡停住、又在哪裡被中選會追上。

網站：<https://tally.observe.tw>　時間軸：<https://tally.observe.tw/archive>

![首頁看板：六都市長，中選會票數與各台畫面數字的四分位圖](docs/screenshots/board.png)

> 這不是官方結果，也不是灌票或舞弊偵測工具。畫面辨識數字未經人工逐筆複核；正式結果以中選會公告為準。

## 這個網站特別在哪裡

大部分開票網站只顯示「現在」的一個數字。這個網站把開票夜**所有來源、每一分鐘**的數字都留下來：

| 開票夜（2026-11-28）實際收集到的資料 | 數量 |
| --- | --- |
| 同時擷取的直播（台視、中視、華視、公視、三立、TVBS、東森、中天、民視、客家、原視、中央社） | 12 路，每 5 秒一張（另設定中選會直播 4 路，當晚官方未開放串流） |
| 存下的畫面 | 46,257 張，約 14 GB |
| 送 AI（GPT-6 Luna）辨識的請求 | 43,458 次，平均 3.3 秒，錯誤 31 次 |
| 辨識出的票數欄（候選人＋票數） | 181,069 個 |
| 新聞台公開 API（中天、中央社試算表、聯合報提供的東森／華視） | 每分鐘一次，19,636 筆 |
| 中選會網站：22 縣市長、221 議員選區、全國性公投 | 每分鐘快照 |
| 中選會網站：鄉鎮市長、代表、村里長共 8,538 區 | 持續輪流抓取 |
| 每分鐘快照累積的歷史紀錄（JSONL） | 約 100 MB |

所有原始紀錄都保留在伺服器與備份中；公開網站上的時間軸是清洗後的版本（每台每分鐘一筆），清洗規則與剔除數量都列在頁面上。

### 1. 開票時間軸：電視台 vs 中選會，逐分鐘重播

![開票時間軸 18:30：地圖依各台中位數上色，臺北市走勢圖標出中天那一條線](docs/screenshots/archive-timeline.png)

- 拖曳或播放上方時間軸，縣市長、議員、公投三個區塊同步顯示那一分鐘的狀態。
- 地圖可以切換「依中選會」或「依各台中位數」上色。播放時可以看到電視台的地圖遠比中選會早有顏色。
- 走勢圖：實線是中選會、虛線是各台中位數、細灰線是每一台。滑鼠靠近任一條灰線就會標出是哪一台，也可以從下方選台固定標亮。
- 例：18:30 的臺北市，中選會開出 20.3%，蔣萬安 141,277 票；同一分鐘各台畫面的中位數是 391,253 票。

#### 開票時間差研究

在時間軸選縣市後進入[開票時間差](https://tally.observe.tw/timing)，可選候選人、來源和票數門檻。點選首次觀測時刻回看該縣市的時間軸，或複製查詢連結、下載 CSV。圖上同時標出缺漏時段。

例如臺北市蔣萬安 30 萬票，畫面與媒體 API 的逐分鐘中位數在 17:00 首次達標，中選會網站快照在 18:53 首次達標，相差 113 分鐘。取樣間隔、缺漏與辨識誤差都會影響這個數字，無法由此推定實際達標時刻、準確性或舞弊。詳見[算法、資料版本與離線重算](docs/timing-method.md)。

### 2. 開票當下的看板：不是一個數字，是一個分布

首頁每位候選人的票數，是**各台畫面數字的中位數**；旁邊的小盒鬚圖畫出各台的最低、四分位與最高，紅色直線是中選會的數字。
滑鼠移上去可以看到每一台的數字。若各台中位數低於中選會已公布的票數，就改用中選會的數字。

### 3. 全台 7,700 個村里，一個一個上色

![選舉地圖的鄉鎮村里模式：全台村里依村里長領先者上色](docs/screenshots/village-map.png)

「鄉鎮村里」模式把全台村里依村里長的領先者上色（藍 國民黨、綠 民進黨、赭 無黨籍，顏色越深差距越大），
點進任何村里會同時列出村里長、鄉鎮市長與代表的中選會開票。

### 4. 採集管線本身也是公開的

![網站狀態頁：17 路來源的擷取數、辨識數與錯誤](docs/screenshots/status-pipeline.png)

`/status` 顯示每一路直播擷取了幾張、辨識了幾張、錯在哪裡，以及 AI 辨識的請求數、延遲與估算成本。
2022 年的開票回放研究（人工逐格複核）也放在這裡。

## 架構

```mermaid
flowchart LR
  subgraph local["本機（開票夜）"]
    YT["YouTube 開票直播 ×12"] -->|"HLS，每 5 秒一張"| CAP["scripts/research/live.ts"]
    CAP --> FR[("畫面 JPEG<br/>events.jsonl")]
    FR --> MON["scripts/research/live-monitor.ts<br/>GPT-6 Luna 讀票數"]
    MON --> RD[("readings-luna.jsonl<br/>latest.json")]
  end
  subgraph server["sky-server"]
    RD -->|"rsync：每秒發布、每 2 分鐘備份"| ST[("state/")]
    CEC["中選會網站"] -->|"每分鐘"| PC["scripts/cec-official.ts<br/>--council / --pages"]
    API["中天 API・中央社試算表・聯合 API"] -->|"每分鐘"| PM["scripts/media-official.ts"]
    PC --> ST
    PM --> ST
    ST --> CL["scripts/clean-archive-2026.ts<br/>每 5 分鐘"]
    CL --> AR[("archive-2026/<br/>逐分鐘時間軸")]
    ST --> SV["scripts/serve.ts"]
    AR --> SV
  end
  SV -->|"開票期間：Cloudflare Tunnel"| WEB["tally.observe.tw"]
  SV -.->|"開票結束後快照（static 分支）"| PAGES["Cloudflare Pages"]
  PAGES -->|"現在"| WEB
```

| 元件 | 檔案 | 說明 |
| --- | --- | --- |
| 直播擷取 | `scripts/research/live.ts`、`config/live-2026.json` | 用 yt-dlp／ffmpeg 解析各台直播，每 5 秒存一張；斷線自動重連、依標題比對開票特別節目 |
| AI 辨識 | `scripts/research/live-monitor.ts`、`scripts/research/luna-vision.ts` | 把每張畫面送 GPT-6 Luna，讀出選區、候選人與票數；限速、併發與成本統計 |
| 中選會 | `scripts/cec-official.ts`、`src/cec-official.ts` | 解析中選會開票頁（縣市長、議員、鄉鎮市長、代表、村里長、公投） |
| 選區對照 | `scripts/build-cec-local-pages-2026.ts` | 從中選會網站的選區樹算出 8,538 個基層選區的開票頁網址 |
| 新聞台 API | `scripts/media-official.ts`、`src/media-official.ts` | 中天、中央社、聯合報公開的開票數字 |
| 清洗與時間軸 | `scripts/clean-archive-2026.ts` | 每台每分鐘一筆；剔除錯讀、其他選區、倒退的累計票數；算出各台中位數 |
| 網站 | `public/`、`src/`、`scripts/serve.ts` | 看板（`live-board.ts`）、地圖（`map.ts`）、議員（`council-board.ts`）、時間軸（`archive.html`）、狀態頁 |

### 資料清洗規則

1. 未知選區或候選人姓名（辨識錯字）剔除
2. 開票後全為 0 的畫面剔除
3. 超過中選會最終票數 110%＋1,000 的數字剔除
4. 同 5 分鐘內低於各台典型總票數 25% 的畫面剔除（其他選區或局部圖卡）
5. 累計票數不應下降：每一台只保留總票數持續上升的最長序列，單一錯讀不會連帶刪掉之後的資料
6. 每台每分鐘只留最後一筆；新聞台 API 和該台畫面分成兩條線，因為兩者延遲不同

開票夜實際剔除的數量見 <https://tally.observe.tw/archive> 最下方。

## 自己跑起來

需要 Node.js 22.18 以上。

```sh
npm ci
npm test               # 型別檢查＋單元測試
npm start              # 建置後在 http://127.0.0.1:4173 開網站
```

### 用選後封存重現靜態站

需要完整 Git 歷史和解開 tar 的工具。下列步驟使用已核對的 `static` 快照，保留歷史 JSON、地圖、轉址及快取設定，只更新時間軸與時間差專題。腳本會拒絕既有輸出目錄，不會連線採集機或部署。

```sh
git fetch origin static
npm run build
mkdir -p scratch
scripts/deploy/stage-timing.sh scratch/site
node scripts/verify-timing.ts scratch/site/archive-2026/mayors.json
# 既有開發伺服器讀取 dist。在建置後補入僅存在於快照的資料，再直接啟動。
cp -Rn scratch/site/. dist/
PORT=4173 node scripts/serve.ts
```

開啟 <http://127.0.0.1:4173/archive> 或 <http://127.0.0.1:4173/timing>。重新建置會清空 `dist/`，需重新複製資料。正式 Pages 的轉址和快取規則要在預覽部署驗證。

### 抓資料

```sh
# 中選會：縣市長（預設）、議員、基層選舉；輸出快照並附加到歷史紀錄
node scripts/cec-official.ts state/cec-official.json state/cec-official-history.jsonl
node scripts/cec-official.ts state/cec-council.json state/cec-council-history.jsonl --council data/council-meta-2026.json
node scripts/cec-official.ts state/cec-local.json state/cec-local-history.jsonl --pages data/cec-local-pages-2026.json
node scripts/cec-referendum.ts state/cec-referendum.json state/cec-referendum-history.jsonl

# 新聞台 API（加 --cna 才抓中央社試算表）
node scripts/media-official.ts state/media-official.json state/media-official-history.jsonl --cna

# 直播擷取與 AI 辨識（需要 yt-dlp、ffmpeg 與 OpenAI 相容 API）
node scripts/research/live.ts config/live-2026.json --out scratch/live/2026-11-28
TALLY_CLIPROXY_BASE_URL=https://api.openai.com/v1 TALLY_CLIPROXY_KEY_FILE=~/.config/tally-observe/openai.key \
TALLY_VISION_MODEL=gpt-6-luna TALLY_LUNA_MAX_CONCURRENCY=32 \
  node scripts/research/live-monitor.ts config/live-2026.json --follow --until-end

# 清洗成時間軸
node scripts/clean-archive-2026.ts scratch/live/2026-11-28/readings-luna.jsonl state/ public/archive-2026/
```

金鑰只從檔案讀取（`TALLY_CLIPROXY_KEY_FILE`），不要放進 repo。擷取到的畫面與影片屬各電視台，只存在本機 `scratch/`（已列入 `.gitignore`）。

### 部署

- 開票期間：`scripts/serve.ts` 在 sky-server 上提供網站與即時 JSON，經 Cloudflare Tunnel 對外（見 [`docs/production.md`](docs/production.md)）。
- 選後由 Cloudflare Pages 的 `tally-observe` 專案提供靜態站。**請勿用舊腳本 `scripts/deploy/pages-static.sh` 發布選後更新。** 它會清空輸出目錄，從採集主機複製舊版網站並直接推至正式環境，可能覆蓋時間差專題和入口。
- 發布時間差專題時，依上方步驟用 `scripts/deploy/stage-timing.sh` 建立全新目錄。腳本固定使用已核對的選後快照，若線上或 `static` 已有其他更新，先逐檔比對並保留那些變更。先部署 Pages 預覽，核對專題、舊路徑、封存指紋和轉址，再將同一份產物發布到正式站。
- 切換前記下前版 deployment ID，準備獨立於操作端執行的健康檢查與失敗回退。回退前重新確認目前正式版仍是這次發布的版本。驗收成功後將同一份快照同步到 `static`，保留該分支專用的根目錄 README。

## 分支

| 分支 | 內容 |
| --- | --- |
| `main` | 完整版本：直播擷取、AI 辨識、中選會與新聞台抓取、清洗、網站與伺服器，可以重新抓各種資料 |
| `capture-2026` | 開票夜實際執行擷取與辨識的那一份程式（已合併進 `main`，保留作為紀錄） |
| `static` | 部署到 Cloudflare Pages 的純靜態快照，包含選後資料、地圖與時間差專題 |

## 其他文件

- [2026 開票夜採集流程](docs/capture-2026.md)、[正式環境](docs/production.md)、[前端](docs/frontend.md)
- [2022 開票直播研究](docs/research-2022.md)、[資料欄位](docs/data-schema.md)、[2022 加密取樣](docs/dense-observation.md)、[截圖與報票覆蓋](docs/frame-cadence.md)、[選舉地圖](docs/election-map.md)

## 授權

程式碼以 [MIT License](LICENSE) 釋出。字標使用 Noto Serif CJK TC（[SIL Open Font License](public/brand/FONT-LICENSE.txt)）；
候選人素描取自 [tag.observe.tw](https://tag.observe.tw)，原始照片授權見各頁標示。電視台畫面、影片與台標的著作權屬原電視台；
中選會資料來自 [vote.cec.gov.tw](https://vote.cec.gov.tw)。
