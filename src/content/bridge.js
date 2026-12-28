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

  const pendingStatusResponders = [];

  function flushPendingStatusResponders() {
    while (pendingStatusResponders.length > 0) {
      const respond = pendingStatusResponders.shift();
      respond({ ok: true, status: { ...latestStatus, enabled } });
    }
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
      flushPendingStatusResponders();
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
      let settled = false;
      const finish = (payload) => {
        if (settled) {
          return;
        }
        settled = true;
        sendResponse(payload);
      };

      pendingStatusResponders.push(finish);
      postToMain("REQUEST_STATUS");
      // Fallback ensures popup resolves even if main-world has not initialized yet.
      requestAnimationFrame(() => finish({ ok: true, status: { ...latestStatus, enabled } }));
      return true;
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
