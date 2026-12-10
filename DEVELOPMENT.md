# Development Notes

## 1. Native Messaging Host 打包

### 如果有修改 `native/host.py`，需要重新打包，產生新版 `host.exe`

在專案根目錄執行 `.\build_native.ps1` 即可。
重新打包後，Chrome 才能使用最新版本的 host.exe。

### 打包流程

1. 停止目前運作中的 `host.exe`。
2. 腳本自動切換至 `native/`。
3. 使用 PyInstaller 打包 `host.py`。
4. 產生新版 `native/dist/host.exe`。

### 注意事項

- 修改 `host.py`：需要重新打包。
- 修改 Chrome Extension 前端：不需要重新打包。
- 如果 Native Messaging 註冊位置使用其他 EXE 路徑，還需要更新部署位置。

### 打包工具

- Python
- PyInstaller

## 2. yt-dlp 核心下載指令

### 指令

```powershell
yt-dlp -P "下載位置" -o "%(title)s [%(resolution)s].%(ext)s" "影片網址"
```

### 參數說明

| 參數             | 功能                 |
| ---------------- | -------------------- |
| `yt-dlp`         | 解析影片資訊及下載   |
| `-P`             | 指定影片下載目錄     |
| `-o`             | 設定下載檔案名稱格式 |
| `%(title)s`      | 影片標題             |
| `%(resolution)s` | 影片解析度           |
| `%(ext)s`        | 檔案副檔名           |

### 範例輸出

```text
影片名稱 [1920x1080].mp4
```
