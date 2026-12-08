import ctypes
from pathlib import Path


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
