import json
import struct
import subprocess
import sys
import threading
from pathlib import Path
from urllib.parse import urlparse

DOWNLOAD_DIR = Path(r"E:\1Download")
OUTPUT_FORMAT = "%(title)s [%(resolution)s].%(ext)s"
output_lock = threading.Lock()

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

def download_video(url):
    parsed = urlparse(url)

    if parsed.scheme not in ("http", "https"):
        return {
            "success": False,
            "message": "無效的影片網址"
        }

    DOWNLOAD_DIR.mkdir(parents=True, exist_ok=True)

    command = [
        r"C:\Users\Public\AppData\Local\Microsoft\WinGet\Packages\yt-dlp.yt-dlp_Microsoft.Winget.Source_8wekyb3d8bbwe\yt-dlp.exe",
        "-P", str(DOWNLOAD_DIR),
        "-o", OUTPUT_FORMAT,
        "--",
        url
    ]

    try:
        result = subprocess.run(
            command,
            capture_output=True,
            text=True,
            errors="replace",
            creationflags=subprocess.CREATE_NO_WINDOW
        )

        if result.returncode == 0:
            return {
                "success": True,
                "message": "影片下載完成！"
            }

        return {
            "success": False,
            "message": result.stderr[-1000:] or "下載失敗"
        }

    except OSError as error:
        return {
            "success": False,
            "message": str(error)
        }

def download_in_background(url, request_id):
    result = download_video(url)

    result["requestId"] = request_id
    result["type"] = "DOWNLOAD_COMPLETE"

    send_message(result)

def main():
    while True:
        message = read_message()

        if message is None:
            break

        request_id = message.get("requestId")

        if message.get("type") == "PING":
            send_message({
                "requestId": request_id,
                "success": True,
                "message": "Python 連線成功！"
            })

        elif message.get("type") == "DOWNLOAD":
            url = message.get("url", "")

            thread = threading.Thread(
                target=download_in_background,
                args=(url, request_id),
                daemon=True
            )

            thread.start()

            send_message({
                "requestId": request_id,
                "type": "DOWNLOAD_STARTED",
                "success": True,
                "message": "已開始背景下載"
            })

if __name__ == "__main__":
    main()
