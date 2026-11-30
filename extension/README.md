# CodeClip Capture

This unpacked Chrome extension sends a visible webpage, or the visible frame of a YouTube video, to an open CodeClip project. It does not upload the image anywhere else.

## Install

1. Open `chrome://extensions`.
2. Turn on Developer mode.
3. Choose Load unpacked and select this `extension` folder.
4. Pin CodeClip Capture.
5. Open CodeClip and a project. The local app is usually `http://127.0.0.1:5173/` while developing, or `http://127.0.0.1:8787/CodeClip/` for the local production server.
6. Open the page or YouTube video you want, pause on the code, then open the extension.
7. Capture the visible page. On YouTube the extension crops to the video when it can see the player; otherwise drag a rectangle around the code.
8. Choose Send to CodeClip. Review and extract the code in CodeClip. Nothing is saved until you accept it there.

The extension asks for `activeTab`, `scripting`, `storage`, and `tabs`. It can read loopback CodeClip pages. A GitHub Pages origin needs an extra permission the first time you send to `https://<user>.github.io`. It does not request access to every website. If several CodeClip tabs are open, it tries each one and uses the first tab that has a project ready. Paste a Pages address whose path is not `/CodeClip/` into the extension and it will accept that path too.

Captures stay in `chrome.storage.session` for at most two minutes and are deleted after a successful send, a cancel, or expiry. Browser settings pages and other extension pages are rejected. Fullscreen or protected players may block the screenshot; leave fullscreen and crop manually if the video region is not detected.

## Limits

The extension captures only the visible tab after you click Capture. It does not download videos, watch in the background, or bypass protected content. If CodeClip is logged out or no project is open, the send fails and asks you to open a project.
