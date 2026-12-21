# 完整資料格式

PNG 的 `iTXt` 區塊，關鍵字 `onenote-mindmap`，未壓縮的 UTF-8 JSON。`read --json` 輸出的 `data` 就是這份資料，改好後可直接交給 `build`。

| 欄位 | 說明 |
|---|---|
| `v` | 固定為 1 |
| `layout` | `both` 左右展開，`right` 只向右展開 |
| `theme` | `calm`、`soft`、`earth`、`blue`、`mono`。標準配色沒有這個欄位 |
| `hideNotes` | `true` 時備註只顯示圖示 |
| `root` | 中心主題節點。`multi` 為 `true` 時是看不見的容器，它的 `children` 才是各個中心主題 |
| `multi` | `true` 時一張圖有多個中心主題（1.7 版起）。關聯線編號仍從容器算起，容器是 0 |
| `rels` | 關聯線陣列：`from`、`to`、`text` |

節點欄位，除了 `text` 都可省略：

| 欄位 | 說明 |
|---|---|
| `text` | 文字，換行用 `\n` |
| `children` | 下一層節點 |
| `color` | `#RRGGBB`。下層沒有指定時沿用上層 |
| `side` | `L` 或 `R`，只用在第一層分支 |
| `pos` | `{x, y}`，手動拖過的位置，以上一層節點的中心為原點，單位是像素 |
| `collapsed` | `true` 表示收合 |
| `note` / `task` / `tags` | 備註文字 / `todo` 或 `done` / 標籤陣列 |
| `icons` | 節點圖示陣列（1.8 版起），值為 `todo`（待辦事項）、`star`（重要）、`important`（必要）。沒有圖示時不寫這個欄位 |
| `link` / `web` | 主要連結 / 同一 OneNote 頁面的網頁版連結 |
| `img` | `{src, w, h}`，`src` 是 data URI，支援 png、jpeg、gif、webp |

`rels` 的 `from` 與 `to` 是節點編號：中心主題是 0，之後由上而下、先往內層再往下一個分支依序加 1。直接在 JSON 增刪節點時，後面的編號都會改變，必須一起更新。改用大綱加 `--keep` 可以避免這個問題。

另一個 `onenote-mindmap-links` 區塊記錄連結節點在圖上的位置，由 `build` 自動產生，不要手動修改。
