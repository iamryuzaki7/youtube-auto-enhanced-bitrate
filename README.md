# YouTube Auto 1080p Enhanced Bitrate

A lightweight, zero-dependency **Manifest V3 Chrome Extension** that automatically upgrades YouTube playback from standard **1080p** to **1080p Enhanced bitrate** (`1080p Premium`) using a purely **event-driven (zero-polling)** architecture.

## How It Works

Instead of running timers or clicking through YouTube's gear menu UI, this extension hooks directly into YouTube's internal `#movie_player` event API from Chrome's native `MAIN` world:

1. **Starts in Auto on each video** — Resets `#movie_player` to `auto` when navigating to a new video so YouTube's Adaptive Bitrate (ABR) can still pick **4K / 1440p** on high-resolution videos or step down on slow networks.
2. **Event-driven trigger (no polling)** — Subscribes to `onPlaybackQualityChange` and `onStateChange`. Zero `setInterval` loops.
3. **Instant direct API upgrade** — When playback resolves to `hd1080` and `getAvailableQualityData()` exposes a playable `1080p Enhanced bitrate` stream (`isPlayable: true` with `paygatedQualityDetails`), it switches directly via `setPlaybackQualityRange("hd1080", "hd1080", formatId)`.
4. **Respects manual overrides** — If you manually select a quality in YouTube's settings menu (e.g., `720p` or standard `1080p`), the extension backs off for the rest of that video and automatically resumes on the next video (or when you click **Reset Video to Auto** in the toolbar popup).

> **Note:** YouTube gates `1080p Enhanced bitrate` streams server-side behind YouTube Premium. If a video does not offer an Enhanced bitrate encode or your account does not have access (`isPlayable: false`), the extension leaves playback in Auto untouched.

## Installation (Chrome on macOS / Desktop)

1. Clone or download this repository:
   ```bash
   git clone https://github.com/iamryuzaki7/youtube-auto-enhanced-bitrate.git
   ```
2. Open Chrome and go to `chrome://extensions`.
3. Enable **Developer mode** (toggle in the top-right corner).
4. Click **Load unpacked** and select the `youtube-auto-enhanced-bitrate` folder.
5. (Optional) Pin **YouTube Auto 1080p Enhanced Bitrate** to your Chrome toolbar to view live status and toggle on/off.

## Verifying It Works

1. Open any YouTube video that offers **1080p Premium / Enhanced bitrate** while signed into YouTube Premium.
2. Click the extension toolbar icon — it should show **Upgraded** and the active `1080p` enhanced label.
3. Right-click the video → **Stats for nerds** to confirm the higher-bitrate format ID (`itag`, e.g., `721` or `616`).
4. Navigate to a **4K video** in the same tab — verify playback resets to **Auto** and does not stay stuck at 1080p.
5. Manually select **720p** or plain **1080p** in the player's gear menu — verify it stays on your manual pick for that video and the popup shows **Manual Override** with a **Reset Video to Auto** button.

## Running Unit Tests

Requires Node.js 18+ (no `npm install` needed):

```bash
node --test tests/quality-engine.test.mjs
```

## Project Structure

```text
├── manifest.json                   # Manifest V3 config (MAIN + ISOLATED worlds)
├── icons/                          # Extension toolbar icons (16/32/48/128px)
├── src/
│   ├── core/quality-engine.js      # Pure event-driven state machine (unit-tested)
│   ├── content/main-world.js       # YouTube #movie_player event & click adapter
│   ├── content/bridge.js           # Isolated-world chrome.storage & popup bridge
│   └── popup/                      # Minimal dark-mode toolbar popup UI
└── tests/
    └── quality-engine.test.mjs     # Node.js built-in test suite
```
