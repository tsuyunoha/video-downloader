import json
import struct
import subprocess
import sys
import threading
import ctypes
import re
import tkinter as tk
from tkinter import filedialog
from pathlib import Path
from urllib.parse import urlparse

DEFAULT_DOWNLOAD_DIR = Path(r"E:\1Download")
SETTINGS_FILE = Path(__file__).resolve().parent / "settings.json"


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

OUTPUT_FORMAT = "%(title)s [%(resolution)s].%(ext)s"
YT_DLP = r"C:\Users\Public\AppData\Local\Microsoft\WinGet\Packages\yt-dlp.yt-dlp_Microsoft.Winget.Source_8wekyb3d8bbwe\yt-dlp.exe"

output_lock = threading.Lock()
tasks_lock = threading.Lock()
tasks = {}

def read_message():
    raw_length = sys.stdin.buffer.read(4)
    if not raw_length:
        return None

    length = struct.unpack("=I", raw_length)[0]
    data = sys.stdin.buffer.read(length)
    return json.loads(data.decode("utf-8"))

def send_message(message):
    data = json.dumps(message).encode("utf-8")
    with output_lock:
        sys.stdout.buffer.write(struct.pack("=I", len(data)))
        sys.stdout.buffer.write(data)
        sys.stdout.buffer.flush()

def parse_progress(line):
    if not line.startswith("PROGRESS:"):
        return None

    values = line.removeprefix("PROGRESS:").strip().split("|", 5)

    if len(values) != 6:
        return None

    percent, downloaded, total, estimated_total, speed, eta = values

    def number(value):
        try:
            return float(value) if value not in ("NA", "None", "") else None
        except ValueError:
            return None

    return {
        "percent": number(percent.strip().replace("%", "")),
        "downloaded": number(downloaded),
        "total": number(total) or number(estimated_total),
        "speed": number(speed),
        "eta": number(eta)
    }

def get_metadata(url, referer=None):
    if urlparse(url).scheme not in ("http", "https"):
        return False, "無效的影片網址", None

    command = [
        YT_DLP,
        "--dump-single-json",
        "--skip-download",
        "--no-playlist",
        "--extractor-args", "generic:impersonate",
        "--",
        url
    ]

    try:
        result = subprocess.run(
            command,
            capture_output=True,
            text=True,
            errors="replace",
            timeout=30,
            creationflags=subprocess.CREATE_NO_WINDOW
        )

        if (
            result.returncode != 0
            and "403" in result.stderr
            and isinstance(referer, str)
            and urlparse(referer).scheme in ("http", "https")
        ):
            retry_command = command[:-2] + [
                "--impersonate", "chrome",
                "--referer", referer,
                "--",
                url
            ]

            result = subprocess.run(
                retry_command,
                capture_output=True,
                text=True,
                errors="replace",
                timeout=30,
                creationflags=subprocess.CREATE_NO_WINDOW
            )

        if result.returncode != 0:
            return False, result.stderr.strip()[-500:], None

        info = json.loads(result.stdout)

        formats = []

        for fmt in info.get("formats") or []:
            height = fmt.get("height")
            format_id = fmt.get("format_id")

            if not isinstance(height, int):
                match = re.search(
                    r"[-_](\d{3,4})p\.mp4(?:[?#]|$)",
                    fmt.get("url") or "",
                    re.IGNORECASE
                )
                if match:
                    height = int(match.group(1))

            if not isinstance(height, int) or format_id is None:
                continue

            formats.append({
                "format_id": format_id,
                "height": height,
                "width": fmt.get("width")
            })

        formats.sort(key=lambda fmt: fmt["height"], reverse=True)

        metadata = {
            "title": info.get("title"),
            "width": info.get("width"),
            "height": info.get("height"),
            "resolution": info.get("resolution"),
            "formats": formats
        }

        return True, "取得影片資訊成功", metadata

    except (OSError, subprocess.TimeoutExpired, ValueError) as error:
        return False, str(error), None

def download_in_background(task_id):
    with tasks_lock:
        task = tasks[task_id]
        url = task["url"]
        title = task["title"]
        height = task["height"]
        format_id = task["format_id"]
        download_dir = task["download_dir"]
        referer = task["referer"]
        cookie = task["cookie"]

    output_format = OUTPUT_FORMAT

    if (
        (urlparse(url).hostname or "").endswith(".v.anime1.me")
        and isinstance(title, str)
        and title.strip()
    ):
        safe_title = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", title.strip())
        output_format = f"{safe_title} [%(resolution)s].%(ext)s"

    command = [
        YT_DLP,
        "-P", str(download_dir),
        "-o", output_format,
        "--merge-output-format", "mp4",
        "--newline",
        "--print", "after_move:FILEPATH:%(filepath)s",
        "--progress",
        "--progress-template",
        "download:PROGRESS:%(progress._percent_str)s|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s",
        "--",
        url
    ]

    if cookie:
        command[1:1] = [
            "--add-header", f"Cookie:{cookie}"
        ]

    if format_id:
        hostname = urlparse(url).hostname

        if hostname in (
            "youtube.com",
            "www.youtube.com",
            "m.youtube.com",
            "youtu.be",
            "music.youtube.com"
        ):
            command[1:1] = [
                "-f",
                f"{format_id}+ba[ext=m4a]/{format_id}+ba/{format_id}"
            ]
        else:
            command[1:1] = ["-f", str(format_id)]

    try:
        download_dir.mkdir(parents=True, exist_ok=True)

        stderr = ""
        file_path = None

        for attempt in range(2):
            with tasks_lock:
                if task["status"] != "downloading":
                    return

            current_command = command.copy()

            if attempt == 1:
                current_command[1:1] = [
                    "--impersonate", "chrome",
                    "--referer", referer
                ]

            process = subprocess.Popen(
                current_command,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                errors="replace",
                creationflags=subprocess.CREATE_NO_WINDOW
            )

            with tasks_lock:
                task["process"] = process
                should_stop = task["status"] != "downloading"

            if should_stop:
                stop_process(process)

            output_lines = []
            file_path = None

            for line in process.stdout:
                line = line.strip()

                if line.startswith("FILEPATH:"):
                    file_path = line.removeprefix("FILEPATH:")
                    continue

                output_lines.append(line)

                if len(output_lines) > 100:
                    output_lines.pop(0)

                progress = parse_progress(line)

                if progress is not None:
                    with tasks_lock:
                        active = task["status"] == "downloading"

                    if active:
                        send_message({
                            "type": "DOWNLOAD_PROGRESS",
                            "taskId": task_id,
                            **progress
                        })

            process.wait()
            stderr = "\n".join(output_lines)

            with tasks_lock:
                task["process"] = None
                active = task["status"] == "downloading"

            if not active:
                return

            if process.returncode == 0:
                break

            if attempt == 0 and referer and re.search(
                r"(?:HTTP Error 403|403 Forbidden|status code 403)",
                stderr,
                re.IGNORECASE
            ):
                continue

            break

        with tasks_lock:
            task["process"] = None
            status = task["status"]

            if status == "downloading":
                success = process.returncode == 0
                task["status"] = "completed" if success else "failed"
            else:
                return

        send_message({
            "type": "DOWNLOAD_COMPLETE",
            "taskId": task_id,
            "success": success,
            "filePath": file_path if success else None,
            "message": (
                "影片下載完成！"
                if success
                else stderr[-1000:] or "下載失敗"
            )
        })

    except OSError as error:
        with tasks_lock:
            task["process"] = None
            if task["status"] != "downloading":
                return
            task["status"] = "failed"

        send_message({
            "type": "DOWNLOAD_COMPLETE",
            "taskId": task_id,
            "success": False,
            "message": str(error)
        })

def stop_process(process):
    if process.poll() is not None:
        return

    subprocess.run(
        ["taskkill", "/PID", str(process.pid), "/T", "/F"],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        creationflags=subprocess.CREATE_NO_WINDOW
    )

def start_task(task_id, url, title=None, height=None, format_id=None, referer=None, cookie=None):
    if urlparse(url).scheme not in ("http", "https"):
        return False, "無效的影片網址"

    with tasks_lock:
        if task_id in tasks:
            old_task = tasks[task_id]

            if old_task["status"] != "cancelled":
                return False, "任務已存在"

            old_thread = old_task["thread"]

            if old_thread and old_thread.is_alive():
                return False, "上一個下載任務尚未結束"

        tasks[task_id] = {
            "url": url,
            "title": title,
            "height": height,
            "format_id": format_id,
            "download_dir": get_download_dir(),
            "referer": (
                referer
                if isinstance(referer, str)
                and urlparse(referer).scheme in ("http", "https")
                and urlparse(referer).netloc
                else None
            ),
            "cookie": cookie if isinstance(cookie, str) else None,
            "status": "downloading",
            "process": None,
            "thread": None
        }

    thread = threading.Thread(
        target=download_in_background,
        args=(task_id,),
        daemon=True
    )

    with tasks_lock:
        tasks[task_id]["thread"] = thread

    thread.start()
    return True, "已開始背景下載"

def control_task(task_id, action):
    with tasks_lock:
        task = tasks.get(task_id)
        if not task:
            return False, "找不到下載任務", None

        status = task["status"]

        if action == "PAUSE" and status == "downloading":
            task["status"] = "paused"
            process = task["process"]
            thread = task["thread"]
            next_status = "paused"

        elif action == "CANCEL" and status in ("downloading", "paused"):
            task["status"] = "cancelled"
            process = task["process"]
            thread = task["thread"]
            next_status = "cancelled"

        elif action == "RESUME" and status == "paused":
            process = None
            thread = task["thread"]
            next_status = "downloading"

        else:
            return False, "目前狀態無法執行此操作", status

    if action in ("PAUSE", "CANCEL"):
        if process:
            stop_process(process)
        return True, "操作成功", next_status

    # 等待上一個下載執行緒結束，避免同一影片重複下載。
    if thread:
        thread.join()

    with tasks_lock:
        if task["status"] != "paused":
            return False, "任務狀態已改變", task["status"]

        task["status"] = "downloading"
        new_thread = threading.Thread(
            target=download_in_background,
            args=(task_id,),
            daemon=True
        )
        task["thread"] = new_thread

    new_thread.start()
    return True, "已繼續下載", "downloading"

def open_file(file_path):
    if not file_path:
        return False, "沒有檔案路徑"

    path = Path(file_path).resolve()

    if not path.is_file():
        return False, "找不到檔案，可能已被移動或刪除"

    shell32 = ctypes.windll.shell32
    ole32 = ctypes.windll.ole32

    ole32.CoInitialize.restype = ctypes.c_long
    ole32.CoUninitialize.argtypes = []

    shell32.ILCreateFromPathW.argtypes = [ctypes.c_wchar_p]
    shell32.ILCreateFromPathW.restype = ctypes.c_void_p

    shell32.SHOpenFolderAndSelectItems.argtypes = [
        ctypes.c_void_p,
        ctypes.c_uint,
        ctypes.c_void_p,
        ctypes.c_uint
    ]
    shell32.SHOpenFolderAndSelectItems.restype = ctypes.c_long

    ole32.CoTaskMemFree.argtypes = [ctypes.c_void_p]

    result = ole32.CoInitialize(None)

    if result not in (0, 1):
        return False, f"COM 初始化失敗：{result}"

    try:
        pidl = shell32.ILCreateFromPathW(str(path))

        if not pidl:
            return False, "無法取得檔案位置"

        try:
            result = shell32.SHOpenFolderAndSelectItems(
                pidl, 0, None, 0
            )

            if result != 0:
                return False, f"無法選取檔案：{result}"

            return True, "已開啟並選取檔案"
        finally:
            ole32.CoTaskMemFree(pidl)
    finally:
        ole32.CoUninitialize()

def main():
    while True:
        message = read_message()
        if message is None:
            break

        request_id = message.get("requestId")
        message_type = message.get("type")

        if message_type == "PING":
            send_message({
                "type": "PONG",
                "requestId": request_id,
                "success": True,
                "message": "Python 連線成功！"
            })

        elif message_type == "GET_METADATA":
            success, text, metadata = get_metadata(
                message.get("url", ""),
                message.get("referer")
            )

            send_message({
                "type": "METADATA_RESULT",
                "requestId": request_id,
                "success": success,
                "message": text,
                "metadata": metadata
            })

        elif message_type == "CHOOSE_DOWNLOAD_DIR":
            success, text, path = choose_download_dir()

            send_message({
                "type": "DOWNLOAD_DIR_RESULT",
                "requestId": request_id,
                "success": success,
                "message": text,
                "downloadDir": path
            })

        elif message_type == "OPEN_FILE":
            success, text = open_file(
                message.get("filePath")
            )

            send_message({
                "type": "OPEN_FILE_RESULT",
                "requestId": request_id,
                "success": success,
                "message": text
            })

        elif message_type == "DOWNLOAD":
            task_id = request_id
            success, text = start_task(
                task_id,
                message.get("url", ""),
                message.get("title"),
                message.get("height"),
                message.get("formatId"),
                message.get("referer"),
                message.get("cookie")
            )

            send_message({
                "type": "DOWNLOAD_STARTED",
                "requestId": request_id,
                "taskId": task_id,
                "success": success,
                "message": text
            })

        elif message_type in ("PAUSE", "RESUME", "CANCEL"):
            success, text, status = control_task(
                message.get("taskId"),
                message_type
            )

            send_message({
                "type": "DOWNLOAD_CONTROL",
                "requestId": request_id,
                "taskId": message.get("taskId"),
                "success": success,
                "status": status,
                "message": text
            })

if __name__ == "__main__":
    try:
        main()
    finally:
        with tasks_lock:
            processes = [
                task["process"]
                for task in tasks.values()
                if task["process"] is not None
            ]

        for process in processes:
            stop_process(process)
