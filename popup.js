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

  const videos = response.videos;

  container.replaceChildren();

  if (videos.length === 0) {
    container.textContent = "尚未偵測到影片，請先播放影片";
    return;
  }

  videos.forEach((url) => {
    const item = document.createElement("div");
    item.className = "video";

    const type = document.createElement("div");
    type.className = "type";
    type.textContent = /\.m3u8(?:[?#]|$)/i.test(url)
      ? "M3U8"
      : "MP4";

    const link = document.createElement("div");
    link.className = "url";
    link.textContent = url;

    const button = document.createElement("button");
    button.textContent = "Download";

    const status = document.createElement("p");

    button.addEventListener("click", async () => {
      button.disabled = true;
      button.textContent = "Downloading...";
      status.textContent = "正在建立背景下載任務...";

      try {
        const response = await chrome.runtime.sendMessage({
          type: "START_DOWNLOAD",
          url: url
        });

        if (!response?.success) {
          throw new Error(response?.message || "無法建立下載任務");
        }

        status.textContent = response.message;
      } catch (error) {
        button.disabled = false;
        button.textContent = "Download";
        status.textContent = `下載失敗：${error.message}`;
      }
    });

    item.append(type, link, button, status);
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
