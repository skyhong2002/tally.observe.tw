# 逐時截圖與報票覆蓋

「逐時截圖」以台灣時間 16:00–24:00 為觀測範圍，可切換 5、10、30 分鐘格。各來源各自呈現擷取畫面；每格優先顯示所選選區已複核的畫面，其次是 OCR 候補。該格的其餘畫面可展開查閱。每個截圖連結與原影片使用相同的來源和秒數。

影片時間無法對到台灣時鐘，或落在觀測窗外的截圖，仍可從各來源的「未定位或不在觀測時段的畫面」回查。

全晚分別計算「有畫面」、「有所選選區候補或複核」及「所選選區已有複核」。最長複核缺口計入觀測時段的頭尾，只用有畫面時鐘的複核畫面計算。超過 30 分鐘會標出。平台開始時間加上影片位置屬推算，會標示其時間依據。當某來源的畫面尚未確認所選選區，仍可看該格實際畫面；該格不算已複核。只有選後結果的網站沒有開票當晚截圖。

五秒試取樣涵蓋現有的 17 路回放、19 個影片片段。每段連取 36 張。以 18:00 為主；較晚開始、提早結束或平台未提供開始時間的影片，使用片頭、片尾附近或已有回放定位。精確時間以各張畫面為準。再從[東森新聞](https://www.youtube.com/watch?v=dPGURLi_q2k)與[寰宇新聞](https://www.youtube.com/watch?v=_fkCuKsqpU8)的原始直播存檔各連取 36 張，並每五分鐘影片位置補一張。另為六路取樣較稀疏且有平台時間錨點的回放，每五分鐘影片位置補取一張。這批補取依平台時間索引，供回看，不計作已辨讀的選區報票。半小時批次涵蓋 19 路來源、21 個回放片段，共擷取 7,557 張。原有每分鐘取樣也一併收錄。2026 直播採集對每路來源維持一條解碼連線，每五秒影片時間留一張。收到截圖時另記本機觀測時間。直播中斷後重新連線，網站輪詢使用各自間隔。取樣頻率與同一選區出現在畫面上的頻率會隨播報輪播和串流狀態而異。

## 重跑

```sh
mkdir -p scratch/dense5/analysis
node scripts/research/five-second-offsets.ts scratch/dense5/analysis/sources.json > scratch/dense5/offsets.txt
node scripts/research/capture.ts --sources scratch/dense5/analysis/sources.json --out scratch/dense5 \
  --offsets "$(cat scratch/dense5/offsets.txt)" --concurrency 8
TALLY_OCR_THREADS=2 node scripts/research/ocr.ts --dir scratch/dense5
cp data/research/2022/population.json scratch/dense5/analysis/population.json
cp data/research/2022/five-second-reviews.json scratch/dense5/analysis/reviews.json
node scripts/research/analyze.ts --dir scratch/dense5 --data scratch/dense5/analysis
node scripts/research/publish-expansion.ts scratch/dense5/analysis data/research/2022/five-second.json
```

補取六路全晚畫面時，使用同一來源清冊並傳給 `capture.ts`，指定 `--only cec-municipal-council,cec-county-council,udn,chinatimes,ftv-zan,pts-sign --interval 300 --out scratch/sweep`。將母體與來源清冊放進 `scratch/sweep/analysis` 後，使用 `analyze.ts --dir scratch/sweep --data scratch/sweep/analysis`，再用 `publish-expansion.ts scratch/sweep/analysis data/research/2022/coverage-sweep.json` 匯出。

針對各個回放再跑連續半小時的取樣時，可用同一來源清冊以及新增的兩路回放。預設以預估的 18:00 為中心，重傳的中視以既有回放定位取樣，較早結束或較晚開始的影片取可用區段。

```sh
mkdir -p scratch/sequence/analysis
jq -cs '{sources: (map(.sources) | add)}' scratch/dense5/analysis/sources.json \
  data/research/2022/additional-feeds.json > scratch/sequence/analysis/sources.json
node scripts/research/capture-sequence.ts scratch/sequence scratch/sequence/analysis/sources.json
cp data/research/2022/population.json scratch/sequence/analysis/population.json
```

`capture-sequence.ts` 用每個回放片段獨立的持續解碼連線，每隔約五秒存一張，影片定位依實際解碼時間戳取至秒。可選用 `--vaapi /dev/dri/renderD128` 加速，失敗後改用 CPU 重試。半小時加密批次每六張選一張做 OCR。可複製其選樣行的 `captures.jsonl` 至另一個暫存目錄並執行 `ocr.ts --dir`，再把輸出的 `ocr.jsonl` 放回原擷取目錄。對全部擷取記錄執行 `analyze.ts --dir scratch/sequence --data scratch/sequence/analysis`，並以 `publish-expansion.ts scratch/sequence/analysis data/research/2022/five-second-sequences.json` 匯出。每張截圖仍可回查。尚待 OCR 的畫面不算已辨讀票數，只有平台開始時間的則標為推算。

準備網站圖片時，在已保存原始擷取紀錄的環境，將早期研究、臺北回放、加密、五秒擷取與全晚補取的 `captures.jsonl` 路徑提供給 `node scripts/research/prepare-frame-images.ts scratch/frame-images <manifest ...>`。它核對原圖雜湊，再建立顯示尺寸的 WebP。 `npm run build` 只上架可對應到時間點或票數證據的圖檔。原圖、影片與 OCR 原文留在 `scratch/`。乾淨的 Git checkout 仍能建置時間索引及回放連結，另開工作樹部署時，可將 `TALLY_FRAME_IMAGE_DIR` 指向已有的 WebP 目錄，或在本機從擷取紀錄重建。

## 各頻道堆疊折線

比較圖使用固定共同候選人，選取的組合可以同時出現在每個來源各自的證據畫面上。優先保留有最少畫面之來源的候選人觀測量。每個來源在各自的畫面鐘時間繪圖，同分鐘的樣本可並看。圖例的顯示開關保留候選人組合及坐標刻度。比例以共同候選人的票數小計為分母。點選圓點可看原始畫面鐘、候選人明細、截圖和原片定位。虛線只連接已複核的圓點。

臺北市長的 19:49 與 19:54 同分鐘比對，補收了台視影片 14050、14345 秒及中視影片 11370、11500 秒的四張模型目視複核畫面。中選會取自既有已複核的 13801、14071 秒位置。模型目視及來源紀錄收在 `data/research/2022/aligned-panels.json`。

後續補上臺北市長 17:54、17:59、18:03、19:00 四個分鐘的跨台目視複核，以及各來源獨有時刻的畫面。紀錄保留原片位置與畫面鐘，見 `data/research/2022/more-reviewed-panels.json`。

來源標誌來自[台視](https://www.ttv.com.tw/group/images/ttvlogo_fb.jpg)、[中視](https://www.ctv.com.tw/Cms_Data/Sites/CTV4/Files/images/favicon-32x32.ico)與[中選會](https://web.cec.gov.tw/central)的官方網站，供辨識各條折線來源。

臺北市長的折線圖另納入 TVBS、華視、三立、中天、東森新聞、寰宇新聞、年代與壹電視。新增來源沿用臺北回放三個來源共有的候選人組合，每個圓點都需同一畫面有這組候選人的票數、選區及畫面鐘。新增目視複核紀錄見 `data/research/2022/extra-channel-panels.json`。八家新增來源的標誌取自各自的開票畫面。

### 臺北市長十分鐘補取

2022 年 11 月 26 日以畫面鐘 16:10–20:00 為目標。每筆需要在同一張擷取畫面核對臺北市長票欄、蔣萬安與陳時中的票數，以及播出時間。從既有原片擷取與新補取的畫面中選取，先用 OCR 或圖樣比對找候選畫面，再由模型目視核對。公開的複核記錄見 `data/research/2022/ten-minute-panels.json`。部署只包含顯示尺寸的證據截圖，原始擷取檔與候選畫面留在本機。

最長間隔含目標區間起點至首筆與末筆至終點，依各畫面實際報時的精度計算。中選會 17:18 起的最長間隔為 9 分鐘。更早的已查臺北市長輪播畫面把兩位候選人分開，保留在逐時截圖供查閱。年代的回放在 20:00 以前就結束，截至最後一筆 18:50:54 的最長間隔是 10 分鐘。寰宇部分區段播放廣告或其他節目，最長缺口 23 分鐘。台視、中視、華視、三立、TVBS、壹電視、中天與東森新聞在整個目標區間內的最長間隔皆為 10 分鐘。
