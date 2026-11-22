const videos = new Map();
const dismissedVideos = new Map();

async function getDownloadCookie(url) {
  const hostname = new URL(url).hostname;

  if (!hostname.endsWith(".v.anime1.me")) {
    return null;
  }

  const cookies = await chrome.cookies.getAll({ url });

  return cookies
    .filter(({ name }) => ["e", "p", "h"].includes(name))
    .map(({ name, value }) => `${name}=${value}`)
    .join("; ") || null;
}

function cleanVideoTitle(title = "") {
  return title
    .replace(/^\(\d+\)\s*/, "")
    .replace(/\s+[-–]\s+YouTube$/i, "")
    .replace(/\s+[-–]\s+Anime1\.me 動畫線上看$/i, "")
    .replace(/\s+[-–]\s+H動漫\/裏番\/線上看\s+[-–]\s+Hanime1\.me$/i, "")
    .replace(/\s+[-–]\s+Jable\.TV\s*\|.*$/i, "")
    .trim();
}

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

let hasUnseenCompletion = false;
let iconUpdateId = 0;

async function updateDownloadBadge() {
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
    updateDownloadBadge();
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
        const isQuickDownload = quickDownloadTasks.has(
          message.taskId ?? requestId
        );

        task.status = message.success
          ? "completed"
          : isQuickDownload
            ? "starting"
            : "failed";

        task.message = message.success
          ? message.message
          : isQuickDownload
            ? "正在嘗試其他下載來源..."
            : message.message;
        task.filePath = message.success ? message.filePath : null;

        if (message.success) {
          hasUnseenCompletion = true;
        }

        updateDownloadBadge();
        saveDownloadHistory().catch(console.error);
      }

      const quick = quickDownloadTasks.get(message.taskId ?? requestId);

      if (quick) {
        quickDownloadTasks.delete(message.taskId ?? requestId);

        if (message.success) {
          quickDownloadTabs.delete(quick.tabId);
        } else {
          quick.failedTaskId = message.taskId ?? requestId;

          retryQuickDownload(quick).catch((error) => {
            console.error("[Quick Download] 備援失敗：", error);
            quickDownloadTabs.delete(quick.tabId);
          });
        }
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

        updateDownloadBadge();

        if (!message.success) {
          saveDownloadHistory().catch(console.error);

          const quick = quickDownloadTasks.get(message.taskId ?? requestId);

          if (quick) {
            quickDownloadTasks.delete(message.taskId ?? requestId);

            retryQuickDownload(quick).catch((error) => {
              console.error("[Quick Download] 備援失敗：", error);
              quickDownloadTabs.delete(quick.tabId);
            });
          }
        }
      }
    }

    if (message.type === "DOWNLOAD_CONTROL" && message.success) {
      const task = downloads.get(message.taskId);

      if (task) {
        task.status = message.status;
        task.message = message.message;

        updateDownloadBadge();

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
      message.type !== "OPEN_FILE_RESULT" &&
      message.type !== "DOWNLOAD_DIR_RESULT"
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

    if (message.type === "CLEAR_COMPLETED_DOWNLOADS") {
      for (const [taskId, task] of downloads) {
        if (task.status === "completed") {
          downloads.delete(taskId);
        }
      }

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
      message.type !== "OPEN_FILE" &&
      message.type !== "CHOOSE_DOWNLOAD_DIR"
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

      updateDownloadBadge();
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
      OPEN_FILE: "OPEN_FILE",
      CHOOSE_DOWNLOAD_DIR: "CHOOSE_DOWNLOAD_DIR"
    };

    (async () => {
      try {
        const cookie = message.type === "START_DOWNLOAD"
          ? await getDownloadCookie(message.url)
          : null;

        connectHost().postMessage({
          type: nativeTypes[message.type],
          requestId,
          taskId: message.taskId,
          url: message.url,
          referer: message.referer,
          title: message.title,
          height: message.height,
          formatId: message.formatId,
          filePath: message.filePath,
          cookie
        });
      } catch (error) {
        pendingRequests.delete(requestId);
        sendResponse({
          success: false,
          message: error.message
        });
      }
    })();

    return true;
  }
);

const quickDownloadTabs = new Set();
const quickDownloadTasks = new Map();

async function startQuickDownload(quick, url, formatId = null, height = null) {
  const taskId = crypto.randomUUID();

  quickDownloadTasks.set(taskId, quick);

  try {
    const result = await sendNativeRequest({
      type: "START_DOWNLOAD",
      taskId,
      url,
      referer: quick.pageUrl,
      title: quick.title,
      height,
      formatId
    });

    if (!result?.success) {
      throw new Error(result?.message || "無法建立下載任務");
    }

    console.log("[Quick Download] 已建立下載任務", url);
  } catch (error) {
    quickDownloadTasks.delete(taskId);
    throw error;
  }
}

async function findPageVideoSources(tabId) {
  try {
    const frames = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: () => {
        const urls = new Set();

        const add = (value) => {
          if (typeof value !== "string") return;

          try {
            const url = new URL(value, document.baseURI).href;

            if (/\.(?:m3u8|mp4)(?:[?#]|$)/i.test(url)) {
              urls.add(url);
            }
          } catch (_) {
            // Ignore invalid URLs.
          }
        };

        for (const element of document.querySelectorAll("video, source")) {
          add(element.currentSrc);
          add(element.src);
          add(element.getAttribute("src"));
        }

        for (const resource of performance.getEntriesByType("resource")) {
          add(resource.name);
        }

        return [...urls];
      }
    });

    return frames.flatMap((frame) => frame.result || []);
  } catch (error) {
    console.warn("[Quick Download] 無法讀取網頁影片來源：", error);
    return [];
  }
}

async function retryQuickDownload(quick) {
  const captured = videos.get(quick.tabId) || [];
  const inspected = await findPageVideoSources(quick.tabId);

  const sources = [...new Set([...captured, ...inspected])]
    .filter((url) => url !== quick.pageUrl && !quick.tried?.has(url));

  console.log("[Quick Download] 備援來源：", sources);

  const candidates = quick.candidates || [];

  for (const url of (quick.candidates ? [] : sources)) {
    const result = await sendNativeRequest({
      type: "GET_METADATA",
      url,
      referer: quick.pageUrl
    });

    if (result.success && result.metadata?.formats?.length) {
      const highest = Math.max(
        ...result.metadata.formats.map((f) => f.height || 0)
      );

      candidates.push({ url, height: highest });
    } else {
      const height = Number(
        url.match(/\/(\d+)p\/video\.m3u8/i)?.[1] || 0
      );

      candidates.push({ url, height });
    }
  }

  candidates.sort((a, b) =>
    b.height - a.height ||
    Number(/\/(?:playlist|master)\.m3u8(?:[?#]|$)/i.test(b.url)) -
    Number(/\/(?:playlist|master)\.m3u8(?:[?#]|$)/i.test(a.url))
  );

  quick.candidates = candidates;
  quick.tried ||= new Set();

  while (quick.candidates.length) {
    const candidate = quick.candidates.shift();
    quick.tried.add(candidate.url);

    try {
      await startQuickDownload(quick, candidate.url, null, candidate.height || null);

      // 備援成功啟動後，移除原始網址的失敗紀錄。
      if (quick.failedTaskId) {
        downloads.delete(quick.failedTaskId);
        saveDownloadHistory().catch(console.error);
      }

      return;
    } catch (error) {
      console.warn(
        "[Quick Download] 無法啟動備援來源",
        candidate.url,
        error
      );
    }
  }

  console.error("[Quick Download] 所有已偵測來源均無法下載");

  if (quick.failedTaskId) {
    const task = downloads.get(quick.failedTaskId);

    if (task) {
      task.status = "failed";
      task.message = "所有下載來源均無法使用";

      updateDownloadBadge();
      saveDownloadHistory().catch(console.error);
    }
  }

  quickDownloadTabs.delete(quick.tabId);
}

function sendNativeRequest(message) {
  return new Promise((resolve, reject) => {
    const requestId = message.taskId || crypto.randomUUID();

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
          quickDownload: true,
          status: "starting",
          message: "正在建立下載任務...",
          percent: 0,
          downloaded: 0,
          total: null,
          speed: null,
          eta: null,
          filePath: null
        });

        updateDownloadBadge();
        saveDownloadHistory().catch(console.error);
      }

      const postMessage = async () => {
        const cookie = message.type === "START_DOWNLOAD"
          ? await getDownloadCookie(message.url)
          : null;

        connectHost().postMessage({
          ...message,
          type: nativeTypes[message.type],
          requestId,
          cookie
        });
      };

      postMessage().catch(error => {
        pendingRequests.delete(requestId);
        reject(error);
      });
    } catch (error) {
      pendingRequests.delete(requestId);
      reject(error);
    }
  });
}

async function quickDownload(tab) {
  if (!tab?.id || !tab.url?.startsWith("http")) return;

  if (quickDownloadTabs.has(tab.id)) return;

  quickDownloadTabs.add(tab.id);

  try {
    const url = tab.url;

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

    await startQuickDownload({
      tabId: tab.id,
      pageUrl: url,
      title: cleanVideoTitle(tab.title)
    }, url);
  } catch (error) {
    console.error("[Quick Download] 下載失敗：", error);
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

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "download-popup") return;

  hasUnseenCompletion = false;
  updateDownloadBadge();
});
