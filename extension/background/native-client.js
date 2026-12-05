let nativePort = null;

export const pendingRequests = new Map();

export async function getDownloadCookie(url) {
    const hostname = new URL(url).hostname;

    if (!hostname.endsWith(".v.anime1.me")) {
        return null;
    }

    const cookies = await chrome.cookies.getAll({ url });

    return cookies
        .filter(({ name }) => ["e", "p", "h"].includes(name))
        .map(({ name, value }) => `${name}=${value}`)
        .join("; ") || null;
}

export function connectHost(onMessage) {
    if (nativePort) return nativePort;

    const port = chrome.runtime.connectNative(
        "com.video_downloader.host"
    );

    nativePort = port;

    port.onMessage.addListener(onMessage);

    port.onDisconnect.addListener(() => {
        const error = chrome.runtime.lastError?.message
            || "Native Messaging 連線已中斷";

        if (nativePort === port) {
            nativePort = null;
        }

        for (const callback of pendingRequests.values()) {
            callback({
                success: false,
                message: error
            });
        }

        pendingRequests.clear();
    });

    return port;
}
