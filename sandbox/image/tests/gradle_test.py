"""The room's gradle command (sandbox/image/gradle): which release it runs, that it's the one Gradle published, and what it sets for the room."""
import functools
import hashlib
import importlib.machinery
import importlib.util
import io
import os
import shutil
import tempfile
import threading
import unittest
import zipfile
from http.server import BaseHTTPRequestHandler, HTTPServer
from unittest import mock

PLACE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "gradle")
loader = importlib.machinery.SourceFileLoader("room_gradle", PLACE)
gradle = importlib.util.module_from_spec(importlib.util.spec_from_loader("room_gradle", loader))
loader.exec_module(gradle)

LINK = "https://services.gradle.org/distributions/gradle-9.6.0-bin.zip"


@functools.cache
def release(version="9.6.0"):
    """A made-up release, laid out as Gradle's are. Made once: a zip holds the time, so another would have another hash."""
    made = io.BytesIO()
    with zipfile.ZipFile(made, "w") as archive:
        archive.writestr(f"gradle-{version}/bin/gradle", "#!/bin/sh\necho gradle\n")
        archive.writestr(f"gradle-{version}/lib/a.jar", "jar")
    return made.getvalue()


class Door(BaseHTTPRequestHandler):
    """The proxy's door, with what each file holds."""

    files = {}
    asked = []

    def do_GET(self):
        self.asked.append(self.path)
        body = self.files.get(self.path)
        self.send_response(200 if body is not None else 404)
        self.end_headers()
        self.wfile.write(body if body is not None else b"Gradle has no release called that\n")

    def log_message(self, *_):
        pass


class WhichRelease(unittest.TestCase):
    def test_the_one_the_project_names(self):
        wrapper = gradle.properties(f"#comment\ndistributionBase=GRADLE_USER_HOME\ndistributionUrl={LINK.replace(':', chr(92) + ':', 1)}\ndistributionSha256Sum=abc\n")
        self.assertEqual(gradle.wanted(wrapper), (LINK, "gradle-9.6.0-bin.zip", "9.6.0", "abc"))
        self.assertEqual(gradle.wanted({"distributionUrl": LINK.replace("9.6.0-bin", "9.0.0-rc-1-all")})[2], "9.0.0-rc-1")

    def test_a_recent_one_without_a_wrapper(self):
        self.assertEqual(gradle.wanted(None)[2], gradle.RECENT)

    def test_nothing_but_gradles_own(self):
        for link in ("https://mirror.example/gradle-9.6.0-bin.zip", LINK + "?x=1", LINK.replace("https", "http"), LINK.replace("gradle-9.6.0", "../gradle-9.6.0"), "file:///tmp/gradle-9.6.0-bin.zip"):
            with self.assertRaises(gradle.Trouble, msg=link):
                gradle.wanted({"distributionUrl": link})

    def test_the_wrapper_is_looked_for_from_the_project_up(self):
        with tempfile.TemporaryDirectory() as folder:
            os.makedirs(os.path.join(folder, "gradle", "wrapper"))
            os.makedirs(os.path.join(folder, "app", "src"))
            with open(os.path.join(folder, "gradle", "wrapper", "gradle-wrapper.properties"), "w") as file:
                file.write(f"distributionUrl={LINK}\n")
            self.assertEqual(gradle.wrapper_of(os.path.join(folder, "app", "src")), {"distributionUrl": LINK})
            for arguments in (["-p", "app", "build"], ["--project-dir=app"], ["build", "--project-dir", "app"]):
                self.assertEqual(gradle.project_folder(arguments, folder), os.path.join(folder, "app"))
            self.assertEqual(gradle.project_folder(["build", "-p"], folder), folder)

    def test_its_folder_is_the_one_gradlew_looks_in(self):
        # The folder gradlew itself makes for this address.
        self.assertTrue(gradle.place_of("https://services.gradle.org/distributions/gradle-8.14-bin.zip", "gradle-8.14-bin.zip").endswith(os.path.join("wrapper", "dists", "gradle-8.14-bin", "38aieal9i53h9rfe7vjup95b9")))


class Fetching(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        server = HTTPServer(("127.0.0.1", 0), Door)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        for patch in (mock.patch.object(gradle, "USER_HOME", folder.name), mock.patch.object(gradle, "DOOR", f"http://127.0.0.1:{server.server_port}/"), mock.patch.object(gradle, "say")):
            patch.start()
            self.addCleanup(patch.stop)
        self.sum = hashlib.sha256(release()).hexdigest()
        Door.asked = []
        Door.files = {"/gradle-9.6.0-bin.zip": release(), "/gradle-9.6.0-bin.zip.sha256": self.sum.encode()}

    def get(self, checksum=None):
        return gradle.get(LINK, "gradle-9.6.0-bin.zip", checksum)

    def test_once_and_ready_to_run(self):
        inside = self.get(self.sum.upper())
        self.assertTrue(os.access(os.path.join(inside, "bin", "gradle"), os.X_OK))
        self.assertTrue(os.path.exists(os.path.join(os.path.dirname(inside), "gradle-9.6.0-bin.zip.ok")), "gradlew looks for this")
        self.assertEqual(self.get(), inside)
        self.assertEqual(len(Door.asked), 2)

    def test_not_when_it_isnt_what_was_published(self):
        Door.files["/gradle-9.6.0-bin.zip"] = release() + b"!"
        with self.assertRaisesRegex(gradle.Trouble, "isn't what Gradle published"):
            self.get()
        Door.files["/gradle-9.6.0-bin.zip"] = release()
        with self.assertRaisesRegex(gradle.Trouble, "gradle-wrapper.properties says"):
            self.get("0" * 64)
        self.assertTrue(self.get())

    def test_what_the_proxy_says_is_what_people_see(self):
        Door.files = {}
        with self.assertRaisesRegex(gradle.Trouble, "Gradle has no release called that"):
            self.get()
        with mock.patch.object(gradle, "DOOR", "http://127.0.0.1:9/"), self.assertRaisesRegex(gradle.Trouble, "broke off"):
            self.get()


class ForTheRoom(unittest.TestCase):
    def test_sized_to_it(self):
        small, big = gradle.settings(768, 1, []), gradle.settings(8192, 4, ["/a", "/b"])
        self.assertIn("-Xmx307m", small)
        self.assertIn("TieredStopAtLevel=1", small)
        self.assertNotIn("TieredStopAtLevel", gradle.settings(2048, 1, []))
        self.assertIn("org.gradle.workers.max=1\n", small)
        self.assertIn("UseSerialGC", small)
        self.assertIn("-Xmx4096m", big)
        self.assertIn("org.gradle.workers.max=4\n", big)
        self.assertNotIn("UseSerialGC", big)
        self.assertIn("installations.paths=/a,/b\n", big)

    def test_the_first_java_and_the_builds_get_the_same_options(self):
        """Or Gradle starts a second one. They let the configuration cache look inside Java, which Java 8 doesn't know how to."""
        asked = {}
        with mock.patch.object(gradle, "get", lambda *_: "/release"), mock.patch.object(gradle, "write_settings", lambda text: asked.update(file=text)), mock.patch.object(gradle, "room_size", lambda: (768, 1)):
            for java, opened in ((21, True), (8, False)):
                with self.subTest(java), mock.patch.object(gradle, "javas", lambda: ["/java"]), mock.patch.object(gradle, "java_version", lambda _: java), mock.patch.object(gradle, "java_for", lambda *_: "/java"):
                    with mock.patch.object(gradle.os, "execve", lambda _path, _arguments, environment: asked.update(environment)), mock.patch.dict(os.environ, {"GRADLE_OPTS": ""}):
                        gradle.main(["-p", tempfile.gettempdir(), "build"])
                    line = next(line for line in asked["file"].splitlines() if line.startswith("org.gradle.jvmargs="))
                    self.assertTrue(asked["GRADLE_OPTS"].endswith(line.split("=", 1)[1]))
                    self.assertEqual("--add-opens=java.base/java.util=ALL-UNNAMED" in line, opened)

    def test_a_persons_own_settings_are_left_alone(self):
        with tempfile.TemporaryDirectory() as folder, mock.patch.object(gradle, "USER_HOME", os.path.join(folder, "home")):
            file = os.path.join(folder, "home", "gradle.properties")
            text = gradle.settings(768, 1, [])
            gradle.write_settings(text)
            with open(file) as opened:
                self.assertEqual(opened.read(), text)
            gradle.write_settings(gradle.settings(4096, 2, []))
            with open(file) as opened:
                self.assertIn("4096 MB and 2 processors", opened.read())
            with open(file, "w") as opened:
                opened.write("org.gradle.daemon=true\n")
            gradle.write_settings(text)
            with open(file) as opened:
                self.assertEqual(opened.read(), "org.gradle.daemon=true\n")

    def test_a_java_it_runs_on(self):
        with mock.patch.object(gradle, "java_version", {"new": 21, "old": 17, "newest": 27}.get):
            self.assertEqual(gradle.java_for("9.6.0", ["new", "old"]), "new")
            self.assertEqual(gradle.java_for("8.4", ["new", "old"]), "old")
            self.assertEqual(gradle.java_for("8.5", ["new", "old"]), "new")
            with self.assertRaisesRegex(gradle.Trouble, r"Gradle 7.6.4 doesn't run on Java 21.*8\.5 or later.*openjdk=17"):
                gradle.java_for("7.6.4", ["new"])
            with self.assertRaisesRegex(gradle.Trouble, "no Java"):
                gradle.java_for("9.6.0", [])


class Android(unittest.TestCase):
    def setUp(self):
        self.place = tempfile.TemporaryDirectory()
        self.addCleanup(self.place.cleanup)
        self.top = os.path.join(self.place.name, "project")
        self.sdk = os.path.join(self.place.name, "sdk")

    def write(self, name, text):
        file = os.path.join(self.top, name)
        os.makedirs(os.path.dirname(file), exist_ok=True)
        with open(file, "w") as opened:
            opened.write(text)

    def test_known_by_its_plugin_wherever_it_is_named(self):
        for name, text in {
            "app/build.gradle.kts": 'plugins { id("com.android.application") }',
            "build.gradle": "buildscript { dependencies { classpath 'com.android.tools.build:gradle:9.5.3' } }",
            "gradle/libs.versions.toml": 'android-library = { id = "com.android.library", version.ref = "agp" }',
        }.items():
            with self.subTest(name):
                self.top = tempfile.mkdtemp(dir=self.place.name)
                self.write("settings.gradle.kts", 'include(":app")')
                self.assertFalse(gradle.is_android(self.top))
                self.write(name, text)
                self.assertTrue(gradle.is_android(self.top))

    def test_a_phone_app_beside_a_server_is_another_project(self):
        self.write("settings.gradle.kts", "")
        self.write("build.gradle.kts", 'plugins { id("org.springframework.boot") }')
        self.write("phone/settings.gradle.kts", "")
        self.write("phone/build.gradle.kts", 'plugins { id("com.android.application") }')
        self.assertFalse(gradle.is_android(self.top))
        self.assertTrue(gradle.is_android(os.path.join(self.top, "phone")))

    def test_the_whole_project_is_looked_at_from_a_folder_inside(self):
        self.write("settings.gradle.kts", 'include(":app")')
        self.write("app/build.gradle.kts", "")
        self.assertEqual(gradle.top_of(os.path.join(self.top, "app")), self.top)
        self.assertEqual(gradle.top_of(self.place.name), self.place.name)

    def test_nothing_until_somebody_accepted_the_licence(self):
        self.write("settings.gradle.kts", "")
        with mock.patch.dict(os.environ, ANDROID_HOME=self.sdk):
            with self.assertRaisesRegex(gradle.Trouble, "owner can read and accept it"):
                gradle.android_sdk(self.top)
            os.makedirs(os.path.join(self.sdk, "licenses"))
            with self.assertRaisesRegex(gradle.Trouble, "licence"):
                gradle.android_sdk(self.top)
            open(os.path.join(self.sdk, "licenses", "android-sdk-license"), "w").close()
            self.assertEqual(gradle.android_sdk(self.top), self.sdk)

    def test_a_room_too_small_says_so_before_anything_is_downloaded(self):
        self.write("settings.gradle.kts", "")
        self.write("build.gradle.kts", 'plugins { id("com.android.application") }')
        with mock.patch.object(gradle, "room_size", lambda: (768, 1)), mock.patch.object(gradle, "get", self.fail):
            with self.assertRaisesRegex(gradle.Trouble, "768 MB of memory, and building an Android app takes at least 1.5 GB"):
                gradle.main(["-p", self.top, "assembleDebug"])
        with mock.patch.object(gradle, "room_size", lambda: (1536, 1)), mock.patch.dict(os.environ, ANDROID_HOME=self.sdk), mock.patch.object(gradle, "get", self.fail):
            with self.assertRaisesRegex(gradle.Trouble, "licence"):
                gradle.main(["-p", self.top, "assembleDebug"])

    def test_an_sdk_on_somebodys_own_computer(self):
        self.write("local.properties", "sdk.dir=C\\:\\\\Users\\\\me\\\\Android\\\\Sdk\n")
        with self.assertRaisesRegex(gradle.Trouble, r"C:\\Users\\me\\Android\\Sdk.*own computer"):
            gradle.android_sdk(self.top)
        self.write("local.properties", f"sdk.dir={self.place.name}\n")
        self.assertEqual(gradle.android_sdk(self.top), self.place.name)

    def test_react_native_says_which_java_it_builds_with(self):
        self.write("android/settings.gradle", "")
        android = os.path.join(self.top, "android")
        self.assertIsNone(gradle.react_native_java(android))
        self.write("node_modules/@react-native/gradle-plugin/settings-plugin/build.gradle.kts", "group = 1\nkotlin { jvmToolchain(17) }\n")
        self.assertEqual(gradle.react_native_java(android), 17)
        # In a repository of several apps, node_modules is further up.
        self.assertEqual(gradle.react_native_java(os.path.join(self.top, "apps", "phone", "android")), 17)

    def test_react_native_takes_a_larger_room_and_leaves_more_of_it(self):
        self.write("settings.gradle", "")
        self.write("build.gradle", "classpath('com.android.tools.build:gradle')")
        self.write("node_modules/@react-native/gradle-plugin/settings-plugin/build.gradle.kts", "kotlin { jvmToolchain(17) }")
        with mock.patch.object(gradle, "room_size", lambda: (1536, 1)), self.assertRaisesRegex(gradle.Trouble, "building a React Native app takes at least 2 GB"):
            gradle.main(["-p", self.top, "assembleRelease"])
        alone, beside = gradle.java_options(2048), gradle.java_options(2048, company=True)
        self.assertIn("-Xmx1024m", alone)
        self.assertNotIn("-XX:+UseSerialGC", alone)
        self.assertIn("-Xmx768m", beside)
        self.assertIn("-XX:+UseSerialGC", beside)
        self.assertNotIn("-XX:TieredStopAtLevel=1", beside)

    def test_that_java_is_added_once(self):
        had = {"room": 21}
        def add(command, **_):
            had["added"] = int(command[2].removeprefix("openjdk="))
            return mock.Mock(returncode=0)
        with mock.patch.object(gradle, "java_version", had.get), mock.patch.object(gradle, "javas", lambda: list(had)), mock.patch.object(gradle.subprocess, "run", side_effect=add) as ran:
            self.assertEqual(gradle.with_java(17, ["room"]), ["room", "added"])
            # Once it's there it's the first one on the PATH, and Gradle still runs in the room's.
            self.assertEqual(gradle.with_java(17, ["added", "room"]), ["room", "added"])
            self.assertEqual(ran.call_count, 1)
        with mock.patch.object(gradle.subprocess, "run", return_value=mock.Mock(returncode=1)), self.assertRaisesRegex(gradle.Trouble, "needs Java 17"):
            gradle.with_java(17, [])

    def test_c_plus_plus_is_known_by_what_builds_it(self):
        self.write("settings.gradle.kts", "")
        self.write("app/build.gradle.kts", 'plugins { id("com.android.application") }')
        self.assertFalse(gradle.names(self.top, gradle.NATIVE))
        self.write("app/build.gradle.kts", 'plugins { id("com.android.application") }\nandroid { externalNativeBuild { cmake { path = file("CMakeLists.txt") } } }')
        self.assertTrue(gradle.names(self.top, gradle.NATIVE))

    def test_flutters_compiler_runs_beside_gradle_too(self):
        self.write("app/build.gradle.kts", 'plugins { id("com.android.application") }')
        self.write("settings.gradle.kts", 'plugins { id("dev.flutter.flutter-plugin-loader") version "1.0.0" }')
        self.assertTrue(gradle.names(self.top, gradle.FLUTTER))
        # Its first build ran out of memory in 1.5 GB. The rest of Flutter runs there.
        with mock.patch.object(gradle, "room_size", lambda: (1536, 1)), self.assertRaisesRegex(gradle.Trouble, "building a Flutter app for phones takes at least 2 GB"):
            gradle.main(["-p", self.top, "--version"])

    def test_flutters_part_goes_first_and_only_there(self):
        """The order is a Gradle script of our own. What it does to a real build is in apps/runner/test/flutter.e2e.mjs."""
        home, asked = os.path.join(self.place.name, "home"), {}
        script = os.path.join(home, "init.d", "codechatter.gradle")
        self.write("app/build.gradle.kts", 'plugins { id("com.android.application") }')
        for name, value in (("USER_HOME", home), ("room_size", lambda: (2048, 1)), ("javas", lambda: ["/java"]), ("java_version", lambda _: 21), ("get", lambda *_: "/release"), ("android_sdk", lambda _: self.sdk), ("builds_kept_ready", lambda: None), ("keep_to", lambda _: None)):
            patched = mock.patch.object(gradle, name, value)
            patched.start()
            self.addCleanup(patched.stop)
        with mock.patch.object(gradle.os, "execve", lambda _path, _arguments, environment: asked.update(environment)):
            for flutter in (True, True, False, False):
                with self.subTest(flutter):
                    self.write("settings.gradle.kts", 'plugins { id("dev.flutter.flutter-plugin-loader") version "1.0.0" }' if flutter else "")
                    gradle.main(["-p", self.top, "assembleRelease"])
                    self.assertEqual(os.path.exists(script), flutter)
                    self.assertIn("-Xmx768m" if flutter else "-Xmx1024m", asked["GRADLE_OPTS"])
                    if flutter:
                        with open(script) as opened:
                            self.assertIn("shouldRunAfter", opened.read())

    def test_no_more_compilers_than_the_room_has_processors(self):
        kept = []
        with mock.patch.object(gradle.os, "sched_getaffinity", lambda _: set(range(22)), create=True), mock.patch.object(gradle.os, "sched_setaffinity", lambda _, to: kept.append(to), create=True):
            gradle.keep_to(2)
            gradle.keep_to(22)
            self.assertEqual([len(set(to)) for to in kept], [2])
            self.assertTrue(set(kept[0]) <= set(range(22)))
        with mock.patch.object(gradle.os, "sched_getaffinity", side_effect=OSError, create=True):
            gradle.keep_to(2)


class KeptReady(unittest.TestCase):
    """What the server keeps ready for every room (pnpm sandbox:warm)."""

    def setUp(self):
        place = tempfile.TemporaryDirectory()
        self.addCleanup(place.cleanup)
        self.warm, self.home, self.top = (os.path.join(place.name, name) for name in ("warm", "home", "project"))
        os.makedirs(self.top)
        for name, value in (("WARM", self.warm), ("USER_HOME", self.home)):
            changed = mock.patch.object(gradle, name, value)
            changed.start()
            self.addCleanup(changed.stop)

    def write(self, *names, text=""):
        file = os.path.join(*names)
        os.makedirs(os.path.dirname(file), exist_ok=True)
        with open(file, "w") as opened:
            opened.write(text)

    def keep_a_release(self):
        self.write(self.warm, "dists", "gradle-9.6.0-bin", "sha256", text="abc123\n")
        self.write(self.warm, "dists", "gradle-9.6.0-bin", "gradle-9.6.0", "bin", "gradle")

    def test_gradle_itself_is_used_from_there_and_gradlew_finds_it(self):
        self.keep_a_release()
        with mock.patch.object(gradle, "fetch", self.fail):
            inside = gradle.get(LINK, "gradle-9.6.0-bin.zip", "ABC123")
            self.assertEqual(gradle.get(LINK, "gradle-9.6.0-bin.zip", None), inside)
        self.assertEqual(os.path.dirname(inside), gradle.place_of(LINK, "gradle-9.6.0-bin.zip"))
        self.assertEqual(os.path.realpath(inside), os.path.realpath(os.path.join(self.warm, "dists", "gradle-9.6.0-bin", "gradle-9.6.0")))
        self.assertTrue(os.path.isfile(os.path.join(os.path.dirname(inside), "gradle-9.6.0-bin.zip.ok")))

    def test_not_when_the_project_asks_for_another_checksum(self):
        self.keep_a_release()
        self.assertIsNone(gradle.kept_ready("gradle-9.6.0-bin.zip", "def456"))
        self.assertIsNone(gradle.kept_ready("gradle-9.6.1-bin.zip", None))

    def test_fetched_when_the_server_stops_keeping_it(self):
        self.keep_a_release()
        inside = gradle.get(LINK, "gradle-9.6.0-bin.zip", None)
        shutil.rmtree(self.warm)
        body = release()

        def fetch(file, to=None):
            if to is None:
                return hashlib.sha256(body).hexdigest()
            to.write(body)
            return hashlib.sha256(body).hexdigest()

        with mock.patch.object(gradle, "fetch", fetch):
            self.assertEqual(gradle.get(LINK, "gradle-9.6.0-bin.zip", None), inside)
        self.assertFalse(os.path.islink(inside))
        with open(os.path.join(os.path.dirname(inside), "gradle-9.6.0-bin.zip.ok")) as opened:
            self.assertEqual(opened.read(), hashlib.sha256(body).hexdigest())

    def test_builds_go_into_the_rooms_own_cache_beside_its_own(self):
        self.write(self.warm, "builds", "flutter", "aa", text="kept")
        self.write(self.warm, "builds", "flutter", "bb", text="kept")
        self.write(self.warm, "builds", "android", "cc", text="another kind's")
        self.write(self.home, "caches", "build-cache-1", "bb", text="the room's")
        gradle.builds_kept_ready("flutter")
        cache = os.path.join(self.home, "caches", "build-cache-1")
        self.assertEqual({name: open(os.path.join(cache, name)).read() for name in os.listdir(cache)}, {"aa": "kept", "bb": "the room's"})
        self.assertEqual(os.listdir(self.home), ["caches"])

    def test_nothing_kept_is_no_trouble(self):
        gradle.builds_kept_ready("android")
        self.assertFalse(os.path.exists(self.home))

    def ran(self, version="9.6.0", android=True, own=None):
        """What gradle would be started with."""
        self.write(self.top, "settings.gradle.kts")
        self.write(self.top, "build.gradle.kts", text='plugins { id("com.android.application") }' if android else "")
        self.write(self.top, "gradle", "wrapper", "gradle-wrapper.properties", text=f"distributionUrl={LINK.replace('9.6.0', version)}")
        if own is not None:
            self.write(self.top, "gradle.properties", text=own)
        self.write(self.warm, "builds", "android", "aa")
        os.makedirs(os.path.join(self.warm, "modules", "modules-2"), exist_ok=True)
        with (
            mock.patch.object(gradle, "room_size", lambda: (1536, 1)),
            mock.patch.object(gradle, "android_sdk", lambda top: "/sdk"),
            mock.patch.object(gradle, "get", lambda *_: "/release"),
            mock.patch.object(gradle, "java_for", lambda *_: "/java"),
            mock.patch.object(gradle, "java_version", lambda *_: 21),
            mock.patch.object(os, "execve") as execve,
        ):
            gradle.main(["-p", self.top, "assembleDebug"])
        with open(os.path.join(self.home, "gradle.properties")) as opened:
            return execve.call_args.args[2], opened.read(), os.path.exists(os.path.join(self.home, "caches", "build-cache-1", "aa"))

    def test_an_app_starts_from_all_of_it(self):
        environment, settings, builds = self.ran()
        self.assertEqual(environment["GRADLE_RO_DEP_CACHE"], os.path.join(self.warm, "modules"))
        self.assertIn("org.gradle.caching=true\n", settings)
        self.assertTrue(builds)

    def test_another_project_gets_the_libraries_alone(self):
        environment, settings, builds = self.ran(android=False)
        self.assertIn("GRADLE_RO_DEP_CACHE", environment)
        self.assertNotIn("org.gradle.caching", settings)
        self.assertFalse(builds)

    def test_a_project_that_says_for_itself_if_builds_are_cached(self):
        _, settings, builds = self.ran(own="org.gradle.caching = false\n")
        self.assertNotIn("org.gradle.caching", settings)
        self.assertFalse(builds)

    def test_an_old_gradle_gets_none_of_it(self):
        environment, _, builds = self.ran(version="6.9.4")
        self.assertNotIn("GRADLE_RO_DEP_CACHE", environment)
        self.assertFalse(builds)


if __name__ == "__main__":
    unittest.main()
