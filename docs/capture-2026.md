# 2026-11-28 開票夜採集手冊

適用：115 年地方公職人員選舉（2026-11-28，投票 08:00–16:00，Asia/Taipei，UTC+08:00）。本流程在 2026-11-27 前完成**原生直播冒煙測試**（24 小時新聞台，非選舉畫面）與 **2022 回放模擬**；2026 開票畫面本身尚未出現，因此 2026 各台的版面、時鐘位置、議員跑馬燈格式待驗證。11 月 27 日整合重跑時，YouTube 對中視與公視常態直播的匿名請求要求登入驗證，程式會保留缺漏。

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
# 依設定在 15:45 開始、25:30（隔日 01:30）結束；直播每來源每 10 秒一張，網站每 60 秒一筆
```

每個來源一個獨立迴圈：解析串流 → 每 N 秒以 ffmpeg 擷取直播最新畫面 → 失敗時寫入 `gap` 事件、指數退避（5 秒起，上限 60 秒）、重新解析（串流換 id 或 manifest 過期也能接上）。缺漏**不補**。`events.jsonl` 每行包含 `at`（我方 UTC）、`taipeiTime`、`videoId`、`liveStatus`、檔案雜湊。畫面鐘稍後由 OCR 讀出，與我方時間並列，不互相取代。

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
| 長時間（10 小時）連續執行的資源用量 | 未實測；直播每來源每 10 秒一張，網站每 60 秒一筆 1080p JPEG 約 0.4 MB，10 來源 10 小時約 4.8 GB |
