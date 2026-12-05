import {
    populateQualityOptions,
    updateVideoTitle,
    populateFallbackQuality,
    enableDownloadButton
} from "../popup/popup-ui.js";

export function initializeVideoMetadata({
    url,
    tabUrl,
    useDirectUrl,
    pageMetadata,
    pageTitle,
    baseTitle: initialTitle,
    title,
    quality,
    button,
    view
}) {
    let baseTitle = initialTitle;

    const metadataRequest = useDirectUrl
        ? Promise.resolve(pageMetadata)
        : chrome.runtime.sendMessage({
            type: "GET_METADATA",
            url,
            referer: tabUrl
        });

    metadataRequest.then((result) => {
        if (result?.success && result.metadata?.title && !pageTitle) {
            baseTitle = result.metadata.title;
            updateVideoTitle(title, quality, baseTitle);
        }

        if (!result?.success || !result.metadata?.formats?.length) {
            const height = url.match(/\/(\d+)p\/video\.m3u8(?:[?#]|$)/i)?.[1];

            if (height) {
                populateFallbackQuality(quality, height);
            }

            view.qualityReady = true;
            enableDownloadButton(button);
            return;
        }

        populateQualityOptions(quality, result.metadata.formats);

        quality.addEventListener("change", () => {
            updateVideoTitle(title, quality, baseTitle);
        });

        updateVideoTitle(title, quality, baseTitle);

        view.qualityReady = true;
        enableDownloadButton(button);
    }).catch((error) => {
        console.error(error);
        view.qualityReady = true;
        enableDownloadButton(button);
    });
}
