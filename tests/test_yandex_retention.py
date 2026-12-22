import hashlib
import json
import os
import unittest
from unittest.mock import Mock, patch

from scripts import prune_yandex_disk as keep


def release(number):
    assets = []
    for key, suffix in keep.SUFFIXES.items():
        name = f"DPN-3.1.{number}+v{number}{suffix[0]}"
        digest = hashlib.sha256(name.encode()).hexdigest()
        assets.append(dict(name=name, size=10, digest="sha256:" + digest, state="uploaded"))
    return dict(tag_name=f"build-{number}", id=number, draft=False, prerelease=False,
                published_at=f"2026-01-{number:02d}T00:00:00Z", assets=assets)


class TestDisk:
    def __init__(self):
        self.files = {}
        self.deletes = []

    def add(self, path, asset):
        url = "https://yadi.sk/d/file" + str(len(self.files))
        self.files[path] = dict(type="file", name=asset["name"], size=asset["size"],
                                sha256=asset["sha256"], public_url=url, md5="a" * 32)
        return url

    def metadata(self, path):
        return self.files.get(path)

    def api(self, method, path, **params):
        if method == "DELETE":
            self.deletes.append((path, params))
            del self.files[path]
            return
        assert method == "GET" and path == "app:/"
        folders = sorted({p.split("/")[1] for p in self.files})
        offset = params["offset"]
        items = [dict(type="dir", name=f) for f in folders[offset:offset + 3]]
        return {"_embedded": dict(total=len(folders), offset=offset, items=items)}


class RetentionTests(unittest.TestCase):
    def setUp(self):
        self.disk = TestDisk()
        self.releases = [release(1), release(3), release(2)]
        self.live = dict(keep.published_installers([self.releases[1]]))
        self.previous = dict(keep.published_installers([self.releases[2]]))
        self.old = dict(keep.published_installers([self.releases[0]]))
        self.links = {}
        for group in (self.live, self.old, self.previous):
            for key, asset in group.items():
                url = self.disk.add(keep.installer_path(key, asset), asset)
                if group is self.live:
                    self.links[key] = url

    def plan(self):
        return keep.plan(self.disk, self.releases, self.live, self.links)

    @patch.object(keep, "download_verified")
    def test_keep_two_by_publication_time_and_remove_only_matching_files(self, download):
        unrelated = "app:/personal/" + self.old["windows"]["name"]
        self.disk.add(unrelated, self.old["windows"])
        paths = {keep.installer_path(key, a) for key, a in self.old.items()}
        self.disk.add(next(iter(paths)).rsplit("/", 1)[0] + "/notes.txt", self.live["windows"])
        expired = self.plan()
        self.assertEqual({p for p, _, _ in expired}, paths)
        keep.remove_expired(self.disk, expired)
        self.assertEqual(download.call_count, 5)
        self.assertEqual({p for p, _ in self.disk.deletes}, paths)
        for _, params in self.disk.deletes:
            self.assertEqual(params, dict(permanently="true", md5="a" * 32, force_async="false"))
        self.assertEqual(len(self.disk.files), 12)
        self.assertIn(unrelated, self.disk.files)
        self.assertEqual(self.plan(), [])

    def test_duplicate_and_unchanged_platforms_do_not_use_two_slots(self):
        # Only the other four platforms changed in the last release.
        self.releases[2]["assets"][0] = self.releases[1]["assets"][0]
        self.disk.files.pop(keep.installer_path("windows", self.previous["windows"]))
        win = self.live["windows"]
        legacy = "app:/legacy-3.0.10/" + win["name"]
        self.disk.add(legacy, win)
        with patch.dict(keep.LEGACY, windows=win["sha256"]):
            planned = self.plan()
        self.assertEqual(len(planned), 4)
        self.assertFalse(any("windows" in path for path, _, _ in planned))

    @patch.object(keep, "download_verified")
    def test_manual_copy_expires_with_its_version(self, download):
        arm = self.old["mac_arm"]
        legacy = "app:/legacy-3.0.10/" + arm["name"]
        self.disk.add(legacy, arm)
        with patch.dict(keep.LEGACY, mac_arm=arm["sha256"]):
            expired = self.plan()
            self.assertEqual(len(expired), 6)
            keep.remove_expired(self.disk, expired)
        self.assertNotIn(legacy, self.disk.files)
        self.assertEqual(download.call_count, 5)

    def test_skip_unknown_files_drafts_and_bad_metadata(self):
        self.releases[0]["assets"][0]["digest"] = None
        self.releases[0]["assets"][1]["state"] = "new"
        for k, val in (("linux", {"size": 8}), ("mac_intel", {"type": "dir"}), ("android", {"public_url": ""})):
            self.disk.files[keep.installer_path(k, self.old[k])].update(val)
        self.assertEqual(self.plan(), [])
        self.releases[0] = release(1)
        for field in ("draft", "prerelease"):
            with patch.dict(self.releases[0], {field: True}):
                self.assertEqual(self.plan(), [])

    def test_pin_live_release_on_rollback(self):
        self.live = self.old
        self.links = {k: self.disk.metadata(keep.installer_path(k, a))["public_url"] for k, a in self.live.items()}
        self.assertEqual({p for p, _, _ in self.plan()},
                         {keep.installer_path(k, v) for k, v in self.previous.items()})

    def test_changed_or_missing_live_link_blocks_entire_plan(self):
        self.links["android"] = "https://yadi.sk/d/other"
        with self.assertRaisesRegex(ValueError, "deployed backup"):
            self.plan()
        self.assertFalse(self.disk.deletes)

    @patch.object(keep, "download_verified")
    def test_no_delete_if_github_or_disk_copy_changes(self, download):
        one = self.plan()[:1]
        download.side_effect = ValueError("Missing GitHub copy")
        with self.assertRaisesRegex(ValueError, "GitHub"):
            keep.remove_expired(self.disk, one)
        download.side_effect = None
        for change in ({"sha256": "0" * 64}, {"public_url": "other"}, {"md5": None}, {"name": "other"}):
            with patch.dict(self.disk.files[one[0][0]], change), self.assertRaises(ValueError):
                keep.remove_expired(self.disk, one)
        self.assertFalse(self.disk.deletes)

    def test_incomplete_pagination_aborts(self):
        disk = Mock()
        disk.api.return_value = {"_embedded": dict(total=4, offset=0, items=[])}
        with self.assertRaisesRegex(ValueError, "Incomplete"):
            keep.app_folders(disk)

    @patch.object(keep, "remove_expired")
    def test_dry_run_and_release_race(self, delete):
        mirror = json.dumps({"tag": "now", "links": self.links})
        for args, next_tag in (([], "now"), (["--apply"], "new")):
            with patch.dict(os.environ, YANDEX_DISK_TOKEN="test", DPN_DISK_MIRROR=mirror), \
                    patch("sys.argv", ["prune", *args]), patch.object(keep, "Disk", return_value=self.disk), \
                    patch.object(keep, "release_history", return_value=self.releases), \
                    patch.object(keep, "latest_downloads", side_effect=[("now", self.live), (next_tag, self.live)]):
                if args:
                    with self.assertRaisesRegex(ValueError, "changed"):
                        keep.main()
                else:
                    keep.main()
        delete.assert_not_called()
