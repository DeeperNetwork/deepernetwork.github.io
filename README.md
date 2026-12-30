# DPN download pages

GitHub Actions publishes the English and Russian pages from the [latest DPN release](https://github.com/DeeperNetwork/dpn-app/releases/latest). The release mirror checks the official catalog at 00:17, 06:17, 12:17 and 18:17 UTC. The site checks the latest stable GitHub release every hour at minute 47 UTC, including 30 minutes after each scheduled catalog check. A push to `main` or a manual **Sync DPN download pages** run also builds and deploys the site.

The [Russian page](https://deepernetwork.github.io/ru/) uses the [official Russian download page](https://dpn.deeper.network/ru/download) design. Its images, fonts and quick-start video are served with the page. The checked-in HTML also works for local previews. At build time, `data-download` marks installer links and `data-version` marks the device card details. The build validates the published digests, sizes and installer URLs before deploying both pages together.

Pull requests build a `dpn-download-preview` artifact in GitHub Actions. Download and extract it, then open `ru/index.html` to preview the Russian page. Production deploys run on `main`.

All Russian «Скачать DPN» shortcuts scroll to the platform cards. The device's card appears first. Windows, both Mac architectures, Linux and Android APK use Yandex Disk as the primary download and show a direct GitHub release link as a backup. The build checks the original catalog URL against the manifest and probes the five GitHub downloads.

The Yandex buttons use the public share as an identifier. When a button nears the viewport, the browser requests a signed file URL from Yandex without sending cookies or a referrer. The SHA-256 must match the published installer. A click with a fresh URL goes directly to the file. If the URL is missing or expired, the same click obtains a new one. A lookup failure shows an inline retry message. Choosing GitHub while a lookup is pending prevents a second download. If JavaScript is disabled or a verified share is unavailable, the corresponding GitHub link is the primary action.

### Refresh Yandex Disk backups

The first job of [Sync DPN download pages](https://github.com/DeeperNetwork/deepernetwork.github.io/actions/workflows/sync-download-pages.yml) runs on `main` and uses the [Yandex Disk application folder](https://yandex.ru/dev/yandex-360/disk/rest/ru/concepts/app-folders). It stores each installer at `app:/<platform>-<sha256>/<original filename>`. Matching files and public links are reused. Each new file is downloaded from the published GitHub release, checked against the manifest and release digest, uploaded without overwriting any existing file, and verified before publication. Only the five individual installers are shared publicly. The job passes the public URLs and release tag to the page builder. It never exports the temporary file URLs.

Up to three installers transfer at once. If a transfer to the Disk uploader times out, the job checks whether the file arrived. For a missing file it asks [Disk to import the public GitHub release URL](https://yandex.ru/dev/yandex-360/disk/rest/ru/reference/upload-ext) and checks the operation status. Both transfer methods require the same size and SHA-256 checks before sharing.

Both sites use the same release. The production build rechecks the tag, share URLs, file types, sizes and digests. If any check fails, the current sites stay live. The next scheduled run retries. For an immediate retry, run the workflow on `main`. Preview builds run without upload credentials and use matching public shares from the checked-in template or local `RU_<PLATFORM>_YANDEX_DISK_URL` overrides.

The `yandex-disk` GitHub environment restricts `YANDEX_DISK_TOKEN` to the main branch. Renew the Yandex OAuth grant for **DPN Release Sync** with only `cloud_api:disk.app_folder` before it expires, then use `gh secret set YANDEX_DISK_TOKEN --env yandex-disk` and run the workflow. Keep the same application to reuse its folder. This renews API access and requires no storage subscription.

### Yandex installer retention

After GitHub Pages and both Sourcecraft deployments pass their live checks, the final job keeps the live installer and the most recently published other build present on Disk for each platform. Intel and Apple Silicon have separate histories. Identical SHA-256 digests count once. The five original shares in `app:/legacy-3.0.10/` expire with their matching versions. On a rollback, the live version always stays pinned.

The job matches the exact platform, path, file name, size and SHA-256 against stable GitHub releases. It verifies the deployed links before cleanup. Before deleting an obsolete copy, it downloads the original GitHub asset again and verifies its bytes. It then rechecks the Disk file and sends a [file-specific delete request](https://yandex.ru/dev/yandex-360/disk/rest/ru/reference/delete) with an MD5 precondition. Deletion bypasses Trash to release storage. GitHub releases, folders, unrelated files and existing Trash contents are untouched. If verification fails, the workflow reports a failure and the next scheduled run retries. To preview a cleanup with the same environment, run `python3 -m scripts.prune_yandex_disk` without `--apply`.

On desktop, a locally generated QR code links to the build's published Russian page (`og:url`) with the invitation and registration codes. The encoder is the unmodified `dist/qrcode.js` from `qrcode-generator@2.0.4` under `ru/download-v8/vendor/`. A supplied `?code=` switches the page to the official invitation text. The official site links to `/ru/#video-guide` to open the walkthrough on this page. Official download analytics and code attribution run only on the published GitHub origin.

To build into an empty directory locally, use Python 3.9 or later and an authenticated GitHub CLI.

```sh
python3 -m unittest discover -s tests -v
python3 scripts/build_download_pages.py /tmp/dpn-pages
```

## Russian mirror on Sourcecraft Sites

The [Russian landing page](https://deepernetwork.sourcecraft.site/) is published at the organization root from [deepernetwork/deepernetwork](https://sourcecraft.dev/deepernetwork/deepernetwork). The [original repository](https://sourcecraft.dev/deepernetwork/dpn) keeps [the old path](https://deepernetwork.sourcecraft.site/dpn/) and [the old subdomain](https://dpn--deepernetwork.sourcecraft.site/) working. Both deployments use the root URL for sharing and QR codes. Each serves the page, scripts, images, fonts and video locally and retains the verified GitHub and Yandex Disk installer links.

### Russian installer metrics

The local `download-v8/tracker.js` collects page views and installer clicks on both published Russian sites. It reuses a random visitor ID for up to 30 days per origin, falling back to page memory when storage is blocked. Sourcecraft excludes Google Analytics and code attribution. GitHub retains its other first-party events. Adding `?dpn_test=1` to either page isolates test visits, clicks and feedback from regular counts and disables Google Analytics for the visit. The VK bot's dedicated `/download-v8/vk-yandex.html` on the main Sourcecraft host redirects to a fixed public Disk share without awaiting statistics. It counts opens separately, stores no visitor ID and accepts the same test flag. Both honor DNT and GPC for this collector. No invitation codes, signed URLs or download contents are sent to it.

The Russian download section has no feedback prompt before a platform link is clicked. After a Yandex Disk or GitHub attempt, **Сообщить команде DPN** lets the user report a failed download to the DPN team. The panel confirms receipt only after HTTP 204. DPN's VK and Telegram support links remain available when tracking is disabled. Only explicit reports notify the VK Bot admin inbox. When the collector has already recorded a technical error, the report keeps that reason and counts the same attempt once.

Users can add an optional comment (up to 500 UTF-16 units) before submitting. The page sends text only with an explicit report and never saves a draft to browser storage. A failed submission keeps the draft available for retry. Acknowledgement, dismissal or a new download clears it. Text is shown only in the authenticated admin inbox, outside daily statistics and notification previews.

Each Russian build writes the same public `installer-links.json` on GitHub Pages and Sourcecraft. The HTML references the first 32 hex characters of the file's SHA-256. Only explicit feedback includes that catalog ID. The dashboard resolves the version and public link against known release catalogs, including older builds when the links change.

An installer attempt is identified by a random event ID. An observed failure or an explicit report from the user updates the same attempt. Link preparation, repeated taps while busy and download shortcuts do not count as separate attempts. Yandex lookup errors are observable before handoff. The browser does not expose the outcome of a native cross-origin download to the page. Neither site transfers the file again for analytics. Run `node --test tests/download-tracker.cjs` to check tracking behavior.

**Sync DPN download pages** uses one verified release. After GitHub Pages passes its live checks, the `sourcecraft` job compares the same generated `site/` and `.sourcecraft/sites.yaml` with each deployment repository's `main` branch. It pushes only changes and verifies all three public URLs. Pull requests build a preview and have no deployment credentials. The GitHub revision comment stays off the mirror so unrelated commits do not trigger a mirror push.

Each Sourcecraft fetch has a 60-second limit. Transient connection or HTTP errors get up to two retries after 10 and 20 seconds. A failed fetch stops that mirror before comparison and publishing. To retry a failed sync, run **Sync DPN download pages** on `main`. Scheduled checks also retry the mirror when GitHub Pages is already up to date. Edit the Russian page here, since each sync replaces the managed site files.

The `sourcecraft-sites` GitHub environment allows deployments from `main`. Each [Sourcecraft token](https://sourcecraft.dev/portal/docs/en/sourcecraft/security/pat) has the **Repository developer** role for one repository. Renew each before expiration using `gh secret set <name> --env sourcecraft-sites`.

| Environment secret | Repository |
| --- | --- |
| `SOURCECRAFT_ROOT_TOKEN` | `deepernetwork/deepernetwork` |
| `SOURCECRAFT_TOKEN` | `deepernetwork/dpn` |

Build both outputs locally without publishing them.

```sh
work=$(mktemp -d)
python3 scripts/build_download_pages.py "$work/github" --sourcecraft "$work/sourcecraft"
```
