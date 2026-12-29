"""Exercise the browser tracker alongside the page builder when Node is installed."""
import shutil
import subprocess
import unittest
from pathlib import Path


class DownloadTrackerTests(unittest.TestCase):
    @unittest.skipUnless(shutil.which("node"), "Node.js is required for browser script tests")
    def test_installer_events(self):
        subprocess.run(["node", "--test", str(Path(__file__).with_name("download-tracker.cjs"))], check=True)
