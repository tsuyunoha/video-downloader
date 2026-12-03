export function createProgressBar() {
    const track = document.createElement("div");
    track.className = "progress-track";

    const bar = document.createElement("div");
    bar.className = "progress-bar";
    bar.setAttribute("role", "progressbar");
    bar.setAttribute("aria-label", "下載進度");
    bar.setAttribute("aria-valuemin", "0");
    bar.setAttribute("aria-valuemax", "100");

    track.appendChild(bar);

    return { track, bar };
}

export function updateProgressBar(bar, percent) {
    bar.style.width = `${percent ?? 0}%`;

    if (percent !== null) {
        bar.setAttribute("aria-valuenow", String(percent));
    } else {
        bar.removeAttribute("aria-valuenow");
    }
}

export function createOpenFileButton() {
    const button = document.createElement("button");
    button.className = "open-file-button";
    button.title = "開啟檔案位置";
    button.setAttribute("aria-label", "開啟檔案位置");
    button.hidden = true;

    button.innerHTML = `
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d="M20 20H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2Z"/>
    </svg>
  `;

    return button;
}

export function createVideoActions() {
    const actions = document.createElement("div");
    actions.className = "video-actions";

    const quality = document.createElement("select");
    quality.className = "video-quality";

    const button = document.createElement("button");
    button.className = "download-button";

    const cancel = document.createElement("button");
    cancel.className = "cancel-button";
    cancel.textContent = "取消";

    const openFile = createOpenFileButton();

    actions.append(quality, button, cancel, openFile);

    return { actions, quality, button, cancel, openFile };
}

export function createVideoHeader() {
    const header = document.createElement("div");
    header.className = "video-header";

    const title = document.createElement("div");
    title.className = "video-title";

    header.appendChild(title);

    return { header, title };
}

export function showDetectionCard(
    title,
    message = "正在偵測影片..."
) {
    const container = document.getElementById("videos");

    let card = document.getElementById("detection-card");

    if (!card) {
        card = document.createElement("div");
        card.id = "detection-card";
        card.className = "video";

        const { header } = createVideoHeader();

        const status = document.createElement("div");
        status.className = "download-state";

        card.append(header, status);
        container.prepend(card);
    }

    card.querySelector(".video-title").textContent =
        title || "未命名影片";

    card.querySelector(".download-state").textContent = message;
}

export function populateQualityOptions(quality, formats) {
    const sortedFormats = [...formats].sort((a, b) => {
        const heightDiff = (b.height || 0) - (a.height || 0);

        if (heightDiff !== 0) return heightDiff;

        const aHls = a.format_id?.startsWith("hls-") ? 1 : 0;
        const bHls = b.format_id?.startsWith("hls-") ? 1 : 0;

        return bHls - aHls;
    });

    const uniqueFormats = [
        ...new Map(
            [...sortedFormats].reverse().map((format) => [format.height, format])
        ).values()
    ].reverse();

    quality.replaceChildren();

    for (const format of uniqueFormats) {
        const option = document.createElement("option");

        option.value = format.format_id;
        option.dataset.height = format.height;

        const resolution = format.width && format.height
            ? `${format.width}x${format.height}`
            : null;

        option.textContent = resolution || `${format.height}p`;
        option.dataset.resolution = resolution || "";

        quality.appendChild(option);
    }

    quality.selectedIndex = 0;
    quality.hidden = false;
}

export function updateVideoTitle(title, quality, baseTitle) {
    const selected = quality.selectedOptions[0];
    const resolution = selected?.dataset.resolution;

    title.textContent = resolution
        ? `${baseTitle} [${resolution}].mp4`
        : baseTitle;
}
