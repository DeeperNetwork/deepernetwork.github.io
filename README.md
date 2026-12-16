# DPN download pages

GitHub Actions publishes the English and Russian pages from the [latest DPN release](https://github.com/DeeperNetwork/dpn-app/releases/latest). The release mirror checks the official catalog at 00:17, 06:17, 12:17 and 18:17 UTC. The site checks the published manifest 30 minutes later. A push to `main` or a manual **Sync DPN download pages** run also builds and deploys the site.

The [Russian page](https://deepernetwork.github.io/ru/) uses the [official Russian download page](https://dpn.deeper.network/ru/download) design. Its images, fonts and quick-start video are served with the page. The checked-in HTML also works for local previews. At build time, `data-download` marks installer links and `data-version` marks the device card details. The build validates the published digests, sizes and installer URLs before deploying both pages together.

Pull requests build a `dpn-download-preview` artifact in GitHub Actions. Download and extract it, then open `ru/index.html` to preview the Russian page. Production deploys run on `main`.

The Russian «Скачать APK» button and the download shortcuts on Android retrieve a fresh download URL from Yandex Disk on each click. The build checks the public file's size and SHA-256 against the current release, using the share on the button or the `RU_ANDROID_YANDEX_DISK_URL` override. The browser checks the digest Yandex returns with the download URL. If the mirror is missing, the digest changes or the lookup times out, the download falls back to GitHub Releases. With JavaScript disabled, the APK card links directly to GitHub. «Другие способы скачать» also has a direct GitHub download.

On desktop, a locally generated QR code links to the Russian GitHub page with the invitation and registration codes. The encoder is the unmodified `dist/qrcode.js` from `qrcode-generator@2.0.4` under `ru/download-v8/vendor/`. A supplied `?code=` switches the page to the official invitation text. The official site links to `/ru/#video-guide` to open the walkthrough on this page. Official download analytics and code attribution run only on the published GitHub origin.

To build into an empty directory locally, use Python 3.9 or later and an authenticated GitHub CLI.

```sh
python3 -m unittest discover -s tests -v
python3 scripts/build_download_pages.py /tmp/dpn-pages
```
