async function loadVideos() {
  const container = document.getElementById("videos");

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

  const videos = response.videos || [];

  document.getElementById("videoCount").textContent =
    `${videos.length} 個影片`;

  container.replaceChildren();

  if (videos.length === 0) {
    container.textContent = "尚未偵測到影片，請先播放影片";
    return;
  }

  videos.forEach((url) => {
    const item = document.createElement("div");
    item.className = "video";

    const header = document.createElement("div");
    header.className = "video-header";

    const title = document.createElement("div");
    title.className = "video-title";

    try {
      title.textContent =
        decodeURIComponent(new URL(url).pathname.split("/").pop()) ||
        "未命名影片";
    } catch {
      title.textContent = "未命名影片";
    }
    title.title = url;

    const type = document.createElement("span");
    type.className = "type";
    type.textContent = /\.m3u8(?:[?#]|$)/i.test(url)
      ? "M3U8"
      : "MP4";

    header.append(title, type);

    const link = document.createElement("div");
    link.className = "url";
    link.textContent = url;
    link.title = url;

    const actions = document.createElement("div");
    actions.className = "video-actions";

    const button = document.createElement("button");
    button.className = "download-button";
    button.textContent = "Download";

    actions.appendChild(button);

    const progressTrack = document.createElement("div");
    progressTrack.className = "progress-track";

    const progressBar = document.createElement("div");
    progressBar.className = "progress-bar";
    progressBar.setAttribute("role", "progressbar");
    progressBar.setAttribute("aria-label", "下載進度");
    progressBar.setAttribute("aria-valuemin", "0");
    progressBar.setAttribute("aria-valuemax", "100");
    progressBar.removeAttribute("aria-valuenow");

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

    button.addEventListener("click", async () => {
      button.disabled = true;
      button.textContent = "Downloading...";
      status.textContent = "正在建立下載任務...";

      try {
        const response = await chrome.runtime.sendMessage({
          type: "START_DOWNLOAD",
          url
        });

        if (!response?.success) {
          throw new Error(response?.message || "無法建立下載任務");
        }

        status.textContent = "下載中 · 進度未知";
      } catch (error) {
        button.disabled = false;
        button.textContent = "Download";
        status.textContent = `下載失敗：${error.message}`;
      }
    });

    item.append(header, link, actions, progressTrack, footer);
    container.appendChild(item);
  });
}

loadVideos();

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
