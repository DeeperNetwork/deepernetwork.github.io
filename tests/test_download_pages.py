import hashlib
import io
import json
import os
import re
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from urllib.parse import quote, urlsplit

from scripts.build_download_pages import (
    OFFICIAL, REPOSITORY, ROOT, main, published_downloads, render, verified_yandex_share, verified_yandex_shares,
    write_sourcecraft_site,
)


def fixture():
    builds = [
        ("windows", "x86-64", "windows-x86-64.exe"),
        ("mac", "arm-64", "macos-arm-64.dmg"),
        ("mac", "x86-64", "macos-x86-64.dmg"),
        ("linux", "x86-64", "linux-x86-64.deb"),
        ("android", "", "android.apk"),
    ]
    assets = []
    uploaded = []
    for index, (platform, arch, suffix) in enumerate(builds):
        version = f"5.1.{index}+abcdef"
        name = f"DPN-{version}-{suffix}"
        digest = hashlib.sha256(name.encode()).hexdigest()
        assets.append(dict(platform=platform, arch=arch, version=version, fileName=name,
                           url=OFFICIAL + quote(name), size=42, sha256=digest))
        uploaded.append(dict(name=name, size=42, digest="sha256:" + digest))
    raw = json.dumps(dict(repository=REPOSITORY, tag="downloads-test", assets=assets)).encode()
    uploaded.append(dict(name="download-manifest.json", digest="sha256:" + hashlib.sha256(raw).hexdigest()))
    return dict(tag_name="downloads-test", draft=False, prerelease=False, assets=uploaded), raw


class DownloadPagesTests(unittest.TestCase):
    @patch.dict(os.environ, {"GITHUB_SHA": "abc123"})
    @patch("scripts.build_download_pages.verified_yandex_share")
    @patch("scripts.build_download_pages.probe")
    @patch("scripts.build_download_pages.urlopen")
    @patch("scripts.build_download_pages.subprocess.check_output")
    def test_both_builds_share_one_verified_release(self, gh, urlopen, probe, yandex):
        release, raw = fixture()
        release["assets"][-1]["browser_download_url"] = "https://example.org/manifest.json"
        yandex.side_effect = lambda key, url, asset: f"https://disk.yandex.com/d/{key}"
        gh.return_value = json.dumps(release).encode()
        urlopen.return_value.__enter__.return_value.read.return_value = raw
        with tempfile.TemporaryDirectory() as directory:
            github, mirror = Path(directory) / "github", Path(directory) / "mirror"
            with patch("sys.argv", ["build", str(github), "--sourcecraft", str(mirror)]):
                main()
            gh.assert_called_once()
            self.assertEqual(yandex.call_count, 5)
            self.assertEqual(probe.call_count, 5)
            for args, _ in probe.call_args_list:
                self.assertTrue(args[0][0].startswith(f"https://github.com/{REPOSITORY}/releases/download/"))
            primary = (github / "ru/index.html").read_text()
            secondary = (mirror / "site/index.html").read_text()
            self.assertIn("Site revision abc123", primary)
            self.assertNotIn("Site revision", secondary)
            self.assertIn("download-v8/analytics.js", primary)
            self.assertFalse((github / ".sourcecraft").exists())
            self.assertFalse((mirror / "site/download-v8/analytics.js").exists())
            self.assertEqual((mirror / "site/download-v8/tracker.js").read_bytes(),
                             (github / "ru/download-v8/tracker.js").read_bytes())
            self.assertNotIn("download-v8/tracker.js", (github / "index.html").read_text())
            catalog = (github / "ru/installer-links.json").read_bytes()
            self.assertEqual(catalog, (mirror / "site/installer-links.json").read_bytes())
            self.assertFalse((github / "installer-links.json").exists())
            for key, asset in published_downloads(release, raw).items():
                self.assertEqual(json.loads(catalog)[key], {
                    "github": asset["github"], "version": asset["version"], "yandex": f"https://disk.yandex.com/d/{key}"
                })
            catalog_id = hashlib.sha256(catalog).hexdigest()[:32]
            for html in (primary, secondary):
                self.assertIn(f'<meta name="dpn-installers" content="{catalog_id}">', html)
                self.assertEqual(html.count('src="download-v8/tracker.js?'), 1)
                self.assertNotIn(":8443/tracker.js", html)
                self.assertEqual(html.count('src="download-v8/download-help.js?'), 1)
                self.assertLess(html.index('download-help.js?'), html.index('tracker.js?'))
                self.assertNotIn('id="download-help"', html)
                self.assertNotIn('href="#download-support"', html)
                self.assertNotIn('Сообщить о проблеме', html)
                self.assertRegex(html, r'<aside id="download-report"[^>]* hidden>')
                self.assertIn('<div id="report-note" hidden>', html)
                self.assertIn('<label for="report-comment">', html)
                self.assertRegex(html, r'<textarea id="report-comment"[^>]*maxlength="500"')
                self.assertLess(html.index('id="report-comment"'), html.index('id="report-send"'))
                self.assertIn('id="report-send" type="button" hidden', html)
                for key, asset in published_downloads(release, raw).items():
                    self.assertIn(f'data-yandex="{key}" hidden data-yandex-share="https://disk.yandex.com/d/{key}" '
                                  f'data-yandex-sha256="{asset["sha256"]}"', html)
                self.assertIn('data-version="android">5.1.4 · APK', html)

    @patch("sys.stderr", new_callable=io.StringIO)
    def test_mirror_output_cannot_overlap_github_pages(self, stderr):
        with tempfile.TemporaryDirectory() as directory:
            for target in (directory, str(Path(directory) / "sourcecraft")):
                with patch("sys.argv", ["build", directory, "--sourcecraft", target]), self.assertRaises(SystemExit):
                    main()
                self.assertIn("non-overlapping", stderr.getvalue())

    def test_sourcecraft_mirror_is_a_self_contained_russian_homepage(self):
        downloads = published_downloads(*fixture())
        share = "https://disk.yandex.com/d/test-release"
        original = render((ROOT / "ru/index.html").read_text(), downloads, True, {"android": share})
        base = "https://deepernetwork.sourcecraft.site/"
        with tempfile.TemporaryDirectory() as directory:
            repo = Path(directory)
            write_sourcecraft_site(repo, original)
            self.assertEqual({p.name for p in repo.iterdir()}, {"site", ".sourcecraft"})
            self.assertEqual((repo / ".sourcecraft/sites.yaml").read_text(), "site:\n  root: site\n  ref: main\n")
            output = repo / "site"
            page = (output / "index.html").read_text()
            self.assertIn(f'<meta property="og:url" content="{base}">', page)
            self.assertEqual(page.count(base + "download-v8/images/dpn-app-share.jpg"), 2)
            self.assertNotIn("deepernetwork.github.io", page)
            self.assertNotIn("dpn--deepernetwork.sourcecraft.site", page)
            self.assertNotIn(base + "dpn/", page)
            self.assertNotIn("../", page)
            self.assertNotIn("analytics.js", page)
            self.assertIn(f'data-yandex="android" hidden data-yandex-share="{share}"', page)
            self.assertEqual(re.findall(r'data-download="[^"]+" href="[^"]+"', page),
                             re.findall(r'data-download="[^"]+" href="[^"]+"', original))
            assets = re.findall(r'(?:src|poster)="([^"]+)"|<link rel="(?:stylesheet|icon)" href="([^"]+)"', page)
            for src, href in assets:
                url = urlsplit(src or href)
                self.assertFalse(url.netloc or url.scheme, src or href)
                self.assertTrue((output / url.path).is_file(), url.path)
            for name in ("vendor/qrcode.js", "images/dpn-app-share.jpg", "fonts/faces.css"):
                self.assertTrue((output / "download-v8" / name).is_file(), name)

    def test_russian_shortcuts_lead_to_platform_choices(self):
        page = (ROOT / "ru/index.html").read_text()
        shortcuts = re.findall(r'<a [^>]*data-place="[^"]+"[^>]*>', page)
        self.assertEqual(page.count('id="downloads"'), 1)
        for place in ("menu", "hero", "bar"):
            self.assertTrue(any(f'data-place="{place}"' in tag for tag in shortcuts))
        for tag in shortcuts:
            self.assertIn('href="#downloads"', tag)
            self.assertNotIn("data-platform", tag)
        self.assertIn('<a href="#downloads">Скачать</a>', page)
        self.assertEqual(set(re.findall(r'class="dl" data-os="([^"]+)"', page)),
                         {"ios", "android", "mac", "win", "linux"})

    def test_new_release_updates_only_managed_links_and_versions(self):
        downloads = published_downloads(*fixture())
        for path, russian in [("index.html", False), ("ru/index.html", True)]:
            old = (ROOT / path).read_bytes().decode()
            new = render(old, downloads, russian=russian)
            self.assertEqual(new, render(new, downloads, russian=russian))
            for key, asset in downloads.items():
                self.assertIn(f'data-download="{key}" href="{asset["github"]}"', new)
                self.assertEqual(new.count(asset["github"]), 1)
            if russian:
                self.assertIn(f'href="{downloads["android"]["github"]}">Скачать APK ', new)
                self.assertEqual(len(re.findall(r'data-yandex="[^"]+" hidden', new)), 5)
                self.assertNotIn("data-yandex-share", new)
                self.assertNotIn(OFFICIAL, new)
                self.assertNotIn("storage.yandexcloud.net/dpn-android-download-ru", new)
                cards = new.split('<div class="dls">')[1].split('<div class="trust3">')[0]
                self.assertEqual(set(re.findall('data-download="([^"]+)"', cards)), set(downloads))
                self.assertIn('data-version="android">5.1.4 · APK · 1 МБ</em>', new)
                self.assertIn('data-version="windows">5.1.0 · .exe · 1 МБ</em>', new)
                self.assertIn('data-version="mac">Apple Silicon 5.1.1 / Intel 5.1.2 · .dmg</em>', new)
                self.assertIn('data-version="linux">5.1.3 · .deb · 1 МБ</em>', new)
            preserved = r'href="(?:https://(?:testflight\.apple\.com|apps\.apple\.com|play\.google\.com)/|#iphone-guide)[^"]*"'
            self.assertEqual(re.findall(preserved, new), re.findall(preserved, old))

    def test_russian_cards_put_yandex_first_and_keep_direct_github_backups(self):
        downloads = published_downloads(*fixture())
        shares = {key: f"https://disk.yandex.com/d/{key}" for key in downloads}
        ru = (ROOT / "ru/index.html").read_text()
        page = render(ru, downloads, True, shares)
        cards, backups = page.split('<details class="more-dl">', 1)
        for key, share in shares.items():
            asset = downloads[key]
            os_name = {"windows": "win", "mac_arm": "mac", "mac_intel": "mac"}.get(key, key)
            card = cards.split(f'class="dl" data-os="{os_name}"', 1)[1].split("</div>", 1)[0]
            self.assertIn(f'data-download="{key}" href="{asset["github"]}"', card)
            self.assertIn(f'data-platform="{key.replace("_", "-")}-yandex" data-yandex="{key}" '
                          f'hidden data-yandex-share="{share}" data-yandex-sha256="{asset["sha256"]}" referrerpolicy="no-referrer"', card)
            self.assertLess(card.index(f'data-yandex="{key}"'), card.index('data-download='))
            yandex = card.split(f'data-yandex="{key}"', 1)[1].split("</a>", 1)[0]
            github = card.split(f'data-download="{key}"', 1)[1].split("</a>", 1)[0]
            self.assertIn("Яндекс Диск", yandex)
            self.assertIn("GitHub", github)
            self.assertIn("резерв", github)
            self.assertNotIn(" hidden", github)
            if key in ("mac_arm", "mac_intel"):
                chip = "Apple Silicon" if key == "mac_arm" else "Intel"
                self.assertIn(chip, yandex)
                self.assertIn(chip, github)
            self.assertEqual(page.count(share), 1)
            self.assertNotIn(share, backups)
            self.assertEqual(page.count(asset["github"]), 1)
        self.assertIn(f'href="https://github.com/{REPOSITORY}/releases/latest"', backups)
        self.assertIn("Если загрузка с Яндекс Диска не началась", backups)
        self.assertLess(cards.index('data-yandex="android"'), cards.index('data-platform="android-play"'))
        self.assertNotIn('href="https://disk.yandex.', page)
        self.assertNotIn("disk.yandex", render((ROOT / "index.html").read_text(), downloads, False, shares))
        without_mirror = render(page, downloads, True)
        self.assertEqual(page, render(without_mirror, downloads, True, shares))
        self.assertEqual(page, render(page, downloads, True, shares))

    @patch("sys.stderr", new_callable=io.StringIO)
    def test_yandex_checks_type_size_and_digest_for_each_installer(self, log):
        downloads = published_downloads(*fixture())
        share = "https://disk.yandex.com/d/test-release"
        for key, asset in downloads.items():
            metadata = {"type": "file", "name": asset["github"].split("/")[-1],
                        "size": asset["size"], "sha256": asset["sha256"],
                        "file": "https://downloader.disk.yandex.ru/disk/temporary"}
            with patch("scripts.build_download_pages.urlopen", return_value=io.BytesIO(json.dumps(metadata).encode())):
                self.assertEqual(verified_yandex_share(key, share + "?utm_source=share", asset), share)
            for change in ({"sha256": "b" * 64}, {"size": 1}, {"type": "dir"}, {"name": "fake.zip"},
                           {"file": ""}, {"file": "https://disk.yandex.com/d/viewer"}):
                response = io.BytesIO(json.dumps({**metadata, **change}).encode())
                with self.subTest(key=key, change=change), patch("scripts.build_download_pages.urlopen", return_value=response):
                    self.assertIsNone(verified_yandex_share(key, share, asset))
        with patch("scripts.build_download_pages.urlopen", side_effect=TimeoutError):
            self.assertIsNone(verified_yandex_share("windows", share, downloads["windows"]))
        with patch("scripts.build_download_pages.urlopen") as request:
            self.assertIsNone(verified_yandex_share("linux", "https://yandex.com/", downloads["linux"]))
            request.assert_not_called()
        self.assertIn("Using GitHub Releases", log.getvalue())

    @patch("sys.stderr", new_callable=io.StringIO)
    def test_one_stale_mac_share_does_not_disable_other_backups(self, log):
        downloads = published_downloads(*fixture())
        ru = (ROOT / "ru/index.html").read_text()
        urls = dict(re.findall(r'data-yandex="([^"]+)" hidden data-yandex-share="([^"]+)"', ru))
        self.assertEqual(set(urls), set(downloads))
        self.assertEqual(len(set(urls.values())), 5)
        urls["linux"] = "https://disk.yandex.com/d/new-linux"

        def disk_response(request, timeout):
            key = next(k for k, url in urls.items() if quote(url, safe="") in request.full_url)
            asset = downloads["mac_intel" if key == "mac_arm" else key]
            return io.BytesIO(json.dumps({"name": asset["github"].split("/")[-1], "size": asset["size"],
                                          "sha256": asset["sha256"], "type": "file",
                                          "file": "https://downloader.disk.yandex.ru/disk/test"}).encode())

        with patch("scripts.build_download_pages.urlopen", side_effect=disk_response), \
                patch.dict(os.environ, {"RU_LINUX_YANDEX_DISK_URL": urls["linux"]}, clear=True):
            shares = verified_yandex_shares(ru, downloads)
        self.assertEqual(shares, {**urls, "mac_arm": None})
        page = render(ru, downloads, True, shares)
        self.assertIn('data-yandex="mac_arm" hidden', page)
        self.assertNotIn(urls["mac_arm"], page)
        self.assertEqual(page.count("data-yandex-sha256="), 4)
        self.assertEqual(page.count("data-download="), 5)

    def test_missing_or_duplicate_markers_fail(self):
        downloads = published_downloads(*fixture())
        en = (ROOT / "index.html").read_text()
        with self.assertRaises(ValueError):
            render(en.replace('data-download="linux"', 'data-download="windows"'), downloads, False)
        with self.assertRaises(ValueError):
            render(en.replace('data-download="linux"', 'data-unmanaged="linux"'), downloads, False)
        ru = (ROOT / "ru/index.html").read_text()
        with self.assertRaises(ValueError):
            render(ru.replace('data-yandex="linux"', 'data-unused-share="linux"'), downloads, True)
        with self.assertRaises(ValueError):
            render(ru.replace('data-yandex="mac_arm"', 'data-yandex="mac_intel"'), downloads, True)

    def test_incomplete_or_corrupted_release_is_rejected(self):
        for kind in ("missing", "digest", "manifest", "draft"):
            release, raw = fixture()
            if kind == "missing":
                release["assets"].pop(0)
            elif kind == "digest":
                release["assets"][0]["digest"] = "sha256:" + "b" * 64
            elif kind == "manifest":
                raw += b" "
            else:
                release["draft"] = True
            with self.subTest(kind=kind), self.assertRaises(ValueError):
                published_downloads(release, raw)
