import hashlib
import io
import json
import os
import tempfile
import unittest
from threading import Event
from unittest.mock import Mock, patch
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urlsplit

from scripts import build_download_pages as pages
from scripts import sync_yandex_disk as mirror


def installer(version=b"first"):
    return {
        "name": "DPN-3.1.0-mac-arm.dmg", "size": len(version), "sha256": hashlib.sha256(version).hexdigest(),
        "github": "https://github.com/DeeperNetwork/dpn-app/releases/download/v3/DPN-3.1.0-mac-arm.dmg",
    }


class MemoryDisk:
    def __init__(self):
        self.files = {}
        self.puts = []
        self.published = []

    def upload(self, path, asset):
        self.puts.append(path)
        self.files[path] = dict(type="file", size=asset["size"], sha256=asset["sha256"])

    def publish(self, path):
        self.published.append(path)
        self.files[path]["public_url"] = "https://disk.yandex.com/d/share" + str(len(self.published))

    def metadata(self, path):
        return self.files.get(path)


class SyncTests(unittest.TestCase):
    @patch("scripts.sync_yandex_disk.time.sleep")
    @patch("scripts.sync_yandex_disk.download_verified")
    def test_timeout_imports_only_missing_files_from_public_github(self, verify, sleep):
        path = "app:/test/DPN-1.dmg"
        asset = installer()
        disk = mirror.Disk("test-value")
        for stored, error in [(False, TimeoutError()), (True, URLError(TimeoutError()))]:
            with self.subTest(stored=stored), patch.object(disk._opener, "open", side_effect=error), \
                    patch.object(disk, "metadata", return_value={} if stored else None), \
                    patch.object(disk, "_request") as request:
                request.side_effect = [
                    None, {"method": "PUT", "href": "https://uploader.disk.yandex.net/file"},
                    {"method": "GET", "href": "https://cloud-api.yandex.net/v1/disk/operations/abcd"},
                    {"status": "in-progress"}, {"status": "success"},
                ]
                disk.upload(path, asset)
                self.assertEqual(request.call_count, 2 if stored else 5)
                if not stored:
                    method, url = request.call_args_list[2].args
                    self.assertEqual(method, "POST")
                    self.assertEqual(parse_qs(urlsplit(url).query), {"path": [path], "url": [asset["github"]]})
                    self.assertNotIn("test-value", url)

    @patch("scripts.sync_yandex_disk.time.sleep")
    def test_import_refuses_untrusted_hosts_and_retries_failed_operations(self, sleep):
        disk = mirror.Disk("test-value")
        with patch.object(disk._opener, "open") as send, patch.object(disk, "api") as api:
            with self.assertRaises(ValueError):
                disk.import_from_github("app:/test", "https://github.com.invalid/file")
            api.assert_not_called()
            for url in ("https://cloud-api.yandex.net.invalid/v1/disk/operations/test",
                        "https://cloud-api.yandex.net@invalid.test/v1/disk/operations/test"):
                api.return_value = {"method": "GET", "href": url}
                with self.assertRaises(ValueError):
                    disk.import_from_github("app:/test", installer()["github"])
            send.assert_not_called()
            api.return_value = {"method": "GET", "href": "https://cloud-api.yandex.net/v1/disk/operations?id=abcd"}
            send.return_value.__enter__.return_value.read.return_value = b'{"status":"failed"}'
            with self.assertRaises(OSError):
                disk.import_from_github("app:/test", installer()["github"])
            api.side_effect = HTTPError("", 403, "", {}, None)
            with self.assertRaises(OSError) as failed:
                disk.import_from_github("app:/test", installer()["github"])
            self.assertNotIsInstance(failed.exception, HTTPError)

    def test_slow_upload_does_not_block_other_installers(self):
        second_ready = Event()

        def sync(disk, key, asset):
            if key == "mac_intel":
                self.assertTrue(second_ready.wait(timeout=5))
            else:
                second_ready.set()
            return "https://disk.yandex.com/d/" + key

        downloads = {"mac_intel": installer(), "mac_arm": installer(b"arm")}
        with patch.object(mirror, "sync_one", side_effect=sync):
            result = mirror.synchronize(Mock(), "tag1", downloads)
        self.assertEqual(result["links"], {key: "https://disk.yandex.com/d/" + key for key in downloads})

    def test_failed_platform_does_not_export_partial_links(self):
        def sync(disk, key, asset):
            if key == "mac_arm":
                raise ValueError("Bad digest")
            return "https://disk.yandex.com/d/" + key

        downloads = {"mac_intel": installer(), "mac_arm": installer(b"arm")}
        with tempfile.NamedTemporaryFile() as output, \
                patch.dict(os.environ, YANDEX_DISK_TOKEN="test", GITHUB_OUTPUT=output.name), \
                patch.object(mirror, "latest_downloads", return_value=("tag1", downloads)), \
                patch.object(mirror, "sync_one", side_effect=sync):
            with self.assertRaisesRegex(ValueError, "Bad digest"):
                mirror.main()
            self.assertEqual(output.read(), b"")

    @patch.object(mirror, "verified_yandex_share", side_effect=lambda key, url, asset: url)
    def test_reuse_unchanged_and_republish_same_name_with_new_bytes(self, verify):
        disk = MemoryDisk()
        first = installer()
        second = installer(b"other")
        one = mirror.sync_one(disk, "mac_arm", first)
        self.assertEqual(one, mirror.sync_one(disk, "mac_arm", first))
        two = mirror.sync_one(disk, "mac_arm", second)
        self.assertNotEqual(one, two)
        self.assertEqual(len(set(disk.puts)), 2)
        self.assertEqual(disk.published, disk.puts)
        for path in disk.puts:
            self.assertTrue(path.startswith("app:/mac_arm-"))
            self.assertTrue(path.endswith("/" + first["name"]))
        self.assertEqual(verify.call_count, 3)
        self.assertEqual(disk.files[disk.puts[0]]["public_url"], one)

    def test_bad_upload_never_becomes_public(self):
        disk = MemoryDisk()
        disk.upload = lambda path, data: disk.files.update({path: dict(type="file", size=5, sha256="0" * 64)})
        with self.assertRaises(ValueError):
            mirror.sync_one(disk, "mac_arm", installer())
        self.assertFalse(disk.published)

    @patch("scripts.sync_yandex_disk.time.sleep")
    @patch.object(mirror, "verified_yandex_share", side_effect=[None, "https://disk.yandex.com/d/share1"])
    def test_retry_reuses_verified_upload(self, verify, sleep):
        disk = MemoryDisk()
        result = mirror.synchronize(disk, "tag1", {"mac_arm": installer()})
        self.assertEqual(result["links"]["mac_arm"], "https://disk.yandex.com/d/share1")
        self.assertEqual(len(disk.puts), 1)
        self.assertEqual(len(disk.published), 1)
        sleep.assert_called_once()

    @patch("scripts.sync_yandex_disk.time.sleep")
    def test_auth_failure_is_fatal_and_signed_urls_are_not_logged(self, sleep):
        disk = Mock()
        disk.metadata.side_effect = HTTPError("https://example.invalid/?private=secret", 401, "", {}, None)
        with patch("sys.stderr", new_callable=io.StringIO) as stderr, self.assertRaises(RuntimeError):
            mirror.synchronize(disk, "tag1", {"mac_arm": installer()})
        self.assertNotIn("secret", stderr.getvalue())
        sleep.assert_not_called()
        disk.upload.assert_not_called()

    def test_github_file_is_verified_before_upload(self):
        for payload in (b"first", b"other", b"first-long", b"fir"):
            response = io.BytesIO(payload)
            response.status = 200
            response.geturl = lambda: "https://release-assets.githubusercontent.com/file"
            with self.subTest(payload=payload), patch.object(mirror, "urlopen", return_value=response):
                stream = io.BytesIO()
                if payload == b"first":
                    mirror.download_verified(installer(), stream)
                    self.assertEqual(stream.getvalue(), payload)
                else:
                    with self.assertRaises(ValueError):
                        mirror.download_verified(installer(), stream)

    def test_disk_token_is_only_used_for_the_api(self):
        disk = mirror.Disk("test-value")
        path = "app:/test/DPN-1.dmg"
        with patch.object(disk._opener, "open") as send:
            send.return_value.__enter__.return_value.read.return_value = b'{"type":"file"}'
            disk.metadata(path)
            request = send.call_args.args[0]
            self.assertEqual(request.get_header("Authorization"), "OAuth test-value")
            self.assertTrue(request.full_url.startswith(mirror.DISK + "?"))
            self.assertNotIn("test-value", request.full_url)
            with patch.object(mirror, "download_verified"), patch.object(disk, "api") as api:
                send.return_value.__enter__.return_value.status = 201
                for host in ("uploader.disk.yandex.net", "uploader1d.dst.yandex.net:443"):
                    api.return_value = {"method": "PUT", "href": f"https://{host}/upload-target/test"}
                    disk.upload(path, installer())
                    self.assertIsNone(send.call_args.args[0].get_header("Authorization"))
                for host in ("yandex.net.invalid", "uploader.disk.yandex.net:8443", "u.yandex.net:443@invalid.test"):
                    api.return_value = {"method": "PUT", "href": f"https://{host}/upload-target/test"}
                    with self.assertRaises(ValueError):
                        disk.upload(path, installer())

    @patch.object(pages, "verified_yandex_share", return_value=None)
    def test_missing_public_file_blocks_production_deploy(self, verify):
        with self.assertRaises(ValueError):
            pages.verified_yandex_shares("", {"mac_arm": installer()}, {"mac_arm": "https://disk.yandex.com/d/id"})

    def test_new_release_between_jobs_cannot_deploy_old_links(self):
        old = json.dumps({"tag": "old", "links": {"mac_arm": "https://disk.yandex.com/d/id"}})
        with tempfile.TemporaryDirectory() as folder, patch.dict(os.environ, {"DPN_DISK_MIRROR": old}), \
                patch.object(pages, "latest_downloads", return_value=("new", {"mac_arm": installer()})), \
                patch("sys.argv", ["build", folder]), self.assertRaisesRegex(ValueError, "release changed"):
            pages.main()
