import hashlib
import io
import json
import re
import unittest
from unittest.mock import patch
from urllib.parse import quote

from scripts.build_download_pages import OFFICIAL, REPOSITORY, ROOT, published_downloads, render, verified_yandex_apk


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
        assets.append(dict(platform=platform, arch=arch, version=version, fileName=name,
                           url=OFFICIAL + quote(name), size=42, sha256="a" * 64))
        uploaded.append(dict(name=name, size=42, digest="sha256:" + "a" * 64))
    raw = json.dumps(dict(repository=REPOSITORY, tag="downloads-test", assets=assets)).encode()
    uploaded.append(dict(name="download-manifest.json", digest="sha256:" + hashlib.sha256(raw).hexdigest()))
    return dict(tag_name="downloads-test", draft=False, prerelease=False, assets=uploaded), raw


class DownloadPagesTests(unittest.TestCase):
    def test_new_release_updates_only_managed_links_and_versions(self):
        downloads = published_downloads(*fixture())
        for path, russian in [("index.html", False), ("ru/index.html", True)]:
            old = (ROOT / path).read_bytes().decode()
            new = render(old, downloads, russian=russian)
            self.assertEqual(new, render(new, downloads, russian=russian))
            for key, asset in downloads.items():
                self.assertIn(f'data-download="{key}" href="{asset["github"]}"', new)
                if russian and key != "android":
                    self.assertIn(f'data-download="{key}-official" href="{asset["official"]}"', new)
            if russian:
                self.assertIn(f'href="{downloads["android"]["github"]}">Скачать APK</a>', new)
                self.assertIn('data-yandex-share="" data-yandex-sha256=""', new)
                self.assertIn(f'data-download="android-fallback" href="{downloads["android"]["github"]}"', new)
                self.assertIn('data-version="android">5.1.4 · APK · 1 МБ</em>', new)
                self.assertIn('data-version="windows">5.1.0 · .exe · 1 МБ</em>', new)
                self.assertIn('data-version="mac">Apple Silicon 5.1.1 / Intel 5.1.2 · .dmg</em>', new)
                self.assertIn('data-version="linux">5.1.3 · .deb · 1 МБ</em>', new)
            preserved = r'href="(?:https://(?:storage\.yandexcloud\.net|testflight\.apple\.com|apps\.apple\.com|play\.google\.com)/|#iphone-guide)[^"]*"'
            self.assertEqual(re.findall(preserved, new), re.findall(preserved, old))

    @patch("sys.stderr", new_callable=io.StringIO)
    def test_public_disk_share_is_used_only_for_the_matching_russian_apk(self, log):
        downloads = published_downloads(*fixture())
        android = downloads["android"]
        share = "https://disk.yandex.com/d/test-release"
        metadata = {"type": "file", "name": "DPN.apk", "size": android["size"], "sha256": android["sha256"],
                    "file": "https://downloader.disk.yandex.ru/disk/temporary"}
        with patch("scripts.build_download_pages.urlopen", return_value=io.BytesIO(json.dumps(metadata).encode())):
            self.assertEqual(verified_yandex_apk(share + "?utm_source=share", android), share)
        ru = (ROOT / "ru/index.html").read_text()
        page = render(ru, downloads, True, share)
        cards, backups = page.split('<details class="more-dl">', 1)
        self.assertIn(f'data-platform="android-apk" data-download="android-fallback" '
                      f'href="{android["github"]}">Скачать APK</a>', cards)
        self.assertIn(f'data-yandex-share="{share}" data-yandex-sha256="{android["sha256"]}" '
                      'data-platform="android-apk"', cards)
        self.assertNotIn(share, backups)
        self.assertIn(f'data-download="android" href="{android["github"]}"', backups)
        self.assertNotIn(android["official"], page)
        self.assertEqual(page.count(android["github"]), 2)
        self.assertNotIn(share, render((ROOT / "index.html").read_text(), downloads, False, share))
        without_mirror = render(page, downloads, True)
        self.assertNotIn(share, without_mirror)
        self.assertEqual(page, render(without_mirror, downloads, True, share))

        for change in ({"sha256": "b" * 64}, {"size": 1}, {"type": "dir"}, {"file": ""}):
            response = io.BytesIO(json.dumps({**metadata, **change}).encode())
            with self.subTest(change=change), patch("scripts.build_download_pages.urlopen", return_value=response):
                self.assertIsNone(verified_yandex_apk(share, android))
        with patch("scripts.build_download_pages.urlopen", side_effect=TimeoutError):
            self.assertIsNone(verified_yandex_apk(share, android))
        with patch("scripts.build_download_pages.urlopen") as request:
            self.assertIsNone(verified_yandex_apk("https://yandex.com/", android))
            request.assert_not_called()
        self.assertIn("Using GitHub Releases", log.getvalue())

    def test_missing_or_duplicate_markers_fail(self):
        downloads = published_downloads(*fixture())
        en = (ROOT / "index.html").read_text()
        with self.assertRaises(ValueError):
            render(en.replace('data-download="linux"', 'data-download="windows"'), downloads, False)
        with self.assertRaises(ValueError):
            render(en.replace('data-download="linux"', 'data-unmanaged="linux"'), downloads, False)
        ru = (ROOT / "ru/index.html").read_text()
        with self.assertRaises(ValueError):
            render(ru.replace("data-yandex-share=", "data-unused-share="), downloads, True)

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
