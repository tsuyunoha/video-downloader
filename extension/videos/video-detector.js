import { getDownloadGroupKey } from "../downloads/download-manager.js";

export async function detectVideos(tab) {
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

                        return Number(
                            url.match(/\/(\d+)p\/video\.m3u8/i)?.[1] || 0
                        );
                    };

                    return getPriority(a) - getPriority(b);
                })
                .map((url) => [getDownloadGroupKey(url), url])
        ).values()
    ];

    return { pageMetadata, useDirectUrl, uniqueVideos };
}
