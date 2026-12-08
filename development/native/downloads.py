import re
import subprocess
import threading
from pathlib import Path
from urllib.parse import urlparse
from protocol import send_message

from config import (
    OUTPUT_FORMAT,
    YT_DLP,
    FFMPEG,
    FFPROBE,
    get_download_dir,
)

tasks_lock = threading.Lock()
tasks = {}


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
        "eta": number(eta),
    }


def add_video_resolution(file_path):
    if not file_path:
        return file_path

    path = Path(file_path)

    if not path.is_file():
        return file_path

    result = subprocess.run(
        [
            FFPROBE,
            "-v",
            "error",
            "-select_streams",
            "v:0",
            "-show_entries",
            "stream=width,height",
            "-of",
            "csv=p=0:s=x",
            str(path),
        ],
        capture_output=True,
        text=True,
        creationflags=subprocess.CREATE_NO_WINDOW,
    )

    resolution = result.stdout.strip()

    if not re.fullmatch(r"\d+x\d+", resolution):
        return file_path

    new_path = path.with_name(f"{path.stem} [{resolution}]{path.suffix}")

    if new_path == path or new_path.exists():
        return file_path

    path.rename(new_path)

    return str(new_path)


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

    if isinstance(title, str) and title.strip():
        safe_title = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", title.strip())
        output_format = f"{safe_title}.%(ext)s"
    else:
        output_format = "%(title)s.%(ext)s"

    command = [
        YT_DLP,
        "--ffmpeg-location",
        FFMPEG,
        "--encoding",
        "utf-8",
        "-P",
        str(download_dir),
        "-o",
        output_format,
        "--merge-output-format",
        "mp4",
        "--newline",
        "--print",
        "after_move:FILEPATH:%(filepath)s",
        "--progress",
        "--progress-template",
        "download:PROGRESS:%(progress._percent_str)s|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s",
        "--",
        url,
    ]

    if cookie:
        command[1:1] = ["--add-header", f"Cookie:{cookie}"]

    if format_id:
        hostname = urlparse(url).hostname

        if hostname in (
            "youtube.com",
            "www.youtube.com",
            "m.youtube.com",
            "youtu.be",
            "music.youtube.com",
        ):
            command[1:1] = ["-f", f"{format_id}+ba[ext=m4a]/{format_id}+ba/{format_id}"]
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
                current_command[1:1] = ["--impersonate", "chrome", "--referer", referer]

            process = subprocess.Popen(
                current_command,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                encoding="utf-8",
                errors="replace",
                creationflags=subprocess.CREATE_NO_WINDOW,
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
                        send_message(
                            {"type": "DOWNLOAD_PROGRESS", "taskId": task_id, **progress}
                        )

            process.wait()
            stderr = "\n".join(output_lines)

            with tasks_lock:
                task["process"] = None
                active = task["status"] == "downloading"

            if not active:
                return

            if process.returncode == 0:
                break

            if (
                attempt == 0
                and referer
                and re.search(
                    r"(?:HTTP Error 403|403 Forbidden|status code 403)",
                    stderr,
                    re.IGNORECASE,
                )
            ):
                continue

            break

        if process.returncode == 0 and file_path:
            try:
                file_path = add_video_resolution(file_path)
            except OSError:
                pass

        with tasks_lock:
            task["process"] = None
            status = task["status"]

            if status == "downloading":
                success = process.returncode == 0
                task["status"] = "completed" if success else "failed"
            else:
                return

        send_message(
            {
                "type": "DOWNLOAD_COMPLETE",
                "taskId": task_id,
                "success": success,
                "filePath": file_path if success else None,
                "message": (
                    "影片下載完成！" if success else stderr[-1000:] or "下載失敗"
                ),
            }
        )

    except OSError as error:
        with tasks_lock:
            task["process"] = None
            if task["status"] != "downloading":
                return
            task["status"] = "failed"

        send_message(
            {
                "type": "DOWNLOAD_COMPLETE",
                "taskId": task_id,
                "success": False,
                "message": str(error),
            }
        )


def stop_process(process):
    if process.poll() is not None:
        return

    subprocess.run(
        ["taskkill", "/PID", str(process.pid), "/T", "/F"],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        creationflags=subprocess.CREATE_NO_WINDOW,
    )


def start_task(
    task_id,
    url,
    title=None,
    height=None,
    format_id=None,
    referer=None,
    cookie=None,
    width=None,
):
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
            "width": width,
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
            "thread": None,
        }

    thread = threading.Thread(
        target=download_in_background, args=(task_id,), daemon=True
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
            target=download_in_background, args=(task_id,), daemon=True
        )
        task["thread"] = new_thread

    new_thread.start()
    return True, "已繼續下載", "downloading"
