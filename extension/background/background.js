import {
  clearUnseenCompletion,
  updateDownloadBadge
} from "./download-manager.js";

import {
  registerQuickDownloadCommand
} from "./quick-download.js";

import {
  registerMessageHandler
} from "./message-handler.js";

import {
  handleNativeMessage
} from "./native-message-handler.js";


chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "download-popup") return;

  clearUnseenCompletion();
  updateDownloadBadge();
});

registerMessageHandler(handleNativeMessage);
registerQuickDownloadCommand(handleNativeMessage);
