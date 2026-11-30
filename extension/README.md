# CodeClip Capture

This unpacked Chrome extension sends a visible webpage, or the visible frame of a YouTube video, to an open CodeClip project. It does not upload the image anywhere else.

## Install

1. Open `chrome://extensions`.
2. Turn on Developer mode.
3. Choose Load unpacked and select this `extension` folder.
4. Pin CodeClip Capture.
5. Open a project at `https://codespros.github.io/CodeClip/`. That address is the default. A localhost or personal GitHub Pages project is used only when you select it, or when a previous send already chose it. A Vite dev tab at `http://127.0.0.1:5173/` is used only when you enter that address.
6. Open the page or YouTube video you want and pause on the code. Click the CodeClip icon. The capture controls open in Chrome's side panel and stay open while you switch tabs in that window.
7. Capture the visible page. On YouTube the extension crops to the video when it can see the player; otherwise drag a rectangle around the code. Switching to CodeClip, or any other tab, does not replace that screenshot.
8. Choose Send to CodeClip. The extension reports success only after the open project accepts the image. Review and extract the code in CodeClip. Nothing is saved until you accept it there.

After this extension is updated, open `chrome://extensions`, click Reload on CodeClip Capture, then refresh every open CodeClip tab. The side panel shows the manifest version. Click the CodeClip icon while the page you want is the active tab. That click opens the side panel and lets Chrome capture that tab. A later click, after you switch tabs, grants capture for the new tab and leaves the panel open. The pending screenshot stays available for ten minutes.

The extension asks for `sidePanel`, `activeTab`, `scripting`, `storage`, and `tabs`. It can read the official CodeClip site and CodeClip on this computer at port 5173 or 8787. The privacy policy is https://codespros.github.io/CodeClip/privacy/. The first send to `https://nihalcode.github.io/CodeClip/` asks for that site only. It does not request access to every website, and it does not replace the official site with a local tab.

Captures stay in `chrome.storage.session` for at most ten minutes, including the original image, the current crop, the YouTube address, and the timestamp. Closing the side panel or restarting the extension service worker does not clear a valid capture. Cropping does not expire it. A failed send stays retryable until you cancel, the project accepts it, or the ten minutes pass. Browser settings pages and other extension pages are rejected. Fullscreen or protected players may block the screenshot; leave fullscreen and crop manually if the video region is not detected. Chrome grants a capture only for the tab that was active when you clicked the CodeClip icon. After you change tabs, click the icon once more, then choose Capture. That click does not discard the screenshot you already have, and it does not capture the tab by itself.

## Limits

The extension captures only the visible tab after you click Capture. It does not download videos, watch in the background, or bypass protected content. If CodeClip is logged out or no project is open, the send fails and asks you to open a project.
