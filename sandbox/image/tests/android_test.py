"""The Android SDK's licence in a room (sandbox/image/android.py): what's shown is what's accepted, and nothing is written for anything else."""
import importlib.util
import json
import os
import tempfile
import unittest
from unittest import mock

PLACE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "android.py")
spec = importlib.util.spec_from_file_location("room_android", PLACE)
android = importlib.util.module_from_spec(spec)
spec.loader.exec_module(android)

TEXT = "Terms\n\n1. You may\nuse   it.\n\n2. The end"
LISTING = f'<?xml version="1.0"?><r:sdk xmlns:r="http://x"><license id="other" type="text">No</license><license id="android-sdk-license" type="text">{TEXT}\n\n</license></r:sdk>'.encode()


class Licence(unittest.TestCase):
    def setUp(self):
        place = tempfile.TemporaryDirectory()
        self.addCleanup(place.cleanup)
        for patch in (mock.patch.object(android, "SDK", os.path.join(place.name, "sdk")), mock.patch.object(android, "WORK", os.path.join(place.name, "work")), mock.patch.object(android, "licence", lambda: android.licence_in(LISTING))):
            patch.start()
            self.addCleanup(patch.stop)

    def test_its_text_and_the_hash_the_sdks_tools_look_for(self):
        shown = android.answer({"op": "licence"})
        self.assertEqual(shown["text"], TEXT)
        # A paragraph's own line breaks don't count, and the gaps between paragraphs do.
        self.assertEqual(shown["hash"], android.hash_of("Terms\n\n1. You may use it.\n\n2. The end"))
        self.assertNotEqual(shown["hash"], android.hash_of(TEXT.replace("\n\n", " ")))

    def test_accepted_only_as_it_was_shown(self):
        self.assertEqual(android.answer({"op": "status"}), {"accepted": False, "parts": [], "apps": []})
        for wrong in (None, "", "0" * 40, ["x"]):
            with self.assertRaisesRegex(android.Trouble, "changed the licence"):
                android.answer({"op": "accept", "hash": wrong})
        self.assertFalse(os.path.exists(android.SDK))
        self.assertTrue(android.answer({"op": "accept", "hash": android.answer({"op": "licence"})["hash"]})["accepted"])
        self.assertTrue(android.answer({"op": "status"})["accepted"])

    def test_a_licence_accepted_before_is_kept_beside_the_new_one(self):
        os.makedirs(os.path.join(android.SDK, "licenses"))
        with open(os.path.join(android.SDK, "licenses", "android-sdk-license"), "w") as opened:
            opened.write("\n" + "a" * 40)
        now = android.answer({"op": "licence"})["hash"]
        for _ in range(2):
            android.answer({"op": "accept", "hash": now})
        self.assertEqual(android.accepted(), ["a" * 40, now])

    def test_the_parts_a_build_downloaded(self):
        for part in ("platforms/android-36", "build-tools/36.0.0"):
            os.makedirs(os.path.join(android.SDK, part))
            open(os.path.join(android.SDK, part, "source.properties"), "w").close()
        os.makedirs(os.path.join(android.SDK, "platforms", "half-there"))
        self.assertEqual(android.status()["parts"], ["platforms/android-36", "build-tools/36.0.0"])

    def test_a_list_that_isnt_googles(self):
        for listing in (b"not xml", b"<a></a>", b'<!DOCTYPE x [<!ENTITY a "b">]><a/>', b'<a><license id="android-sdk-license">  </license></a>'):
            with self.assertRaises(android.Trouble):
                android.licence_in(listing)


class Apps(unittest.TestCase):
    """What a phone can be given: the apps builds made, wherever each kind of project puts them."""

    def setUp(self):
        place = tempfile.TemporaryDirectory()
        self.addCleanup(place.cleanup)
        for name, value in (("WORK", place.name), ("SDK", os.path.join(place.name, "sdk"))):
            patch = mock.patch.object(android, name, value)
            patch.start()
            self.addCleanup(patch.stop)

    def built(self, path, at=1_700_000_000, says=None):
        whole = os.path.join(android.WORK, *path.split("/"))
        os.makedirs(os.path.dirname(whole), exist_ok=True)
        with open(whole, "wb") as opened:
            opened.write(b"PK app")
        os.utime(whole, (at, at))
        if says is not None:
            with open(os.path.join(os.path.dirname(whole), "output-metadata.json"), "w") as opened:
                opened.write(says if isinstance(says, str) else json.dumps(says))

    def paths(self):
        return [each["path"].replace(os.sep, "/") for each in android.answer({"op": "status"})["apps"]]

    def test_an_app_with_what_the_build_says_of_it(self):
        says = {"applicationId": "com.example.split", "elements": [{"outputFile": "app-debug.apk", "versionName": "1.2"}]}
        self.built("app/build/outputs/apk/debug/app-debug.apk", says=says)
        [app] = android.apps()
        self.assertEqual((app["bytes"], app["id"], app["version"], app["builtAt"]), (6, "com.example.split", "1.2", "2023-11-14T22:13:20Z"))

    def test_one_the_build_says_nothing_about(self):
        for says in (None, "not json", [], {"applicationId": "x"}, {"applicationId": "x", "elements": [{"outputFile": "other.apk"}]}, {"applicationId": "x", "elements": [None]}):
            self.built("app/build/outputs/apk/debug/app-debug.apk", says=says)
            [app] = android.apps()
            self.assertEqual((app["id"], app["version"]), (None, None))

    def test_the_newest_first_from_every_kind_of_project(self):
        self.built("app/build/outputs/apk/release/app-release-unsigned.apk", at=3000)
        self.built("phone/android/app/build/outputs/apk/debug/app-debug.apk", at=2000)
        self.built("flutter/build/app/outputs/apk/debug/app-debug.apk", at=4000)
        self.assertEqual(
            self.paths(),
            ["flutter/build/app/outputs/apk/debug/app-debug.apk", "app/build/outputs/apk/release/app-release-unsigned.apk", "phone/android/app/build/outputs/apk/debug/app-debug.apk"],
        )

    def test_nothing_that_isnt_an_app_for_a_phone(self):
        self.built("app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk")
        self.built("app/build/intermediates/apk/debug/app-debug.apk")
        self.built("app/build/outputs/apk/debug/baselineProfiles/0/app-debug.dm")
        self.built("node_modules/lib/android/build/outputs/apk/debug/lib.apk")
        self.built(".cache/app/build/outputs/apk/debug/app-debug.apk")
        os.makedirs(os.path.join(android.WORK, "app/build/outputs/apk/debug/folder.apk"))
        self.assertEqual(self.paths(), [])

    @unittest.skipIf(os.name == "nt", "links need rights on Windows")
    def test_links_arent_followed(self):
        self.built("elsewhere.txt")
        os.makedirs(os.path.join(android.WORK, "app/build/outputs/apk/debug"))
        os.symlink("/etc/hostname", os.path.join(android.WORK, "app/build/outputs/apk/debug/app-debug.apk"))
        os.symlink(android.WORK, os.path.join(android.WORK, "app", "round"))
        self.assertEqual(self.paths(), [])

    def test_a_huge_project_is_given_up_on(self):
        with mock.patch.object(android, "MOST_FOLDERS", 5):
            for number in range(9):
                self.built(f"m{number}/build/outputs/apk/debug/a.apk", at=number + 1)
            self.assertEqual(len(self.paths()), 4)
        with mock.patch.object(android, "MOST_APPS", 3):
            self.assertEqual(self.paths()[0], "m8/build/outputs/apk/debug/a.apk")
            self.assertEqual(len(self.paths()), 3)


if __name__ == "__main__":
    unittest.main()
