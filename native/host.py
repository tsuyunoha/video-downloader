import json
import struct
import subprocess
import sys
import threading
from pathlib import Path
from urllib.parse import urlparse

DOWNLOAD_DIR = Path(r"E:\1Download")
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

    values = line.removeprefix("PROGRESS:").strip().split("|", 4)

    if len(values) != 5:
        return None

    percent, downloaded, total, speed, eta = values

    def number(value):
        try:
            return float(value) if value not in ("NA", "None", "") else None
        except ValueError:
            return None

    return {
        "percent": number(percent.strip().replace("%", "")),
        "downloaded": number(downloaded),
        "total": number(total),
        "speed": number(speed),
        "eta": number(eta)
    }

def get_metadata(url):
    if urlparse(url).scheme not in ("http", "https"):
        return False, "無效的影片網址", None

    command = [
        YT_DLP,
        "--dump-single-json",
        "--skip-download",
        "--no-playlist",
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

        if result.returncode != 0:
            return False, result.stderr.strip()[-500:], None

        info = json.loads(result.stdout)

        metadata = {
            "title": info.get("title"),
            "width": info.get("width"),
            "height": info.get("height"),
            "resolution": info.get("resolution")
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

    output_format = OUTPUT_FORMAT

    if isinstance(title, str) and title.strip():
        filename = title.strip()

        if isinstance(height, int) and height > 0:
            filename += f" [{height}p]"

        output_format = filename.replace("%", "%%") + ".%(ext)s"

    command = [
        YT_DLP,
        "-P", str(DOWNLOAD_DIR),
        "-o", output_format,
        "--newline",
        "--progress",
        "--progress-template",
        "download:PROGRESS:%(progress._percent_str)s|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.speed)s|%(progress.eta)s",
        "--",
        url
    ]

    try:
        DOWNLOAD_DIR.mkdir(parents=True, exist_ok=True)

        process = subprocess.Popen(
            command,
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

        for line in process.stdout:
            line = line.strip()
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

def start_task(task_id, url, title=None, height=None):
    if urlparse(url).scheme not in ("http", "https"):
        return False, "無效的影片網址"

    with tasks_lock:
        if task_id in tasks:
            return False, "任務已存在"

        tasks[task_id] = {
            "url": url,
            "title": title,
            "height": height,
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
                message.get("url", "")
            )

            send_message({
                "type": "METADATA_RESULT",
                "requestId": request_id,
                "success": success,
                "message": text,
                "metadata": metadata
            })

        elif message_type == "DOWNLOAD":
            task_id = request_id
            success, text = start_task(
                task_id,
                message.get("url", ""),
                message.get("title"),
                message.get("height")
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
    main()
