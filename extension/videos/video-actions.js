import {
    sendDownloadAction,
    getTask,
    refreshDownloads
} from "../downloads/download-manager.js";

export function bindVideoActions({
    tab,
    url,
    container,
    item,
    remove,
    view,
    openFileButton,
    quality,
    button,
    cancelButton,
    status,
    pageTitle,
    taskViews,
    downloadViews,
    getActivePageUrl,
    getMetadataPromise,
    getVideoMetadata
}) {
    remove.addEventListener("click", async () => {
        remove.disabled = true;

        try {
            const result = await chrome.runtime.sendMessage({
                type: "REMOVE_VIDEO",
                tabId: tab.id,
                url
            });

            if (!result?.success) {
                throw new Error("移除影片失敗");
            }

            item.remove();
            taskViews.delete(url);

            const count = container.querySelectorAll(".video").length;

            if (count === 0) {
                container.textContent = "尚未偵測到影片，請先播放影片";
            }
        } catch (error) {
            console.error(error);
            remove.disabled = false;
        }
    });

    openFileButton.addEventListener("click", async () => {
        if (!view.taskId) return;

        openFileButton.disabled = true;

        try {
            const task = await getTask(view.taskId);

            if (task?.status !== "completed" || !task.filePath) {
                throw new Error("找不到下載檔案路徑");
            }

            const result = await chrome.runtime.sendMessage({
                type: "OPEN_FILE",
                filePath: task.filePath
            });

            if (!result?.success) {
                throw new Error(result?.message || "無法開啟檔案位置");
            }
        } catch (error) {
            status.textContent = `開啟失敗：${error.message}`;
        } finally {
            openFileButton.disabled = false;
        }
    });

    quality.addEventListener("change", () => {
        refreshDownloads(
            taskViews,
            downloadViews,
            getActivePageUrl()
        ).catch(console.error);
    });

    button.addEventListener("click", async () => {
        button.disabled = true;
        cancelButton.disabled = true;
        button.textContent = "Starting...";
        status.textContent = "正在建立下載任務...";

        try {
            await getMetadataPromise();

            const currentTask = view.taskId
                ? await getTask(view.taskId)
                : null;

            if (
                !currentTask ||
                ["completed", "failed", "cancelled", "interrupted"].includes(currentTask.status)
            ) {
                const videoMetadata = getVideoMetadata();

                const result = await chrome.runtime.sendMessage({
                    type: "START_DOWNLOAD",
                    ...(["cancelled", "interrupted"].includes(currentTask?.status)
                        ? { taskId: view.taskId }
                        : {}),
                    url,
                    referer: tab.url,
                    title: pageTitle || videoMetadata?.title,
                    height: quality.hidden
                        ? videoMetadata?.height
                        : Number(quality.selectedOptions[0].dataset.height),
                    formatId: quality.hidden ? null : quality.value
                });

                if (!result?.success) {
                    throw new Error(result?.message || "無法建立下載任務");
                }
            } else {
                const task = await getTask(view.taskId);

                if (task?.status === "downloading") {
                    await sendDownloadAction("PAUSE_DOWNLOAD", view.taskId);
                } else if (task?.status === "paused") {
                    await sendDownloadAction("RESUME_DOWNLOAD", view.taskId);
                }
            }

            await refreshDownloads(
                taskViews,
                downloadViews,
                getActivePageUrl()
            );
        } catch (error) {
            status.textContent = `操作失敗：${error.message}`;
        } finally {
            button.disabled = false;
            cancelButton.disabled = false;
        }
    });

    cancelButton.addEventListener("click", async () => {
        if (!view.taskId) return;

        button.disabled = true;
        cancelButton.disabled = true;

        try {
            await sendDownloadAction("CANCEL_DOWNLOAD", view.taskId);

            await refreshDownloads(
                taskViews,
                downloadViews,
                getActivePageUrl()
            );
        } catch (error) {
            status.textContent = `取消失敗：${error.message}`;
        } finally {
            button.disabled = false;
            cancelButton.disabled = false;
        }
    });
}
