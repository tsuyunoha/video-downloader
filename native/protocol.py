import json
import struct
import sys
import threading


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
