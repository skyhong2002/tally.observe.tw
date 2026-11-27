# 開票畫面回放｜tally.observe.tw

比較媒體與中選會當時**在畫面上顯示**的票數，讓每一筆都能點回原始影片。這不是官方結果、即時計票系統或灌票偵測工具。不同畫面的票數、領先順序與更新時間可能不同；不能由此推定開票所實際何時唱票、票數何時入庫，或有無舞弊。

公開網站提供 2022 各選區的直播研究畫面及累計票數圖。累計圖納入有可定位畫面鐘的複核票數，點選資料點可回查截圖與來源。五分鐘淨變化使用臺北市長的原回放取樣。網站也收錄 2026 選前名冊與來源狀態。 首頁以行政區地圖瀏覽縣市長、議員及公投的官方票數。地圖來源與重建方式見[選舉地圖](docs/election-map.md)。

## 2022 回放實驗

2022 年 11 月 26 日，臺北市長，16:10–17:10（Asia/Taipei，UTC+08:00）。三個來源各規劃 13 個五分鐘時段，含首末點。第一版只追蹤陳時中、黃珊珊、蔣萬安，不是全候選人清冊。

| 來源 | 原始回放 | 注意事項 |
| --- | --- | --- |
| 台視新聞 | [九合一選戰 開票全紀錄](https://www.youtube.com/watch?v=rXkRzKwTW5A) | 畫面會切換選區；[58:47](https://www.youtube.com/watch?v=rXkRzKwTW5A&t=3527s) 主畫面是臺北，主票數欄卻是臺南、高雄。 |
| 中視新聞 | [九合一爭霸 開票看中視](https://www.youtube.com/watch?v=yqafxxoylIg) | 臺北市欄和「臺北章魚里」百分比是不同口徑；回放的畫面時間不一定隨影片位置等速前進。 |
| 中央選舉委員會 | [中央選情中心直播](https://www.youtube.com/watch?v=mBxCcwCju1M) | 會輪播縣市、分頁及送達統計。影片上的零不代表開票所還沒開出任何票。 |

三立舊連結無法播放，未納入。影片屬各來源；本 repo 不包含影片或截圖。

### 取樣與限制

- 分別為每部影片找畫面時鐘作為定位提示；每次跳轉後都重新看畫面時鐘，不用其他直播的起點，也不把推算的時間當證據。
- 取樣時間落在目標前 2 分 30 秒至後 2 分 30 秒（不含右端）。時鐘若只顯示分鐘，整個分鐘須落在窗口內，圖上以分鐘起點定位，不宣稱精確到秒。資料保留目標、畫面時間、來源、影片位置（整秒）、票數欄標籤、候選人、票數、狀態與備註。
- 以票數欄自己的標籤及候選人確認選區；不採用新聞標題、現場畫面、單里百分比或送達統計。輪播分頁的補充票數可用 `voteOffsets` 提供各自的影片位置，同一筆須有相同的畫面時鐘與選區。
- 缺少候選人就留白；只有畫面本身顯示 `0` 才填零。曲線不跨缺口、不插補；同一選區確認無誤後若有下修，保留原值。缺漏只描述所查的畫面，不代表整個五分鐘內都沒顯示。
- 人工轉錄有誤讀風險。影片時間戳以整秒定位，播放器可能落在相鄰格；遇輪播切換可前後移動一兩秒。若發現錯誤，可附來源、時間戳、欄位和畫面時間回報；不要上傳整段影片。

## 本機執行與採集

需要 Node.js 22.18 或更新版本。

```sh
npm ci
npm test
npm start             # http://127.0.0.1:4173
npm run build         # 純靜態網站輸出至 dist/
```

```sh
mkdir -p scratch
cp data/replay.json scratch/review.json
npm run sample -- ttv 16:54:05 3527 scratch/review.json
npm run record -- scratch/review.json --replace
```

`sample` 只列出某個來源的估計跳轉連結；遇到跳段須換錨點。`record` 是互動式本機 CLI：不顯示的候選人留空，若確實看到零則填 `0`；修改已存在的取樣要明確加 `--replace`。採集時只改 `scratch/`，複核後才把可公開的資料合併至 `data/replay.json`。正式部署只上傳 `dist/`，不含 CLI、草稿、截圖或憑證。

## 中選會與加密取樣

網站的「中選會報票」依畫面時間列出開票當時的票數、辨讀狀態與影片定位。各選區的選後正式得票可展開對照。2022 加密取樣另納入中選會兩路議員回放、聯合報、中時、民視讚夯、東森財經及公視手語版。[加密取樣紀錄](docs/dense-observation.md)記載選後票數與原本的加密取樣。[截圖與報票覆蓋](docs/frame-cadence.md)記載各來源的時間格、五秒加密擷取及公開截圖的建置流程。

## 2022 跨來源自動採集研究

在上面的人工臺北回放之外，第二階段把 10 個 2022 開票直播回放（中選會、台視、中視、華視、公視、三立、TVBS、年代、壹電視、中天）以 60 秒間隔自動擷取完整開票時段，用 OCR 找出畫面上出現的每個直轄市長、縣市長與議員選區，再以可重現的抽樣做複核。完整報告見 [`docs/research-2022.md`](docs/research-2022.md)，資料欄位見 [`docs/data-schema.md`](docs/data-schema.md)，2026 開票夜流程見 [`docs/capture-2026.md`](docs/capture-2026.md)。

- 母體來自中選會選舉資料庫：22 個首長選舉（21 個 11/26 投票；嘉義市長因候選人過世停止選舉，12/18 重行選舉）與 215 個議員選區（910 席）。
- 10 個來源共擷取 3,360 張。當晚首長有 21／21 區經模型目視確認。議員 OCR 候補為 173／215 區，含目視修正的候補及確認為 174／215 區，模型目視確認為 31／215 區。
- OCR 結果只是**候補**。只有複核紀錄（`data/research/2022/reviews.json`，標明人工或模型）能把畫面變成確認的證據；OCR 讀到的票數不當作證據發佈。
- 影片、截圖、OCR 原文都只存在本機 `scratch/`（gitignore）。repo 只放 JSON 結果、雜湊與可點回原影片的時間戳。

```sh
npm run research:population                     # 中選會母體 -> data/research/2022/population.json
npm run research:catalog -- config/sources-2022.json data/research/2022/sources.json
npm run research:capture -- --concurrency 6     # 需要 yt-dlp、ffmpeg（見 docs/capture-2026.md 第 0 節）
TALLY_OCR_THREADS=4 npm run research:ocr        # RapidOCR（PP-OCRv3）+ OpenCC，本機 venv
npm run research:analyze                        # -> frames.json、coverage.json
npm run research:sample-review                  # 固定亂數種子的複核樣本
npm run research:review -- import decisions.json --reviewer human:<名字>
```

### 2026-11-28 接續採集

5 秒直播擷取、選前測試、重連及 OCR 流程見 [直播採集手冊](docs/capture-2026.md)。網站資料及固定直播場次可使用 [五分鐘值班工具](docs/live2026.md)，已實際試存 Newtalk 臺北市長選前 JSON。兩套工具保留本機證據，公開網站透過獨立的靜態建置更新。


先把 `data/replay.json` 複製到 `scratch/2026.json`，填入新日期、選舉、選區、候選人與確認過的直播 ID，把 `observations` 清空。每個來源分開觀測，優先抄畫面時鐘與標籤。若直播尚不能取得重播 offset，把直播 URL、觀測時間及時區放在本機工作筆記；重播可用後補對齊並核對畫面，再透過 CLI 登錄。若始終無法對齊，標記 `unaligned`，不發佈其票數。這一節是人工流程；自動擷取、OCR 與斷線重連的直播採集見 [`docs/capture-2026.md`](docs/capture-2026.md)。
