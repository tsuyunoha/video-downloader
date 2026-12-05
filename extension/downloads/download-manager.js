import {
    createProgressBar,
    createVideoActions,
    createVideoHeader,
    updateProgressBar,
    populateCompletedQuality
} from "../popup/popup-ui.js";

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

export async function refreshDownloads(
    taskViews,
    downloadViews,
    activePageUrl
) {
    const response = await chrome.runtime.sendMessage({
        type: "GET_DOWNLOADS"
    });

    const downloads = (response?.downloads || []).reverse();

    const matchedTaskIds = new Set();
    let quickDownloadMatched = false;

    for (const [url, view] of taskViews) {
        const selectedFormatId = view.quality.hidden
            ? null
            : view.quality.value;

        const matched = downloads.find(([, task]) =>
            getDownloadGroupKey(task.url) === getDownloadGroupKey(url) &&
            (task.formatId ?? null) === selectedFormatId
        ) || (!quickDownloadMatched && downloads.find(([, task]) =>
            task.quickDownload && task.referer === activePageUrl
        ));

        if (matched) {
            matchedTaskIds.add(matched[0]);

            if (matched[1].quickDownload) {
                quickDownloadMatched = true;
            }
        }

        const task = matched
            ? { ...matched[1], taskId: matched[0] }
            : null;

        view.taskId = task?.taskId || null;

        if (task?.status === "completed" && task.height && view.quality.hidden) {
            populateCompletedQuality(view.quality, task);
        }

        updateTaskView(view, task);
    }

    const visibleVideoUrls = new Set(
        [...taskViews.keys()].map(getDownloadGroupKey)
    );

    const remainingDownloads = downloads.filter(
        ([taskId, task]) =>
            !matchedTaskIds.has(taskId) &&
            !visibleVideoUrls.has(getDownloadGroupKey(task.url))
    );

    const refresh = () => refreshDownloads(
        taskViews,
        downloadViews,
        activePageUrl
    );

    renderDownloadManager(
        remainingDownloads,
        downloadViews,
        refresh
    );
}

export function renderDownloadManager(
    downloads,
    downloadViews,
    refreshDownloads
) {
    const container = document.getElementById("videos");

    document.getElementById("downloadCount").textContent =
        `${downloads.length} 個任務`;

    const groups = groupDownloadsByUrl(downloads);
    const activeUrls = new Set(groups.keys());

    for (const [url, tasks] of groups) {
        const [taskId] = tasks[0];

        let view = downloadViews.get(url);

        if (!view) {
            const item = document.createElement("div");
            item.className = "video";

            const remove = document.createElement("button");
            remove.className = "remove-download-button";
            remove.textContent = "×";
            remove.title = "移除下載紀錄";
            remove.setAttribute("aria-label", "移除下載紀錄");
            remove.hidden = true;

            remove.addEventListener("click", async () => {
                remove.disabled = true;

                try {
                    const result = await chrome.runtime.sendMessage({
                        type: "REMOVE_DOWNLOAD",
                        taskId: view.quality.value
                    });

                    if (!result?.success) {
                        throw new Error(result?.message || "移除失敗");
                    }

                    await refreshDownloads();
                } catch (error) {
                    status.textContent = `移除失敗：${error.message}`;
                    remove.disabled = false;
                }
            });

            const { header, title } = createVideoHeader();

            const status = document.createElement("div");
            status.className = "download-state";

            const { track, bar } = createProgressBar();

            const { actions, quality, button, cancel, openFile } =
                createVideoActions();

            const retry = document.createElement("button");
            retry.className = "download-button";
            retry.textContent = "重新下載";
            retry.hidden = true;

            actions.appendChild(retry);

            const footer = document.createElement("div");
            footer.className = "video-footer";

            header.appendChild(remove);
            footer.append(status);

            item.append(header, actions, track, footer);
            container.appendChild(item);

            view = {
                item,
                title,
                status,
                bar,
                button,
                cancel,
                openFile,
                retry,
                remove,
                quality
            };
            downloadViews.set(url, view);

            quality.addEventListener("change", () => {
                refreshDownloads().catch(console.error);
            });

            const getSelectedTaskId = () => view.quality.value;

            button.addEventListener("click", async () => {
                button.disabled = true;

                try {
                    const selectedTaskId = getSelectedTaskId();
                    const currentTask = await getTask(selectedTaskId);

                    await sendDownloadAction(
                        currentTask?.status === "paused"
                            ? "RESUME_DOWNLOAD"
                            : "PAUSE_DOWNLOAD",
                        selectedTaskId
                    );

                    await refreshDownloads();
                } catch (error) {
                    status.textContent = `操作失敗：${error.message}`;
                } finally {
                    button.disabled = false;
                }
            });

            cancel.addEventListener("click", async () => {
                cancel.disabled = true;

                try {
                    await sendDownloadAction(
                        "CANCEL_DOWNLOAD",
                        getSelectedTaskId()
                    );
                    await refreshDownloads();
                } catch (error) {
                    status.textContent = `取消失敗：${error.message}`;
                } finally {
                    cancel.disabled = false;
                }
            });

            openFile.addEventListener("click", async () => {
                openFile.disabled = true;

                try {
                    const task = await getTask(getSelectedTaskId());

                    if (task?.status !== "completed" || !task.filePath) {
                        throw new Error("找不到下載檔案路徑");
                    }

                    const response = await chrome.runtime.sendMessage({
                        type: "OPEN_FILE",
                        filePath: task.filePath
                    });

                    if (!response?.success) {
                        throw new Error(response?.message || "無法開啟檔案");
                    }
                } catch (error) {
                    status.textContent = `開啟失敗：${error.message}`;
                } finally {
                    openFile.disabled = false;
                }
            });

            retry.addEventListener("click", async () => {
                retry.disabled = true;

                try {
                    const selectedTaskId = getSelectedTaskId();
                    const task = await getTask(selectedTaskId);

                    if (!["cancelled", "interrupted"].includes(task?.status) || !task.url) {
                        throw new Error("此任務無法重新下載");
                    }

                    const result = await chrome.runtime.sendMessage({
                        type: "START_DOWNLOAD",
                        taskId: selectedTaskId,
                        url: task.url,
                        referer: task.referer,
                        title: task.title,
                        height: task.height,
                        formatId: task.formatId
                    });

                    if (!result?.success) {
                        throw new Error(result?.message || "無法重新下載");
                    }

                    await refreshDownloads();
                } catch (error) {
                    status.textContent = `重新下載失敗：${error.message}`;
                } finally {
                    retry.disabled = false;
                }
            });
        }

        const selectedTaskId = view.quality.value || taskId;

        view.quality.hidden = tasks.length <= 1;

        const optionsChanged =
            view.quality.options.length !== tasks.length ||
            tasks.some(([id, download], index) => {
                const option = view.quality.options[index];
                const label = download.height
                    ? `${download.height}p`
                    : "預設畫質";

                return option?.value !== id || option.textContent !== label;
            });

        if (optionsChanged) {
            view.quality.replaceChildren();

            for (const [id, download] of tasks) {
                const option = document.createElement("option");

                option.value = id;
                option.textContent = download.height
                    ? `${download.height}p`
                    : "預設畫質";

                view.quality.appendChild(option);
            }
        }

        view.quality.value = tasks.some(([id]) => id === selectedTaskId)
            ? selectedTaskId
            : taskId;

        const selectedTask = tasks.find(
            ([id]) => id === view.quality.value
        )?.[1];

        const title = selectedTask.title
            || selectedTask.url.split("/").pop().split("?")[0];

        view.title.textContent = selectedTask.filePath
            ? selectedTask.filePath.split(/[\\/]/).pop()
            : selectedTask.height
                ? `${title} [${selectedTask.height}p].mp4`
                : title;

        const percent = getDownloadPercent(selectedTask) ?? 0;

        const statusLabels = {
            downloading: `下載中 · ${percent.toFixed(1)}% · ${formatBytes(selectedTask.downloaded)} / ${formatBytes(selectedTask.total)} · ${formatBytes(selectedTask.speed)}/s`,
            completed: `下載完成 · ${formatBytes(selectedTask.total)}`,
            failed: `下載失敗：${selectedTask.message || "未知錯誤"}`,
            interrupted: "下載已中斷，可手動繼續下載",
        };

        view.status.textContent =
            statusLabels[selectedTask.status] ??
            getDownloadStatusLabel(selectedTask.status) ??
            "未知狀態";

        updateProgressBar(view.bar, getDownloadPercent(selectedTask));

        const controllable =
            selectedTask.status === "downloading" ||
            selectedTask.status === "paused";

        view.button.hidden = !controllable;
        view.cancel.hidden = !controllable;
        view.openFile.hidden =
            selectedTask.status !== "completed" || !selectedTask.filePath;

        view.retry.hidden = !["cancelled", "interrupted"].includes(selectedTask.status);
        view.retry.textContent =
            selectedTask.status === "interrupted" ? "繼續下載" : "重新下載";

        view.remove.hidden =
            !["completed", "failed", "cancelled", "interrupted"].includes(selectedTask.status);

        view.button.textContent =
            selectedTask.status === "paused" ? "繼續" : "暫停";

        container.appendChild(view.item);
    }

    for (const [url, view] of downloadViews) {
        if (!activeUrls.has(url)) {
            view.item.remove();
            downloadViews.delete(url);
        }
    }
}
