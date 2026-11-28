# 開票畫面觀測站 Logo

沿用 observe.tw 家族（網站雷達、live）的「開口觀測環＋橘色焦點點」。環內是寫到第五筆的「正」字：中選會《投開票所工作人員手冊》規定記票員「按『正』字筆劃順序記錄，每票劃 1 筆，每一『正』字 5 票」。最後一筆以橘色畫到一半，代表「這一票正在記」——本站回放的是開票進行中的畫面，不是最終結果。正式中文名稱使用「開票畫面觀測站」。

## 檔案

- `logo-horizontal-{dark,light,black,white}.svg`：橫式字標，網站頁首、報告。
- `logo-stacked-{dark,light,black,white}.svg`：直式組合，封面、海報。
- `logo-mark-{dark,light,black,white}.svg`：獨立圖標，頭像、浮水印。
- `dark` 供深色背景（霧白＋觀測橘），`light` 供淺色背景（炭黑＋赭橘）；SVG 均為透明背景。`black`、`white` 為單色版，橘色筆畫與圓點改為同色。
- 深淺兩組各附 4 倍透明 PNG。
- `favicon.svg`、`favicon.ico`（16/32/48/64）：加粗線條、炭黑圓角底的小尺寸版本，不含字標。
- `app-icon.svg`、`icon-192.png`、`icon-512.png`、`apple-touch-icon.png`：滿版炭黑底，由平台裁切圓角。

## 使用規範

1. 保留長寬比；不加陰影、漸層，不更換橘色筆畫與圓點的顏色，也不要把半筆補成完整的「正」。
2. 四周至少保留圖標寬度 1/8 的淨空。
3. 16–32px 使用 `favicon`，不放字標。
4. 深底：霧白 `#EDEDED`、觀測橘 `#FB923C`；淺底：炭黑 `#18181B`、赭橘 `#C2410C`。
5. 與可讀站名重複的裝飾圖標使用空白替代文字。

字標採 Noto Serif CJK TC SemiBold，已轉為向量路徑，不需安裝字型；授權見 `FONT-LICENSE.txt`。

重產：`python scripts/brand-assets.py [NotoSerifCJK-SemiBold.ttc 路徑]`，需要 fontTools、Pillow、rsvg-convert。
