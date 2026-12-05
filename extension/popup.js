import {
  createProgressBar,
  createVideoActions,
  showDetectionCard,
  populateQualityOptions,
  updateVideoTitle,
  cleanVideoTitle,
  createVideoFooter,
  appendVideoItem,
  populateFallbackQuality,
  initializeVideoActions,
  enableDownloadButton,
  createVideoCard
} from "./popup-ui.js";

import {
  sendDownloadAction,
  getTask,
  refreshDownloads
} from "./download-manager.js";

import { detectVideos } from "./video-detector.js";
import { bindVideoActions } from "./video-actions.js";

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

    uniqueVideos.forEach((url) => {
      const {
        item,
        header,
        title,
        remove,
        baseTitle: initialTitle
      } = createVideoCard(url, pageTitle);

      let baseTitle = initialTitle;

      const {
        actions,
        quality,
        button,
        cancel: cancelButton,
        openFile: openFileButton
      } = createVideoActions();

      const needsQuality =
        useDirectUrl || /\.m3u8(?:[?#]|$)/i.test(url);

      initializeVideoActions(quality, button, cancelButton, needsQuality);

      const {
        track: progressTrack,
        bar: progressBar
      } = createProgressBar();

      const { footer, status, speed } = createVideoFooter();

      const view = {
        item,
        taskId: null,
        title,
        button,
        cancelButton,
        openFileButton,
        status,
        speed,
        progressBar,
        quality,
        qualityReady: !needsQuality
      };

      taskViews.set(url, view);

      bindVideoActions({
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
        getActivePageUrl: () => activePageUrl,
        getMetadataPromise: () => metadataPromise,
        getVideoMetadata: () => videoMetadata
      });

      appendVideoItem(container, item, header, actions, progressTrack, footer);

      if (needsQuality) {
        const metadataRequest = useDirectUrl
          ? Promise.resolve(pageMetadata)
          : chrome.runtime.sendMessage({
            type: "GET_METADATA",
            url,
            referer: tab.url
          });

        metadataRequest.then((result) => {
          if (result?.success && result.metadata?.title && !pageTitle) {
            baseTitle = result.metadata.title;
            updateVideoTitle(title, quality, baseTitle);
          }

          if (!result?.success || !result.metadata?.formats?.length) {
            const height = url.match(/\/(\d+)p\/video\.m3u8(?:[?#]|$)/i)?.[1];

            if (height) {
              populateFallbackQuality(quality, height);
            }

            view.qualityReady = true;
            enableDownloadButton(button);
            return;
          }

          populateQualityOptions(quality, result.metadata.formats);

          quality.addEventListener("change", () => {
            updateVideoTitle(title, quality, baseTitle);
          });

          updateVideoTitle(title, quality, baseTitle);

          view.qualityReady = true;
          enableDownloadButton(button);
        }).catch((error) => {
          console.error(error);
          view.qualityReady = true;
          enableDownloadButton(button);
        });
      }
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

setInterval(async () => {
  try {
    await refreshDownloads(taskViews, downloadViews, activePageUrl);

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

const clearCompletedButton = document.getElementById("clearCompletedButton");

clearCompletedButton.addEventListener("click", async () => {
  try {
    const response = await chrome.runtime.sendMessage({
      type: "CLEAR_COMPLETED_DOWNLOADS"
    });

    if (!response?.success) {
      alert(response?.message || "清除下載紀錄失敗");
      return;
    }

    location.reload();
  } catch (error) {
    alert(`清除下載紀錄失敗：${error.message}`);
  }
});

// 設定選單
const settingsButton = document.getElementById("settingsButton");
const settingsMenu = document.getElementById("settingsMenu");

const downloadLocationButton = document.getElementById("downloadLocationButton");

downloadLocationButton.addEventListener("click", async () => {
  settingsMenu.hidden = true;
  settingsButton.setAttribute("aria-expanded", "false");

  try {
    const response = await chrome.runtime.sendMessage({
      type: "CHOOSE_DOWNLOAD_DIR"
    });

    if (!response?.success) {
      alert(response?.message || "無法選擇下載位置");
    }
  } catch (error) {
    alert(`無法選擇下載位置：${error.message}`);
  }
});

settingsButton.addEventListener("click", () => {
  settingsMenu.hidden = !settingsMenu.hidden;
  settingsButton.setAttribute("aria-expanded", String(!settingsMenu.hidden));
});

document.addEventListener("click", (event) => {
  if (!event.target.closest(".settings-container")) {
    settingsMenu.hidden = true;
    settingsButton.setAttribute("aria-expanded", "false");
  }
});
