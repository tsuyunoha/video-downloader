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
        referer: message.referer,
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
      referer: message.referer,
      title: message.title,
      height: message.height,
      formatId: message.formatId,
      filePath: message.filePath
    });

    return true;
  }
);

const quickDownloadTabs = new Set();

function sendNativeRequest(message) {
  return new Promise((resolve, reject) => {
    const requestId = crypto.randomUUID();

    pendingRequests.set(requestId, resolve);

    try {
      const nativeTypes = {
        GET_METADATA: "GET_METADATA",
        GET_DOWNLOADS: null,
        START_DOWNLOAD: "DOWNLOAD"
      };

      if (message.type === "GET_DOWNLOADS") {
        pendingRequests.delete(requestId);
        downloadHistoryReady.then(() => {
          resolve({
            downloads: Array.from(downloads.entries())
          });
        }).catch(reject);
        return;
      }

      if (message.type === "START_DOWNLOAD") {
        downloads.set(requestId, {
          url: message.url,
          referer: message.referer,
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
          filePath: null
        });

        saveDownloadHistory().catch(console.error);
      }

      connectHost().postMessage({
        ...message,
        type: nativeTypes[message.type],
        requestId
      });
    } catch (error) {
      pendingRequests.delete(requestId);
      reject(error);
    }
  });
}

async function quickDownload(tab) {
  if (!tab?.url?.startsWith("http")) return;

  // 避免同一分頁在解析期間重複觸發
  if (quickDownloadTabs.has(tab.id)) return;

  quickDownloadTabs.add(tab.id);

  try {
    const pageUrl = tab.url;

    // 優先解析原始頁面
    console.log("[Quick Download] 開始解析：", tab.id, pageUrl);

    const pageResult = await sendNativeRequest({
      type: "GET_METADATA",
      url: pageUrl
    }).catch((error) => {
      console.error("[Quick Download] 解析請求失敗：", error);
      return null;
    });

    const directFormats = pageResult?.success
      ? pageResult.metadata?.formats || []
      : [];

    let url = pageUrl;
    let metadata = pageResult?.metadata;
    let formats = directFormats;

    // 原始網址無法解析時，使用已攔截的影片資源
    if (formats.length === 0) {
      const detectedVideos = videos.get(tab.id) || [];

      if (detectedVideos.length === 0) {
        console.log("[Quick Download] 尚未偵測到影片");
        return;
      }

      url = detectedVideos[0];

      const result = await sendNativeRequest({
        type: "GET_METADATA",
        url
      }).catch(() => null);

      metadata = result?.success ? result.metadata : null;
      formats = metadata?.formats || [];
    }

    // 依解析度選擇最高畫質
    const bestFormat = [...formats].sort((a, b) => {
      const heightDiff = (b.height || 0) - (a.height || 0);

      if (heightDiff !== 0) return heightDiff;

      const aHls = a.format_id?.startsWith("hls-") ? 1 : 0;
      const bHls = b.format_id?.startsWith("hls-") ? 1 : 0;

      return bHls - aHls;
    })[0];

    // 避免相同影片重複建立進行中的任務
    const response = await sendNativeRequest({
      type: "GET_DOWNLOADS"
    });

    const duplicate = (response?.downloads || []).some(([, task]) =>
      task.url === url &&
      ["starting", "downloading", "paused"].includes(task.status)
    );

    if (duplicate) {
      console.log("[Quick Download] 影片已在下載中");
      return;
    }

    const result = await sendNativeRequest({
      type: "START_DOWNLOAD",
      url,
      referer: pageUrl,
      title: tab.title || metadata?.title,
      height: bestFormat?.height ?? metadata?.height ?? null,
      formatId: bestFormat?.format_id ?? null
    });

    if (!result?.success) {
      throw new Error(result?.message || "無法建立下載任務");
    }

    console.log("[Quick Download] 已建立下載任務", url);
  } catch (error) {
    console.error("[Quick Download] 下載失敗：", error);
  } finally {
    quickDownloadTabs.delete(tab.id);
  }
}

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== "download-best-quality") return;

  const [tab] = await chrome.tabs.query({
    active: true,
    currentWindow: true
  });

  await quickDownload(tab);
});
