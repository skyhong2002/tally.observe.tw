# 臺灣開票觀測站｜tally.observe.tw

在臺灣選舉開票期間，同步擷取各家媒體與中選會直播，辨識畫面上的報票票數，讓讀者依選舉、選區和時點比較不同來源。正式結果查詢、歷史回放與來源證據一起保留，供開票後複核和研究。

- [首頁觀測台](https://tally.observe.tw/)讓 2020、2022、2026 使用同一個時間軸、票數表、趨勢與證據介面。
- [2022 即時演練](https://tally.observe.tw/?year=2022)涵蓋 11 月 26 日九種地方公職選舉及同日憲法修正案公民複決。演練從 16:00 至 17:00（未含）原速擷取存檔，每 5 秒一張，以 GPT‑6 Luna 辨識畫面報票並保留來源證據。各選區可另查中選會正式結果。
- [2020 歷史回放](https://tally.observe.tw/?year=2020)可查看總統各台報票及當年的正式結果。
- [2026 正式採集](https://tally.observe.tw/?year=2026)使用獨立的公開快照。開票前首頁預設展示 2020 真實報票。

## 資料怎麼來

1. 每個來源獨立連線，影音以每五秒擷取一張為目標。掉線、缺格與重連寫入採集紀錄。
2. GPT‑6 Luna 透過 CLIProxyAPI 讀完整截圖並輸出結構化 JSON，再以候選人名冊核對選區與姓名。保留本機擷取時間、可讀的畫面鐘與來源證據。模型讀值是待複核的畫面觀測，官方正式結果依中選會公告。
3. 公開網站只同步報票快照。採集與模型辨識可在另一台機器執行，正式網站、報票端點與公開快照都由 `sky-server` 提供。
4. 2020 媒體比較依公視保存的登錄時間分格，各台實際時間逐列呈現。缺格留白，正式結果另讀中選會選舉資料庫。

## 開發與維運

需要 Node.js 22.18 以上。直播採集另需 yt-dlp、ffmpeg 和可連線的 CLIProxyAPI。

```sh
npm ci
npm test
npm start
```

本機首頁為 `http://127.0.0.1:4173/`，2020 回放為 `/replay-2020`。正式網站可使用 `npm run build` 產出的 `dist/`。

- [2026 直播採集、辨識與演練](docs/capture-2026.md)
- [正式部署和快照上傳](docs/production.md)
- [2022 即時演練流程](docs/rehearsal-2022.md)
- [資料格式](docs/data-schema.md)

重建 2020 資料時，可從中選會選舉資料庫下載 `votedata.zip`，再執行 `python3 scripts/research/replay-2020-results.py votedata.zip`。各台報票登錄由 `node scripts/research/reference-2020.ts` 取得。 [中選會選舉資料庫](https://data.cec.gov.tw/?dir=%E9%81%B8%E8%88%89%E8%B3%87%E6%96%99%E5%BA%AB) [公視原始登錄](https://2020election.pts.org.tw/open/)
