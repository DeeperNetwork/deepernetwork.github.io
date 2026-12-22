# DPN download pages

GitHub Actions publishes the English and Russian pages from the [latest DPN release](https://github.com/DeeperNetwork/dpn-app/releases/latest). The release mirror checks the official catalog at 00:17, 06:17, 12:17 and 18:17 UTC. The site checks the published manifest 30 minutes later. A push to `main` or a manual **Sync DPN download pages** run also builds and deploys the site.

The [Russian page](https://deepernetwork.github.io/ru/) uses the [official Russian download page](https://dpn.deeper.network/ru/download) design. Its images, fonts and quick-start video are served with the page. The checked-in HTML also works for local previews. At build time, `data-download` marks installer links and `data-version` marks the device card details. The build validates the published digests, sizes and installer URLs before deploying both pages together.

Pull requests build a `dpn-download-preview` artifact in GitHub Actions. Download and extract it, then open `ru/index.html` to preview the Russian page. Production deploys run on `main`.

All Russian «Скачать DPN» shortcuts scroll to the platform cards. The device's card appears first. Windows, both Mac architectures, Linux and Android APK links go directly to the verified GitHub release, including when JavaScript is disabled. The build checks the original catalog URL against the manifest and probes the five GitHub downloads.

Each installer also has a separate Yandex Disk link. The build verifies the file type, size and SHA-256 against that platform's GitHub release. An unavailable or outdated backup is hidden independently. The other installers remain available. The public Disk links work without JavaScript. As each option approaches the viewport, the browser requests a temporary download URL in the background. A matching digest enables direct download for one minute. A mismatch hides the option. If the request fails, the public Disk page remains available. GitHub links never wait for Disk or clipboard access.

### Refresh Yandex Disk backups

The workflow verifies existing public shares. When publishing a new version, upload the changed installers to Yandex Disk, enable read-only sharing with downloads allowed, and copy the public file links. Update the corresponding `data-yandex` links and SHA-256 values in `ru/index.html` or override each link with a GitHub Actions repository variable. Use the public share URL without a temporary download signature.

| Installer | Repository variable |
| --- | --- |
| Windows | `RU_WINDOWS_YANDEX_DISK_URL` |
| Mac Apple Silicon | `RU_MAC_ARM_YANDEX_DISK_URL` |
| Mac Intel | `RU_MAC_INTEL_YANDEX_DISK_URL` |
| Linux | `RU_LINUX_YANDEX_DISK_URL` |
| Android | `RU_ANDROID_YANDEX_DISK_URL` |

Run **Sync DPN download pages** on `main` to check the new shares immediately or wait for the next scheduled build. The workflow reads public links and needs no write access to the Disk account.

On desktop, a locally generated QR code links to the build's published Russian page (`og:url`) with the invitation and registration codes. The encoder is the unmodified `dist/qrcode.js` from `qrcode-generator@2.0.4` under `ru/download-v8/vendor/`. A supplied `?code=` switches the page to the official invitation text. The official site links to `/ru/#video-guide` to open the walkthrough on this page. Official download analytics and code attribution run only on the published GitHub origin.

To build into an empty directory locally, use Python 3.9 or later and an authenticated GitHub CLI.

```sh
python3 -m unittest discover -s tests -v
python3 scripts/build_download_pages.py /tmp/dpn-pages
```

## Russian mirror on Sourcecraft Sites

The [Russian landing page](https://deepernetwork.sourcecraft.site/) is published at the organization root from [deepernetwork/deepernetwork](https://sourcecraft.dev/deepernetwork/deepernetwork). The [original repository](https://sourcecraft.dev/deepernetwork/dpn) keeps [the old path](https://deepernetwork.sourcecraft.site/dpn/) and [the old subdomain](https://dpn--deepernetwork.sourcecraft.site/) working. Both deployments use the root URL for sharing and QR codes. Each serves the page, scripts, images, fonts and video locally, omits analytics and retains the verified GitHub and Yandex Disk installer links.

**Sync DPN download pages** uses one verified release. After GitHub Pages passes its live checks, the `sourcecraft` job compares the same generated `site/` and `.sourcecraft/sites.yaml` with each deployment repository's `main` branch. It pushes only changes and verifies all three public URLs. Pull requests build a preview and have no deployment credentials. The GitHub revision comment stays off the mirror so unrelated commits do not trigger a mirror push.

To retry a failed sync, run **Sync DPN download pages** on `main`. Scheduled checks also retry the mirror when GitHub Pages is already up to date. Edit the Russian page here, since each sync replaces the managed site files.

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
