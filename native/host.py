from config import choose_download_dir
from metadata import get_metadata
from protocol import read_message, send_message
from file_handler import open_file

from downloads import (
    tasks,
    tasks_lock,
    start_task,
    control_task,
    stop_process,
)


def main():
    while True:
        message = read_message()
        if message is None:
            break

        request_id = message.get("requestId")
        message_type = message.get("type")

        if message_type == "PING":
            send_message(
                {
                    "type": "PONG",
                    "requestId": request_id,
                    "success": True,
                    "message": "Python 連線成功！",
                }
            )

        elif message_type == "GET_METADATA":
            success, text, metadata = get_metadata(
                message.get("url", ""), message.get("referer")
            )

            send_message(
                {
                    "type": "METADATA_RESULT",
                    "requestId": request_id,
                    "success": success,
                    "message": text,
                    "metadata": metadata,
                }
            )

        elif message_type == "CHOOSE_DOWNLOAD_DIR":
            success, text, path = choose_download_dir()

            send_message(
                {
                    "type": "DOWNLOAD_DIR_RESULT",
                    "requestId": request_id,
                    "success": success,
                    "message": text,
                    "downloadDir": path,
                }
            )

        elif message_type == "OPEN_FILE":
            success, text = open_file(message.get("filePath"))

            send_message(
                {
                    "type": "OPEN_FILE_RESULT",
                    "requestId": request_id,
                    "success": success,
                    "message": text,
                }
            )

        elif message_type == "DOWNLOAD":
            task_id = request_id
            success, text = start_task(
                task_id,
                message.get("url", ""),
                message.get("title"),
                message.get("height"),
                message.get("formatId"),
                message.get("referer"),
                message.get("cookie"),
                message.get("width"),
            )

            send_message(
                {
                    "type": "DOWNLOAD_STARTED",
                    "requestId": request_id,
                    "taskId": task_id,
                    "success": success,
                    "message": text,
                }
            )

        elif message_type in ("PAUSE", "RESUME", "CANCEL"):
            success, text, status = control_task(message.get("taskId"), message_type)

            send_message(
                {
                    "type": "DOWNLOAD_CONTROL",
                    "requestId": request_id,
                    "taskId": message.get("taskId"),
                    "success": success,
                    "status": status,
                    "message": text,
                }
            )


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
