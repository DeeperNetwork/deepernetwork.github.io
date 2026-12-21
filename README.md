# DPN download pages

GitHub Actions publishes the English and Russian pages from the [latest DPN release](https://github.com/DeeperNetwork/dpn-app/releases/latest). The release mirror checks the official catalog at 00:17, 06:17, 12:17 and 18:17 UTC. The site checks the published manifest 30 minutes later. A push to `main` or a manual **Sync DPN download pages** run also builds and deploys the site.

The [Russian page](https://deepernetwork.github.io/ru/) uses the [official Russian download page](https://dpn.deeper.network/ru/download) design. Its images, fonts and quick-start video are served with the page. The checked-in HTML also works for local previews. At build time, `data-download` marks installer links and `data-version` marks the device card details. The build validates the published digests, sizes and installer URLs before deploying both pages together.

Pull requests build a `dpn-download-preview` artifact in GitHub Actions. Download and extract it, then open `ru/index.html` to preview the Russian page. Production deploys run on `main`.

The Russian «Скачать APK» button and the download shortcuts on Android retrieve a fresh download URL from Yandex Disk on each click. The build checks the public file's size and SHA-256 against the current release, using the share on the button or the `RU_ANDROID_YANDEX_DISK_URL` override. The browser checks the digest Yandex returns with the download URL. If the mirror is missing, the digest changes or the lookup times out, the download falls back to GitHub Releases. With JavaScript disabled, the APK card links directly to GitHub. «Другие способы скачать» also has a direct GitHub download.

On desktop, a locally generated QR code links to the build's published Russian page (`og:url`) with the invitation and registration codes. The encoder is the unmodified `dist/qrcode.js` from `qrcode-generator@2.0.4` under `ru/download-v8/vendor/`. A supplied `?code=` switches the page to the official invitation text. The official site links to `/ru/#video-guide` to open the walkthrough on this page. Official download analytics and code attribution run only on the published GitHub origin.

To build into an empty directory locally, use Python 3.9 or later and an authenticated GitHub CLI.

```sh
python3 -m unittest discover -s tests -v
python3 scripts/build_download_pages.py /tmp/dpn-pages
```

## Russian mirror on Sourcecraft Sites

The [Russian landing page](https://dpn--deepernetwork.sourcecraft.site/) is published from [deepernetwork/dpn](https://sourcecraft.dev/deepernetwork/dpn). The same site is available at [the organization URL](https://deepernetwork.sourcecraft.site/dpn/). The mirror serves the page, scripts, images, fonts and video from its own domain. It omits analytics and retains the verified installer links, including Yandex Disk for Android.

**Sync DPN download pages** builds both sites from one verified release. After GitHub Pages passes its live checks, the `sourcecraft` job compares `site/` and `.sourcecraft/sites.yaml` with the deployment repository's `main` branch. It pushes only changes and checks both public URLs. Pull requests build a preview and have no deployment credentials. The GitHub revision comment stays off the mirror so unrelated commits do not trigger a mirror push.

To retry a failed sync, run **Sync DPN download pages** on `main`. Scheduled checks also retry the mirror when GitHub Pages is already up to date. Edit the Russian page here, since each sync replaces the managed site files.

The `sourcecraft-sites` GitHub environment allows deployments from `main`. Before its `SOURCECRAFT_TOKEN` expires, replace it with a [Sourcecraft token](https://sourcecraft.dev/portal/docs/en/sourcecraft/security/pat) scoped to `deepernetwork/dpn` with the **Repository developer** role. Set it through `gh secret set SOURCECRAFT_TOKEN --env sourcecraft-sites` and run the workflow to verify the deployment.

Build both outputs locally without publishing them.

```sh
work=$(mktemp -d)
python3 scripts/build_download_pages.py "$work/github" --sourcecraft "$work/sourcecraft"
```
