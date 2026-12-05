import json
import tkinter as tk
from pathlib import Path
from tkinter import filedialog

DEFAULT_DOWNLOAD_DIR = Path(r"E:\1Download")
SETTINGS_FILE = Path(__file__).resolve().parent / "settings.json"

OUTPUT_FORMAT = "%(title)s [%(resolution)s].%(ext)s"
YT_DLP = r"C:\Users\Public\AppData\Local\Microsoft\WinGet\Packages\yt-dlp.yt-dlp_Microsoft.Winget.Source_8wekyb3d8bbwe\yt-dlp.exe"


def get_download_dir():
    if SETTINGS_FILE.exists():
        settings = json.loads(SETTINGS_FILE.read_text(encoding="utf-8"))
        path = settings.get("downloadDir")
        if isinstance(path, str) and Path(path).is_dir():
            return Path(path)

    return DEFAULT_DOWNLOAD_DIR


def choose_download_dir():
    current_dir = get_download_dir()

    root = tk.Tk()
    root.withdraw()
    root.attributes("-topmost", True)

    try:
        selected = filedialog.askdirectory(
            title="選擇下載位置",
            initialdir=str(current_dir),
            parent=root,
            mustexist=True
        )
    finally:
        root.destroy()

    if not selected:
        return True, "已取消選擇", str(current_dir)

    SETTINGS_FILE.write_text(
        json.dumps({"downloadDir": selected}, ensure_ascii=False, indent=2),
        encoding="utf-8"
    )

    return True, "下載位置已更新", selected
