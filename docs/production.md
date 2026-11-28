# tally.observe.tw 正式環境

Cloudflare Tunnel `sky-server` 將 `tally.observe.tw` 轉送到 `sky-server` 的 `127.0.0.1:18149`。Node 服務 `tally-observe.service` 提供正式網站及公開報票快照。部署內容存於 `/srv/tally-observe/releases/<commit>`，`current` 指向已啟用的版本，快照保留於版本共用的 `/srv/tally-observe/state/latest.json`。切換版本後重啟服務。

在建置機執行 `npm ci` 及 `npm run build`。部署所需內容為 `dist/`、`scripts/serve.ts`、`scripts/deploy/receive-live.ts`、`src/live-monitor.ts` 及 `package.json`。在 release 中把 `dist/live-monitor.json` 連到共用正式快照，把 `dist/retest-live.json` 連到 `/srv/tally-observe/state/retest-2022-all/latest.json`。服務由 systemd 啟動 Node.js，設 `PORT=18149`，工作目錄是 `/srv/tally-observe/current`。

採集機透過既有 SSH 連線執行上傳，使用 `bash scripts/deploy/publish-live.sh <snapshot>`。上傳保留報票及來源狀態，移除本機截圖路徑。原始檔、辨識日誌及截圖仍留在採集機。接收程式限制選舉日期、大小與快照時間，不以較舊快照覆寫新版本，成功時原子更新快照。採集機的 `tally-election-2026-publish.timer` 在採集時段每秒檢查一次，有新版快照才上傳。開啟 2026 前景頁面時，每秒檢查一次公開端點。2022 演練透過獨立的接收路徑同步，由 [演練腳本](../scripts/deploy/rehearse-2022.sh) 啟動。

驗證時分別檢查 `sky-server` 的本機埠、`https://tally.observe.tw/` 及 `https://tally.observe.tw/live-monitor.json`。快照端點使用 `Cache-Control: no-store`。
