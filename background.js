const videos = new Map();
const dismissedVideos = new Map();

function getVideoGroupKey(url) {
  const youtubeMatch = url.match(
    /^https:\/\/manifest\.googlevideo\.com\/api\/manifest\/hls_(?:playlist|variant)\/.*?\/id\/([^/]+)\//i
  );

  if (youtubeMatch) {
    return `youtube:${youtubeMatch[1]}`;
  }

  const match = url.match(
    /^(.*\/)(?:(?:_TPL_|\d+p)\.(?:av1|h264)\.mp4|master|index-v1-a1)\.m3u8(?:[?#]|$)/i
  );

  return match ? match[1] : url;
}

chrome.webRequest.onBeforeRequest.addListener(
  (details) => {
    if (details.tabId < 0) return;

    const url = details.url;

    if (dismissedVideos.get(details.tabId)?.has(url)) return;

    if (!/\.(m3u8|mp4)(?:[?#]|$)/i.test(url)) return;

    if (/(?:preview|trailer|thumbnail|sample)/i.test(url)) return;

    if (/\/init-[^/]+\.mp4(?:[?#]|$)/i.test(url)) return;

    const tabVideos = videos.get(details.tabId) || [];
    const groupKey = getVideoGroupKey(url);

    const existingIndex = tabVideos.findIndex(
      (videoUrl) => getVideoGroupKey(videoUrl) === groupKey
    );

    if (existingIndex === -1) {
      tabVideos.unshift(url);
    } else {
      const existingUrl = tabVideos[existingIndex];

      if (
        (url.includes("/_TPL_.") && !existingUrl.includes("/_TPL_.")) ||
        (url.includes("/master.m3u8") && !existingUrl.includes("/master.m3u8")) ||
        (url.includes("/hls_playlist/") && !existingUrl.includes("/hls_playlist/"))
      ) {
        tabVideos[existingIndex] = url;
      }
    }

    videos.set(details.tabId, tabVideos);
  },
  { urls: ["<all_urls>"] }
);

chrome.tabs.onRemoved.addListener((tabId) => {
  videos.delete(tabId);
  dismissedVideos.delete(tabId);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === "loading") {
    videos.delete(tabId);
    dismissedVideos.delete(tabId);
  }
});

let nativePort = null;
const pendingRequests = new Map();
const downloads = new Map();
const DOWNLOAD_HISTORY_KEY = "downloadHistory";

const downloadHistoryReady = chrome.storage.local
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
  });

async function saveDownloadHistory() {
  await downloadHistoryReady;

  return chrome.storage.local.set({
    [DOWNLOAD_HISTORY_KEY]: [...downloads.entries()]
  });
}

function connectHost() {
  if (nativePort) return nativePort;

  const port = chrome.runtime.connectNative(
    "com.video_downloader.host"
  );

  nativePort = port;

  port.onMessage.addListener((message) => {
    console.log("[Native Host]", message);

    const requestId = message.requestId;

    if (message.type === "DOWNLOAD_COMPLETE") {
      const task = downloads.get(message.taskId ?? requestId);

      if (task) {
        task.status = message.success ? "completed" : "failed";
        task.message = message.message;
        task.filePath = message.success ? message.filePath : null;
        saveDownloadHistory().catch(console.error);
      }

      return;
    }

    if (message.type === "DOWNLOAD_STARTED") {
      const task = downloads.get(message.taskId ?? requestId);

      if (task) {
        task.status = message.success
          ? "downloading"
          : task.retrying
            ? task.previousStatus
            : "failed";

        task.message = message.message;
        delete task.retrying;
        delete task.previousStatus;

        if (!message.success) {
          saveDownloadHistory().catch(console.error);
        }
      }
    }

    if (message.type === "DOWNLOAD_CONTROL" && message.success) {
      const task = downloads.get(message.taskId);

      if (task) {
        task.status = message.status;
        task.message = message.message;

        if (message.status === "cancelled") {
          saveDownloadHistory().catch(console.error);
        }
      }
    }

    if (message.type === "DOWNLOAD_PROGRESS") {
      const task = downloads.get(message.taskId);

      if (task && task.status === "downloading") {
        task.percent = message.percent;
        task.downloaded = message.downloaded;
        task.total = message.total;
        task.speed = message.speed;
        task.eta = message.eta;
      }

      return;
    }

    if (
      message.type !== "DOWNLOAD_STARTED" &&
      message.type !== "DOWNLOAD_CONTROL" &&
      message.type !== "PONG" &&
      message.type !== "METADATA_RESULT" &&
      message.type !== "OPEN_FILE_RESULT"
    ) {
      return;
    }

    const callback = pendingRequests.get(requestId);

    if (callback) {
      callback(message);
      pendingRequests.delete(requestId);
    }
});

  port.onDisconnect.addListener(() => {
    const error = chrome.runtime.lastError?.message
      || "Native Messaging 連線已中斷";

    if (nativePort === port) {
      nativePort = null;
    }

    for (const callback of pendingRequests.values()) {
      callback({
        success: false,
        message: error
      });
    }

    pendingRequests.clear();
  });

  return port;
}

chrome.runtime.onMessage.addListener(
  (message, sender, sendResponse) => {
    if (message.type === "GET_VIDEOS") {
      sendResponse({
        videos: videos.get(message.tabId) || []
      });
      return false;
    }

    if (message.type === "REMOVE_VIDEO") {
      const tabVideos = videos.get(message.tabId) || [];
      const dismissed = dismissedVideos.get(message.tabId) || new Set();

      dismissed.add(message.url);
      dismissedVideos.set(message.tabId, dismissed);

      videos.set(
        message.tabId,
        tabVideos.filter((url) => url !== message.url)
      );

      sendResponse({ success: true });
      return false;
    }

    if (message.type === "REMOVE_DOWNLOAD") {
      const task = downloads.get(message.taskId);

      if (
        !task ||
        !["completed", "failed", "cancelled", "interrupted"].includes(task.status)
      ) {
        sendResponse({
          success: false,
          message: "只能移除已結束的下載任務"
        });
        return false;
      }

      downloads.delete(message.taskId);

      saveDownloadHistory().then(() => {
        sendResponse({ success: true });
      }).catch((error) => {
        sendResponse({
          success: false,
          message: error.message
        });
      });

      return true;
    }

    if (
      message.type !== "TEST_NATIVE" &&
      message.type !== "START_DOWNLOAD" &&
      message.type !== "GET_DOWNLOADS" &&
      message.type !== "PAUSE_DOWNLOAD" &&
      message.type !== "RESUME_DOWNLOAD" &&
      message.type !== "CANCEL_DOWNLOAD" &&
      message.type !== "GET_METADATA" &&
      message.type !== "OPEN_FILE"
    ) {
      return false;
    }

    if (message.type === "GET_DOWNLOADS") {
      downloadHistoryReady.then(() => {
        sendResponse({
          downloads: Array.from(downloads.entries())
        });
      }).catch((error) => {
        sendResponse({
          downloads: [],
          error: error.message
        });
      });

      return true;
    }

    const requestId =
      message.type === "START_DOWNLOAD" && message.taskId
        ? message.taskId
        : crypto.randomUUID();

    if (message.type === "START_DOWNLOAD") {
      const oldTask = downloads.get(requestId);

      if (
        message.taskId &&
        !["cancelled", "interrupted"].includes(oldTask?.status)
      ) {
        sendResponse({
          success: false,
          message: "只有已取消或中斷的任務可以重新下載"
        });
        return false;
      }

      // 重新下載時，移除舊位置，讓任務重新排到最後
      if (message.taskId) {
        downloads.delete(requestId);
      }

      downloads.set(requestId, {
        url: message.url,
        title: message.title,
        height: message.height,
        formatId: message.formatId,
        status: "starting",
        message: "正在建立下載任務...",
        percent: 0,
        downloaded: 0,
        total: null,
        speed: null,
        eta: null,
        filePath: null,
        retrying: Boolean(message.taskId),
        previousStatus: oldTask?.status
      });

      saveDownloadHistory().catch(console.error);
    }

    pendingRequests.set(requestId, sendResponse);

    const nativeTypes = {
      TEST_NATIVE: "PING",
      START_DOWNLOAD: "DOWNLOAD",
      PAUSE_DOWNLOAD: "PAUSE",
      RESUME_DOWNLOAD: "RESUME",
      CANCEL_DOWNLOAD: "CANCEL",
      GET_METADATA: "GET_METADATA",
      OPEN_FILE: "OPEN_FILE"
    };

    connectHost().postMessage({
      type: nativeTypes[message.type],
      requestId,
      taskId: message.taskId,
      url: message.url,
      title: message.title,
      height: message.height,
      formatId: message.formatId,
      filePath: message.filePath
    });

    return true;
  }
);
