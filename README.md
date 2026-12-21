# 2026 台中國際插畫博覽會｜逛展導覽（iPhone 版）

純靜態網頁，可直接部署到 GitHub Pages。不需要建置工具。

## 功能
- **向量互動地圖**：整個展場（A／B／C 區、廁所、服務台、集章站、舞台、柱子）都是即時繪製的 SVG，放多大都清晰。直接點攤位格子就會跳出品牌資訊。
  - 依縮放程度切換：全覽只顯示攤位號，放大到 0.7 倍顯示攤位號＋品牌 icon，1.6 倍再加品牌名。品牌 icon 只載入畫面上看得到的格子。
  - 格子顏色沿用官方導覽圖的國別色（日本、韓國、泰國、港澳、新馬、國際其他）。
  - 「場館設施」圖層（可開關）：依臺中國際會展中心一樓平面圖（2024.10 版），以柱子網格對位，標出展區外圍的廁所、無障礙／親子廁所、哺乳室、醫務室、館方服務台、入口門廳、餐飲區、便利超商。位置僅供參考，以現場為準。
- **攤位搜尋**：共 491 攤，可用品牌名或攤位號（如 `B-702`）搜尋，並篩選分區、收藏、有清單、未逛。
- **收藏／已逛**：在地圖上，格子右上角的折角標記收藏（金色 ★）或想買（粉紅色，顯示件數），已逛的格子會變淡，右下角標灰色 ✓。
- **購物清單**：每個攤位都能新增商品，可附照片（選填）、品名、單價、數量、備註，也可勾選「已購買」。
  - 照片會壓縮成長邊 1280px 的 JPEG，存在手機的 IndexedDB。
  - 清單頁會加總想買、已買與預算，商品依攤位順序排列，可當作逛展路線。
  - 可分享文字清單，也可匯出／匯入 JSON 備份（含照片）。
- **離線**：有 Service Worker。「更多 → 下載離線資料」會把 450 多個品牌圖示存進手機。
- **直接定位**：網址加 `?b=A-805`，開啟時會直接跳到該攤位。

## 檔案
```
index.html  style.css  app.js  sw.js  manifest.webmanifest  .nojekyll
data/booths.js     ← 攤位清單（window.BOOTHS：booth、zone、name、url、img）
data/booths.json   ← 同一份資料，方便人工檢查
data/layout.js     ← 地圖版面（window.LAYOUT：每攤格子座標 cells、顏色 col、地標 marks、柱子 pillars、集章站 stamps、分區範圍 zones）
images/exhibitors/ex_###.jpg     ← 品牌圖示
images/icon-*.png                ← 主畫面圖示
```

## 資料來源與準確度
- 攤位號和名稱來自官方 GUIDEMAP 導覽圖（OCR 後逐筆人工校正）。
- 地圖格子是從導覽圖原檔（4499×8494）自動偵測色塊、依攤位號切分，複雜區塊再手動校正。座標單位是原圖平面區的像素（寬 3717）。
- 官網名單 457 家已全部對到攤位（2026-12-21 稽核：ID 與名稱逐字一致），可連到官方介紹頁。另外 34 攤只出現在導覽圖上，沒有官網頁面也沒有圖示。
- 官網有 3 家（A-707 Ngaew Ngaew、B-407 咕咕嘎嘎、C-427 花畫室 Huahuas）沒有品牌 logo，地圖上改顯示品牌名。
- 要修正名稱：編輯 `data/booths.js`（JSON 前面多了 `window.BOOTHS=`）。要修正格子位置：編輯 `data/layout.js` 的 `cells`，格式是 `"A-101": [[x0,y0,x1,y1]]`，L 形攤位可以放多個矩形。

## 部署到 GitHub Pages
1. 在 GitHub 建立 **Public** repo，例如 `illustration-taichung-2026`。
2. 進入 repo，點 **Add file → Upload files**，把這個資料夾裡的**所有內容**拖進去（包含 `data/`、`images/` 資料夾），然後按 Commit。
   - `.nojekyll` 是隱藏檔，拖曳時可能漏掉。漏了也沒關係，網站照常運作。
3. 到 **Settings → Pages**，Source 選 `Deploy from a branch`，Branch 選 `main`、資料夾選 `/ (root)`，按 Save。
4. 大約 1～2 分鐘後，開啟 `https://juonal.github.io/illustration-taichung-2026/`。

### 更新版本
如果改了 `app.js`、`style.css` 或資料，請把 `sw.js` 第二行的版本號（目前是 `it26-core-v7`）加 1，避免手機一直讀到舊快取。

## iPhone 使用建議
- 進場前在 Wi-Fi 下打開網頁，到「更多」按一次「下載離線資料」。
- 用 Safari 的「分享 → 加入主畫面」，就能全螢幕開啟。**注意：主畫面 App 和 Safari 分頁的資料不互通**，請固定用同一個入口記錄。
- 資料只存在這支手機上。每天逛完可以「匯出備份」，存到「檔案」App 或 AirDrop。
