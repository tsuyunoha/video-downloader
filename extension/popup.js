chrome.runtime.connect({ name: "download-popup" });
const taskViews = new Map();
const downloadViews = new Map();
let activePageUrl = null;

function cleanVideoTitle(title = "") {
  return title
    .replace(/^\(\d+\)\s*/, "")
    .replace(/\s+[-–]\s+YouTube$/i, "")
    .replace(/\s+[-–]\s+Anime1\.me 動畫線上看$/i, "")
    .replace(/\s+[-–]\s+H動漫\/裏番\/線上看\s+[-–]\s+Hanime1\.me$/i, "")
    .replace(/\s+[-–]\s+Jable\.TV\s*\|.*$/i, "")
    .trim();
}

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

function getDownloadPercent(task) {
  return Number.isFinite(task?.percent)
    ? Math.max(0, Math.min(100, task.percent))
    : null;
}

function getDownloadStatusLabel(status) {
  const labels = {
    starting: "正在建立下載任務...",
    paused: "已暫停",
    completed: "下載完成",
    cancelled: "已取消"
  };

  return labels[status] ?? null;
}

function createProgressBar() {
  const track = document.createElement("div");
  track.className = "progress-track";

  const bar = document.createElement("div");
  bar.className = "progress-bar";
  bar.setAttribute("role", "progressbar");
  bar.setAttribute("aria-label", "下載進度");
  bar.setAttribute("aria-valuemin", "0");
  bar.setAttribute("aria-valuemax", "100");

  track.appendChild(bar);

  return { track, bar };
}

function updateProgressBar(bar, percent) {
  bar.style.width = `${percent ?? 0}%`;

  if (percent !== null) {
    bar.setAttribute("aria-valuenow", String(percent));
  } else {
    bar.removeAttribute("aria-valuenow");
  }
}

function createOpenFileButton() {
  const button = document.createElement("button");
  button.className = "open-file-button";
  button.title = "開啟檔案位置";
  button.setAttribute("aria-label", "開啟檔案位置");
  button.hidden = true;

  button.innerHTML = `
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

  return button;
}

function createVideoActions() {
  const actions = document.createElement("div");
  actions.className = "video-actions";

  const quality = document.createElement("select");
  quality.className = "video-quality";

  const button = document.createElement("button");
  button.className = "download-button";

  const cancel = document.createElement("button");
  cancel.className = "cancel-button";
  cancel.textContent = "取消";

  const openFile = createOpenFileButton();

  actions.append(quality, button, cancel, openFile);

  return { actions, quality, button, cancel, openFile };
}

function createVideoHeader() {
  const header = document.createElement("div");
  header.className = "video-header";

  const title = document.createElement("div");
  title.className = "video-title";

  header.appendChild(title);

  return { header, title };
}

function showDetectionCard(title, message = "正在偵測影片...") {
  const container = document.getElementById("videos");

  let card = document.getElementById("detection-card");

  if (!card) {
    card = document.createElement("div");
    card.id = "detection-card";
    card.className = "video";

    const { header } = createVideoHeader();

    const status = document.createElement("div");
    status.className = "download-state";

    card.append(header, status);
    container.prepend(card);
  }

  card.querySelector(".video-title").textContent = title || "未命名影片";
  card.querySelector(".download-state").textContent = message;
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
  button.hidden = false;
  cancelButton.hidden = true;

  openFileButton.hidden = task?.status !== "completed" || !task.filePath;

  const percent = getDownloadPercent(task);

  updateProgressBar(progressBar, percent);

  speed.textContent = task?.speed != null
    ? `速度：${formatBytes(task.speed)}/s`
    : "速度：—";

  switch (task?.status) {
    case "starting":
      button.textContent = "Starting...";
      button.disabled = true;
      status.textContent = getDownloadStatusLabel("starting");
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
      status.textContent = getDownloadStatusLabel("paused");
      break;

    case "completed":
      button.hidden = true;
      status.textContent = getDownloadStatusLabel("completed");
      break;

    case "failed":
      button.textContent = "Download";
      status.textContent = `下載失敗：${task.message?.trim().split("\n").pop() || "未知錯誤"}`;
      status.title = task.message || "";
      break;

    case "cancelled":
      button.textContent = "重新下載";
      status.textContent = getDownloadStatusLabel("cancelled");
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
    const key = getDownloadGroupKey(task.url);

    if (!groups.has(key)) {
      groups.set(key, []);
    }

    groups.get(key).push([taskId, task]);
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

      const { header, title } = createVideoHeader();

      const status = document.createElement("div");
      status.className = "download-state";

      const { track, bar } = createProgressBar();

      const { actions, quality, button, cancel, openFile } =
        createVideoActions();

      const retry = document.createElement("button");
      retry.className = "download-button";
      retry.textContent = "重新下載";
      retry.hidden = true;

      actions.appendChild(retry);

      const footer = document.createElement("div");
      footer.className = "video-footer";

      header.appendChild(remove);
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

          if (!["cancelled", "interrupted"].includes(task?.status) || !task.url) {
            throw new Error("此任務無法重新下載");
          }

          const result = await chrome.runtime.sendMessage({
            type: "START_DOWNLOAD",
            taskId: selectedTaskId,
            url: task.url,
            referer: task.referer,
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

    view.quality.hidden = tasks.length <= 1;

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

    const title = selectedTask.title
      || selectedTask.url.split("/").pop().split("?")[0];

    view.title.textContent = selectedTask.filePath
      ? selectedTask.filePath.split(/[\\/]/).pop()
      : selectedTask.height
        ? `${title} [${selectedTask.height}p].mp4`
        : title;

    const percent = getDownloadPercent(selectedTask) ?? 0;

    const statusLabels = {
      downloading: `下載中 · ${percent.toFixed(1)}% · ${formatBytes(selectedTask.downloaded)} / ${formatBytes(selectedTask.total)} · ${formatBytes(selectedTask.speed)}/s`,
      completed: `下載完成 · ${formatBytes(selectedTask.total)}`,
      failed: `下載失敗：${selectedTask.message || "未知錯誤"}`,
      interrupted: "下載已中斷，可手動繼續下載",
    };

    view.status.textContent =
      statusLabels[selectedTask.status] ??
      getDownloadStatusLabel(selectedTask.status) ??
      "未知狀態";

    updateProgressBar(view.bar, getDownloadPercent(selectedTask));

    const controllable =
      selectedTask.status === "downloading" ||
      selectedTask.status === "paused";

    view.button.hidden = !controllable;
    view.cancel.hidden = !controllable;
    view.openFile.hidden =
      selectedTask.status !== "completed" || !selectedTask.filePath;

    view.retry.hidden = !["cancelled", "interrupted"].includes(selectedTask.status);
    view.retry.textContent =
      selectedTask.status === "interrupted" ? "繼續下載" : "重新下載";

    view.remove.hidden =
      !["completed", "failed", "cancelled", "interrupted"].includes(selectedTask.status);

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

function getDownloadGroupKey(url) {
  const surritMatch = url.match(
    /^https?:\/\/surrit\.com\/([0-9a-f-]{36})\//i
  );

  if (surritMatch) {
    return `surrit:${surritMatch[1].toLowerCase()}`;
  }

  const match = url.match(
    /^https:\/\/manifest\.googlevideo\.com\/api\/manifest\/hls_(?:playlist|variant)\/.*?\/id\/([^/]+)\//i
  );

  return match ? `youtube:${match[1]}` : url;
}

async function refreshDownloads() {
  const response = await chrome.runtime.sendMessage({
    type: "GET_DOWNLOADS"
  });

  const downloads = (response?.downloads || []).reverse();

  const matchedTaskIds = new Set();
  let quickDownloadMatched = false;

  for (const [url, view] of taskViews) {
    const selectedFormatId = view.quality.hidden
      ? null
      : view.quality.value;

    const matched = downloads.find(([, task]) =>
      getDownloadGroupKey(task.url) === getDownloadGroupKey(url) &&
      (task.formatId ?? null) === selectedFormatId
    ) || (!quickDownloadMatched && downloads.find(([, task]) =>
      task.quickDownload && task.referer === activePageUrl
    ));

    if (matched) {
      matchedTaskIds.add(matched[0]);

      if (matched[1].quickDownload) {
        quickDownloadMatched = true;
      }
    }

    const task = matched
      ? { ...matched[1], taskId: matched[0] }
      : null;

    view.taskId = task?.taskId || null;

    if (task?.status === "completed" && task.height && view.quality.hidden) {
      const option = document.createElement("option");
      option.value = task.formatId ?? "";
      option.textContent = `${task.height}p`;

      view.quality.replaceChildren(option);
      view.quality.hidden = false;
    }

    updateTaskView(view, task);
  }

  const visibleVideoUrls = new Set(
    [...taskViews.keys()].map(getDownloadGroupKey)
  );

  const remainingDownloads = downloads.filter(
    ([taskId, task]) =>
      !matchedTaskIds.has(taskId) &&
      !visibleVideoUrls.has(getDownloadGroupKey(task.url))
  );

  renderDownloadManager(remainingDownloads);
}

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

  const pageMetadata = tab.url?.startsWith("http")
    ? await chrome.runtime.sendMessage({
        type: "GET_METADATA",
        url: tab.url,
        referer: tab.url
      }).catch(() => null)
    : null;

  const directFormats = pageMetadata?.success
    ? pageMetadata.metadata?.formats || []
    : [];

  const useDirectUrl = directFormats.length > 0;

  if (!useDirectUrl) {
    showDetectionCard(pageTitle, "正在嘗試其他偵測方式...");
  }

  const response = useDirectUrl
    ? null
    : await chrome.runtime.sendMessage({
        type: "GET_VIDEOS",
        tabId: tab.id
      });

  const videos = useDirectUrl
    ? [tab.url]
    : response?.videos || [];

  const uniqueVideos = [
    ...new Map(
      [...videos]
        .sort((a, b) => {
          const getPriority = (url) => {
            if (/\/playlist\.m3u8(?:[?#]|$)/i.test(url)) return 10000;
            return Number(url.match(/\/(\d+)p\/video\.m3u8/i)?.[1] || 0);
          };

          return getPriority(a) - getPriority(b);
        })
        .map((url) => [getDownloadGroupKey(url), url])
    ).values()
  ];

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
    const item = document.createElement("div");
    item.className = "video";

    const { header, title } = createVideoHeader();

    let filename = "未命名影片";

    try {
      filename =
        decodeURIComponent(new URL(url).pathname.split("/").pop()) ||
        filename;
    } catch {
      // 保留預設名稱
    }

    let baseTitle = pageTitle || filename;

    function updateVideoTitle() {
      const selected = quality.selectedOptions[0];
      const resolution = selected?.dataset.resolution;

      title.textContent = resolution
        ? `${baseTitle} [${resolution}].mp4`
        : baseTitle;
    }

    title.textContent = baseTitle;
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

        if (count === 0) {
          container.textContent = "尚未偵測到影片，請先播放影片";
        }
      } catch (error) {
        console.error(error);
        remove.disabled = false;
      }
    });

    header.append(type, remove);

    const {
      actions,
      quality,
      button,
      cancel: cancelButton,
      openFile: openFileButton
    } = createVideoActions();

    quality.hidden = true;

    const needsQuality =
      useDirectUrl || /\.m3u8(?:[?#]|$)/i.test(url);

    button.disabled = needsQuality;
    button.textContent = needsQuality ? "Loading..." : "Download";

    cancelButton.hidden = true;

    const {
      track: progressTrack,
      bar: progressBar
    } = createProgressBar();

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

        if (
          !currentTask ||
          ["completed", "failed", "cancelled", "interrupted"].includes(currentTask.status)
        ) {
          const result = await chrome.runtime.sendMessage({
            type: "START_DOWNLOAD",
            ...(["cancelled", "interrupted"].includes(currentTask?.status)
              ? { taskId: view.taskId }
              : {}),
            url,
            referer: tab.url,
            title: pageTitle || videoMetadata?.title,
            height: quality.hidden
              ? videoMetadata?.height
              : Number(quality.selectedOptions[0].dataset.height),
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

    item.append(header, actions, progressTrack, footer);
    container.appendChild(item);

    if (needsQuality) {
      const metadataRequest = useDirectUrl
        ? Promise.resolve(pageMetadata)
        : chrome.runtime.sendMessage({
            type: "GET_METADATA",
            url,
            referer: tab.url
          });

      metadataRequest.then((result) => {
        if (result?.success && result.metadata?.title) {
          baseTitle = result.metadata.title;
          updateVideoTitle();
        }

        if (!result?.success || !result.metadata?.formats?.length) {
          const height = url.match(/\/(\d+)p\/video\.m3u8(?:[?#]|$)/i)?.[1];

          if (height) {
            const option = document.createElement("option");
            option.value = "";
            option.textContent = `${height}p`;

            quality.replaceChildren(option);
            quality.hidden = false;
          }

          view.qualityReady = true;
          button.disabled = false;
          button.textContent = "Download";
          return;
        }

        const formats = [...result.metadata.formats].sort((a, b) => {
          const heightDiff = (b.height || 0) - (a.height || 0);

          if (heightDiff !== 0) return heightDiff;

          const aHls = a.format_id?.startsWith("hls-") ? 1 : 0;
          const bHls = b.format_id?.startsWith("hls-") ? 1 : 0;

          return bHls - aHls;
        });

        const uniqueFormats = [
          ...new Map(
            [...formats].reverse().map((format) => [format.height, format])
          ).values()
        ].reverse();

        quality.replaceChildren();

        for (const format of uniqueFormats) {
          const option = document.createElement("option");

          option.value = format.format_id;
          option.dataset.height = format.height;

          const resolution = format.width && format.height
            ? `${format.width}x${format.height}`
            : null;

          option.textContent = resolution || `${format.height}p`;
          option.dataset.resolution = resolution || "";

          quality.appendChild(option);
        }

        quality.selectedIndex = 0;
        quality.hidden = false;

        quality.addEventListener("change", updateVideoTitle);
        updateVideoTitle();

        view.qualityReady = true;
        button.disabled = false;
        button.textContent = "Download";
      }).catch((error) => {
        console.error(error);
        view.qualityReady = true;
        button.disabled = false;
        button.textContent = "Download";
      });
    }
  });

  await refreshDownloads();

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

setInterval(async () => {
  try {
    await refreshDownloads();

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
