import { updateProgressBar } from "./popup-ui.js";

export function formatBytes(bytes) {
    if (bytes == null || !Number.isFinite(bytes)) return "未知";

    const units = ["B", "KiB", "MiB", "GiB"];
    let value = bytes;
    let unit = 0;

    while (value >= 1024 && unit < units.length - 1) {
        value /= 1024;
        unit++;
    }

    return `${value.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`;
}

export function getDownloadPercent(task) {
    return Number.isFinite(task?.percent)
        ? Math.max(0, Math.min(100, task.percent))
        : null;
}

export function getDownloadStatusLabel(status) {
    const labels = {
        starting: "正在建立下載任務...",
        paused: "已暫停",
        completed: "下載完成",
        cancelled: "已取消"
    };

    return labels[status] ?? null;
}

export function updateTaskView(view, task) {
    const {
        button,
        cancelButton,
        openFileButton,
        status,
        speed,
        progressBar
    } = view;

    button.disabled = false;
    button.hidden = false;
    cancelButton.hidden = true;

    openFileButton.hidden = task?.status !== "completed" || !task.filePath;

    const percent = getDownloadPercent(task);

    updateProgressBar(progressBar, percent);

    speed.textContent = task?.speed != null
        ? `速度：${formatBytes(task.speed)}/s`
        : "速度：—";

    switch (task?.status) {
        case "starting":
            button.textContent = "Starting...";
            button.disabled = true;
            status.textContent = getDownloadStatusLabel("starting");
            break;

        case "downloading": {
            button.textContent = "暫停";
            cancelButton.hidden = false;

            const percentage = percent !== null
                ? `${percent.toFixed(1)}%`
                : "進度未知";

            const size = task.downloaded != null
                ? `${formatBytes(task.downloaded)} / ${formatBytes(task.total)}`
                : "";

            status.textContent = `下載中 · ${percentage}${size ? ` · ${size}` : ""}`;
            break;
        }

        case "paused":
            button.textContent = "繼續";
            cancelButton.hidden = false;
            status.textContent = getDownloadStatusLabel("paused");
            break;

        case "completed":
            button.hidden = true;
            status.textContent = getDownloadStatusLabel("completed");
            break;

        case "failed":
            button.textContent = "Download";
            status.textContent = `下載失敗：${task.message?.trim().split("\n").pop() || "未知錯誤"}`;
            status.title = task.message || "";
            break;

        case "cancelled":
            button.textContent = "重新下載";
            status.textContent = getDownloadStatusLabel("cancelled");
            break;

        default:
            button.textContent = "Download";
            status.textContent = "尚未下載";
    }

    if (!view.qualityReady && !task?.status) {
        button.disabled = true;
        button.textContent = view.qualityFailed ? "Unavailable" : "Loading...";
    }
}

export async function sendDownloadAction(type, taskId) {
    const response = await chrome.runtime.sendMessage({
        type,
        taskId
    });

    if (!response?.success) {
        throw new Error(response?.message || "操作失敗");
    }

    return response;
}

export async function getTask(taskId) {
    const response = await chrome.runtime.sendMessage({
        type: "GET_DOWNLOADS"
    });

    return (response?.downloads || []).find(
        ([id]) => id === taskId
    )?.[1];
}

export function groupDownloadsByUrl(downloads) {
    const groups = new Map();

    for (const [taskId, task] of downloads) {
        const key = getDownloadGroupKey(task.url);

        if (!groups.has(key)) {
            groups.set(key, []);
        }

        groups.get(key).push([taskId, task]);
    }

    return groups;
}

export function getDownloadGroupKey(url) {
    const surritMatch = url.match(
        /^https?:\/\/surrit\.com\/([0-9a-f-]{36})\//i
    );

    if (surritMatch) {
        return `surrit:${surritMatch[1].toLowerCase()}`;
    }

    const match = url.match(
        /^https:\/\/manifest\.googlevideo\.com\/api\/manifest\/hls_(?:playlist|variant)\/.*?\/id\/([^/]+)\//i
    );

    return match ? `youtube:${match[1]}` : url;
}
