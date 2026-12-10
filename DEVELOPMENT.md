# Development Notes

## Native Messaging Host

### 如果有修改 `native/host.py`，需要重新打包，產生新版 `host.exe`

在專案根目錄執行 .\build_native.ps1 即可
重新打包後，Chrome 才能使用最新版本的 host.exe。

### 打包流程

1. 停止目前運作中的 `host.exe`。
2. 進入 `native/`。
3. 使用 PyInstaller 打包 `host.py`。
4. 產生新版 `native/dist/host.exe`。

### 注意事項

- 修改 `host.py`：需要重新打包。
- 修改 Chrome Extension 前端：不需要重新打包。
- 如果 Native Messaging 註冊位置使用其他 EXE 路徑，還需要更新部署位置。

### 打包工具

- Python
- PyInstaller
