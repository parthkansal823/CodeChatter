"""What's kept of a template's Gradle build for every room (apps/runner/scripts/warm-gradle.py): whole files, nothing taken from rooms, and none of Google's SDK."""
import importlib.util
import io
import os
import stat
import tarfile
import tempfile
import unittest

PLACE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "..", "apps", "runner", "scripts", "warm-gradle.py")
spec = importlib.util.spec_from_file_location("warm_gradle", PLACE)
warm = importlib.util.module_from_spec(spec)
spec.loader.exec_module(warm)

SHA = "ab" * 32
JARS = {"android.jar", "core-for-system-modules.jar"}


class Keeping(unittest.TestCase):
    def setUp(self):
        place = tempfile.TemporaryDirectory()
        self.addCleanup(place.cleanup)
        self.home, self.sdk, self.to = (os.path.join(place.name, name) for name in ("home", "sdk", "to"))
        self.write(self.home, "wrapper/dists/gradle-9.6.0-bin/42k1/gradle-9.6.0-bin.zip.ok", SHA)
        self.write(self.home, "wrapper/dists/gradle-9.6.0-bin/42k1/gradle-9.6.0/bin/gradle", "#!/bin/sh", 0o700)
        self.write(self.home, "caches/modules-2/files-2.1/com.example/a/1.0/hash/a.jar", "jar")
        self.write(self.home, "caches/modules-2/metadata-2.107/module-metadata.bin", "new")
        self.write(self.home, "caches/modules-2/modules-2.lock", "")
        self.write(self.sdk, "platforms/android-37/android.jar", "")
        self.write(self.sdk, "platforms/android-37/core-for-system-modules.jar", "")
        self.write(self.sdk, "build-tools/36.0.0/core-lambda-stubs.jar", "")
        self.entry("a" * 32, "tree-outputDirectory/ui-runtime/classes.dex")

    def write(self, top, name, text, mode=0o600):
        file = os.path.join(top, name)
        os.makedirs(os.path.dirname(file), exist_ok=True)
        with open(file, "w") as opened:
            opened.write(text)
        os.chmod(file, mode)

    def entry(self, key, *names):
        file = os.path.join(self.home, "caches", "build-cache-1", key)
        os.makedirs(os.path.dirname(file), exist_ok=True)
        with tarfile.open(file, "w:gz") as archive:
            for name in ("METADATA", *names):
                archive.addfile(tarfile.TarInfo(name), io.BytesIO())

    def kept(self, folder=""):
        top = os.path.join(self.to, folder)
        return {os.path.relpath(os.path.join(at, name), top) for at, _, files in os.walk(top) for name in files}

    def keep(self):
        warm.main(self.home, self.sdk, self.to, "flutter")

    def test_gradle_the_libraries_and_what_a_build_made(self):
        self.keep()
        self.assertEqual(self.kept(), {
            "dists/gradle-9.6.0-bin/sha256",
            "dists/gradle-9.6.0-bin/gradle-9.6.0/bin/gradle",
            "modules/modules-2/files-2.1/com.example/a/1.0/hash/a.jar",
            "modules/modules-2/metadata-2.107/module-metadata.bin",
            "builds/flutter/" + "a" * 32,
        })
        with open(os.path.join(self.to, "dists/gradle-9.6.0-bin/sha256")) as opened:
            self.assertEqual(opened.read(), SHA)

    def test_every_rooms_programs_may_read_it(self):
        self.keep()
        modes = {name: stat.S_IMODE(os.stat(os.path.join(self.to, name)).st_mode) for name in self.kept()}
        self.assertEqual(modes.pop("dists/gradle-9.6.0-bin/gradle-9.6.0/bin/gradle"), 0o755)
        self.assertEqual(set(modes.values()), {0o644})

    def test_nothing_made_from_googles_sdk(self):
        self.entry("b" * 32, "tree-outputDirectory/output/jdkImage/lib/modules")
        self.entry("c" * 32, "tree-outputDirectory/android.jar")
        self.entry("d" * 32, "tree-outputDirectory/android_jar-snapshot.bin")
        self.entry("f" * 32, "tree-outputDirectory/core-lambda-stubs_jar-snapshot.bin")
        self.entry("e" * 32, "tree-outputDirectory/kotlinx-coroutines-android-1.9.0.jar")
        self.write(self.home, "caches/build-cache-1/build-cache-1.lock", "")
        self.keep()
        self.assertEqual(self.kept("builds/flutter"), {"a" * 32, "e" * 32})

    def test_the_names_that_give_the_sdk_away(self):
        for name in ("tree-x/android.jar", "tree-x/android_jar-snapshot.bin", "tree-x/core-for-system-modules.jar", "tree-x/out/jdkImage/release"):
            self.assertTrue(warm.from_the_sdk([name], JARS), name)
        for name in ("tree-x/core-ktx-android.jar", "tree-x/material3-android/classes.dex", "tree-x/androidx.core.jar"):
            self.assertFalse(warm.from_the_sdk([name], JARS), name)

    def test_libraries_from_before_stay_and_what_gradle_knows_is_the_newest(self):
        self.write(self.to, "modules/modules-2/files-2.1/com.example/a/0.9/hash/a.jar", "older")
        self.write(self.to, "modules/modules-2/files-2.1/com.example/a/1.0/hash/a.jar", "in use")
        self.write(self.to, "modules/modules-2/metadata-2.107/module-metadata.bin", "old")
        self.keep()
        read = lambda name: open(os.path.join(self.to, "modules/modules-2", name), encoding="ascii")
        with read("files-2.1/com.example/a/0.9/hash/a.jar") as older, read("files-2.1/com.example/a/1.0/hash/a.jar") as same, read("metadata-2.107/module-metadata.bin") as known:
            self.assertEqual((older.read(), same.read(), known.read()), ("older", "in use", "new"))

    def test_what_an_older_build_made_goes(self):
        # Another kind's stays, and what was kept before there were kinds doesn't.
        self.write(self.to, "builds/android/" + "9" * 32, "")
        self.write(self.to, "builds/" + "8" * 32, "")
        self.keep()
        os.unlink(os.path.join(self.home, "caches", "build-cache-1", "a" * 32))
        self.entry("f" * 32, "tree-outputDirectory/ui-runtime/classes.dex")
        self.keep()
        self.assertEqual(self.kept("builds"), {"flutter/" + "f" * 32, "android/" + "9" * 32})

    def test_a_release_nobody_checked_is_left(self):
        self.write(self.home, "wrapper/dists/gradle-9.6.1-bin/1/gradle-9.6.1-bin.zip.ok", "")
        self.write(self.home, "wrapper/dists/gradle-9.6.1-bin/1/gradle-9.6.1/bin/gradle", "")
        self.keep()
        self.assertEqual(os.listdir(os.path.join(self.to, "dists")), ["gradle-9.6.0-bin"])

    def test_a_build_that_left_nothing_is_an_error(self):
        os.unlink(os.path.join(self.home, "caches", "build-cache-1", "a" * 32))
        with self.assertRaises(SystemExit):
            self.keep()


if __name__ == "__main__":
    unittest.main()
