#!/usr/bin/python3
"""
The Android SDK in a room (apps/runner/src/android.ts): whether its licence has been accepted, what it says, and accepting it. And the apps its builds made.

Google asks that a person accepts the SDK's licence before it's downloaded, so a room has no SDK until its owner has read the licence in the app.
Accepting leaves what Android Studio leaves: the licence's hash, in the SDK's licenses folder. From then on Android's own Gradle plugin downloads the
parts a project asks for, through the room's package proxy. The SDK is the room's alone: another room's owner reads and accepts for themselves.

One JSON request comes in on stdin, one JSON answer goes out: {"op": "status" | "licence" | "accept", "hash": "..."}.
"""
import datetime
import hashlib
import json
import os
import re
import stat
import sys
import urllib.error
import urllib.request
import xml.etree.ElementTree as ElementTree

SDK = os.environ.get("ANDROID_HOME") or os.path.join(os.path.expanduser("~"), ".android-sdk")
LIST = "https://dl.google.com/android/repository/repository2-3.xml"
LICENCE = "android-sdk-license"
PROXY = "http://127.0.0.1:3128"
MOST = 8 << 20

WORK = os.environ.get("ANDROID_WORK") or "/workspace"
#: How far apps are looked for: this deep, in this many folders. The panel asks every few seconds, so a huge project mustn't make it slow.
DEEPEST = 8
MOST_FOLDERS = 4000
MOST_APPS = 20
#: Folders with nothing of ours in them, or far too much.
ELSEWHERE = {"node_modules", "venv", "__pycache__", "Pods"}


class Trouble(Exception):
    pass


def hash_of(text):
    """The licence's hash as the SDK's own tools work it out: a line break inside a paragraph counts as a space, and so do several spaces."""
    joined = re.sub(r"(?<=\S)[ \t\r]*\n[ \t]*(?=\S)", " ", text.strip())
    return hashlib.sha1(re.sub(r"[ \t]+", " ", joined).encode(), usedforsecurity=False).hexdigest()


def licence_in(listing):
    """The licence, out of Google's list of the SDK's parts."""
    if b"<!DOCTYPE" in listing or b"<!ENTITY" in listing:
        raise Trouble("Google's list of the SDK's parts isn't what was expected.")
    try:
        found = next((each for each in ElementTree.fromstring(listing).iter("license") if each.get("id") == LICENCE), None)
    except ElementTree.ParseError:
        found = None
    text = (found.text or "").strip() if found is not None else ""
    if not text:
        raise Trouble("Google's list of the SDK's parts has no licence in it.")
    return text


def licence():
    """What the licence says today, from Google, by way of the room's package proxy."""
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({"https": PROXY}))
    try:
        with opener.open(LIST, timeout=30) as answer:
            listing = answer.read(MOST + 1)
    except urllib.error.URLError as error:
        if "403" in str(error.reason):
            raise Trouble("The licence comes from Google, and package installs are off in this room. Allow them first.")
        raise Trouble(f"Google couldn't be reached for the licence ({error.reason}). Try again.")
    except OSError as error:
        raise Trouble(f"Google couldn't be reached for the licence ({error}). Try again.")
    if len(listing) > MOST:
        raise Trouble("Google's list of the SDK's parts is too big to read.")
    return licence_in(listing)


def accepted():
    """The hashes accepted in this room, by whichever tool wrote them."""
    try:
        with open(os.path.join(SDK, "licenses", LICENCE), encoding="ascii", errors="replace") as opened:
            return [line for line in opened.read(4096).split() if re.fullmatch(r"[0-9a-f]{40}", line)]
    except OSError:
        return []


def status():
    parts = []
    for kind in ("platforms", "build-tools"):
        folder = os.path.join(SDK, kind)
        if os.path.isdir(folder):
            parts += [f"{kind}/{name}" for name in sorted(os.listdir(folder)) if os.path.isfile(os.path.join(folder, name, "source.properties"))]
    return {"accepted": bool(accepted()), "parts": parts[:50], "apps": apps()}


def folders_in(folder):
    """The folders in one, leaving out links, so that looking never goes round in a circle or out of the project."""
    try:
        with os.scandir(folder) as entries:
            return sorted(entry.name for entry in entries if entry.is_dir(follow_symlinks=False))
    except OSError:
        return []


def places():
    """Where builds leave their apps: build/outputs/apk in a module's folder, and build/MODULE/outputs/apk at the top of a Flutter project."""
    waiting = [(WORK, 0)]
    looked = 0
    while waiting and looked < MOST_FOLDERS:
        folder, depth = waiting.pop(0)
        looked += 1
        inside = folders_in(folder)
        if "build" in inside:
            build = os.path.join(folder, "build")
            for module in ["", *folders_in(build)]:
                place = os.path.join(build, module, "outputs", "apk")
                if os.path.isdir(place) and not os.path.islink(place):
                    yield place
        if depth < DEEPEST:
            waiting += [(os.path.join(folder, name), depth + 1) for name in inside if name != "build" and name not in ELSEWHERE and not name.startswith(".")]


def about(folder, name):
    """What the build says of an app in the file beside it: its id and version."""
    try:
        with open(os.path.join(folder, "output-metadata.json"), encoding="utf-8") as opened:
            said = json.loads(opened.read(1 << 20))
        element = next(each for each in said["elements"] if each.get("outputFile") == name)
        return str(said["applicationId"])[:200], str(element["versionName"])[:80] if element.get("versionName") else None
    except (OSError, ValueError, KeyError, TypeError, AttributeError, StopIteration):
        return None, None


def apps():
    """The apps builds have made, the newest first. The ones that hold an app's tests aren't for a phone, so they're left out."""
    found = []
    for place in places():
        for folder, inside, files in os.walk(place):
            inside[:] = [name for name in inside if name != "androidTest"]
            for name in files:
                whole = os.path.join(folder, name)
                if not name.endswith(".apk"):
                    continue
                try:
                    known = os.lstat(whole)
                except OSError:
                    continue
                if not stat.S_ISREG(known.st_mode):
                    continue
                app, version = about(folder, name)
                built = datetime.datetime.fromtimestamp(known.st_mtime, datetime.timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")
                found.append({"path": os.path.relpath(whole, WORK), "bytes": known.st_size, "builtAt": built, "id": app, "version": version})
    return sorted(found, key=lambda each: each["builtAt"], reverse=True)[:MOST_APPS]


def accept(wanted):
    """Only what Google asks for now, and only the text the person was shown."""
    now = hash_of(licence())
    if wanted != now:
        raise Trouble("Google has changed the licence since you read it. Read it again, please.")
    folder = os.path.join(SDK, "licenses")
    os.makedirs(folder, exist_ok=True)
    hashes = accepted()
    if now not in hashes:
        with open(os.path.join(folder, LICENCE), "w", encoding="ascii") as opened:
            opened.write("\n" + "\n".join([*hashes, now]) + "\n")
    return status()


def answer(request):
    if request.get("op") == "status":
        return status()
    if request.get("op") == "licence":
        text = licence()
        return {"text": text, "hash": hash_of(text)}
    if request.get("op") == "accept":
        return accept(request.get("hash"))
    raise Trouble("That isn't something this can do.")


if __name__ == "__main__":
    try:
        made = answer(json.load(sys.stdin))
    except Trouble as trouble:
        made = {"error": str(trouble)}
    json.dump(made, sys.stdout)
