# 2022 九合一縣市長與議員選區母體

母體有 22 縣市、237 個選區、1,771 名候選人。11 月 26 日投票的選區有 236 個（21 個縣市長和 215 個議員選區）。嘉義市第 11 屆市長原定選舉停止辦理，12 月 18 日重行選舉，母體收錄該次重行選舉及其 5 名候選人。嘉義市兩個市議員選區仍是 11 月 26 日投票。

## 官方來源與重跑

- 中選會依政府資料開放授權條款第 1 版提供 ZIP。2026 年 11 月 27 日取用，官方目錄列出的更新日期為 `20250124`。母體以 ZIP 的 SHA-256 識別版本，完整雜湊記在 `sources.archive.sha256`。[政府開放資料集 #13119](https://data.gov.tw/dataset/13119) · [官方目錄 CSV](https://data.cec.gov.tw/選舉資料庫/voteData.csv) · [中選會 ZIP](https://data.cec.gov.tw/選舉資料庫/votedata.zip)
- 公告提供縣市、選區法定範圍、類別及應選名額。PDF 雜湊記在 `sources.announcement.sha256`。[中選務字第 1113150255 號公告](https://web.cec.gov.tw/central/article/35637) · [公告 PDF](https://web.cec.gov.tw/api/file/72529fa8-25c6-4260-bcbc-7de268017766.pdf)
- 以中選會與嘉義市選委會公告核對嘉義市長重行選舉。[中選會嘉義市長重行選舉日期](https://web.cec.gov.tw/central/article/36930) · [嘉義市選委會兩個投票日公告](https://web.cec.gov.tw/cyec/article/36989) · [中選會當選人名單公告](https://web.cec.gov.tw/central/article/45946)
- 議員 910 席（直轄市 377 席、其餘縣市 533 席）與選舉實錄一致。[中選會選舉實錄](https://web.cec.gov.tw/central/article/39535)

需要 Node.js ≥ 22.18、`unzip` 和 Poppler 的 `pdftotext`。在 repo 根目錄執行以下指令。工具核對兩個輸入檔的 SHA-256，官方網頁換檔時會顯示新雜湊並停止產出。

```sh
cache=$(mktemp -d)
curl -fL 'https://data.cec.gov.tw/%E9%81%B8%E8%88%89%E8%B3%87%E6%96%99%E5%BA%AB/votedata.zip' -o "$cache/votedata.zip"
curl -fL 'https://web.cec.gov.tw/api/file/72529fa8-25c6-4260-bcbc-7de268017766.pdf' -o "$cache/announcement.pdf"
node scripts/official-build-2022.ts "$cache/votedata.zip" "$cache/announcement.pdf" "$cache/official-2022.json"
cmp data/official-2022.json "$cache/official-2022.json"
```

ZIP 路徑以 `votedata/votedata/` 為起點。一般選舉讀取 `voteData/2022-111年地方公職人員選舉/` 下的 `C1`（縣市長）、`T1`（區域議員）、`T2`（平地原住民議員）、`T3`（山地原住民議員）。在這份 ZIP 裡，`prv` 放六個直轄市，`city` 放其餘縣市。以 `elbase.csv` 的省市碼與縣市碼查縣市名，從 `elcand.csv` 取選區與候選人清冊，並以 `elprof.csv` 的選區層級鍵與候選人總數核對。釘選版本的 `elprof.csv` 第 14 欄是候選人總數。嘉義市長讀 `2022年_嘉義市長重行選舉/cand.csv`，縣市碼從同期嘉義市議員資料取得。數字欄位只輸出選區編號、應選名額、候選人號次及母體筆數。

## 選區清單

每列縣市另各有一個縣市長選區，範圍為全縣市。表內數字是議員選區的正式編號，每區的法定範圍在 [official-2022.json](../data/official-2022.json) 的 `scope`。例如金門第 1 選舉區含烏坵鄉，連江第 1 至第 4 選舉區依序為南竿、北竿、莒光、東引。

| 縣市 | 區域 | 平地原住民 | 山地原住民 |
| --- | --- | --- | --- |
| 臺北市 | 1–6 | 7 | 8 |
| 新北市 | 1–11 | 12 | 13 |
| 桃園市 | 1–12 | 13 | 14 |
| 臺中市 | 1–14 | 15 | 16–17 |
| 臺南市 | 1–11 | 12 | 13 |
| 高雄市 | 1–11 | 12 | 13–15 |
| 基隆市 | 1–7 | 8 | — |
| 新竹市 | 1–5 | 6 | — |
| 嘉義市 | 1–2 | — | — |
| 宜蘭縣 | 1–10 | 11 | 12–13 |
| 新竹縣 | 1–10 | 11 | 12–13 |
| 苗栗縣 | 1–6 | 7 | 8 |
| 彰化縣 | 1–8 | 9 | — |
| 南投縣 | 1–5 | 6 | 7–8 |
| 雲林縣 | 1–6 | — | — |
| 嘉義縣 | 1–6 | — | 7 |
| 屏東縣 | 1–7 | 8 | 9–16 |
| 花蓮縣 | 1–4 | 5–7 | 8–10 |
| 臺東縣 | 1–6 | 7–11 | 12–16 |
| 澎湖縣 | 1–6 | — | — |
| 金門縣 | 1–3 | — | — |
| 連江縣 | 1–4 | — | — |
| 選區數 | 160 | 22 | 33 |

母體是 UTF-8 JSON，`schemaVersion` 為 1。每筆 `districts` 內的 `id` 格式為「實際投票日/職位/五碼縣市碼/兩碼選區」。如臺北市長為 `2022-11-26/mayor/63000/00`，嘉義市長為 `2022-12-18/mayor/10020/00`。縣市長的 `number` 為 `null`、`category` 為 `geographic`。議員 `number` 是正整數，`category` 使用 `geographic`、`plains-indigenous`、`mountain-indigenous`。縣市碼是官方舊檔省市碼與縣市碼串接，保留前導零。候選人以選區內的正式號次為鍵，值是官方清冊的姓名。原檔有少數姓名含 Unicode 私用區字元，資料保留原文。已從來源畫面確認正式號次時，可用 `votesByNumber` 對照。

## 實測觀測的覆蓋

把標準化觀測陣列存成 JSON。用 `node scripts/official-coverage-2022.ts observations.json` 產生報告，或傳入母體與觀測陣列呼叫 `src/official-coverage.ts` 的 `calculateOfficialCoverage`。下例取自 repo 既有的臺北市長實測資料。

```json
[
  {
    "source": "ttv",
    "date": "2022-11-26",
    "status": "observed",
    "panelLabel": "台北市",
    "panel": {
      "kind": "candidate-tally",
      "scope": "district-total",
      "office": "mayor",
      "county": "臺北市"
    },
    "votes": { "陳時中": 557, "黃珊珊": 479, "蔣萬安": 516 }
  }
]
```

- 由採集者從**票數欄本身**確認職位、縣市、選區和統計範圍，保留原始 `panelLabel`。同一畫面多個票數欄各記一筆。新聞標題、現場畫面、單里百分比和送達統計不能當作選區票數欄。採集者可在輸入資料保留影片位置和畫面時間，報告的陣列索引可回查該筆觀測。
- 縣市填完整行政區名，如「嘉義市」或「嘉義縣」。縣市名可使用「台」或「臺」。區域議員填正式 `districtNumber`。若票數欄以地名表示，先按公告 `scope` 確認全選區及正式編號，再填入。原住民議員可填編號與 `category`，兩者須一致。若原住民類別在該縣市只有一區，已確認為全選區票數欄時可僅填類別。花蓮、臺東等有同類多區的縣市須確認正式編號。
- 每筆可計入的觀測至少有一個實際顯示的非負整數票數。以 `votes` 填清冊姓名，或以 `votesByNumber` 填已辨識的正式候選人號次。此處的號次是選票號次。姓名對照使用 Unicode NFKC 與前後空白清理，暱稱、截斷的姓名或錯字留待複核。只有畫面顯示零才能記 `0`。每筆中任一票數或候選人不能核對，整筆進入 `review`，不增加覆蓋。
- `review` 保留原始觀測、陣列索引、原因及可確認時的候選選區 ID。正常的 `other-district`、`no-panel`、`unreadable`、`unaligned`、`unavailable`、`pending` 會進入 `skipped`。例如臨時排程以臺北為目標、畫面顯示高雄的記錄，可在高雄的票數欄另行查證後，另存成高雄的 `observed`。
- `overall`、`byOffice`、`byDate`、`byCounty`、`byCouncilCategory`、`bySource` 回傳分子 `covered` 與分母 `total`。每區的第一筆有效觀測即可列入涵蓋，各區候選人按正式號次去重。重複取樣、跨來源取樣和輪播分頁都只增加還沒涵蓋的區或候選人。涵蓋是輸入觀測期間內曾辨讀，票數合計及各時點完整度不在這項指標內。若只報 11 月 26 日，取 `byDate["2022-11-26"]`，分母為 236。
