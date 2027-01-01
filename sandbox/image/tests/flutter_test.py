"""The room's flutter command (sandbox/image/flutter): which SDK it gets, that it's the one Google published, and reloading as the files change."""
import functools
import hashlib
import importlib.machinery
import importlib.util
import io
import json
import os
import signal
import tarfile
import tempfile
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from unittest import mock

PLACE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
os.environ["CC_GRADLE"] = os.path.join(PLACE, "gradle")
loader = importlib.machinery.SourceFileLoader("room_flutter", os.path.join(PLACE, "flutter"))
flutter = importlib.util.module_from_spec(importlib.util.spec_from_loader("room_flutter", loader))
loader.exec_module(flutter)


@functools.cache
def archive(version="3.41.2", outside=False):
    """A made-up SDK, laid out as Google's are, a little larger than one read."""
    made = io.BytesIO()
    with tarfile.open(fileobj=made, mode="w:xz") as packed:
        for name, text, mode in (("flutter/bin/flutter", b"#!/bin/sh\necho flutter\n", 0o755), ("flutter/version", version.encode(), 0o644), ("flutter/large", os.urandom(3 << 19), 0o644), *([("../out", b"no", 0o644)] if outside else [])):
            entry = tarfile.TarInfo(name)
            entry.size, entry.mode = len(text), mode
            packed.addfile(entry, io.BytesIO(text))
    return made.getvalue()


class Google(BaseHTTPRequestHandler):
    """Where the releases are, as the room's proxy would bring them. The first answers can break off."""

    files, asked, breaks = {}, [], 0

    def do_GET(self):
        since = int((self.headers.get("range") or "bytes=0-")[6:-1])
        # As a proxy is asked: with the whole address.
        path = self.path.removeprefix("http://releases.test")
        type(self).asked.append((path, since))
        body = self.files.get(path)
        if body is None:
            self.send_error(404)
            return
        self.send_response(206 if since else 200)
        self.send_header("content-length", str(len(body) - since))
        self.end_headers()
        if type(self).breaks:
            type(self).breaks -= 1
            self.wfile.write(body[since:since + (1 << 20) + 7])
            return
        self.wfile.write(body[since:])

    def log_message(self, *_):
        pass


class Room(unittest.TestCase):
    def setUp(self):
        place = tempfile.TemporaryDirectory()
        self.addCleanup(place.cleanup)
        self.home, self.project = os.path.join(place.name, "sdk"), os.path.join(place.name, "app")
        os.makedirs(self.project)
        mocked = mock.patch.object(flutter, "HOME", self.home)
        mocked.start()
        self.addCleanup(mocked.stop)

    def write(self, name, text=""):
        file = os.path.join(self.project, name)
        os.makedirs(os.path.dirname(file), exist_ok=True)
        with open(file, "w", encoding="utf-8") as opened:
            opened.write(text)
        return file


class Version(Room):
    def test_a_recent_one_when_the_project_names_none(self):
        for pubspec in ("name: water\n", "environment:\n  sdk: ^3.14.0\n  flutter: '>=3.40.0'\n", "environment:\n  sdk: ^3.14.0\ndependencies:\n  flutter: 3.29.0\n", ""):
            with self.subTest(pubspec):
                self.write("pubspec.yaml", pubspec)
                self.assertEqual(flutter.wanted(self.project), flutter.RECENT)

    def test_the_one_the_project_names(self):
        self.write("pubspec.yaml", 'environment:\n  sdk: ^3.14.0\n  # the team\'s\n  flutter: "3.41.2" # until spring\n')
        self.assertEqual(flutter.wanted(self.project), "3.41.2")
        self.write(".fvm/fvm_config.json", '{"flutterSdkVersion": "3.38.1"}')
        self.assertEqual(flutter.wanted(self.project), "3.38.1")
        self.write(".fvmrc", '{"flutter": "3.44.0-0.2.pre"}')
        self.assertEqual(flutter.wanted(self.project), "3.44.0-0.2.pre")

    def test_a_name_is_never_a_path(self):
        self.write("pubspec.yaml", "name: water\n")
        for named in ('{"flutter": "../../x"}', '{"flutter": ["3.41.2"]}', "[1]", "stable"):
            with self.subTest(named):
                self.write(".fvmrc", named)
                self.assertEqual(flutter.wanted(self.project), flutter.RECENT)

    def test_the_project_is_the_nearest_one_up(self):
        self.write("pubspec.yaml")
        self.write("android/app/build.gradle.kts")
        self.assertEqual(flutter.project_of(os.path.join(self.project, "android", "app")), self.project)
        self.assertEqual(flutter.project_of(self.home), self.home)


class Sdk(Room):
    def setUp(self):
        super().setUp()
        self.server = HTTPServer(("127.0.0.1", 0), Google)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        self.publish(archive())
        Google.asked, Google.breaks = [], 0
        for name, value in (("RELEASES", "http://releases.test/"), ("PROXY", f"http://127.0.0.1:{self.server.server_port}"), ("say", lambda _: None)):
            mocked = mock.patch.object(flutter, name, value)
            mocked.start()
            self.addCleanup(mocked.stop)

    def publish(self, body, checksum=None):
        listed = {"releases": [
            {"version": "3.41.2", "dart_sdk_arch": "arm64", "archive": "stable/arm.tar.xz", "sha256": "0"},
            {"version": "3.41.2", "dart_sdk_arch": "x64", "archive": "stable/x64.tar.xz", "sha256": checksum or hashlib.sha256(body).hexdigest()},
        ]}
        Google.files = {"/releases_linux.json": json.dumps(listed).encode(), "/stable/x64.tar.xz": body}

    def left(self):
        return sorted(name for name in os.listdir(self.home) if name != ".room-lock")

    def test_all_of_it_once(self):
        inside = flutter.sdk("3.41.2")
        self.assertEqual(inside, os.path.join(self.home, "3.41.2"))
        self.assertTrue(os.access(os.path.join(inside, "bin", "flutter"), os.X_OK))
        self.assertEqual(os.path.getsize(os.path.join(inside, "large")), 3 << 19)
        asked = len(Google.asked)
        self.assertEqual(flutter.sdk("3.41.2"), inside)
        self.assertEqual(len(Google.asked), asked)
        self.assertEqual(self.left(), ["3.41.2", "3.41.2.ok"])

    def test_a_download_that_breaks_off_carries_on(self):
        Google.breaks = 2
        with mock.patch.object(flutter.time, "sleep"):
            flutter.sdk("3.41.2")
        since = [at for path, at in Google.asked if path.endswith("x64.tar.xz")]
        self.assertEqual(since[0], 0)
        self.assertGreater(since[-1], 1 << 20)

    def test_not_when_it_isnt_what_was_published(self):
        self.publish(archive(), checksum="ab" * 32)
        with self.assertRaisesRegex(flutter.Trouble, "isn't the Flutter 3.41.2 that Google published"):
            flutter.sdk("3.41.2")
        self.assertEqual(self.left(), [])

    def test_nothing_is_written_outside_its_folder(self):
        self.publish(archive(outside=True))
        with self.assertRaisesRegex(flutter.Trouble, "couldn't be unpacked"):
            flutter.sdk("3.41.2")
        self.assertEqual(self.left(), [])
        self.assertFalse(os.path.exists(os.path.join(self.home, "out")))

    def test_a_version_there_never_was(self):
        with self.assertRaisesRegex(flutter.Trouble, "no Flutter 3.0.99 for Linux"):
            flutter.sdk("3.0.99")

    def test_what_the_proxy_says_is_what_people_see(self):
        refused = OSError("Tunnel connection failed: 403 Package installs are off in this room")
        with mock.patch.object(flutter.Download, "connect", side_effect=refused), self.assertRaisesRegex(flutter.Trouble, "^Package installs are off in this room$"):
            flutter.sdk("3.41.2")

    def test_copied_when_the_server_keeps_it_ready(self):
        kept = os.path.join(self.home, "..", "kept")
        os.makedirs(os.path.join(kept, "3.41.2", "bin"))
        with open(os.path.join(kept, "3.41.2", "bin", "flutter"), "w", encoding="utf-8") as opened:
            opened.write("kept")
        with mock.patch.object(flutter, "KEPT", kept):
            # Half put there, until the server says it's all there.
            self.assertFalse(flutter.kept_ready("3.41.2", os.path.join(self.home, "x")))
            open(os.path.join(kept, "3.41.2.ok"), "w").close()
            inside = flutter.sdk("3.41.2")
        with open(os.path.join(inside, "bin", "flutter"), encoding="utf-8") as opened:
            self.assertEqual(opened.read(), "kept")
        self.assertEqual(Google.asked, [])
        self.assertEqual(self.left(), ["3.41.2", "3.41.2.ok"])

    def test_fetched_when_what_the_server_kept_goes_away(self):
        kept = os.path.join(self.home, "..", "kept")
        os.makedirs(kept)
        open(os.path.join(kept, "3.41.2.ok"), "w").close()
        with mock.patch.object(flutter, "KEPT", kept):
            inside = flutter.sdk("3.41.2")
        self.assertTrue(os.path.exists(os.path.join(inside, "large")))

    def test_what_was_left_by_a_stop_is_cleared(self):
        os.makedirs(os.path.join(self.home, "getting-old", "flutter"))
        os.makedirs(os.path.join(self.home, "3.41.2", "bin"))
        flutter.sdk("3.41.2")
        self.assertEqual(self.left(), ["3.41.2", "3.41.2.ok"])


class Commands(Room):
    def test_a_room_too_small_says_so_before_anything_is_downloaded(self):
        with mock.patch.object(flutter.room, "room_size", lambda: (768, 1)), mock.patch.object(flutter, "sdk", side_effect=flutter.Trouble("got it")):
            for words in (["run", "-d", "web-server"], ["build", "apk"], ["build", "web"], ["test"], ["analyze"]):
                with self.subTest(words), self.assertRaisesRegex(flutter.Trouble, "768 MB of memory, and running, testing or building a Flutter app takes at least 1.5 GB"):
                    flutter.main(words)
            for words in (["create", "."], ["pub", "get"], ["build", "apk", "--help"], []):
                with self.subTest(words), self.assertRaisesRegex(flutter.Trouble, "got it"):
                    flutter.main(words)
        with mock.patch.object(flutter.room, "room_size", lambda: (1536, 1)), mock.patch.object(flutter, "sdk", side_effect=flutter.Trouble("got it")), self.assertRaisesRegex(flutter.Trouble, "got it"):
            flutter.main(["run"])

    def test_the_project_picks_the_version_not_flutters_own_upgrade(self):
        for word in ("upgrade", "downgrade", "channel"):
            with self.subTest(word), self.assertRaisesRegex(flutter.Trouble, r"\.fvmrc"):
                flutter.main([word])

    def test_what_builds_for_android(self):
        for words, needed in ((["build", "apk"], True), (["build", "--release", "appbundle"], True), (["build", "web"], False), (["build", "apk", "--help"], False), (["run", "apk"], False), (["build"], False), ([], False)):
            with self.subTest(words):
                self.assertEqual(bool(flutter.for_android(words)), needed)

    def test_an_app_with_no_android_folder(self):
        with self.assertRaisesRegex(flutter.Trouble, "flutter create --platforms android"):
            flutter.prepare_android(self.project, "/sdk/flutter", ["build", "apk"], {})

    def test_gradle_says_what_is_missing(self):
        self.write("android/settings.gradle.kts")
        with mock.patch.object(flutter.subprocess, "run", return_value=mock.Mock(returncode=1)) as ran, self.assertRaises(SystemExit):
            flutter.prepare_android(self.project, "/sdk/flutter", ["build", "apk"], {})
        self.assertEqual(ran.call_args.kwargs["cwd"], os.path.join(self.project, "android"))

    def prepare(self, *words, memory=2048, fails=None):
        """Which programs a build for phones starts before Flutter's own, and what it's given."""
        ran = []

        def run(command, **options):
            ran.append((os.path.basename(command[0]), *command[1:]))
            if "--dry-run" in command:
                os.makedirs(os.path.join(self.home, "android", "ndk"), exist_ok=True)
            return mock.Mock(returncode=1 if fails and fails in command else 0)

        with (
            mock.patch.object(flutter.subprocess, "run", run),
            mock.patch.object(flutter.room, "USER_HOME", os.path.join(self.home, "gradle")),
            mock.patch.object(flutter.room, "room_size", lambda: (memory, 1)),
            mock.patch.dict(os.environ, {"ANDROID_HOME": os.path.join(self.home, "android")}),
        ):
            given = flutter.prepare_android(self.project, "/sdk/flutter", ["build", *words], {"KEPT": "1"})
        self.assertEqual(given, {"KEPT": "1", "ANDROID_HOME": os.path.join(self.home, "android")})
        return [command for command in ran if command != ("gradle", "--version")]

    def test_what_a_first_build_downloads_comes_in_a_gradle_of_its_own(self):
        self.write("pubspec.lock", "one")
        self.write("android/app/build.gradle.kts", "one")
        self.write("android/app/src/main/x.properties", "one")
        first = [("flutter", "--no-version-check", "build", "apk", "--config-only"), ("gradle", "--quiet", "--dry-run", "assembleRelease")]
        self.assertEqual(self.prepare("apk"), first)
        # Once: also after the app's own code changed, or where Flutter is was written again.
        self.write("android/local.properties", "two")
        self.write("android/app/src/main/x.properties", "two")
        self.assertEqual(self.prepare("appbundle"), [])
        # Again when something else is built with: other build files, another package, or tools somebody removed.
        for name in ("android/app/build.gradle.kts", "pubspec.lock"):
            self.write(name, "two")
            self.assertEqual(self.prepare("apk"), first)
            self.assertEqual(self.prepare("apk"), [])
        os.rmdir(os.path.join(self.home, "android", "ndk"))
        self.assertEqual(self.prepare("apk", "--debug")[1], ("gradle", "--quiet", "--dry-run", "assembleDebug"))

    def test_the_libraries_the_server_keeps_ready_are_used(self):
        self.write("android/gradle/wrapper/gradle-wrapper.properties", "distributionUrl=https\\://services.gradle.org/distributions/gradle-9.5.0-all.zip")
        warm = os.path.join(self.home, "warm")
        with mock.patch.object(flutter.room, "WARM", warm), mock.patch.object(flutter.subprocess, "run", return_value=mock.Mock(returncode=0)):
            without = flutter.prepare_android(self.project, "/sdk/flutter", ["build", "aar"], {})
            os.makedirs(os.path.join(warm, "modules", "modules-2"))
            given = flutter.prepare_android(self.project, "/sdk/flutter", ["build", "aar"], {})
        self.assertNotIn("GRADLE_RO_DEP_CACHE", without)
        self.assertEqual(given["GRADLE_RO_DEP_CACHE"], os.path.join(warm, "modules"))

    def test_not_where_there_is_memory_for_both_or_nothing_is_built(self):
        self.write("android/settings.gradle.kts")
        self.assertEqual(self.prepare("apk", memory=3072), [])
        self.assertEqual(self.prepare("apk", "--config-only"), [])
        self.assertEqual(self.prepare("aar"), [])

    def test_a_first_build_that_cant_get_everything_tries_again(self):
        self.write("android/settings.gradle.kts")
        with self.assertRaises(SystemExit):
            self.prepare("apk", fails="--dry-run")
        self.assertEqual(len(self.prepare("apk")), 2)

    def test_options_however_they_are_written(self):
        for words in (["-d", "web-server"], ["--device-id", "web-server"], ["--device-id=web-server"]):
            with self.subTest(words):
                self.assertEqual(flutter.option(["run", *words], "-d", "--device-id"), "web-server")
        self.assertIsNone(flutter.option(["run"], "-d", "--device-id"))


class Reloading(Room):
    """The helper beside `flutter run`, that tells it when to reload."""

    def setUp(self):
        super().setUp()
        self.main = self.write("lib/main.dart", "void main() {}\n")
        self.pid = self.write("pid", "4321")
        self.told, self.going = [], True

    def reloading(self):
        mocked = mock.patch.object(flutter.os, "kill", lambda pid, which: self.told.append((pid, which)))
        mocked.start()
        self.addCleanup(mocked.stop)
        helper = threading.Thread(target=flutter.reload_on_changes, args=(self.project, self.pid, lambda: self.going, 0.03), daemon=True)
        helper.start()
        self.addCleanup(helper.join, 5)
        self.addCleanup(setattr, self, "going", False)
        time.sleep(0.15)

    def test_once_the_typing_pauses(self):
        self.reloading()
        for at in range(6):
            self.write("lib/main.dart", f"void main() {{ print({'1' * (at + 1)}); }}\n")
            time.sleep(0.02)
        time.sleep(0.4)
        self.assertEqual(self.told[-1], (4321, signal.SIGUSR1))
        self.assertLessEqual(len(self.told), 3)
        told = len(self.told)
        time.sleep(0.2)
        self.assertEqual(len(self.told), told)

    def test_not_for_what_isnt_part_of_the_app(self):
        for name in ("build/web/main.dart", "test/main_test.dart", "android/app/x.json", "README.md", ".dart_tool/package_config.json"):
            self.write(name, "1")
        self.reloading()
        for name in ("build/web/main.dart", "test/main_test.dart", "android/app/x.json", "README.md", ".dart_tool/package_config.json"):
            self.write(name, "22")
        time.sleep(0.3)
        self.assertEqual(self.told, [])

    def test_files_that_come_and_go(self):
        self.reloading()
        added = self.write("assets/cup.png", "x")
        time.sleep(0.3)
        os.unlink(added)
        time.sleep(0.3)
        self.assertEqual(len(self.told), 2)

    def test_only_for_the_web_version_while_its_worked_on(self):
        with mock.patch.object(flutter.os, "fork", side_effect=AssertionError("started")):
            for words in (["run"], ["run", "-d", "linux"], ["test", "-d", "web-server"], ["run", "-d", "web-server", "--release"], ["run", "-d", "web-server", "--no-hot"]):
                with self.subTest(words):
                    self.assertEqual(flutter.watch(self.project, words), [])
        with mock.patch.object(flutter.os, "fork", return_value=77):
            self.assertEqual(flutter.watch(self.project, ["run", "-d", "web-server", "--pid-file", "/tmp/p"]), [])
            added = flutter.watch(self.project, ["run", "--device-id=web-server"])
        self.assertEqual(added[0], "--pid-file")
        os.rmdir(os.path.dirname(added[1]))


if __name__ == "__main__":
    unittest.main()
