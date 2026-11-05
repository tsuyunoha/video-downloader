const videos = new Map();

chrome.webRequest.onBeforeRequest.addListener(
  (details) => {
    if (details.tabId < 0) return;

    const url = details.url;

    if (!/\.(m3u8|mp4)(?:[?#]|$)/i.test(url)) return;

    if (/(?:preview|trailer|thumbnail|sample)/i.test(url)) return;

    const tabVideos = videos.get(details.tabId) || [];

    if (!tabVideos.includes(url)) {
      tabVideos.push(url);
      videos.set(details.tabId, tabVideos);
    }
  },
  { urls: ["<all_urls>"] }
);

chrome.tabs.onRemoved.addListener((tabId) => {
  videos.delete(tabId);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === "loading") {
    videos.delete(tabId);
  }
});

let nativePort = null;
const pendingRequests = new Map();
const downloads = new Map();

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
      downloads.set(requestId, {
        status: message.success ? "completed" : "failed",
        message: message.message
      });
      return;
    }

    if (message.type === "DOWNLOAD_STARTED") {
      downloads.set(requestId, {
        status: "downloading",
        message: message.message
      });
    }

    if (
      message.type !== "DOWNLOAD_STARTED" &&
      message.type !== "PONG"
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

    if (
      message.type !== "TEST_NATIVE" &&
      message.type !== "START_DOWNLOAD" &&
      message.type !== "GET_DOWNLOADS"
    ) {
      return false;
    }

    if (message.type === "GET_DOWNLOADS") {
      sendResponse({
        downloads: Array.from(downloads.entries())
      });
      return false;
    }

    const requestId = crypto.randomUUID();

    pendingRequests.set(requestId, sendResponse);

    connectHost().postMessage({
      type: message.type === "TEST_NATIVE"
        ? "PING"
        : "DOWNLOAD",
      requestId,
      url: message.url
    });

    return true;
  }
);
