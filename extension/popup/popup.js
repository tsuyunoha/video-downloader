import {
    showDetectionCard,
    cleanVideoTitle
} from "./popup-ui.js";

import { refreshDownloads } from "../downloads/download-manager.js";
import { detectVideos } from "../videos/video-detector.js";
import { initializeVideoList } from "../videos/video-list.js";
import { startVideoPolling } from "../videos/video-poller.js";
import { initializePopupControls } from "./popup-controls.js";

chrome.runtime.connect({ name: "download-popup" });
const taskViews = new Map();
const downloadViews = new Map();
let activePageUrl = null;
let loadingVideos = false;

async function loadVideos() {
    if (loadingVideos) return;

    loadingVideos = true;

    try {
        const container = document.getElementById("videos");

        let videoMetadata = null;
        let metadataPromise = Promise.resolve();

        const [tab] = await chrome.tabs.query({
            active: true,
            currentWindow: true
        });

        if (!tab) {
            container.textContent = "找不到目前分頁";
            return;
        }

        activePageUrl = tab.url;

        const pageTitle = cleanVideoTitle(tab.title);

        showDetectionCard(pageTitle);

        const {
            pageMetadata,
            useDirectUrl,
            uniqueVideos
        } = await detectVideos(tab);

        if (!useDirectUrl) {
            showDetectionCard(pageTitle, "正在嘗試其他偵測方式...");
        }

        if (uniqueVideos.length > 0) {
            document.getElementById("detection-card")?.remove();

            for (const view of taskViews.values()) {
                view.item.remove();
            }

            taskViews.clear();
        }

        if (uniqueVideos.length === 0) {
            showDetectionCard(
                pageTitle,
                "尚未偵測到影片，請嘗試播放影片"
            );
        }

        initializeVideoList({
            tab,
            container,
            pageTitle,
            pageMetadata,
            useDirectUrl,
            uniqueVideos,
            taskViews,
            downloadViews,
            getActivePageUrl: () => activePageUrl,
            getMetadataPromise: () => metadataPromise,
            getVideoMetadata: () => videoMetadata
        });

        await refreshDownloads(taskViews, downloadViews, activePageUrl);

        if (uniqueVideos.length > 0 && tab.url && !useDirectUrl) {
            metadataPromise = chrome.runtime.sendMessage({
                type: "GET_METADATA",
                url: tab.url,
                referer: tab.url
            }).then((result) => {
                if (!result?.success || !result.metadata) return;

                videoMetadata = result.metadata;

                const { title } = result.metadata;

                if (title && !pageTitle) {
                    for (const view of taskViews.values()) {
                        view.title.textContent = title;
                    }
                }
            }).catch(console.error);
        }
    } finally {
        loadingVideos = false;
    }
}

loadVideos();
refreshDownloads(taskViews, downloadViews, activePageUrl).catch(console.error);

startVideoPolling({
    taskViews,
    downloadViews,
    getActivePageUrl: () => activePageUrl,
    loadVideos
});

initializePopupControls();
