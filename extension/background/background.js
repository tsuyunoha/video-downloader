import {
  videos,
  dismissedVideos,
  cleanVideoTitle
} from "./video-detector.js";

import {
  connectHost,
  getDownloadCookie,
  pendingRequests
} from "./native-client.js";

import {
  downloads,
  downloadHistoryReady,
  saveDownloadHistory,
  updateDownloadBadge,
  markUnseenCompletion,
  clearUnseenCompletion
} from "./download-manager.js";

import {
  quickDownloadTasks,
  retryQuickDownload,
  registerQuickDownloadCommand,
  removeQuickDownloadTab
} from "./quick-download.js";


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

        connectHost(handleNativeMessage).postMessage({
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

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "download-popup") return;

  clearUnseenCompletion();
  updateDownloadBadge();
});

registerQuickDownloadCommand(handleNativeMessage);

function handleNativeMessage(message) {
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
        markUnseenCompletion();
      }

      updateDownloadBadge();
      saveDownloadHistory().catch(console.error);
    }

    const quick = quickDownloadTasks.get(message.taskId ?? requestId);

    if (quick) {
      quickDownloadTasks.delete(message.taskId ?? requestId);

      if (message.success) {
        removeQuickDownloadTab(quick.tabId);
      } else {
        quick.failedTaskId = message.taskId ?? requestId;

        retryQuickDownload(quick, handleNativeMessage).catch((error) => {
          console.error("[Quick Download] 備援失敗：", error);
          removeQuickDownloadTab(quick.tabId);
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

          retryQuickDownload(quick, handleNativeMessage).catch((error) => {
            console.error("[Quick Download] 備援失敗：", error);
            removeQuickDownloadTab(quick.tabId);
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
}
