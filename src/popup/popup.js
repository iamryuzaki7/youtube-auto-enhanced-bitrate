(function initPopup() {
  "use strict";

  const STORAGE_KEY_ENABLED = "enabled";

  const enabledToggle = document.getElementById("enabledToggle");
  const statusBadge = document.getElementById("statusBadge");
  const qualityValue = document.getElementById("qualityValue");
  const statusHint = document.getElementById("statusHint");
  const resetAutoBtn = document.getElementById("resetAutoBtn");

  let activeTabId = null;

  const QUALITY_FALLBACK_LABELS = {
    highres: "4320p (8K)",
    hd2880: "2880p (5K)",
    hd2160: "2160p (4K)",
    hd1440: "1440p",
    hd1080: "1080p",
    hd720: "720p",
    large: "480p",
    medium: "360p",
    small: "240p",
    tiny: "144p",
    auto: "Auto"
  };

  function formatQuality(status) {
    if (status?.currentLabel) {
      return status.currentLabel;
    }
    if (status?.currentQuality && QUALITY_FALLBACK_LABELS[status.currentQuality]) {
      return QUALITY_FALLBACK_LABELS[status.currentQuality];
    }
    return "—";
  }

  function setBadge(text, variant) {
    statusBadge.textContent = text;
    statusBadge.className = `badge badge-${variant}`;
  }

  function renderStatus(status, enabled) {
    enabledToggle.checked = Boolean(enabled);
    resetAutoBtn.hidden = true;

    if (!enabled) {
      setBadge("Disabled", "muted");
      qualityValue.textContent = formatQuality(status);
      statusHint.textContent = "Auto-upgrade is paused. Toggle on to resume.";
      return;
    }

    if (!status) {
      setBadge("Not on YouTube", "muted");
      qualityValue.textContent = "—";
      statusHint.textContent = "Open a YouTube watch page to monitor playback quality.";
      return;
    }

    qualityValue.textContent = formatQuality(status);

    switch (status.status) {
      case "upgraded":
        setBadge("Upgraded", "green");
        statusHint.textContent = "Automatically switched from standard 1080p to Enhanced bitrate.";
        break;
      case "manual_override":
        setBadge("Manual Override", "amber");
        statusHint.textContent = "Respecting your manual quality pick for this video. Next video resets to Auto.";
        resetAutoBtn.hidden = false;
        break;
      case "no_enhanced_available":
        setBadge("No Enhanced Stream", "muted");
        statusHint.textContent = "Playing 1080p, but no playable Enhanced bitrate stream is available on this video.";
        break;
      case "ad_playing":
        setBadge("Ad Playing", "muted");
        statusHint.textContent = "Waiting for ad playback to finish before checking quality.";
        break;
      case "unsupported_page":
        setBadge("Shorts / Other", "muted");
        statusHint.textContent = "Only active on standard YouTube watch pages.";
        break;
      case "needs_refresh":
        setBadge("Refresh Tab", "amber");
        statusHint.textContent = "Reload this YouTube tab once after installing or updating the extension.";
        break;
      case "no_player":
        setBadge("Waiting for Video", "blue");
        statusHint.textContent = "Open a video on YouTube to activate event-driven monitoring.";
        break;
      case "monitoring":
      default:
        setBadge("Auto (Monitoring)", "blue");
        statusHint.textContent = "Staying in Auto mode; will upgrade instantly if playback hits 1080p.";
        break;
    }
  }

  function queryActiveTabStatus(enabled) {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const tab = tabs?.[0];
      const url = tab?.url || "";
      const isYouTubeUrl = url.startsWith("https://www.youtube.com/");

      if (!tab?.id || (url && !isYouTubeUrl)) {
        activeTabId = null;
        renderStatus(null, enabled);
        return;
      }

      activeTabId = tab.id;
      chrome.tabs.sendMessage(tab.id, { type: "GET_STATUS" }, (response) => {
        if (chrome.runtime.lastError || !response?.ok) {
          if (isYouTubeUrl) {
            renderStatus({ status: "needs_refresh" }, enabled);
          } else {
            renderStatus(null, enabled);
          }
          return;
        }
        renderStatus(response.status, enabled);
      });
    });
  }

  function refresh() {
    chrome.storage.local.get({ [STORAGE_KEY_ENABLED]: true }, (items) => {
      const enabled = Boolean(items[STORAGE_KEY_ENABLED]);
      queryActiveTabStatus(enabled);
    });
  }

  enabledToggle.addEventListener("change", () => {
    const nextEnabled = enabledToggle.checked;
    chrome.storage.local.set({ [STORAGE_KEY_ENABLED]: nextEnabled }, () => {
      setTimeout(refresh, 60);
    });
  });

  resetAutoBtn.addEventListener("click", () => {
    if (activeTabId === null) {
      return;
    }
    chrome.tabs.sendMessage(activeTabId, { type: "RESET_TO_AUTO" }, () => {
      if (!chrome.runtime.lastError) {
        setTimeout(refresh, 80);
      }
    });
  });

  refresh();
})();
