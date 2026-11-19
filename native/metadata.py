import json
import re
import subprocess
from urllib.parse import urlparse

from config import YT_DLP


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
