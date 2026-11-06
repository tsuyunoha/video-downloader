const taskViews = new Map();
const downloadViews = new Map();

function formatBytes(bytes) {
  if (bytes == null || !Number.isFinite(bytes)) return "未知";

  const units = ["B", "KiB", "MiB", "GiB"];
  let value = bytes;
  let unit = 0;

  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }

  return `${value.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`;
}

async function sendDownloadAction(type, taskId) {
  const response = await chrome.runtime.sendMessage({
    type,
    taskId
  });

  if (!response?.success) {
    throw new Error(response?.message || "操作失敗");
  }

  return response;
}

function updateTaskView(view, task) {
  const {
    button,
    cancelButton,
    openFileButton,
    status,
    speed,
    progressBar
  } = view;

  button.disabled = false;
  cancelButton.hidden = true;

  openFileButton.hidden = task?.status !== "completed" || !task.filePath;

  const percent = Number.isFinite(task?.percent)
    ? Math.max(0, Math.min(100, task.percent))
    : null;

  progressBar.style.width = `${percent ?? 0}%`;

  if (percent !== null) {
    progressBar.setAttribute("aria-valuenow", String(percent));
  } else {
    progressBar.removeAttribute("aria-valuenow");
  }

  speed.textContent = task?.speed != null
    ? `速度：${formatBytes(task.speed)}/s`
    : "速度：—";

  switch (task?.status) {
    case "starting":
      button.textContent = "Starting...";
      button.disabled = true;
      status.textContent = "正在建立下載任務...";
      break;

    case "downloading": {
      button.textContent = "暫停";
      cancelButton.hidden = false;

      const percentage = percent !== null
        ? `${percent.toFixed(1)}%`
        : "進度未知";

      const size = task.downloaded != null
        ? `${formatBytes(task.downloaded)} / ${formatBytes(task.total)}`
        : "";

      status.textContent = `下載中 · ${percentage}${size ? ` · ${size}` : ""}`;
      break;
    }

    case "paused":
      button.textContent = "繼續";
      cancelButton.hidden = false;
      status.textContent = "已暫停";
      break;

    case "completed":
      button.textContent = "Download";
      status.textContent = "下載完成";
      break;

    case "failed":
      button.textContent = "Download";
      status.textContent = `下載失敗：${task.message?.trim().split("\n").pop() || "未知錯誤"}`;
      status.title = task.message || "";
      break;

    case "cancelled":
      button.textContent = "重新下載";
      status.textContent = "已取消";
      break;

  default:
    button.textContent = "Download";
    status.textContent = "尚未下載";
  }

  if (!view.qualityReady && !task?.status) {
    button.disabled = true;
    button.textContent = view.qualityFailed ? "Unavailable" : "Loading...";
  }
}

function groupDownloadsByUrl(downloads) {
  const groups = new Map();

  for (const [taskId, task] of downloads) {
    if (!groups.has(task.url)) {
      groups.set(task.url, []);
    }

    groups.get(task.url).push([taskId, task]);
  }

  return groups;
}

function renderDownloadManager(downloads) {
  const container = document.getElementById("videos");

  document.getElementById("downloadCount").textContent =
    `${downloads.length} 個任務`;

  const groups = groupDownloadsByUrl(downloads);
  const activeUrls = new Set(groups.keys());

  for (const [url, tasks] of groups) {
    const [taskId] = tasks[0];

    let view = downloadViews.get(url);

    if (!view) {
      const item = document.createElement("div");
      item.className = "video";

      const remove = document.createElement("button");
      remove.className = "remove-download-button";
      remove.textContent = "×";
      remove.title = "移除下載紀錄";
      remove.setAttribute("aria-label", "移除下載紀錄");
      remove.hidden = true;

      remove.addEventListener("click", async () => {
        remove.disabled = true;

        try {
          const result = await chrome.runtime.sendMessage({
            type: "REMOVE_DOWNLOAD",
            taskId: view.quality.value
          });

          if (!result?.success) {
            throw new Error(result?.message || "移除失敗");
          }

          await refreshDownloads();
        } catch (error) {
          status.textContent = `移除失敗：${error.message}`;
          remove.disabled = false;
        }
      });

      const title = document.createElement("div");
      title.className = "video-title";

      const status = document.createElement("div");
      status.className = "download-state";

      const track = document.createElement("div");
      track.className = "progress-track";

      const bar = document.createElement("div");
      bar.className = "progress-bar";
      track.appendChild(bar);

      const actions = document.createElement("div");
      actions.className = "video-actions";

      const quality = document.createElement("select");
      quality.className = "video-quality";

      const button = document.createElement("button");
      button.className = "download-button";

      const cancel = document.createElement("button");
      cancel.className = "cancel-button";
      cancel.textContent = "取消";

      const openFile = document.createElement("button");
      openFile.className = "open-file-button";
      openFile.title = "開啟檔案位置";
      openFile.setAttribute("aria-label", "開啟檔案位置");
      openFile.hidden = true;

      openFile.innerHTML = `
        <svg
          xmlns="http://www.w3.org/2000/svg"
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M20 20H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2Z"/>
        </svg>
      `;

      const retry = document.createElement("button");
      retry.className = "download-button";
      retry.textContent = "重新下載";
      retry.hidden = true;

      actions.append(quality, button, cancel, openFile, retry);

      const header = document.createElement("div");
      header.className = "video-header";

      const footer = document.createElement("div");
      footer.className = "video-footer";

      header.append(title, remove);
      footer.append(status);

      item.append(header, actions, track, footer);
      container.appendChild(item);

      view = {
        item,
        title,
        status,
        bar,
        button,
        cancel,
        openFile,
        retry,
        remove,
        quality
      };
      downloadViews.set(url, view);

      quality.addEventListener("change", () => {
        refreshDownloads().catch(console.error);
      });

      const getSelectedTaskId = () => view.quality.value;

      button.addEventListener("click", async () => {
        button.disabled = true;

        try {
          const selectedTaskId = getSelectedTaskId();
          const currentTask = await getTask(selectedTaskId);

          await sendDownloadAction(
            currentTask?.status === "paused"
              ? "RESUME_DOWNLOAD"
              : "PAUSE_DOWNLOAD",
            selectedTaskId
          );

          await refreshDownloads();
        } catch (error) {
          status.textContent = `操作失敗：${error.message}`;
        } finally {
          button.disabled = false;
        }
      });

      cancel.addEventListener("click", async () => {
        cancel.disabled = true;

        try {
          await sendDownloadAction(
            "CANCEL_DOWNLOAD",
            getSelectedTaskId()
          );
          await refreshDownloads();
        } catch (error) {
          status.textContent = `取消失敗：${error.message}`;
        } finally {
          cancel.disabled = false;
        }
      });

      openFile.addEventListener("click", async () => {
        openFile.disabled = true;

        try {
          const task = await getTask(getSelectedTaskId());

          if (task?.status !== "completed" || !task.filePath) {
            throw new Error("找不到下載檔案路徑");
          }

          const response = await chrome.runtime.sendMessage({
            type: "OPEN_FILE",
            filePath: task.filePath
          });

          if (!response?.success) {
            throw new Error(response?.message || "無法開啟檔案");
          }
        } catch (error) {
          status.textContent = `開啟失敗：${error.message}`;
        } finally {
          openFile.disabled = false;
        }
      });

      retry.addEventListener("click", async () => {
        retry.disabled = true;

        try {
          const selectedTaskId = getSelectedTaskId();
          const task = await getTask(selectedTaskId);

          if (task?.status !== "cancelled" || !task.url) {
            throw new Error("此任務無法重新下載");
          }

          const result = await chrome.runtime.sendMessage({
            type: "START_DOWNLOAD",
            taskId: selectedTaskId,
            url: task.url,
            title: task.title,
            height: task.height,
            formatId: task.formatId
          });

          if (!result?.success) {
            throw new Error(result?.message || "無法重新下載");
          }

          await refreshDownloads();
        } catch (error) {
          status.textContent = `重新下載失敗：${error.message}`;
        } finally {
          retry.disabled = false;
        }
      });
    }

    const selectedTaskId = view.quality.value || taskId;

    const optionsChanged =
      view.quality.options.length !== tasks.length ||
      tasks.some(([id, download], index) => {
        const option = view.quality.options[index];
        const label = download.height
          ? `${download.height}p`
          : "預設畫質";

        return option?.value !== id || option.textContent !== label;
      });

    if (optionsChanged) {
      view.quality.replaceChildren();

      for (const [id, download] of tasks) {
        const option = document.createElement("option");

        option.value = id;
        option.textContent = download.height
          ? `${download.height}p`
          : "預設畫質";

        view.quality.appendChild(option);
      }
    }

    view.quality.value = tasks.some(([id]) => id === selectedTaskId)
      ? selectedTaskId
      : taskId;

    const selectedTask = tasks.find(
      ([id]) => id === view.quality.value
    )?.[1];

    view.title.textContent = selectedTask.title
      ? selectedTask.title
      : selectedTask.url.split("/").pop().split("?")[0];

    const percent = Number.isFinite(selectedTask.percent)
      ? Math.max(0, Math.min(100, selectedTask.percent))
      : 0;

    const statusLabels = {
      starting: "正在建立下載任務",
      downloading: `下載中 · ${percent.toFixed(1)}% · ${formatBytes(selectedTask.downloaded)} / ${formatBytes(selectedTask.total)} · ${formatBytes(selectedTask.speed)}/s`,
      paused: "已暫停",
      completed: "下載完成",
      failed: `下載失敗：${selectedTask.message || "未知錯誤"}`,
      cancelled: "已取消"
    };

    view.status.textContent =
      statusLabels[selectedTask.status] || "未知狀態";

    view.bar.style.width = `${percent}%`;

    const controllable =
      selectedTask.status === "downloading" ||
      selectedTask.status === "paused";

    view.button.hidden = !controllable;
    view.cancel.hidden = !controllable;
    view.openFile.hidden =
      selectedTask.status !== "completed" || !selectedTask.filePath;

    view.retry.hidden = selectedTask.status !== "cancelled";

    view.remove.hidden =
      !["completed", "failed", "cancelled"].includes(selectedTask.status);

    view.button.textContent =
      selectedTask.status === "paused" ? "繼續" : "暫停";

    container.appendChild(view.item);
  }

  for (const [url, view] of downloadViews) {
    if (!activeUrls.has(url)) {
      view.item.remove();
      downloadViews.delete(url);
    }
  }
}

async function refreshDownloads() {
  const response = await chrome.runtime.sendMessage({
    type: "GET_DOWNLOADS"
  });

  const downloads = (response?.downloads || []).reverse();

  for (const [url, view] of taskViews) {
    const selectedFormatId = view.quality.hidden
      ? null
      : view.quality.value;

    const matched = downloads.find(([, task]) =>
      task.url === url &&
      (task.formatId ?? null) === selectedFormatId
    );

    const task = matched
      ? { ...matched[1], taskId: matched[0] }
      : null;

    view.taskId = task?.taskId || null;
    updateTaskView(view, task);
  }

  const visibleVideoUrls = new Set(taskViews.keys());

  const remainingDownloads = downloads.filter(
    ([, task]) => !visibleVideoUrls.has(task.url)
  );

  renderDownloadManager(remainingDownloads);

  const container = document.getElementById("videos");

  if (container.children.length === 0) {
    container.textContent = "尚未偵測到影片，也沒有下載任務";
  }
}

async function loadVideos() {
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

  const response = await chrome.runtime.sendMessage({
    type: "GET_VIDEOS",
    tabId: tab.id
  });

  const videos = response?.videos || [];

  document.getElementById("videoCount").textContent =
    `${videos.length} 個影片`;

  container.replaceChildren();

  if (videos.length === 0) {
    container.textContent = "";
  }

  videos.forEach((url) => {
    const item = document.createElement("div");
    item.className = "video";

    const header = document.createElement("div");
    header.className = "video-header";

    const title = document.createElement("div");
    title.className = "video-title";

    let filename = "未命名影片";

    try {
      filename =
        decodeURIComponent(new URL(url).pathname.split("/").pop()) ||
        filename;
    } catch {
      // 保留預設名稱
    }

    title.textContent = filename;

    title.title = url;

    const type = document.createElement("span");
    type.className = "type";
    type.textContent = /\.m3u8(?:[?#]|$)/i.test(url)
      ? "M3U8"
      : "MP4";

    const remove = document.createElement("button");
    remove.className = "remove-video-button";
    remove.textContent = "×";
    remove.title = "移除影片";
    remove.setAttribute("aria-label", "移除影片");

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

        document.getElementById("videoCount").textContent =
          `${count} 個影片`;

        if (count === 0) {
          container.textContent = "尚未偵測到影片，請先播放影片";
        }
      } catch (error) {
        console.error(error);
        remove.disabled = false;
      }
    });

    header.append(title, type, remove);

    const link = document.createElement("div");
    link.className = "url";
    link.textContent = url;
    link.title = url;

    const actions = document.createElement("div");
    actions.className = "video-actions";

    const quality = document.createElement("select");
    quality.className = "video-quality";
    quality.hidden = true;

    const button = document.createElement("button");
    button.className = "download-button";

    const needsQuality = /\.m3u8(?:[?#]|$)/i.test(url);

    button.disabled = needsQuality;
    button.textContent = needsQuality ? "Loading..." : "Download";

    const cancelButton = document.createElement("button");
    cancelButton.className = "cancel-button";
    cancelButton.textContent = "取消";
    cancelButton.hidden = true;

    const openFileButton = document.createElement("button");
    openFileButton.className = "open-file-button";
    openFileButton.title = "開啟檔案位置";
    openFileButton.setAttribute("aria-label", "開啟檔案位置");
    openFileButton.hidden = true;

    openFileButton.innerHTML = `
      <svg
        xmlns="http://www.w3.org/2000/svg"
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d="M20 20H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2Z"/>
      </svg>
    `;

    actions.append(quality, button, cancelButton, openFileButton);

    const progressTrack = document.createElement("div");
    progressTrack.className = "progress-track";

    const progressBar = document.createElement("div");
    progressBar.className = "progress-bar";
    progressBar.setAttribute("role", "progressbar");
    progressBar.setAttribute("aria-label", "下載進度");
    progressBar.setAttribute("aria-valuemin", "0");
    progressBar.setAttribute("aria-valuemax", "100");

    progressTrack.appendChild(progressBar);

    const footer = document.createElement("div");
    footer.className = "video-footer";

    const status = document.createElement("span");
    status.className = "download-state";
    status.textContent = "尚未下載";

    const speed = document.createElement("span");
    speed.className = "download-speed";
    speed.textContent = "速度：—";

    footer.append(status, speed);

    const view = {
      taskId: null,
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
      refreshDownloads().catch(console.error);
    });

    button.addEventListener("click", async () => {
      button.disabled = true;
      cancelButton.disabled = true;
      button.textContent = "Starting...";
      status.textContent = "正在建立下載任務...";

      try {
        await metadataPromise;

        const currentTask = view.taskId
          ? await getTask(view.taskId)
          : null;

        if (!currentTask ||
            ["completed", "failed", "cancelled"].includes(currentTask.status)) {
          const result = await chrome.runtime.sendMessage({
          type: "START_DOWNLOAD",
          ...(currentTask?.status === "cancelled"
            ? { taskId: view.taskId }
            : {}),
          url,
          title: videoMetadata?.title,
          height: quality.hidden
            ? videoMetadata?.height
            : Number(quality.selectedOptions[0].textContent.replace("p", "")),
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

        await refreshDownloads();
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
        await refreshDownloads();
      } catch (error) {
        status.textContent = `取消失敗：${error.message}`;
      } finally {
        button.disabled = false;
        cancelButton.disabled = false;
      }
    });

    item.append(header, link, actions, progressTrack, footer);
    container.appendChild(item);

    if (/\.m3u8(?:[?#]|$)/i.test(url)) {
      chrome.runtime.sendMessage({
        type: "GET_METADATA",
        url
      }).then((result) => {
        if (!result?.success || !result.metadata?.formats?.length) {
          view.qualityFailed = true;
          button.textContent = "Unavailable";
          return;
        }

        const formats = result.metadata.formats;

        quality.replaceChildren();

        for (const format of formats) {
          const option = document.createElement("option");

          option.value = format.format_id;
          option.textContent = `${format.height}p`;

          quality.appendChild(option);
        }

        quality.selectedIndex = 0;
        quality.hidden = false;

        view.qualityReady = true;
        button.disabled = false;
        button.textContent = "Download";
      }).catch((error) => {
        console.error(error);
        view.qualityFailed = true;
        button.textContent = "Unavailable";
      });
    }
  });

  await refreshDownloads();

  if (videos.length > 0 && tab.url) {
    metadataPromise = chrome.runtime.sendMessage({
      type: "GET_METADATA",
      url: tab.url
    }).then((result) => {
      if (!result?.success || !result.metadata) return;

      videoMetadata = result.metadata;

      const { title } = result.metadata;

      if (title) {
        container.querySelectorAll(".video-title").forEach((element) => {
          element.textContent = title;
        });
      }
    }).catch(console.error);
  }
}

async function getTask(taskId) {
  const response = await chrome.runtime.sendMessage({
    type: "GET_DOWNLOADS"
  });

  return (response?.downloads || []).find(
    ([id]) => id === taskId
  )?.[1];
}

loadVideos();
refreshDownloads().catch(console.error);

setInterval(() => {
  refreshDownloads().catch(console.error);
}, 1000);

document.getElementById("testConnection").addEventListener(
  "click",
  async () => {
    const status = document.getElementById("connectionStatus");
    status.textContent = "正在連線...";

    try {
      const response = await chrome.runtime.sendMessage({
        type: "TEST_NATIVE"
      });

      status.textContent = response.message || "連線成功！";
    } catch (error) {
      status.textContent = `連線失敗：${error.message}`;
    }
  }
);
