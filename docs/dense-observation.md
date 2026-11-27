# 2022 加密取樣與中選會資料

原始研究用每 60 秒一張的影片格，涵蓋 10 路來源。這次另擷取 594 張，把中選會首長、直轄市議員與縣市議員三路回放按各自的影片起點定位，在 16:10、17:55、19:45 附近各取 10 分鐘，每 10 秒一張，共 540 張。回放定位是平台時間，頁面另外顯示來源畫面鐘；同一分鐘可有多張不同選區或不同分頁。

另對聯合報、中時、民視讚夯、東森財經、公視手語版共六個影片片段每 20 秒抽取一張，取得 54 張。民視讚夯其中一段在 17:55 後才開始，從影片起點取樣。東森財經為事後重新上傳，試取影片 10:00 至 12:40，不假定它的時鐘與其他來源一致。

- [中選會直轄市議員](https://www.youtube.com/watch?v=MAieZw6LDjA)
- [中選會縣市議員](https://www.youtube.com/watch?v=t7_AoaLnG-8)
- [中選會首長](https://www.youtube.com/watch?v=mBxCcwCju1M)

中選會輪播送達統計和不同選區。有時縣市議員回放也出現直轄市議員的票數欄，以畫面自身的縣市和選區為準。OCR 候補只公開時鐘和影片定位。新增的八筆票數欄經模型目視複核，可從原影片時間戳逐筆確認。候選人完整選後得票另由中選會選舉資料庫的選區總計整理，涵蓋 237 個首長與議員選區，保留 55 份原始檔的連結與雜湊。網站優先顯示有影片證據的報票時間表。選後正式得票可展開對照。臺北市長另目視複核 10 張中選會回放，畫面時鐘從 17:54 至 19:54，候選人分頁各自記錄。

2026 直播採集的預設間隔為 10 秒，網頁快照每 60 秒。來源增加民視、客家新聞及原視，並分別查找中選會三種開票直播。中選會公告從投票日 16:00 後提供即時開票查詢。11 月 27 日直接檢查時，中選會首頁可進入，計票站與選情中心資料端點分別回傳 403 與 404。 [中選會公告](https://info.cec.gov.tw/vote2026/question/) [民視公告](https://www.ftvnews.com.tw/news/detail/2026B25W0638) [客家新聞公開場次](https://www.youtube.com/watch?v=lHBd2mWMeTA) [原視公告](https://index.ipcf.org.tw/en-US/Article/Content/26112615140160754)

合併前後兩批共 17 路、3,954 張。議員選區有候補或複核畫面的範圍從 174 區增至 180 區，模型目視確認從 31 區增至 37 區。分母為 215 區。加密時窗並未覆蓋整晚，畫面列出的候選人可能只是輪播中的一頁。

## 重跑

```sh
mkdir -p scratch/expansion/analysis
node scripts/research/catalog.ts config/sources-2022-expansion.json scratch/expansion/sources.json
node scripts/research/expansion-offsets.ts scratch/expansion/sources.json > scratch/expansion/offsets.txt
node scripts/research/capture.ts --sources scratch/expansion/sources.json \
  --input config/sources-2022-expansion.json --out scratch/expansion \
  --offsets "$(cat scratch/expansion/offsets.txt)" --concurrency 6
TALLY_OCR_THREADS=2 node scripts/research/ocr.ts --dir scratch/expansion
cp data/research/2022/population.json scratch/expansion/analysis/population.json
cp scratch/expansion/sources.json scratch/expansion/analysis/sources.json
cp data/research/2022/expansion-reviews.json scratch/expansion/analysis/reviews.json
TALLY_OCR_THREADS=2 node scripts/research/analyze.ts --dir scratch/expansion --data scratch/expansion/analysis
node scripts/research/publish-expansion.ts scratch/expansion/analysis
node scripts/research/official-results.ts
npm run build
```

媒體原始影片、擷取畫面及 OCR 原文留在本機，公開資料保留影片位置、處理狀態和來源識別。
