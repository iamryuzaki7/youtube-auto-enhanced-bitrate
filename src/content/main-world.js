(function initMainWorld() {
  "use strict";

  const CHANNEL = "yt-ebr";
  const engine = globalThis.YTEnhancedBitrateEngine;
  if (!engine) {
    return;
  }

  const attachedPlayers = new WeakSet();
  let activePlayer = null;
  let controller = null;
  let enabled = true;
  let playerDiscoveryObserver = null;

  function postToBridge(type, payload = {}) {
    window.postMessage(
      {
        channel: CHANNEL,
        from: "main",
        type,
        ...payload
      },
      window.location.origin
    );
  }

  function isShortsPath() {
    return window.location.pathname.startsWith("/shorts/");
  }

  function isPlayerReady(player) {
    return Boolean(
      player &&
      typeof player.getAvailableQualityData === "function" &&
      typeof player.addEventListener === "function"
    );
  }

  function findMoviePlayer() {
    const player = document.getElementById("movie_player");
    return isPlayerReady(player) ? player : null;
  }

  function isAdPlayingFor(player) {
    return Boolean(
      player &&
      (player.classList.contains("ad-showing") ||
        player.classList.contains("ad-interrupting"))
    );
  }

  function handlePlayerClick(event) {
    if (!event.isTrusted || !(event.target instanceof Element)) {
      return;
    }
    if (!controller || isShortsPath()) {
      return;
    }

    const menuItem = event.target.closest(
      '.ytp-settings-menu [role="menuitemradio"], .ytp-quality-menu .ytp-menuitem'
    );
    if (!menuItem) {
      return;
    }

    const panel = menuItem.closest(".ytp-panel");
    const isQualitySubmenu = Boolean(
      menuItem.closest(".ytp-quality-menu") ||
      (panel && panel.querySelector(".ytp-panel-header button"))
    );
    if (!isQualitySubmenu) {
      return;
    }

    const labelText = (menuItem.textContent || "").trim();
    if (!labelText) {
      return;
    }

    if (/^\d{3,4}[ps]\b/i.test(labelText)) {
      const hasPremiumBadge = Boolean(
        menuItem.querySelector(".ytp-premium-label") ||
        /\b(premium|enhanced)\b/i.test(labelText)
      );
      controller.handleManualQualitySelection({
        isAuto: false,
        isEnhanced: hasPremiumBadge
      });
      return;
    }

    const isLikelyAutoOption =
      /\bauto\b/i.test(labelText) ||
      Boolean(menuItem.querySelector(".ytp-menu-label-secondary"));

    if (isLikelyAutoOption) {
      // Sibling resolution check avoids misclassifying Auto/Normal rows in speed or caption submenus.
      const siblingTexts = Array.from(
        menuItem.parentElement?.querySelectorAll('[role="menuitemradio"], .ytp-menuitem') || []
      ).map((el) => (el.textContent || "").trim());

      if (siblingTexts.some((txt) => /^\d{3,4}[ps]\b/i.test(txt))) {
        controller.handleManualQualitySelection({ isAuto: true });
      }
    }
  }

  function attachToPlayer(player) {
    if (!isPlayerReady(player)) {
      return false;
    }

    if (activePlayer === player && attachedPlayers.has(player)) {
      return true;
    }

    activePlayer = player;
    controller = engine.createQualityController({
      player,
      initialEnabled: enabled,
      isAdPlaying: () => isShortsPath() || isAdPlayingFor(player),
      onStatusChange: (status) => {
        postToBridge("STATUS_UPDATE", { status });
      }
    });

    if (!attachedPlayers.has(player)) {
      attachedPlayers.add(player);

      player.addEventListener("onPlaybackQualityChange", (newQuality) => {
        if (activePlayer !== player || !controller || isShortsPath()) {
          return;
        }
        controller.handlePlaybackQualityChange(newQuality);
      });

      player.addEventListener("onStateChange", (stateCode) => {
        if (activePlayer !== player || !controller || isShortsPath()) {
          return;
        }
        controller.handlePlayerStateChange(stateCode);
      });

      player.addEventListener("click", handlePlayerClick, true);
    }

    if (!isShortsPath()) {
      controller.handleVideoContextChange();
    } else {
      postToBridge("STATUS_UPDATE", { status: controller.getStatus() });
    }

    return true;
  }

  function ensurePlayerAttached() {
    const player = findMoviePlayer();
    if (player) {
      if (playerDiscoveryObserver) {
        playerDiscoveryObserver.disconnect();
        playerDiscoveryObserver = null;
      }
      attachToPlayer(player);
      return true;
    }

    if (playerDiscoveryObserver) {
      return false;
    }

    const observeRoot = document.body || document.documentElement;
    if (!observeRoot) {
      return false;
    }

    playerDiscoveryObserver = new MutationObserver(() => {
      const candidate = findMoviePlayer();
      if (candidate) {
        playerDiscoveryObserver.disconnect();
        playerDiscoveryObserver = null;
        attachToPlayer(candidate);
      }
    });

    playerDiscoveryObserver.observe(observeRoot, {
      childList: true,
      subtree: true
    });

    return false;
  }

  function handleNavigationOrPlayerUpdate() {
    if (isShortsPath()) {
      postToBridge("STATUS_UPDATE", {
        status: {
          status: "unsupported_page",
          enabled,
          videoId: null,
          currentQuality: "unknown",
          currentLabel: "",
          enhancedAvailable: false,
          enhancedLabel: null,
          manualOverride: false
        }
      });
      return;
    }

    if (ensurePlayerAttached() && controller) {
      controller.handleVideoContextChange();
    }
  }

  window.addEventListener("message", (event) => {
    if (event.source !== window) {
      return;
    }
    const data = event.data;
    if (!data || data.channel !== CHANNEL || data.from !== "bridge") {
      return;
    }

    if (data.type === "SET_ENABLED") {
      enabled = Boolean(data.enabled);
      if (controller) {
        controller.setEnabled(enabled);
      } else {
        postToBridge("STATUS_UPDATE", {
          status: {
            status: enabled ? "no_player" : "disabled",
            enabled,
            videoId: null,
            currentQuality: "unknown",
            currentLabel: "",
            enhancedAvailable: false,
            enhancedLabel: null,
            manualOverride: false
          }
        });
      }
    } else if (data.type === "REQUEST_STATUS") {
      if (controller && !isShortsPath()) {
        postToBridge("STATUS_UPDATE", { status: controller.getStatus() });
      } else {
        postToBridge("STATUS_UPDATE", {
          status: {
            status: isShortsPath() ? "unsupported_page" : enabled ? "no_player" : "disabled",
            enabled,
            videoId: null,
            currentQuality: "unknown",
            currentLabel: "",
            enhancedAvailable: false,
            enhancedLabel: null,
            manualOverride: false
          }
        });
      }
    } else if (data.type === "RESET_TO_AUTO") {
      if (controller && !isShortsPath()) {
        controller.resetToAuto();
      }
    }
  });

  window.addEventListener("yt-navigate-finish", handleNavigationOrPlayerUpdate);
  document.addEventListener("yt-player-updated", handleNavigationOrPlayerUpdate);

  ensurePlayerAttached();
  postToBridge("MAIN_READY");
})();
