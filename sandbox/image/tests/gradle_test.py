"""The room's gradle command (sandbox/image/gradle): which release it runs, that it's the one Gradle published, and what it sets for the room."""
import hashlib
import importlib.machinery
import importlib.util
import io
import os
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


def release(version="9.6.0"):
    """A made-up release, laid out as Gradle's are."""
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


if __name__ == "__main__":
    unittest.main()
