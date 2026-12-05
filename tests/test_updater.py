import hashlib
import io
import json
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from fastapi.testclient import TestClient

from app import main, updater


class UpdaterTests(unittest.TestCase):
    def test_semver_parsing_and_comparison(self):
        self.assertEqual(updater.parse_semver("v2.0.1"), (2, 0, 1))
        self.assertEqual(updater.parse_semver("2.10.0-beta.1"), (2, 10, 0))
        self.assertIsNone(updater.parse_semver("2.0"))
        self.assertTrue(updater.is_newer_version("v2.0.2", "2.0.1"))
        self.assertTrue(updater.is_newer_version("2.1.0", "2.0.9"))
        self.assertFalse(updater.is_newer_version("v2.0.1", "2.0.1"))
        self.assertFalse(updater.is_newer_version("1.9.9", "2.0.1"))

    def test_sha256_digest_parsing(self):
        valid = "sha256:" + "A" * 64
        self.assertEqual(updater.parse_sha256_digest(valid), "a" * 64)
        self.assertIsNone(updater.parse_sha256_digest("md5:1234"))
        self.assertIsNone(updater.parse_sha256_digest("sha256:xyz"))

    def test_check_for_update_detects_newer_release(self):
        fake_release = {
            "tag_name": "v9.9.9",
            "name": "DocuMorph Pro v9.9.9",
            "body": "Mejoras de prueba",
            "html_url": "https://github.com/maito187/documorph-pro/releases/tag/v9.9.9",
            "draft": False,
            "prerelease": False,
            "assets": [
                {
                    "name": "DocuMorphPro-Setup.exe",
                    "browser_download_url": "https://github.com/maito187/documorph-pro/releases/download/v9.9.9/DocuMorphPro-Setup.exe",
                    "size": 1234567,
                },
                {
                    "name": "DocuMorphPro-Android.apk",
                    "browser_download_url": "https://github.com/maito187/documorph-pro/releases/download/v9.9.9/DocuMorphPro-Android.apk",
                    "size": 3213259,
                },
            ],
        }
        with patch.object(updater, "fetch_latest_release", return_value=fake_release):
            info = updater.check_for_update()
        self.assertTrue(info["available"])
        self.assertEqual(info["latest_version"], "9.9.9")
        self.assertEqual(info["notes"], "Mejoras de prueba")
        self.assertTrue(info["windows_url"].endswith("DocuMorphPro-Setup.exe"))
        self.assertTrue(info["apk_url"].endswith("DocuMorphPro-Android.apk"))

    def test_download_rejects_untrusted_url_and_bad_hash(self):
        bad_url_release = {
            "tag_name": "v9.9.9",
            "assets": [
                {
                    "name": "DocuMorphPro-Setup.exe",
                    "browser_download_url": "https://evil.example.com/setup.exe",
                    "size": 200000,
                }
            ],
        }
        with patch.object(updater.sys, "platform", "win32"), \
             patch.dict("os.environ", {}, clear=False), \
             patch.object(updater, "fetch_latest_release", return_value=bad_url_release):
            with self.assertRaisesRegex(RuntimeError, "no autorizada"):
                updater.download_and_launch_installer()

        payload = b"X" * 150000
        wrong_hash_release = {
            "tag_name": "v9.9.9",
            "assets": [
                {
                    "name": "DocuMorphPro-Setup.exe",
                    "browser_download_url": "https://github.com/maito187/documorph-pro/releases/download/v9.9.9/DocuMorphPro-Setup.exe",
                    "size": len(payload),
                    "digest": "sha256:" + ("0" * 64),
                }
            ],
        }
        fake_resp = Mock()
        fake_resp.__enter__ = Mock(return_value=io.BytesIO(payload))
        fake_resp.__exit__ = Mock(return_value=False)
        with patch.object(updater.sys, "platform", "win32"), \
             patch.object(updater, "fetch_latest_release", return_value=wrong_hash_release), \
             patch.object(updater.urllib.request, "urlopen", return_value=fake_resp):
            with self.assertRaisesRegex(RuntimeError, "SHA-256"):
                updater.download_and_launch_installer()

    def test_fetch_latest_release_falls_back_to_web_redirect_on_api_403(self):
        err = updater.urllib.error.HTTPError(updater.RELEASES_API, 403, "rate limit exceeded", {}, None)
        fake_redirect = updater.urllib.error.HTTPError(
            updater.RELEASES_LATEST_WEB,
            302,
            "Found",
            {"Location": "https://github.com/maito187/documorph-pro/releases/tag/v9.9.9"},
            None,
        )
        redirect_opener = Mock()
        redirect_opener.open.side_effect = fake_redirect
        with patch.object(updater.urllib.request, "urlopen", side_effect=err), \
             patch.object(updater.urllib.request, "build_opener", return_value=redirect_opener), \
             patch.object(updater, "_probe_asset_size", return_value=2_000_000):
            payload = updater.fetch_latest_release()
        self.assertEqual(payload["tag_name"], "v9.9.9")
        self.assertEqual(payload["assets"][0]["size"], 2_000_000)

    def test_api_update_check_endpoint(self):
        client = TestClient(main.app)
        sample = {
            "current_version": updater.APP_VERSION,
            "latest_version": "9.9.9",
            "release_name": "v9.9.9",
            "notes": "Notas",
            "release_url": "https://github.com/maito187/documorph-pro/releases/tag/v9.9.9",
            "available": True,
            "installable": True,
            "windows_url": "https://github.com/maito187/documorph-pro/releases/download/v9.9.9/DocuMorphPro-Setup.exe",
            "apk_url": "https://github.com/maito187/documorph-pro/releases/download/v9.9.9/DocuMorphPro-Android.apk",
        }
        with patch.object(main, "check_for_update", return_value=sample):
            res = client.get("/api/update/check")
        self.assertEqual(res.status_code, 200)
        self.assertTrue(res.json()["available"])
        client.close()


if __name__ == "__main__":
    unittest.main()
