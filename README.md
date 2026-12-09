# TaiSEIA Demo

TaiSEIA Device Setting 瀏覽器操作介面，支援：

- Query Mode / Control Mode
- Service ID 說明分頁：依提供的對照表查閱 ID、讀寫權限與參數，支援搜尋
- Web Serial COM Port 連線
- 9600 8N1 預設串口參數
- TaiSEIA 查詢與控制命令
- Get Data 固定送出註冊設備資料：`06 00 00 FF FF 06`（最後一個 byte 為 XOR）；下拉選單由旁邊的 Send 送出
- 設備註冊回覆解析：依封包長度等待完整資料並驗證 XOR，兼容舊格式
- Device ID 對照：0 空調機、4 除濕機、14 全熱交換器；未列出的 ID 顯示原始數值
- 完整狀態回覆不會覆寫設備註冊資訊欄位
- 自訂六位元組 HEX 封包
- Request / Response 時間戳記錄
- 電腦與手機響應式版面

## 開啟方式

因為 Web Serial 需要安全網頁環境，請不要直接雙擊 `index.html`。在本資料夾執行：

```powershell
python -m http.server 8000
```

再使用 Chrome 或 Edge 開啟：

```text
http://localhost:8000
```

按 `Open` 後選擇實體串口。預設通訊參數為 `9600, 8, None, 1`。

Service ID 說明僅供查閱，不會送出命令；可讀寫項目分別顯示讀取 ID 和加上 `0x80` 的寫入 ID。原圖未註明的讀寫權限會顯示「未標示」，不會推測寫入 ID。實際支援的功能及參數請以設備規格為準。
