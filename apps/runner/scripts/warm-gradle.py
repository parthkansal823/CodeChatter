"""
What a template's Gradle build leaves behind, kept for every room (warm.ts runs this in the container that built it): Gradle itself, the libraries,
and what the build made of them. The room's gradle command (sandbox/image/gradle) starts from it, and rooms can only read it.

  python3 -I - GRADLE_HOME ANDROID_SDK TO KIND

KIND is what was built (android, react-native or flutter). What builds made is kept apart for each, as a room copies all of its own kind's; Gradle and the
libraries are shared.

Rooms may be reading while this writes, so nothing they use is taken away: libraries are added to those already there, and files are put in place whole.
Google's SDK stays out, and so does whatever a build made from it: each room's owner accepts its licence for that room.
"""
import os
import re
import shutil
import sys
import tarfile
import tempfile


def put(source, to):
    """A file in its place, whole or not at all. Everybody may read it: a room's programs aren't run by whoever keeps it."""
    os.makedirs(os.path.dirname(to), exist_ok=True)
    handle, part = tempfile.mkstemp(dir=os.path.dirname(to), prefix=".part-")
    os.close(handle)
    shutil.copyfile(source, part)
    os.chmod(part, 0o755 if os.access(source, os.X_OK) else 0o644)
    os.replace(part, to)


def put_all(source, to, again):
    """A folder's files. The ones already there are written again only if asked."""
    count = 0
    for folder, _, files in os.walk(source):
        for name in files:
            place = os.path.join(to, os.path.relpath(folder, source), name)
            if again or not os.path.exists(place):
                put(os.path.join(folder, name), place)
                count += 1
    return count


def releases(home, to):
    """Gradle's own releases, as the gradle command fetched and checked them: each one's folder, and its SHA-256."""
    names = []
    dists = os.path.join(home, "wrapper", "dists")
    for name in sorted(os.listdir(dists)):
        for place in sorted(os.scandir(os.path.join(dists, name)), key=lambda each: each.name) if os.path.isdir(os.path.join(dists, name)) else []:
            marker = os.path.join(place.path, f"{name}.zip.ok")
            inside = re.sub(r"-(?:bin|all)$", "", name)
            if not os.path.isfile(marker) or not os.path.isdir(os.path.join(place.path, inside)):
                continue
            with open(marker, encoding="ascii") as opened:
                checked = opened.read().strip()
            if not re.fullmatch(r"[0-9a-f]{64}", checked):
                continue
            put_all(os.path.join(place.path, inside), os.path.join(to, name, inside), again=False)
            # Last: rooms look for this.
            put(marker, os.path.join(to, name, "sha256"))
            names.append(name)
    return names


def libraries(home, to):
    """Libraries are in folders named by their hash, so those from before stay. What Gradle knows about them is written again: it was read before the build."""
    source = os.path.join(home, "caches", "modules-2")
    count = 0
    for name in sorted(os.listdir(source), key=lambda each: not each.startswith("files-")):
        if os.path.isdir(os.path.join(source, name)):
            count += put_all(os.path.join(source, name), os.path.join(to, name), again=not name.startswith("files-"))
    return count


def sdk_jars(sdk):
    """The names of the SDK's own libraries (android.jar, core-for-system-modules.jar, its build tools' core-lambda-stubs.jar)."""
    return {name for _, _, files in os.walk(sdk) for name in files if name.endswith(".jar")}


def from_the_sdk(names, jars):
    """Whether something a build made is Google's SDK in another shape, by the names in it: the phone's own classes as a Java, a library, or a list of one."""
    for name in names:
        parts = name.split("/")
        if "jdkImage" in parts or any(part == jar or part.startswith(jar.replace(".", "_")) for part in parts for jar in jars):
            return True
    return False


def builds(home, sdk, to):
    """The build cache's entries, but for those made from the SDK. Rooms copy them, so ones nobody makes any more can go."""
    source = os.path.join(home, "caches", "build-cache-1")
    jars = sdk_jars(sdk)
    kept, left = [], []
    for name in sorted(os.listdir(source)):
        if not re.fullmatch(r"[0-9a-f]{32}", name):
            continue
        with tarfile.open(os.path.join(source, name), "r:*") as entry:
            (left if from_the_sdk(entry.getnames(), jars) else kept).append(name)
    for name in kept:
        put(os.path.join(source, name), os.path.join(to, name))
    for name in set(os.listdir(to)) - set(kept) if kept else ():
        os.unlink(os.path.join(to, name))
    return kept, left


def main(home, sdk, to, kind):
    names = releases(home, os.path.join(to, "dists"))
    added = libraries(home, os.path.join(to, "modules", "modules-2"))
    kept, left = builds(home, sdk, os.path.join(to, "builds", kind))
    if not names or not kept:
        raise SystemExit("The build left nothing to keep.")
    # From before there were kinds.
    for old in os.scandir(os.path.join(to, "builds")):
        if old.is_file():
            os.unlink(old.path)
    print(f"Kept {', '.join(names)}, {added} files of libraries, and {len(kept)} things a build made of them. {len(left)} made from Google's SDK stayed out.")


if __name__ == "__main__":
    main(*sys.argv[1:5])
