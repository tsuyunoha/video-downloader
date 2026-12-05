import { refreshDownloads } from "../downloads/download-manager.js";

export function startVideoPolling({
    taskViews,
    downloadViews,
    getActivePageUrl,
    loadVideos
}) {
    setInterval(async () => {
        try {
            await refreshDownloads(
                taskViews,
                downloadViews,
                getActivePageUrl()
            );

            if (taskViews.size > 0) return;

            const [tab] = await chrome.tabs.query({
                active: true,
                currentWindow: true
            });

            if (!tab) return;

            const response = await chrome.runtime.sendMessage({
                type: "GET_VIDEOS",
                tabId: tab.id
            });

            if (response?.videos?.length) {
                await loadVideos();
            }
        } catch (error) {
            console.error(error);
        }
    }, 3000);
}
