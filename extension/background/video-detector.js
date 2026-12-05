const videos = new Map();
const dismissedVideos = new Map();

export function cleanVideoTitle(title = "") {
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

export { videos, dismissedVideos };
