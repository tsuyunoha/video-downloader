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

chrome.runtime.onMessage.addListener(
  (message, sender, sendResponse) => {
    if (message.type === "GET_VIDEOS") {
      sendResponse({
        videos: videos.get(message.tabId) || []
      });
    }

    return false;
  }
);

chrome.tabs.onRemoved.addListener((tabId) => {
  videos.delete(tabId);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === "loading") {
    videos.delete(tabId);
  }
});
