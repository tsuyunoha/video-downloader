export function initializePopupControls() {
    const clearCompletedButton = document.getElementById("clearCompletedButton");

    clearCompletedButton.addEventListener("click", async () => {
        try {
            const response = await chrome.runtime.sendMessage({
                type: "CLEAR_COMPLETED_DOWNLOADS"
            });

            if (!response?.success) {
                alert(response?.message || "清除下載紀錄失敗");
                return;
            }

            location.reload();
        } catch (error) {
            alert(`清除下載紀錄失敗：${error.message}`);
        }
    });

    // 設定選單
    const settingsButton = document.getElementById("settingsButton");
    const settingsMenu = document.getElementById("settingsMenu");

    const downloadLocationButton = document.getElementById("downloadLocationButton");

    downloadLocationButton.addEventListener("click", async () => {
        settingsMenu.hidden = true;
        settingsButton.setAttribute("aria-expanded", "false");

        try {
            const response = await chrome.runtime.sendMessage({
                type: "CHOOSE_DOWNLOAD_DIR"
            });

            if (!response?.success) {
                alert(response?.message || "無法選擇下載位置");
            }
        } catch (error) {
            alert(`無法選擇下載位置：${error.message}`);
        }
    });

    settingsButton.addEventListener("click", () => {
        settingsMenu.hidden = !settingsMenu.hidden;
        settingsButton.setAttribute("aria-expanded", String(!settingsMenu.hidden));
    });

    document.addEventListener("click", (event) => {
        if (!event.target.closest(".settings-container")) {
            settingsMenu.hidden = true;
            settingsButton.setAttribute("aria-expanded", "false");
        }
    });
}
