const DOWNLOAD_HISTORY_KEY = "downloadHistory";

export const downloads = new Map();

let hasUnseenCompletion = false;
let iconUpdateId = 0;


export async function updateDownloadBadge() {
    const updateId = ++iconUpdateId;

    const isDownloading = [...downloads.values()].some(
        (task) => ["starting", "downloading"].includes(task.status)
    );

    const color = isDownloading
        ? "#E53935"
        : hasUnseenCompletion
            ? "#43A047"
            : null;

    await chrome.action.setBadgeText({ text: "" });

    if (!color) {
        await chrome.action.setIcon({
            path: "icons/icon16.png"
        });
        return;
    }

    const response = await fetch(
        chrome.runtime.getURL("icons/icon16.png")
    );

    const bitmap = await createImageBitmap(await response.blob());

    const canvas = new OffscreenCanvas(16, 16);
    const ctx = canvas.getContext("2d");

    ctx.drawImage(bitmap, 0, 0, 16, 16);
    bitmap.close();

    ctx.beginPath();
    ctx.arc(13, 13, 3, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();

    if (updateId !== iconUpdateId) return;

    await chrome.action.setIcon({
        imageData: ctx.getImageData(0, 0, 16, 16)
    });
}

export const downloadHistoryReady = chrome.storage.local
    .get(DOWNLOAD_HISTORY_KEY)
    .then(({ downloadHistory = [] }) => {
        for (const [taskId, task] of downloadHistory) {
            if (downloads.has(taskId)) continue;

            downloads.set(taskId, {
                ...task,
                status: ["starting", "downloading", "paused"].includes(task.status)
                    ? "interrupted"
                    : task.status
            });
        }

        updateDownloadBadge();
    });

export async function saveDownloadHistory() {
    await downloadHistoryReady;

    return chrome.storage.local.set({
        [DOWNLOAD_HISTORY_KEY]: [...downloads.entries()]
    });
}

export function markUnseenCompletion() {
    hasUnseenCompletion = true;
}

export function clearUnseenCompletion() {
    hasUnseenCompletion = false;
}
