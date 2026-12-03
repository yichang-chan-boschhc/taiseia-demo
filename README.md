# TaiSEIA Demo

TaiSEIA Device Setting 瀏覽器操作介面，支援：

- Query Mode / Control Mode
- Web Serial COM Port 連線
- 9600 8N1 預設串口參數
- TaiSEIA 查詢與控制命令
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
