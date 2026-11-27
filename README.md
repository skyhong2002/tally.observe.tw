# 臺灣開票觀測站｜tally.observe.tw

在臺灣選舉開票期間，同步擷取各家媒體與中選會直播，辨識畫面上的報票票數，讓讀者依選舉、選區和時點比較不同來源。正式結果查詢、歷史回放與來源證據一起保留，供開票後複核和研究。

- [首頁觀測台](https://tally.observe.tw/)共用各台票數表與比較圖。2026 尚無辨識票數時先呈現 2020 真實回放，可切換到 [2026 即時報票](https://tally.observe.tw/?year=2026#live-monitor)查看採集狀態。
- [2020 開票回放](https://tally.observe.tw/replay-2020)用真實資料展示總統全臺與各縣市正式得票、區域與原住民立委、政黨票，以及可播放的各台報票時間軸。
- [2022 歷史資料](https://tally.observe.tw/?year=2022#index-plate)保留各選區的正式得票、已複核的影片時點及報票走勢。

## 資料怎麼來

1. 每個來源獨立連線，影音以每五秒擷取一張為目標。掉線、缺格與重連寫入採集紀錄。
2. OCR 以候選人名冊辨識選區與票數。保留本機擷取時間、可讀的畫面鐘與來源證據。OCR 讀值是待複核的畫面觀測，官方正式結果依中選會公告。
3. 公開網站只同步報票快照。採集與 OCR 可在另一台機器執行，正式網站、報票端點與公開快照都由 `sky-server` 提供。
4. 2020 媒體比較依公視保存的登錄時間分格，各台實際時間逐列呈現。缺格留白，正式結果另讀中選會選舉資料庫。

## 開發與維運

需要 Node.js 22.18 以上。直播採集另需 yt-dlp、ffmpeg 和本機 OCR 環境。

```sh
npm ci
npm test
npm start
```

本機首頁為 `http://127.0.0.1:4173/`，2020 回放為 `/replay-2020`。正式網站可使用 `npm run build` 產出的 `dist/`。

- [2026 直播採集、辨識與演練](docs/capture-2026.md)
- [正式部署和快照上傳](docs/production.md)
- [2022 跨來源研究](docs/research-2022.md)與[選舉地圖](docs/election-map.md)
- [資料格式](docs/data-schema.md)

重建 2020 資料時，可從中選會選舉資料庫下載 `votedata.zip`，再執行 `python3 scripts/research/replay-2020-results.py votedata.zip`。各台報票登錄由 `node scripts/research/reference-2020.ts` 取得。 [中選會選舉資料庫](https://data.cec.gov.tw/?dir=%E9%81%B8%E8%88%89%E8%B3%87%E6%96%99%E5%BA%AB) [公視原始登錄](https://2020election.pts.org.tw/open/)
