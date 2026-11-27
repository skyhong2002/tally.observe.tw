# 2022 九合一即時演練

2022-11-26 九種地方公職人員選舉與憲法修正案公民複決第 1 案共 8,870 個選區／案。候選人、選項與正式結果來自[中選會選舉資料庫](https://data.cec.gov.tw/?dir=%E9%81%B8%E8%88%89%E8%B3%87%E6%96%99%E5%BA%AB)。嘉義市長重行選舉在 12 月 18 日舉行，屬於另一場次。

採集機將 16:00–17:00（未含）的留存影音原速放送，各路約每 5 秒擷取一張。影片偏移與校時依據見 [來源設定](../config/live-replay-2022.json)。GPT‑6 Luna 透過 CLIProxyAPI 讀取截圖並輸出結構化 JSON，再依選舉種類、選區及候選人名冊核對。畫面鐘為優先依據。來源有可驗證的對齊錨點時，可以影片對齊時間代替缺漏的畫面鐘，前台會標明。剪輯存檔若提前播到較晚的畫面，報票會等演練時鐘到達對應時間才發佈。當時沒播出的票數維持缺漏，正式結果獨立顯示。

```sh
bash scripts/deploy/rehearse-2022.sh scratch/2022-realtime/<new-run>
python3 scripts/research/rehearsal-2022-roster.py votedata.zip
```

採集機以 SSH 將新版快照送到 sky-server 的 `/srv/tally-observe/state/retest-2022-all`。公開頁面透過 `/retest-live.json` 每秒檢查一次。原始截圖與辨識日誌保留在本機，畫面報票更新時間受存檔傳輸、模型辨識與同步延遲影響。
