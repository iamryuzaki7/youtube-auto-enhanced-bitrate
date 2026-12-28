(function initIsolatedBridge() {
  "use strict";

  const CHANNEL = "yt-ebr";
  const STORAGE_KEY_ENABLED = "enabled";

  let enabled = true;
  let latestStatus = {
    status: "no_player",
    enabled: true,
    videoId: null,
    currentQuality: "unknown",
    currentLabel: "",
    enhancedAvailable: false,
    enhancedLabel: null,
    manualOverride: false
  };

  function postToMain(type, payload = {}) {
    window.postMessage(
      {
        channel: CHANNEL,
        from: "bridge",
        type,
        ...payload
      },
      window.location.origin
    );
  }

  function loadEnabledState() {
    chrome.storage.local.get({ [STORAGE_KEY_ENABLED]: true }, (items) => {
      if (chrome.runtime.lastError) {
        return;
      }
      enabled = Boolean(items[STORAGE_KEY_ENABLED]);
      latestStatus = { ...latestStatus, enabled };
      postToMain("SET_ENABLED", { enabled });
    });
  }

  window.addEventListener("message", (event) => {
    if (event.source !== window) {
      return;
    }
    const data = event.data;
    if (!data || data.channel !== CHANNEL || data.from !== "main") {
      return;
    }

    if (data.type === "MAIN_READY") {
      postToMain("SET_ENABLED", { enabled });
      postToMain("REQUEST_STATUS");
    } else if (data.type === "STATUS_UPDATE" && data.status) {
      latestStatus = data.status;
    }
  });

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "local" || !changes[STORAGE_KEY_ENABLED]) {
      return;
    }
    enabled = Boolean(changes[STORAGE_KEY_ENABLED].newValue);
    latestStatus = { ...latestStatus, enabled };
    postToMain("SET_ENABLED", { enabled });
  });

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || typeof message.type !== "string") {
      return false;
    }

    if (message.type === "GET_STATUS") {
      postToMain("REQUEST_STATUS");
      sendResponse({ ok: true, status: { ...latestStatus, enabled } });
      return false;
    }

    if (message.type === "RESET_TO_AUTO") {
      postToMain("RESET_TO_AUTO");
      sendResponse({ ok: true });
      return false;
    }

    return false;
  });

  loadEnabledState();
})();
