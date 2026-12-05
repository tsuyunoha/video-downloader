import ctypes
from pathlib import Path
from config import choose_download_dir
from metadata import get_metadata
from protocol import read_message, send_message
from downloads import (
    tasks,
    tasks_lock,
    start_task,
    control_task,
    stop_process,
)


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
