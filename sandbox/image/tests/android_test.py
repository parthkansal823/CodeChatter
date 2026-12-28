"""The Android SDK's licence in a room (sandbox/image/android.py): what's shown is what's accepted, and nothing is written for anything else."""
import importlib.util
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
        for patch in (mock.patch.object(android, "SDK", os.path.join(place.name, "sdk")), mock.patch.object(android, "licence", lambda: android.licence_in(LISTING))):
            patch.start()
            self.addCleanup(patch.stop)

    def test_its_text_and_the_hash_the_sdks_tools_look_for(self):
        shown = android.answer({"op": "licence"})
        self.assertEqual(shown["text"], TEXT)
        # A paragraph's own line breaks don't count, and the gaps between paragraphs do.
        self.assertEqual(shown["hash"], android.hash_of("Terms\n\n1. You may use it.\n\n2. The end"))
        self.assertNotEqual(shown["hash"], android.hash_of(TEXT.replace("\n\n", " ")))

    def test_accepted_only_as_it_was_shown(self):
        self.assertEqual(android.answer({"op": "status"}), {"accepted": False, "parts": []})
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


if __name__ == "__main__":
    unittest.main()
