# 2026 縣市長開票時間差

這項比較問的是「同一名候選人，哪一分鐘首次在各來源的公開序列看見至少這麼多票？」直播、辨識、媒體更新、中選會網站更新與採集各有延遲。**首次觀測無法確定實際達標時刻，時間差也不能用來推論準確性或舞弊。** 正式結果以中選會公告為準。

## 從公開快照重跑

取得[網站原始碼](https://github.com/skyhong2002/tally.observe.tw)並使用 Node.js 22.18 以上，在原始碼根目錄下載[縣市長時間軸](https://tally.observe.tw/archive-2026/mayors.json)。下列指紋對應 [static 分支的封存版本](https://github.com/skyhong2002/tally.observe.tw/blob/8860b9778c56da533f8059504efc19643a44f485/archive-2026/mayors.json)。若指紋不同，先確認版本。可在含該提交的倉庫用 `git show 8860b9778c56da533f8059504efc19643a44f485:archive-2026/mayors.json > scratch/mayors.json` 取回同一份資料。

```sh
mkdir -p scratch
curl -fsS https://tally.observe.tw/archive-2026/mayors.json -o scratch/mayors.json
echo 'c8ad69875c2c5283ef02aa767eca00132ee7d047cde83e251ae54c2a2ab4ceed  scratch/mayors.json' | sha256sum -c -
node scripts/timing.ts scratch/mayors.json 臺北市 蔣萬安 300000 median > scratch/taipei.csv
node scripts/timing.ts scratch/mayors.json 新北市 李四川 300000 > scratch/new-taipei.csv
node scripts/timing.ts scratch/mayors.json 高雄市 賴瑞隆 300000 api > scratch/kaohsiung.csv
node scripts/timing.ts scratch/mayors.json 臺北市 郭璽 1000 tvbs > scratch/missing.csv
node scripts/verify-timing.ts scratch/mayors.json
node --test test/timing*.test.ts
```

下載後即可離線計算。依序提供檔案路徑、封存中的縣市及候選人全名、正整數票數。最後一個參數可以省略，預設列出所有來源。可填 `all`、`median`、`screen`、`api` 或 CSV 中的單一 `source_id`。每組都保留中選會供比較。網頁與命令列共用[分析與 CSV 程式](https://github.com/skyhong2002/tally.observe.tw/blob/5424e7f56efdca3f5f210244c866979b0aef4faa/src/timing.ts)。[獨立驗證程式](https://github.com/skyhong2002/tally.observe.tw/blob/5424e7f56efdca3f5f210244c866979b0aef4faa/scripts/verify-timing.ts)會從各序列重建中位數並交叉比對各候選人的觀測值與缺段。

## 哪些觀測可比

- `cec` 是中選會網站快照，取快照產生時間。中選會直播並未用來當基準。
- `screen` 是各路直播畫面的辨識讀值，取畫面擷取時間。畫面辨識未經逐筆人工複核。
- `api` 是媒體發布的資料，取採集時間，含中央社試算表和聯合報提供的數字。同一家媒體的畫面和 API 分列。
- `median` 直接讀取[原時間軸](https://tally.observe.tw/archive)的各台中位數。對每一分鐘 m，封存程式取各來源 ID 在 m−5 至 m 分鐘（含兩端）的最後一筆，去掉該候選人沒有數值的來源，再對其票數取中位數。偶數筆取居中兩數的平均並四捨五入。一個有效來源也能產生數字。畫面與媒體 API 都參與，未納入中選會快照，選擇來源只影響顯示與匯出。中位數計算到畫面採集結束的 20:56 為止。

例如蔣萬安 30 萬票的公視畫面和中選會快照都在 18:53 顯示 300,380 票，單憑數字相同無法判定資料流向。同一媒體可能有多個 ID，轉播也可能重複同一組讀值，無法假設各來源相互獨立。中位數的貢獻來源會隨時間改變，可能因舊讀值過期而跨過門檻。這裡先按分鐘取票數中位數，再尋找首次達標分鐘。

## 觀測邊界與缺漏

1. 台北時間 2026-11-28 16:00 為第 0 分鐘，時間向下取整到分鐘。此版本最後一分鐘為 540（次日 01:00）。中選會首筆為 17:01。各來源、縣市和候選人的實際涵蓋範圍可能不同。
2. [上游清洗](https://github.com/skyhong2002/tally.observe.tw/blob/5424e7f56efdca3f5f210244c866979b0aef4faa/scripts/clean-archive-2026.ts)會排除錯名、全零、異常高票、疑似局部圖卡與倒退讀值，並保留每個來源每分鐘最後一筆。見[清洗統計](https://tally.observe.tw/archive-2026/cleaning-report.json)。若部分候選人缺欄，清洗時可能沿用先前票數。因此有效分鐘代表公開序列有值，無法證明當分鐘重新辨識到了這名候選人。
3. 分析限封存範圍內的整分鐘。若同來源同分鐘重複，以檔案中最後一筆為準，再排除缺欄、負數（含缺值標記 −1）與非安全整數，保留零票。依分鐘遞增掃描，不補缺段、不假設票數持續上升。首次票數大於或等於門檻即記錄，之後即使下降也不改寫。相鄰有效值間的下降次數另列。
4. 兩筆有效值中間的空白分鐘列為缺段。首筆之前、末筆之後不在觀測範圍。缺段也可能來自畫面未顯示、候選人缺值、清洗排除或採集中斷。前一筆仍低於門檻時，中間可能漏掉更早的達標讀值。首筆已達標時，往前無從查證。
5. 時間差等於中選會首次達標分鐘減來源首次達標分鐘。正數表示來源較早，負數表示較晚，0 表示同分鐘。任一方無達標讀值就留空。觀測期間未達標不能推斷後續結果。

## 如何讀 CSV

CSV 使用 UTF-8 BOM，首列為欄名，每個來源一列。空白數字表示無有效結果。建議運算時使用相對分鐘，避免試算表把跨日的時間當成同一天。

| 欄位 | 意義 |
| --- | --- |
| `start_taipei`、`archive_last_minute`、`screen_end_minute` | 起點、封存最後分鐘、畫面採集最後分鐘 |
| `race_id`、`city`、`candidate`、`threshold` | 選舉、縣市、候選人、門檻票數 |
| `source_id`、`source`、`kind` | 來源 ID、名稱、類型 |
| `status` | `no_data` 無有效值，`not_reached` 有值但未見達標，`first_observation` 首筆已達標，`after_gap` 缺段後首次見達標，`observed` 前一分鐘仍低於門檻 |
| `hit_minute`、`hit_time`、`hit_votes` | 首次見達標的分鐘、台北時刻與該筆票數 |
| `previous_minute`、`previous_time` | 首次達標前一筆有效值的分鐘與時刻 |
| `cec_minus_source_min` | 與中選會的有號時間差，單位為分鐘。中選會達標時，其基準列與自己相減為 0。統計同分鐘或平均時間差時，請排除 `source_id=cec` |
| `first_minute`、`first_time`、`last_minute`、`last_time`、`valid_minutes` | 首末有效分鐘及時刻、有效分鐘數 |
| `gap_ranges_min`、`drops` | 內部缺段起訖分鐘（含兩端），例如 `2-2\|5-7` 表示缺第 2、5、6、7 分鐘。另列下降次數 |

## 例子

同一份快照，以 30 萬票比較各台中位數和中選會。

| 候選人 | 各台中位數首次觀測 | 中選會首次觀測 | 來源較早 |
| --- | --- | --- | --- |
| 臺北市蔣萬安 | 17:00，305,297 票 | 18:53，300,380 票 | 113 分鐘 |
| 新北市李四川 | 16:44，303,958 票 | 18:52，316,069 票 | 128 分鐘 |
| 高雄市賴瑞隆 | 17:05，300,039 票 | 18:38，311,849 票 | 93 分鐘 |

蔣萬安的中位數在 16:59 為 282,443 票，中選會於 18:52 為 295,304 票。若單看聯合畫面，16:56 後缺 16:57–16:59，到 17:00 才見 310,036 票。中天 API 則是首筆 17:08 就見 341,370 票。再換成臺北市郭璽 1,000 票，TVBS 畫面沒有這名候選人的有效讀值，中選會有達標時刻也無法計算兩者差距。
