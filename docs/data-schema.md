# 研究資料欄位（給前端）

所有檔案都是靜態 JSON，可直接 `fetch`。型別定義在 [`src/capture-research.ts`](../src/capture-research.ts)（不含 Node API，前端可直接 import）。既有的臺北回放 `data/replay.json` 與 `src/replay.ts` 不變。

| 檔案 | 用途 | 大小量級 |
| --- | --- | --- |
| `data/research/2022/population.json` | 2022 選舉母體：22 個首長選舉（21 個 11/26 投票＋嘉義市 12/18）＋ 215 個議員選區 | ~330 KB |
| `data/research/2022/sources.json` | 來源清冊：每支影片的平台 metadata、可用層級、限制 | ~20 KB |
| `data/research/2022/frames.json` | 每一張取樣畫面（含失敗）與 OCR 偵測、複核結果 | ~1–2 MB |
| `data/research/2022/coverage.json` | 分子分母、來源 × 選舉矩陣、時間對齊統計 | ~150 KB |
| `data/research/2022/reviews.json` | 只增不改的複核紀錄（含修正軌跡） | 小 |
| `data/research/2022/sampling-sensitivity.json` | 取樣密度敏感度（60 秒 vs 10 秒） | 小 |
| `data/research/2022/review-accuracy.json` | 複核過的畫面上，OCR 候補的確認／否定／漏抓與票數相符數 | 小 |
| `data/research/2022/poc-validation.json` | 自動流程對照既有人工轉錄（臺北 POC 39 格） | 小 |
| `data/research/2022/website-archives.json` | 媒體／官方網站在開票夜的 Wayback 擷取清單（網站類，與影片分開） | 小 |
| `data/research/2026/population.json` | 2026 候選人母體（中選會選舉專區，投票前） | ~200 KB |
| `data/research/2026/live-smoke.json` | 2026-11-27 原生直播冒煙測試摘要（非選舉畫面） | 小 |

靜態站公開 `research.json` 的選區、來源、回放定位與複核票數，另在 `dist/research/` 提供來源清冊、研究統計和直播試驗摘要。包含 OCR 原始候補票數的 `frames.json` 留在研究資料目錄，候補畫面在網站僅保留查畫面的入口。候選人 `name` 已把中選會 `@HEX@` 罕用字碼還原並 NFC 正規化，原寫法在 `rawName`；原住民候選人姓名含羅馬拼音（如「谷辣斯．尤達卡 Kolas Yotaka」），畫面通常只顯示中文部分。

## 狀態語意（UI 必須區分）

`frames[].races[].status`：

| 值 | 意思 | 能不能畫成票數 |
| --- | --- | --- |
| `panel-detected` | OCR 在畫面上找到這個選舉的標籤／候選人，旁邊有數字。**只是候補**。 | 不能。`votes` 是 `votesBasis: "ocr-proposal"`，只能當「待複核」提示。 |
| `mention-only` | 有名字或地名但沒有票數（跑馬燈、標題、當選名單）。 | 不能。 |
| `confirmed-panel` | 複核者確認畫面上的票數欄就是這個選舉。 | `votesBasis: "reviewed"` 的 `votes` 可以畫；沒有 `votes` 表示只確認有票數欄、沒有逐一轉錄。 |
| `rejected` | 複核後否定（別的選區、百分比、廣告、讀錯）。 | 不能。 |

複核者 `reviewer` 欄位格式為 `human:<名字>` 或 `model:<模型 id>`。**模型目視複核不是人工複核**，UI 應標示（例如「模型複核」）。

`frames[].timeBasis`：

- `screen-clock`：用畫面時鐘（`screenClock`，可能只到分鐘）定位；`screenClockBasis` 為 `ocr` 或 `reviewed`。
- `metadata-estimate`：畫面沒有可讀時鐘，用平台直播開始時間＋影片位置推算（`estimatedTime`）。**只是定位提示，不是證據**；UI 應用不同樣式。
- `none`：無法定位（例如中視重新上傳的影片沒有開始時間，且這格讀不到時鐘）。

`frames[].flags` 常見值：`capture-failed`（擷取失敗，保留為缺漏）、`ocr-missing`、`no-text`、`clock-mismatch`（讀到時鐘但與推算差超過 15 分鐘，可能是重播畫面或 OCR 誤讀）、`reviewed-no-panel`。

`frames[].declaredSources`：畫面上印的計票來源原文（如「票數來源 自行計票 各競選總部」「華視計票」「來源:中選會」）。同一來源在不同時段可能改變口徑。

## 主要欄位

```ts
// frames.json
{ schema: 'tally-frames/1', generatedAt, ocrEngine, frames: Frame[] }
Frame = {
  id: 'ttv/rXkRzKwTW5A/3879',        // source/videoId/offsetSeconds
  source, videoId, offsetSeconds,     // 回看連結：https://www.youtube.com/watch?v=<videoId>&t=<offsetSeconds>s
  capturedAt,                         // 我方擷取時間（UTC）；回放擷取時這不是開票當晚時間
  screenClock?, screenClockBasis?, estimatedTime?, timeBasis, slot?,  // slot = 5 分鐘格 'HH:MM:SS'，可超過 24:00
  races: { raceId, status, evidence: string[], votes?, votesBasis?, panelLabel?, reviewer? }[],
  flags: string[], declaredSources?: string[], reviewIds?: string[]
}

// coverage.json
{
  window: { start: '16:00:00', end: '24:00:00', stepSeconds: 300, timezone: 'Asia/Taipei' },
  denominators: { mayorRaces: 22, mayorRacesOnElectionDay: 21, councilDistricts: 215, sources: 10, slotsPerSource: 97 },
  bySource: [{ source, framesCaptured, framesWithClock, slotsWithFrames, mayorRacesDetected, mayorRacesConfirmed, councilDistrictsDetected, councilDistrictsConfirmed }],
  byRace:   [{ raceId, kind, sourcesDetected[], sourcesConfirmed[], slotsDetected, slotsConfirmed }],
  matrix:   [{ raceId, source, slotsDetected, slotsConfirmed, slots[] }],   // 熱圖用
  timing:   [{ source, samples, medianScreenMinusMetadataSeconds, min, max }],
  rawOcr:   { mayorDistricts, councilDistricts }, // 複核前的原始 OCR 候補
  totals:   { mayorRacesDetectedAny, mayorRacesConfirmedAny, councilDistrictsDetectedAny, councilDistrictsConfirmedAny }
  // DetectedAny 合計尚待複核的候補與已目視確認的票數欄。
}
```

`raceId` 對應 `population.json` 的 `races[].id`：首長為 `2022-C1-63_000`（直轄市長）、`2022-C2-10_002`（縣市長）、嘉義市為 `2022-C2-10_020-2022-12-18`；議員選區為 `2022-T1-T1-63_000-01`（科目-選舉類別-縣市-選區）。議員選區的 `district` 是選舉區（第01選舉區），`townships` 是它包含的鄉鎮市區；**不要把區當成選區顯示**。

## 建議的 UI 用法

1. 總覽：`coverage.totals` 對 `denominators`，首長與議員分開；「偵測到」與「已確認」分開兩個數字。
2. 熱圖：`matrix`（列為選舉、欄為來源，值為有偵測的 5 分鐘格數），沒有資料的格子是「沒觀察到」，不是零票。
3. 單一選舉：從 `frames` 過濾 `races[].raceId`，只把 `confirmed-panel` 且 `votesBasis === 'reviewed'` 畫成曲線；`panel-detected` 顯示成待複核點，點擊開啟影片時間戳。
4. 每個來源顯示 `sources.json` 的 `limitations` 與畫面上的 `declaredSources`；不同來源不共用時間原點。
5. 舊的臺北回放 UI（`data/replay.json`）照舊運作，可作為「人工轉錄」區塊並列。
