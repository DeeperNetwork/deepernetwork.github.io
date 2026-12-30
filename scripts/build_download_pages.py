#!/usr/bin/env python3
"""Build GitHub Pages and optionally its Russian Sourcecraft mirror from a published DPN release."""

import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from html import escape, unescape
from http.client import HTTPException
from pathlib import Path
from urllib.parse import quote, urlencode
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
REPOSITORY = "DeeperNetwork/dpn-app"
OFFICIAL = "https://downloads.deeper.network/DPN/release/"
SOURCECRAFT_URL = "https://deepernetwork.sourcecraft.site/"
MAC_ARCHES = {"arm-64": "mac_arm", "x86-64": "mac_intel"}
FORMATS = {"windows": "EXE", "mac_arm": "DMG", "mac_intel": "DMG", "linux": "DEB", "android": "APK"}
HREF = re.compile(r'(\bdata-download="([\w-]+)"\s+href=")[^"]*(")')
VERSION = re.compile(r'(<em dir="ltr" data-version="([\w-]+)">)[^<]*(</em>)')
YANDEX_CONFIG = re.compile(
    r'\bdata-yandex="([^"]+)" hidden(?: data-yandex-share="([^"]+)" data-yandex-sha256="[0-9a-f]{64}")?'
    r'(?= referrerpolicy="no-referrer")'
)
YANDEX_SHARE = re.compile(r"https://(?:disk\.(?:360\.)?yandex\.(?:com|ru)|yadi\.sk)/[di]/[A-Za-z0-9_-]+/?")


def published_downloads(release, raw):
    tag = release["tag_name"]
    if release["draft"] or release["prerelease"] or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]*", tag):
        raise ValueError("Expected a published stable release")
    uploaded = {a["name"]: a for a in release["assets"]}
    if "sha256:" + hashlib.sha256(raw).hexdigest() != uploaded["download-manifest.json"]["digest"]:
        raise ValueError("Manifest differs from the published GitHub asset")
    manifest = json.loads(raw)
    if manifest["repository"] != REPOSITORY or manifest["tag"] != tag:
        raise ValueError("Manifest identifies a different release")

    downloads = {}
    for asset in manifest["assets"]:
        platform, arch = asset["platform"], asset["arch"]
        if platform == "mac":
            key = MAC_ARCHES.get(arch)
        elif platform in ("windows", "linux") and arch == "x86-64":
            key = platform
        elif platform == "android":
            key = platform
        else:
            continue
        if key is None:
            continue
        name, version = asset["fileName"], asset["version"]
        if (key in downloads or not re.fullmatch(r"DPN-[A-Za-z0-9.+_-]+", name)
                or not name.lower().endswith("." + FORMATS[key].lower())
                or not re.fullmatch(r"\d+(?:\.\d+)+(?:\+[A-Za-z0-9.-]+)?", version)
                or not name.startswith("DPN-" + version + "-")):
            raise ValueError(f"Unexpected installer for {key}: {name}")
        if asset["url"] not in (OFFICIAL + name, OFFICIAL + quote(name, safe="")):
            raise ValueError(f"Unexpected source for {name}")
        remote = uploaded.get(name, {})
        if (not re.fullmatch(r"[0-9a-f]{64}", asset["sha256"])
                or remote.get("digest") != "sha256:" + asset["sha256"]
                or not isinstance(asset["size"], int) or asset["size"] <= 0
                or remote.get("size") != asset["size"]):
            raise ValueError(f"Published size or digest mismatch for {name}")
        downloads[key] = {
            "github": f"https://github.com/{REPOSITORY}/releases/download/{tag}/{quote(name, safe='')}",
            "name": name, "official": asset["url"], "version": version, "size": asset["size"], "sha256": asset["sha256"],
        }
    if downloads.keys() != FORMATS.keys():
        raise ValueError(f"Missing platform installers: {sorted(FORMATS.keys() - downloads.keys())}")
    return downloads


def latest_downloads():
    release = json.loads(subprocess.check_output(["gh", "api", f"repos/{REPOSITORY}/releases/latest"]))
    manifest_url = next(a["browser_download_url"] for a in release["assets"] if a["name"] == "download-manifest.json")
    with urlopen(manifest_url, timeout=30) as response:
        return release["tag_name"], published_downloads(release, response.read())


def replace_markers(html, pattern, values):
    unused = dict(values)

    def replace(match):
        key = match[2]
        if key not in unused:
            raise ValueError(f"Unexpected or duplicate page marker: {key}")
        return match[1] + escape(unused.pop(key), quote=True) + match[3]

    result = pattern.sub(replace, html)
    if unused:
        raise ValueError(f"Missing page markers: {sorted(unused)}")
    return result


def verified_yandex_share(key, share_url, installer):
    if not share_url:
        return None
    share_url = re.split(r"[?#]", share_url.strip(), maxsplit=1)[0]
    if YANDEX_SHARE.fullmatch(share_url):
        query = urlencode({"public_key": share_url, "fields": "type,name,size,sha256,file"})
        request = Request(f"https://cloud-api.yandex.net/v1/disk/public/resources?{query}",
                          headers={"User-Agent": "DPN-Pages-build"})
        try:
            with urlopen(request, timeout=20) as response:
                metadata = json.load(response)
            if (isinstance(metadata, dict) and metadata.get("type") == "file"
                    and re.match(r"https://downloader\.disk\.yandex\.(?:ru|com|net)/disk/", str(metadata.get("file", "")))
                    and str(metadata.get("name", "")).lower().endswith("." + FORMATS[key].lower())
                    and metadata.get("size") == installer["size"]
                    and metadata.get("sha256") == installer["sha256"]):
                return share_url
        except (OSError, HTTPException, ValueError) as error:
            print(f"Yandex Disk lookup failed for {key}: {error}", file=sys.stderr)
    print(f"No matching public file for {key} on Yandex Disk. Using GitHub Releases.", file=sys.stderr)
    return None


def verified_yandex_shares(template, downloads, synced=None):
    defaults = dict(YANDEX_CONFIG.findall(template))

    def verify(key):
        if synced is None:
            url = os.environ.get(f"RU_{key.upper()}_YANDEX_DISK_URL") or unescape(defaults.get(key, ""))
        else:
            url = synced[key]
        return key, verified_yandex_share(key, url, downloads[key])

    with ThreadPoolExecutor(max_workers=len(downloads)) as workers:
        shares = dict(workers.map(verify, downloads))
    print(f"Verified {sum(bool(url) for url in shares.values())}/{len(downloads)} Yandex Disk backups.")
    if synced is not None and not all(shares.values()):
        raise ValueError("A synchronized Yandex installer did not pass public verification")
    return shares


def render(html, downloads, russian, shares=None):
    links = {key: a["github"] for key, a in downloads.items()}
    versions = {}
    if russian:
        # A stale or unavailable mirror must only affect its own backup button.
        pending = set(downloads)

        def disk_link(match):
            key = match[1]
            if key not in pending:
                raise ValueError(f"Unexpected or duplicate Yandex Disk marker: {key}")
            pending.remove(key)
            share = (shares or {}).get(key)
            if not share:
                return f'data-yandex="{key}" hidden'
            digest = downloads[key]["sha256"]
            return f'data-yandex="{key}" hidden data-yandex-share="{escape(share, quote=True)}" data-yandex-sha256="{digest}"'

        html = YANDEX_CONFIG.sub(disk_link, html)
        if pending:
            raise ValueError(f"Missing Yandex Disk markers: {sorted(pending)}")
        # The reference cards show the three-part app version and decimal megabytes.
        short = {key: ".".join(a["version"].split("+")[0].split(".")[:3]) for key, a in downloads.items()}
        for key in ("windows", "linux", "android"):
            size_mb = max(1, round(downloads[key]["size"] / 1_000_000))
            ext = "APK" if key == "android" else "." + FORMATS[key].lower()
            versions[key] = f"{short[key]} · {ext} · {size_mb} МБ"
        mac = short["mac_arm"]
        if mac != short["mac_intel"]:
            mac = f'Apple Silicon {mac} / Intel {short["mac_intel"]}'
        versions["mac"] = f"{mac} · .dmg"
    return replace_markers(replace_markers(html, HREF, links), VERSION, versions)


def probe(item):
    url, size = item
    req = Request(url, headers={"Range": "bytes=0-0", "User-Agent": "DPN-Pages-build"})
    with urlopen(req, timeout=30) as response:
        if response.status == 206:
            valid_size = response.headers.get("Content-Range") == f"bytes 0-0/{size}"
        else:
            valid_size = response.status == 200 and response.headers.get("Content-Length") == str(size)
        if not valid_size or len(response.read(1)) != 1:
            raise ValueError(f"Download returned an unexpected byte range or size: {url}")


def write_sourcecraft_site(output, html):
    """Generate the public site and its Sourcecraft configuration in a standalone tree."""
    html = html.replace("https://deepernetwork.github.io/ru/", SOURCECRAFT_URL)
    html = html.replace("../assets/video/", "assets/video/")
    # The local tracker handles views and installer clicks on both sites. Google and
    # invitation attribution remain exclusive to the GitHub origin.
    html = re.sub(r'<script defer src="download-v8/analytics\.js[^"]*"></script>\n?', "", html)
    if f'<meta property="og:url" content="{SOURCECRAFT_URL}">' not in html:
        raise ValueError("Missing the mirror address for sharing and desktop QR codes")
    site = output / "site"
    shutil.copytree(ROOT / "ru/download-v8", site / "download-v8",
                    ignore=shutil.ignore_patterns(".*", "analytics.js"))
    shutil.copytree(ROOT / "assets/video", site / "assets/video", ignore=shutil.ignore_patterns(".*"))
    (site / "index.html").write_text(html, encoding="utf-8")
    (output / ".sourcecraft").mkdir()
    (output / ".sourcecraft/sites.yaml").write_text("site:\n  root: site\n  ref: main\n", encoding="utf-8")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path, help="Directory for the deployable site")
    parser.add_argument("--sourcecraft", type=Path, metavar="DIR",
                        help="Also build the Russian mirror for Sourcecraft Sites into a separate directory")
    args = parser.parse_args()
    output = args.output.resolve()
    mirror_output = args.sourcecraft.resolve() if args.sourcecraft else None
    if mirror_output and (mirror_output == output or output in mirror_output.parents or mirror_output in output.parents):
        parser.error("Choose separate, non-overlapping directories for GitHub Pages and Sourcecraft")
    for directory in (output, mirror_output):
        if directory and directory.exists() and (not directory.is_dir() or any(directory.iterdir())):
            parser.error(f"Choose an empty directory for the generated site: {directory}")
    tag, downloads = latest_downloads()
    synced = None
    if os.environ.get("DPN_DISK_MIRROR"):
        mirror = json.loads(os.environ["DPN_DISK_MIRROR"])
        if mirror["tag"] != tag or set(mirror["links"]) != set(downloads):
            raise ValueError("GitHub release changed during Yandex sync. Rebuild before deploying.")
        synced = mirror["links"]
    urls = {a["github"]: a["size"] for a in downloads.values()}
    with ThreadPoolExecutor(max_workers=len(urls)) as workers:
        list(workers.map(probe, urls.items()))

    output.mkdir(parents=True, exist_ok=True)
    for directory in ("assets", "ru"):
        shutil.copytree(ROOT / directory, output / directory)
    shutil.copyfile(ROOT / ".nojekyll", output / ".nojekyll")
    revision = os.environ.get("GITHUB_SHA", "")
    for name in ("index.html", "ru/index.html"):
        template = (ROOT / name).read_bytes().decode()
        russian = name.startswith("ru/")
        shares = verified_yandex_shares(template, downloads, synced) if russian else None
        html = render(template, downloads, russian, shares)
        if russian:
            # Identify this exact set of public links. Reports never send a URL,
            # invitation code, or temporary signed Disk link to the collector.
            catalog = {key: {"version": asset["version"], "github": asset["github"],
                             "yandex": shares.get(key) or None} for key, asset in downloads.items()}
            raw = json.dumps(catalog, sort_keys=True, separators=(",", ":")).encode()
            catalog_id = hashlib.sha256(raw).hexdigest()[:32]
            metadata = f'<meta name="dpn-installers" content="{catalog_id}">'
            html = html.replace("</head>", metadata + "\n</head>")
            (output / "ru/installer-links.json").write_bytes(raw)
            if mirror_output:
                # Keep the mirror content-based when only the GitHub revision changes.
                write_sourcecraft_site(mirror_output, html)
                (mirror_output / "site/installer-links.json").write_bytes(raw)
        if revision:
            html += f"\n<!-- Site revision {revision} -->\n"
        (output / name).write_bytes(html.encode())
    print(f"Built both pages for {tag}. Verified {len(urls)} download URLs.")


if __name__ == "__main__":
    main()
