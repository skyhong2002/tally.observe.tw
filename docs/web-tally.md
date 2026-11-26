# 媒體開票網頁採集

從儲存庫根目錄使用 Node.js 22.18 以上版本執行。每次 `capture` 記錄一個網站來源的一個縣市長選區。來源 ID 的 `-web-` 與 `channel: "web"` 用於識別網頁，可與同品牌直播各自建檔。選區使用媒體原文，例如 `台北市`，須精確比對。

```sh
node scripts/web-tally.ts sources
node scripts/web-tally.ts capture --source newtalk-web-2026 --district 台北市
node scripts/web-tally.ts capture --source tvbs-web-2022 --district 台北市
node scripts/web-tally.ts replay --evidence scratch/web-tally/<採集目錄>/evidence.json
node scripts/web-tally.ts fixture --source newtalk-web-2026 --district 台北市 --file <離線樣本.json>
```

## Supervisor 介面

`sources` 輸出 JSON 陣列。其餘命令各輸出一行 JSON。來源狀態由 `status` 與 `reason` 表達，退出碼為 0。CLI 參數、證據寫入、回存檔案驗證失敗時，退出碼為 1，細節寫入 stderr。監控程式可依 `sourceId`、`requestedDistrict` 和 `capturedAt` 記錄結果。即時票數比較僅納入 `mode: "capture"` 搭配 `status: "observed"` 的資料。

| 狀態 | 意義 |
| --- | --- |
| `observed` | 採到可辨讀的縣市長候選人票數。 |
| `archive-result` | 網站現存的事後結果，供查核來源結構與票數。 |
| `not-started` | 網站仍顯示選前頁，或媒體資料明確顯示該選區尚無開票快照。 |
| `district-not-found` | 來源中找不到所指定的選區原文。 |
| `needs-review` | 版型、資料、編碼或內容類型未通過驗證。 |
| `unavailable` | HTTP、過大回應、逾時、網路錯誤或來源自報資料失效。 |
| `no-tally-url` | 已知有媒體公告，開票頁公開網址待確認。 |

`capturedAt` 是本機採集請求結束的 UTC 時間，`requestStartedAt` 是請求起始時間。JSON 票數輸出包含 `district`、`districtId`、`candidates[]`（`name`、`ballotNumber`、`votes`）及原始與 UTC 版的 `sourceUpdatedAtRaw`、`sourceUpdatedAt`。來源未提供時間時保留 `null`。TVBS 時間是整份資料的標示，`sourceTimeScope` 為 `feed`。Newtalk 的時間和 `sourceSnapshotId` 對應個別選區，`sourceTimeScope` 為 `district`。Newtalk 回傳有效輪詢建議時，輸出 `recommendedPollSeconds`，選前實測為 300 秒。HTTP 狀態與 `Retry-After` 另保存在 `response`。

每次執行至多做一次匿名 GET，時限 8 秒，單次解壓後回應上限 1 MiB。重新導向只記錄狀態。排程與重試由 supervisor 控制，同一來源的多個縣市請錯開採集，依來源建議與 `Retry-After` 控制頻率。來源 URL 由程式內清單固定。

採集在 Git 忽略的 `scratch/web-tally/` 產生獨立目錄，`evidencePath` 指向其中的 `evidence.json`。清單含原頁和實際請求 URL、時間、部分 HTTP 標頭和原始回應大小與 SHA-256。成功的 HTTP 回應另以 `response.raw` 存在同一目錄，單次目錄權限為 0700，檔案為 0600。採集透過 Node.js 執行，使用匿名請求，無需瀏覽器設定檔。回放會校驗原始回應，使用證據中的原始採集時間重新解析，輸出 `mode: "replay"`。離線樣本輸出 `mode: "fixture"`、`capturedAt: null`，作為測試資料。所有命令均在本機執行。

## 2026-11-27（台灣時間）查核

| 來源 | 實測與採集狀態 |
| --- | --- |
| `tvbs-web-2022` | 開票舊頁和該頁使用的 `2022.json` 皆為 HTTP 200。JSON 標記 `FINISHED`，可擷取台北市 12 位候選人票數。資料全表的更新欄為台灣時間 2022-11-26 23:13:11.165，`archive-result`。頁面顯示的時鐘會以瀏覽器當下時間重畫。 |
| `newtalk-web-2026` | 開票頁與該頁實際讀取的縣市長 JSON 皆為 HTTP 200，回應有 22 個縣市。選前台北市的票數與快照 ID 皆為 `null`，頁面顯示待更新，`not-started`。開票中的 JSON 解析已有合成樣本測試。 |
| `ltn-web-2026` | 首頁 HTTP 200，「開票實況」尚未啟用，`not-started`。 |
| `udn-web-2026` | 官方公告連結指向選舉首頁，HTTP 200，當時顯示投票倒數，`not-started`。 |
| `nextapple-web-2026` | 官方公告連結指向開票專區，HTTP 200，當時為開票預告，`not-started`。 |
| `cti-web-2026` | 公告 HTTP 200，新聞指引讀者從 APP 進入，公開開票頁網址待確認，`no-tally-url`。 |

TVBS 的舊頁只提供現存結果，保留原始時間欄位供查核。嘉義市另日投票，該欄仍是全表時間，無法用來定時嘉義市結果。中央社 2022 專題舊頁亦可存取，頁面標示最後更新為 2022-12-19 17:30，已查核頁面外殼與時間。 [TVBS 2022 開票頁](https://news.tvbs.com.tw/events/taiwan_election/vote) · [TVBS 頁面使用的 JSON](https://news.tvbs.com.tw/events/taiwan_election/json/2022.json) · [中央社 2022 開票專題](https://www.cna.com.tw/project/20221126-election-live/)

Newtalk 的 JSON 由開票頁載入的程式使用，選前的 `null` 欄位對應畫面的破折號。程式要求開票快照、候選人清單、合法票數和網站的顯示條件成立才輸出票數。選舉日第一筆真實開票中的資料仍待驗證。 [Newtalk 2026 開票頁](https://newtalk.tw/event/vote2026) · [Newtalk 頁面使用的 JSON](https://backendapi.newtalk.tw/api/v1/elections/2026-local/mayors/results/all)

自由、聯合與壹蘋的採集會留存開票頁或專區回應。投票截止後或頁面標記變動時，現有監測會回報 `needs-review`，供確認新頁面或資料端點。 [自由時報 2026 專區](https://election.ltn.com.tw/2026/) · [聯合新聞網開票公告](https://udn.com/news/story/125076/9884360) · [壹蘋開票專區](https://special.nextapple.com/taiwan-local-election-2026) · [中天新聞開票公告](https://ctinews.com/news/items/14a1wD1znk)
