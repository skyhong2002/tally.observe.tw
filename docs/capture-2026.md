# 2026-11-28 開票夜採集手冊

適用：115 年地方公職人員選舉（2026-11-28，投票 08:00–16:00，Asia/Taipei，UTC+08:00）。本流程在 2026-11-27 前完成**原生直播冒煙測試**（24 小時新聞台，非選舉畫面）與 **2022 回放模擬**；2026 開票畫面本身尚未出現，因此 2026 各台的版面、時鐘位置、議員跑馬燈格式待驗證。11 月 27 日整合測試中，匿名請求曾遇登入驗證。改用持續解碼後，中視與公視常態直播皆實測擷取並通過模擬斷線重連。

## 0. 工具（本機，不進 repo）

```sh
mkdir -p ~/.cache/tally-observe/{bin,tessdata}
curl -L -o ~/.cache/tally-observe/bin/yt-dlp https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux
chmod +x ~/.cache/tally-observe/bin/yt-dlp            # 2026-11-27 測試版本 2026.11.23；YouTube 需 JS runtime，腳本固定用 --js-runtimes node
python3 -m venv ~/.cache/tally-observe/venv
~/.cache/tally-observe/venv/bin/pip install rapidocr_onnxruntime==1.2.3 opencc-python-reimplemented==0.1.7
# 可選：tesseract 備援（中文字庫）
curl -L -o ~/.cache/tally-observe/tessdata/chi_tra.traineddata https://github.com/tesseract-ocr/tessdata_best/raw/main/chi_tra.traineddata
```

ffmpeg 需系統安裝（測試為 n8.1.2）。`node scripts/research/catalog.ts` 的輸出 `tools` 欄位會記下實際版本。路徑可用 `TALLY_YTDLP`、`TALLY_PYTHON`、`TALLY_FFMPEG`、`TALLY_TOOLS` 覆寫。

不需要任何登入。YouTube 若要求登入或年齡驗證，**不要**把 cookie 或帳號放進設定；改換來源或記錄為缺漏。需要網站登入時，用外部瀏覽器的一般 profile，不用內嵌瀏覽器。

## 1. 前一天：確認來源與母體

```sh
node scripts/research/population-2026.ts           # 中選會選舉專區候選人名單 -> data/research/2026/population.json
# 列出各台已排程的直播（is_upcoming），必要時更新 config/live-2026.json 的 videoId
~/.cache/tally-observe/bin/yt-dlp --js-runtimes node --flat-playlist --playlist-end 20 \
  --print '%(id)s|%(live_status)s|%(title)s' https://www.youtube.com/channel/<channelId>/streams
```

`config/live-2026.json` 是可替換的來源輸入：每個來源的 `resolve` 依序嘗試，每次（重新）連線都重新解析。

- `video`：固定影片 id（已知排程直播）。
- `channel-streams`：頻道「直播」分頁中**正在直播且標題符合** `match` 的那一支。
- `channel-live`：頻道目前的主直播（可能是 24 小時新聞台，不一定是開票特別節目）。
- `kind: "website"`：網站快照（如中選會 `info.cec.gov.tw/vote2026/static/contentJson/live-center.json`），與影片分開存放，只存原始回應與雜湊，不解析成票數。

2026-11-27 查到已排程（`is_upcoming`）：三立 `4kZz3X9iPmM`、三立無廣告開票 `D1RW7XAsA0k`、TVBS `zGjhnaqCN28`、東森 `dXgdX7jZytI`。11 月 27 日另找到客家新聞的 17:00 場次，新增民視和原視官方頻道。中選會分別尋找首長、直轄市議員和縣市議員場次。各路以當日實際開播和畫面為準。

## 2. 開票夜：原生直播擷取

```sh
node scripts/research/live.ts config/live-2026.json --out scratch/live/2026-11-28
# 依設定在 15:45 開始、25:30（隔日 01:30）結束；直播每來源以每 5 秒一張為目標，網站每 60 秒一筆
```

每個來源以獨立的 ffmpeg 連線解碼，預設每五秒影片時間留一張。串流失敗時寫入 `gap` 事件，以 5 至 60 秒指數退避並重新解析串流。缺漏**不補**。`events.jsonl` 每行包含 `at`（我方 UTC）、`taipeiTime`、`videoId`、`liveStatus`、檔案雜湊。畫面鐘稍後由模型讀出，與我方時間並列，不互相取代。

注意：直播畫面有傳輸延遲。2026-11-27 冒煙測試中，中視 24 小時台畫面鐘比我方擷取時間慢約 49 秒（畫面標示「錄影重播」），不同串流的延遲需各自量測，不能套用。

## 3. 分析與複核

```sh
node scripts/research/live-analyze.ts scratch/live/2026-11-28 --population data/research/2026/population.json \
  --out scratch/live/2026-11-28/live-frames.json
```

輸出每來源的畫面數、讀到時鐘的比例、`gap` 事件數、畫面鐘減我方時鐘（中位數／範圍），以及 OCR 候補的選舉。OCR 只是候補：用 `scripts/research/reviews.ts` 登錄複核，`reviewer` 必須是 `human:<名字>` 或 `model:<模型>`。

## 4. 隔天：回放對齊

各台直播結束後通常會留存檔（2022 年多數為 `was_live`）。用與 2022 相同的流程：

```sh
# 把 2026 存檔 id 寫進一份 config/sources-2026.json（格式同 config/sources-2022.json）
node scripts/research/catalog.ts config/sources-2026.json data/research/2026/sources.json
node scripts/research/capture.ts --sources data/research/2026/sources.json --input config/sources-2026.json --out scratch/research/2026
node scripts/research/ocr.ts --dir scratch/research/2026
node scripts/research/analyze.ts --dir scratch/research/2026 --data data/research/2026
```

2022 經驗：存檔可能被截斷（三立 12 小時上限，20:25 後沒有）、可能是事後重新上傳（中視 2022-12-01，沒有直播開始時間），也可能夾雜非當下的片段（三立畫面出現「投票倒數」等舊素材）。這些都要靠畫面鐘逐格核對，不能用平台開始時間直接換算。

## 驗證途徑與目前邊界

| 項目 | 狀態 |
| --- | --- |
| yt-dlp 解析直播 manifest、ffmpeg 擷取直播畫面 | 已實測（2026-11-27，中視 24h、公視新聞 24h） |
| 斷線重連、缺漏記錄 | 已實測（`--simulate-drop`）＋單元測試（本機 HTTP 伺服器模擬 503） |
| 網站快照與影片分開 | 已實測（中選會 live-center.json 當時 404，記為缺漏） |
| 回放模擬（2022 中選會串流，以實際時間推進） | 已實測，OCR 偵測到彰化縣、新竹縣面板與票數 |
| 2026 各台開票畫面版面、時鐘位置、議員跑馬燈格式 | **未驗證**（11/28 16:00 之後才會出現） |
| 2026 選舉母體 | 候選人名單已取得；選區所轄鄉鎮、原住民別、應選名額尚缺 |
| 長時間（10 小時）連續執行的資源用量 | 未實測。若每張 JPEG 約 0.4 MB，每 5 秒取一張，10 來源 × 10 小時約 28.8 GB；網站每 60 秒試存一次，另計。 |

## GPT‑6 Luna 即時值班畫面

全國、縣市長、議員、鄉鎮市區、村里長與全國性公投第 22 案使用同一個候選人索引。2026-11-28 選前重建得到 19,285 位候選人、8,781 個地方選舉選區，外加全國性公投第 22 案。名冊來自 [中選會候選人清單](https://info.cec.gov.tw/vote2026/static/json/cand/00000.json) 與 [第 22 案公告](https://web.cec.gov.tw/api/file/3aac4557-ce05-4a2e-9ac2-cd1aa3e8900b.pdf)。

採集、模型辨識及網站分別執行。辨識程序追蹤 `events.jsonl`，將完整截圖送到 CLIProxyAPI 的 `/v1/responses`，指定 `gpt-6-luna` 並要求嚴格 JSON 格式。結果經候選人名冊核對後才會納入快照。每筆辨識保存在 `readings-luna.jsonl`，重啟可繼續處理。2026 場次設定最多 32 筆並行辨識，每筆完成時即更新快照。辨識日誌記錄每筆辨識的開始和結束時間，前台可同時看到報票候補、排隊數、來源缺漏及擷取時間。相同十分鐘內須有至少兩路獨立來源各自顯示完整面板，才比較報票總量、相對平均比例及所選候選人得票比例。媒體畫面與本機時鐘可能有落差。顯示票數下降時保留原讀值，供後續複核。

```sh
node scripts/research/live-population.ts
npm run build
npm run live:capture -- config/live-2026.json
# 在另外兩個終端執行
node scripts/research/live-monitor.ts config/live-2026.json --follow --until-end
TALLY_LIVE_SNAPSHOT=scratch/live/2026-11-28/latest.json node scripts/serve.ts
```

辨識程式預設讀取採集機的 `~/.config/ai-gateway/t3-client.json` 和 `t3-client.key`。其他環境可以透過 `TALLY_CLIPROXY_BASE_URL` 和 `TALLY_CLIPROXY_KEY_FILE` 指定代理與金鑰檔。結構化回應保留模型與請求 ID 供追查，快照只同步結果與來源資訊。值班畫面位於本機站的 `/?year=2026`。擷取時段為臺灣時間 15:45 至隔日 01:30。當時沒開播、解析失敗、下載不到或畫面沒展示對應選區，都可能形成缺漏。現有 2026 專用索引可識別已知名稱，實際畫面仍以各來源播出的版面為準。報票表的每列屬於該來源最近一次辨識到的面板，輪播中未讀到的候選人留白。

### 2020 真實存檔演練

```sh
npm run live:capture -- config/replay-2020.json --duration 35
TESSDATA_PREFIX=/path/to/tessdata node scripts/research/live-monitor.ts config/replay-2020.json
```

2020 年版面測試需 RapidOCR、ffmpeg、Tesseract 與英文 `eng.traineddata`。演練擷取公視、華視及民視三部真實回放共 20 張，16 張辨識出三位候選人的票數。逐台核對 7200 秒的第一張，三台共九個候選人票數均吻合。華視第一格畫面鐘為 16:45，公視和民視第一格沒有可用的畫面鐘。影片秒數逐台獨立，因此演練結果不做跨台時點排名。[回放驗證資料](../data/research/2020/replay-drill.json)

以兩路 1080p 常態直播的快照組成 18 路、108 張的本機負載演練，舊 OCR 的 4 個辨識程序處理約 58 秒。這筆歷史量測和 Luna 代理的處理能力是不同測試。即時值班遇到併發額度用滿時，若同一來源已有更新畫面，會把在佇列等候超過一個擷取間隔的舊畫面留待離線處理，並顯示張數。原始截圖與採集日誌完整保留。開票結束、值班程序停止後，以相同場次目錄執行 `node scripts/research/live-monitor.ts config/live-2026.json` 可補辨識剩餘畫面。

2020 回放頁也整理了公視原站的 40 份十分鐘存檔，共 348 筆可用登錄。八家媒體可比較報票總量、得票率與正式結果差距，另保留兩路中選會登錄供對照。這些時間取自公視存檔的登錄欄位。重建使用 `node scripts/research/reference-2020.ts`。[公視原始頁](https://2020election.pts.org.tw/open/) [中選會正式結果](https://web.cec.gov.tw/central/article/30476)
