import {
    connectHost,
    getDownloadCookie,
    pendingRequests
} from "./native-client.js";

import {
    downloads,
    downloadHistoryReady,
    saveDownloadHistory,
    updateDownloadBadge
} from "./download-manager.js";

import {
    videos,
    cleanVideoTitle
} from "./video-detector.js";


export const quickDownloadTasks = new Map();

const quickDownloadTabs = new Set();


async function startQuickDownload(quick, url, onMessage, formatId = null, height = null) {
    const taskId = crypto.randomUUID();

    quickDownloadTasks.set(taskId, quick);

    try {
        const result = await sendNativeRequest({
            type: "START_DOWNLOAD",
            taskId,
            url,
            referer: quick.pageUrl,
            title: quick.title,
            height,
            formatId
        }, onMessage);

        if (!result?.success) {
            throw new Error(result?.message || "無法建立下載任務");
        }

        console.log("[Quick Download] 已建立下載任務", url);
    } catch (error) {
        quickDownloadTasks.delete(taskId);
        throw error;
    }
}


async function findPageVideoSources(tabId) {
    try {
        const frames = await chrome.scripting.executeScript({
            target: { tabId, allFrames: true },
            func: () => {
                const urls = new Set();

                const add = (value) => {
                    if (typeof value !== "string") return;

                    try {
                        const url = new URL(value, document.baseURI).href;

                        if (/\.(?:m3u8|mp4)(?:[?#]|$)/i.test(url)) {
                            urls.add(url);
                        }
                    } catch (_) {
                        // Ignore invalid URLs.
                    }
                };

                for (const element of document.querySelectorAll("video, source")) {
                    add(element.currentSrc);
                    add(element.src);
                    add(element.getAttribute("src"));
                }

                for (const resource of performance.getEntriesByType("resource")) {
                    add(resource.name);
                }

                return [...urls];
            }
        });

        return frames.flatMap((frame) => frame.result || []);
    } catch (error) {
        console.warn("[Quick Download] 無法讀取網頁影片來源：", error);
        return [];
    }
}


export async function retryQuickDownload(quick, onMessage) {
    const captured = videos.get(quick.tabId) || [];
    const inspected = await findPageVideoSources(quick.tabId);

    const sources = [...new Set([...captured, ...inspected])]
        .filter((url) => url !== quick.pageUrl && !quick.tried?.has(url));

    console.log("[Quick Download] 備援來源：", sources);

    const candidates = quick.candidates || [];

    for (const url of (quick.candidates ? [] : sources)) {
        const result = await sendNativeRequest({
            type: "GET_METADATA",
            url,
            referer: quick.pageUrl
        }, onMessage);

        if (result.success && result.metadata?.formats?.length) {
            const highest = Math.max(
                ...result.metadata.formats.map((f) => f.height || 0)
            );

            candidates.push({ url, height: highest });
        } else {
            const height = Number(
                url.match(/\/(\d+)p\/video\.m3u8/i)?.[1] || 0
            );

            candidates.push({ url, height });
        }
    }

    candidates.sort((a, b) =>
        b.height - a.height ||
        Number(/\/(?:playlist|master)\.m3u8(?:[?#]|$)/i.test(b.url)) -
        Number(/\/(?:playlist|master)\.m3u8(?:[?#]|$)/i.test(a.url))
    );

    quick.candidates = candidates;
    quick.tried ||= new Set();

    while (quick.candidates.length) {
        const candidate = quick.candidates.shift();
        quick.tried.add(candidate.url);

        try {
            await startQuickDownload(
                quick,
                candidate.url,
                onMessage,
                null,
                candidate.height || null
            );

            // 備援成功啟動後，移除原始網址的失敗紀錄。
            if (quick.failedTaskId) {
                downloads.delete(quick.failedTaskId);
                saveDownloadHistory().catch(console.error);
            }

            return;
        } catch (error) {
            console.warn(
                "[Quick Download] 無法啟動備援來源",
                candidate.url,
                error
            );
        }
    }

    console.error("[Quick Download] 所有已偵測來源均無法下載");

    if (quick.failedTaskId) {
        const task = downloads.get(quick.failedTaskId);

        if (task) {
            task.status = "failed";
            task.message = "所有下載來源均無法使用";

            updateDownloadBadge();
            saveDownloadHistory().catch(console.error);
        }
    }

    quickDownloadTabs.delete(quick.tabId);
}


function sendNativeRequest(message, onMessage) {
    return new Promise((resolve, reject) => {
        const requestId = message.taskId || crypto.randomUUID();

        pendingRequests.set(requestId, resolve);

        try {
            const nativeTypes = {
                GET_METADATA: "GET_METADATA",
                GET_DOWNLOADS: null,
                START_DOWNLOAD: "DOWNLOAD"
            };

            if (message.type === "GET_DOWNLOADS") {
                pendingRequests.delete(requestId);
                downloadHistoryReady.then(() => {
                    resolve({
                        downloads: Array.from(downloads.entries())
                    });
                }).catch(reject);
                return;
            }

            if (message.type === "START_DOWNLOAD") {
                downloads.set(requestId, {
                    url: message.url,
                    referer: message.referer,
                    title: message.title,
                    height: message.height,
                    formatId: message.formatId,
                    quickDownload: true,
                    status: "starting",
                    message: "正在建立下載任務...",
                    percent: 0,
                    downloaded: 0,
                    total: null,
                    speed: null,
                    eta: null,
                    filePath: null
                });

                updateDownloadBadge();
                saveDownloadHistory().catch(console.error);
            }

            const postMessage = async () => {
                const cookie = message.type === "START_DOWNLOAD"
                    ? await getDownloadCookie(message.url)
                    : null;

                connectHost(onMessage).postMessage({
                    ...message,
                    type: nativeTypes[message.type],
                    requestId,
                    cookie
                });
            };

            postMessage().catch(error => {
                pendingRequests.delete(requestId);
                reject(error);
            });
        } catch (error) {
            pendingRequests.delete(requestId);
            reject(error);
        }
    });
}


async function quickDownload(tab, onMessage) {
    if (!tab?.id || !tab.url?.startsWith("http")) return;

    if (quickDownloadTabs.has(tab.id)) return;

    quickDownloadTabs.add(tab.id);

    try {
        const url = tab.url;

        const response = await sendNativeRequest({
            type: "GET_DOWNLOADS"
        }, onMessage);

        const duplicate = (response?.downloads || []).some(([, task]) =>
            task.url === url &&
            ["starting", "downloading", "paused"].includes(task.status)
        );

        if (duplicate) {
            console.log("[Quick Download] 影片已在下載中");
            return;
        }

        await startQuickDownload({
            tabId: tab.id,
            pageUrl: url,
            title: cleanVideoTitle(tab.title)
        }, url, onMessage);
    } catch (error) {
        console.error("[Quick Download] 下載失敗：", error);
        quickDownloadTabs.delete(tab.id);
    }
}


export function registerQuickDownloadCommand(onMessage) {
    chrome.commands.onCommand.addListener(async (command) => {
        if (command !== "download-best-quality") return;

        const [tab] = await chrome.tabs.query({
            active: true,
            currentWindow: true
        });

        await quickDownload(tab, onMessage);
    });
}


export function removeQuickDownloadTab(tabId) {
    quickDownloadTabs.delete(tabId);
}
