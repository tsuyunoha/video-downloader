import json
import struct
import sys


def read_message():
    raw_length = sys.stdin.buffer.read(4)

    if not raw_length:
        return None

    length = struct.unpack("=I", raw_length)[0]
    data = sys.stdin.buffer.read(length)

    return json.loads(data.decode("utf-8"))


def send_message(message):
    data = json.dumps(message).encode("utf-8")
    sys.stdout.buffer.write(struct.pack("=I", len(data)))
    sys.stdout.buffer.write(data)
    sys.stdout.buffer.flush()


if __name__ == "__main__":
    message = read_message()

    if message and message.get("type") == "PING":
        send_message({
            "success": True,
            "message": "Python 連線成功！"
        })
