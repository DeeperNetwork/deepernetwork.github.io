"""Mirror the verified GitHub release into Yandex Disk's app folder."""

import hashlib
import json
import os
import re
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from http.client import HTTPException
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import HTTPRedirectHandler, Request, build_opener, urlopen

from scripts.build_download_pages import REPOSITORY, latest_downloads, verified_yandex_share

DISK = "https://cloud-api.yandex.net/v1/disk/resources"
UPLOAD_HOST = re.compile(r"https://(?:[a-z0-9-]+\.)+yandex\.(?:net|ru|com)(?::443)?/", re.I)
OPERATION = re.compile(r"https://cloud-api\.yandex\.net(?::443)?/v1/disk/operations(?:/|\?id=)[A-Za-z0-9_-]+")


class NoRedirects(HTTPRedirectHandler):
    # Never send the Disk token to an upload host, a redirect target or GitHub.
    def redirect_request(self, *args):
        return None


class Disk:
    def __init__(self, token):
        self._token = token
        self._opener = build_opener(NoRedirects())

    def api(self, method, path, operation="", **params):
        url = DISK + operation + "?" + urlencode({"path": path, **params})
        return self._request(method, url)

    def _request(self, method, url):
        if not (url.startswith(DISK) or (method == "GET" and OPERATION.fullmatch(url))):
            raise ValueError("Unexpected Disk API endpoint")
        req = Request(url, method=method, headers={"Authorization": "OAuth " + self._token})
        with self._opener.open(req, timeout=30) as response:
            return json.load(response) if method in ("GET", "POST") else None

    def metadata(self, path):
        try:
            return self.api("GET", path, fields="type,name,size,sha256,md5,public_url")
        except HTTPError as error:
            if error.code != 404:
                raise
            return None

    def upload(self, path, installer):
        folder = path.rsplit("/", 1)[0]
        with tempfile.TemporaryFile() as stream:
            download_verified(installer, stream)
            try:
                self.api("PUT", folder)
            except HTTPError as error:
                if error.code != 409:  # A previous attempt may already have created the directory.
                    raise
            info = self.api("GET", path, "/upload", overwrite="false")
            if info.get("method") != "PUT" or not UPLOAD_HOST.match(info.get("href", "")):
                raise ValueError("Unexpected Yandex upload destination")
            stream.seek(0)
            req = Request(info["href"], method="PUT", data=stream, headers={
                "Content-Length": str(installer["size"]), "Content-Type": "application/octet-stream",
            })
            try:
                with self._opener.open(req, timeout=60) as response:
                    if response.status not in (201, 202):
                        raise ValueError("Upload was not accepted by Disk")
            except (TimeoutError, URLError) as error:
                if not isinstance(getattr(error, "reason", error), TimeoutError):
                    raise
                # The uploader may have stored the bytes before the response timed out.
                if self.metadata(path) is None:
                    print("Upload timed out. Asking Disk to fetch the public GitHub asset.", flush=True)
                    self.import_from_github(path, installer["github"])

    def import_from_github(self, path, github):
        if not github.startswith(f"https://github.com/{REPOSITORY}/releases/download/"):
            raise ValueError("Unexpected release import source")
        try:
            info = self.api("POST", path, "/upload", url=github)
            if info.get("method") != "GET" or not OPERATION.fullmatch(info.get("href", "")):
                raise ValueError("Unexpected Disk operation URL")
            for _ in range(30):
                time.sleep(3)
                status = self._request("GET", info["href"]).get("status")
                if status == "success":
                    return
                if status != "in-progress":
                    break
        except HTTPError as error:
            if error.code not in (400, 403, 405):
                raise
            # A grant may allow ordinary uploads but disallow imports.
        raise OSError("Disk import unavailable or not yet complete")

    def publish(self, path):
        self.api("PUT", path, "/publish")


def download_verified(installer, stream):
    digest = hashlib.sha256()
    with urlopen(installer["github"], timeout=90) as response:
        if response.status != 200 or not response.geturl().startswith("https://release-assets.githubusercontent.com/"):
            raise ValueError("Expected a GitHub release asset")
        while chunk := response.read(1024 * 1024):
            if stream.tell() + len(chunk) > installer["size"]:
                raise ValueError("GitHub installer exceeds its published size")
            stream.write(chunk)
            digest.update(chunk)
    if stream.tell() != installer["size"] or digest.hexdigest() != installer["sha256"]:
        raise ValueError("GitHub installer integrity check failed")


def installer_path(key, installer):
    # A replacement with the same filename gets a different folder and public link.
    return f'app:/{key}-{installer["sha256"]}/{installer["name"]}'


def sync_one(disk, key, installer):
    path = installer_path(key, installer)
    item = disk.metadata(path)
    if item is None:
        print(f"{key}: uploading verified GitHub installer", flush=True)
        disk.upload(path, installer)
        item = disk.metadata(path)
    if not item or not item.get("sha256"):
        raise OSError("Disk is still processing the upload")
    if item.get("type") != "file" or item["sha256"] != installer["sha256"] or item.get("size") != installer["size"]:
        raise ValueError("Disk file differs from the GitHub release")
    if not item.get("public_url"):
        disk.publish(path)
        item = disk.metadata(path)
    share = verified_yandex_share(key, (item or {}).get("public_url"), installer)
    if not share:
        raise OSError("Public Yandex share is not ready")
    return share


def synchronize(disk, tag, downloads):
    def sync_with_retry(key):
        for attempt in range(4):
            try:
                share = sync_one(disk, key, downloads[key])
                print(f"{key}: verified public backup", flush=True)
                return key, share
            except (OSError, HTTPException) as error:
                status = getattr(error, "code", None)
                # Do not log signed upload/download URLs or authorization headers.
                print(f"{key}: attempt {attempt + 1} failed ({status or type(error).__name__})", file=sys.stderr)
                if status in (401, 403, 413, 507) or attempt == 3:
                    raise RuntimeError(f"Yandex synchronization failed for {key}") from None
                time.sleep(3 * 2**attempt)

    # Each installer has its own path. A slow upload can retry while others finish.
    # Collect every result before exporting any links to the page builder.
    with ThreadPoolExecutor(max_workers=3) as workers:
        links = dict(workers.map(sync_with_retry, downloads))
    return {"tag": tag, "links": links}


def main():
    token = os.environ.pop("YANDEX_DISK_TOKEN", "")
    if not token:
        raise SystemExit("Missing YANDEX_DISK_TOKEN for the protected Yandex sync job")
    tag, downloads = latest_downloads()
    result = synchronize(Disk(token), tag, downloads)
    # Only public share links and a validated release tag leave this job.
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as output:
        print("mirror=" + json.dumps(result, separators=(",", ":")), file=output)
    print(f"Ready to publish {len(downloads)} Yandex Disk links for {tag}.")


if __name__ == "__main__":
    main()
