"""Retain the live DPN installer and its most recent distinct predecessor per platform."""

import argparse
import json
import os
import re
import subprocess
import tempfile
import time
from urllib.parse import quote

from scripts.build_download_pages import FORMATS, REPOSITORY, latest_downloads
from scripts.sync_yandex_disk import Disk, download_verified, installer_path

# Only these five manually shared files were moved into the application folder.
LEGACY = {
    "windows": "7df4be93b6b850a3f97af4a3e78f4e748acd935eea74231a57ccbd97ece1ba56",
    "mac_arm": "50db0b3eef3be0d019b2a70af53a2348ffcb8fbf87edc4ecc160539768c78a8c",
    "mac_intel": "5c1ddc83c9568f5247d7ce90514450e69b9f17fc9ebe4fd56d52e69a8347c274",
    "linux": "cffb68235eb81b496b7475639b29ed3d185b3fa2460e5fc37cd30784d86b4869",
    "android": "e74c9b56b00ade30807762934378d6e928bc8de00e3107a4effdd3a4163c2e56",
}
SUFFIXES = {
    "windows": ("-windows-x86-64.exe",),
    "mac_arm": ("-macos-arm-64.dmg",),
    "mac_intel": ("-macos-x86-64.dmg",),
    "linux": ("-linux-x86-64.deb",),
    "android": ("-android.apk", "-android-x64.apk"),
}


def app_folders(disk):
    folders = set()
    offset = 0
    while True:
        page = disk.api("GET", "app:/", limit=100, offset=offset, sort="name",
                        fields="_embedded.items.name,_embedded.items.type,_embedded.total,_embedded.offset")["_embedded"]
        total = page.get("total")
        if page.get("offset", 0) != offset or (not page["items"] and total is not None and offset < total):
            raise ValueError("Incomplete Disk listing")
        folders.update("app:/" + item["name"] for item in page["items"] if item["type"] == "dir")
        offset += len(page["items"])
        if (total is not None and offset >= total) or (total is None and len(page["items"]) < 100):
            return folders


def release_history():
    pages = json.loads(subprocess.check_output([
        "gh", "api", "--paginate", "--slurp", f"repos/{REPOSITORY}/releases?per_page=100",
    ]))
    return [release for page in pages for release in page]


def published_installers(releases):
    # GitHub's list order and tag names are not chronological. A release can reuse assets.
    stable = [r for r in releases if not r["draft"] and not r["prerelease"] and r["published_at"]]
    seen = set()
    for release in sorted(stable, key=lambda r: (r["published_at"], r["id"]), reverse=True):
        tag = release["tag_name"]
        if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]*", tag):
            continue
        for asset in release["assets"]:
            name = asset["name"]
            key = next((k for k, suffixes in SUFFIXES.items() if name.endswith(suffixes)), None)
            digest = re.fullmatch(r"sha256:([0-9a-f]{64})", asset.get("digest") or "")
            if (not key or not re.fullmatch(r"DPN-[0-9][A-Za-z0-9.+_-]+", name) or not digest
                    or asset["state"] != "uploaded" or asset["size"] <= 0 or (name, digest[1]) in seen):
                continue
            seen.add((name, digest[1]))
            yield key, {
                "name": name, "sha256": digest[1], "size": asset["size"],
                "github": f"https://github.com/{REPOSITORY}/releases/download/{tag}/{quote(name, safe='')}",
            }


def matches(item, asset):
    return (item and item.get("type") == "file" and item.get("public_url")
            and all(item.get(field) == asset[field] for field in ("name", "sha256", "size")))


def plan(disk, releases, current, links):
    if current.keys() != FORMATS.keys() or links.keys() != current.keys():
        raise ValueError("Incomplete installer set")
    folders = app_folders(disk)
    versions = {key: {} for key in current}
    for key, asset in published_installers(releases):
        paths = [installer_path(key, asset)]
        if asset["sha256"] == LEGACY[key]:
            paths.append("app:/legacy-3.0.10/" + asset["name"])
        for path in paths:
            if path.rsplit("/", 1)[0] not in folders:
                continue
            item = disk.metadata(path)
            if matches(item, asset):
                versions[key].setdefault(asset["sha256"], []).append((path, asset, item["public_url"]))

    expired = []
    for key, live in current.items():
        copies = versions[key]
        active = copies.get(live["sha256"], [])
        if not any(path == installer_path(key, live) and url == links[key] and asset["size"] == live["size"]
                   for path, asset, url in active):
            raise ValueError(f"{key}: deployed backup missing or changed, refusing cleanup")
        # Multiple shares of identical bytes count once. Always pin the deployed version, even on rollback.
        previous = next((sha for sha in copies if sha != live["sha256"]), None)
        for sha, files in copies.items():
            if sha not in (live["sha256"], previous):
                expired.extend(files)
        print(f"{key}: {len(copies)} distinct versions, {sum(map(len, copies.values()))} matching files")
    return expired


def remove_expired(disk, expired):
    verified = set()
    for path, asset, public_url in expired:
        # Before bypassing Trash, confirm that the exact bytes remain recoverable from GitHub.
        if asset["sha256"] not in verified:
            with tempfile.TemporaryFile() as stream:
                download_verified(asset, stream)
            verified.add(asset["sha256"])
        item = disk.metadata(path)
        if (not matches(item, asset) or item["public_url"] != public_url
                or not re.fullmatch(r"[0-9a-f]{32}", item.get("md5") or "")):
            raise ValueError("Disk file changed before cleanup")
        # Yandex accepts an MD5 precondition. Never delete folders or empty the user's Trash.
        disk.api("DELETE", path, permanently="true", md5=item["md5"], force_async="false")
        for _ in range(10):
            if disk.metadata(path) is None:
                break
            time.sleep(2)
        else:
            raise OSError("Disk has not confirmed deletion")
        print(f'Removed {asset["name"]} ({asset["size"]} bytes)')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true", help="Remove verified obsolete installers")
    args = parser.parse_args()
    disk = Disk(os.environ.pop("YANDEX_DISK_TOKEN"))
    mirror = json.loads(os.environ["DPN_DISK_MIRROR"])
    tag, current = latest_downloads()
    if mirror["tag"] != tag:
        raise ValueError("GitHub release changed since deployment, refusing cleanup")
    expired = plan(disk, release_history(), current, mirror["links"])
    print(f"Found {len(expired)} obsolete installer files.")
    if expired and args.apply:
        if (tag, current) != latest_downloads():
            raise ValueError("GitHub release changed during inventory")
        remove_expired(disk, expired)
        print(f"Removed {len(expired)} obsolete installer files.")


if __name__ == "__main__":
    main()
