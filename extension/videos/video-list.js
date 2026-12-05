import {
    createProgressBar,
    createVideoActions,
    createVideoFooter,
    appendVideoItem,
    initializeVideoActions,
    createVideoCard
} from "../popup/popup-ui.js";

import { bindVideoActions } from "./video-actions.js";
import { initializeVideoMetadata } from "./video-metadata.js";

export function initializeVideoList({
    tab,
    container,
    pageTitle,
    pageMetadata,
    useDirectUrl,
    uniqueVideos,
    taskViews,
    downloadViews,
    getActivePageUrl,
    getMetadataPromise,
    getVideoMetadata
}) {
    uniqueVideos.forEach((url) => {
        const {
            item,
            header,
            title,
            remove,
            baseTitle: initialTitle
        } = createVideoCard(url, pageTitle);

        const {
            actions,
            quality,
            button,
            cancel: cancelButton,
            openFile: openFileButton
        } = createVideoActions();

        const needsQuality =
            useDirectUrl || /\.m3u8(?:[?#]|$)/i.test(url);

        initializeVideoActions(quality, button, cancelButton, needsQuality);

        const {
            track: progressTrack,
            bar: progressBar
        } = createProgressBar();

        const { footer, status, speed } = createVideoFooter();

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

        bindVideoActions({
            tab,
            url,
            container,
            item,
            remove,
            view,
            openFileButton,
            quality,
            button,
            cancelButton,
            status,
            pageTitle,
            taskViews,
            downloadViews,
            getActivePageUrl,
            getMetadataPromise,
            getVideoMetadata
        });

        appendVideoItem(container, item, header, actions, progressTrack, footer);

        if (needsQuality) {
            initializeVideoMetadata({
                url,
                tabUrl: tab.url,
                useDirectUrl,
                pageMetadata,
                pageTitle,
                baseTitle: initialTitle,
                title,
                quality,
                button,
                view
            });
        }
    });
}
