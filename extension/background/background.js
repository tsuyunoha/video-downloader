import {
  downloads,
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

import {
  registerMessageHandler
} from "./message-handler.js";

import {
  pendingRequests
} from "./native-client.js";


chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "download-popup") return;

  clearUnseenCompletion();
  updateDownloadBadge();
});

registerMessageHandler(handleNativeMessage);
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
