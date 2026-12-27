"""
The Pipelines tool's side in the sandbox (apps/runner/src/pipelines.ts runs this): the room's pipelines, read from pipelines/*.yaml, and run
stage by stage, as Jenkins does. A run goes on after this returns, so closing the tool doesn't stop it: with --supervise, this runs the oldest
one that's waiting and keeps its record up to date, which `status` reads without importing anything heavy, as it's asked often.

Takes {"op", ...} on stdin, and prints one JSON object. Everything here goes in ~/pipelines, never in the room's files.
One run at a time: whoever holds `running.lock` runs. The kernel lets go of it when that process ends, however it ends, so nothing is left locked.
"""
import collections
import fcntl
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import threading
import time
import uuid

WORKSPACE = "/workspace"
FOLDER = "pipelines"
YAML_IS_IN = "/usr/local/lib/codechatter/flow"
HOME = os.path.expanduser("~/pipelines")
RUNS = os.path.join(HOME, "runs")
RUNNING_LOCK = os.path.join(HOME, "running.lock")
QUEUE_LOCK = os.path.join(HOME, "queue.lock")

MOST_FILES = 50
MOST_FILE_BYTES = 64 * 1024
MOST_STAGES = 30
MOST_STEPS = 10
MOST_COMMAND_CHARS = 8000
MOST_ENV = 50
MOST_RETRIES = 3
MOST_WAITING = 10
MOST_RUNS_EACH = 20
MOST_RUNS = 100
MOST_LOG_BYTES = 2 * 1024 * 1024
LAST_LINES = 500
MOST_LINE_CHARS = 4000
LOG_CHUNK = 128 * 1024
RUN_MINUTES = 30
MOST_MINUTES = 240
ASK_MINUTES = 60
FINALLY_MINUTES = 10
STOP_WAIT_SECONDS = 5
SAVE_SECONDS = 0.25
LOST_AFTER_SECONDS = 20

NAME = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,99}$")
RUN_ID = re.compile(r"^\d{8}-\d{6}-[0-9a-f]{6}$")
STEP_ID = re.compile(r"^\d{1,2}-\d{1,2}$")
ANSI = re.compile(r"\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[@-_])")
CONTROLS = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
OVER = ("succeeded", "warned", "failed", "stopped", "lost")
OUT_OF_MEMORY = (-signal.SIGKILL, 128 + signal.SIGKILL)


class Refused(Exception):
    """Something the person should be told."""


class Problem(Exception):
    """What's wrong with a pipeline's file."""


def read_json(path):
    try:
        with open(path, encoding="utf-8") as file:
            return json.load(file)
    except (OSError, ValueError):
        return None


def write_json(path, value):
    """Whole or not at all, as `status` can read at any moment."""
    temporary = f"{path}.{os.getpid()}.{threading.get_ident()}.tmp"
    with open(temporary, "w", encoding="utf-8") as file:
        json.dump(value, file)
    os.replace(temporary, path)


def now_ms():
    return int(time.time() * 1000)


class Locked:
    """Holds a lock while the block runs."""

    def __init__(self, path):
        self.path = path

    def __enter__(self):
        os.makedirs(HOME, exist_ok=True)
        self.file = open(self.path, "w", encoding="utf-8")
        fcntl.flock(self.file, fcntl.LOCK_EX)
        return self

    def __exit__(self, *_):
        self.file.close()


def is_running():
    """Whether anything is being run right now."""
    try:
        with open(RUNNING_LOCK, "w", encoding="utf-8") as file:
            fcntl.flock(file, fcntl.LOCK_SH | fcntl.LOCK_NB)
        return False
    except BlockingIOError:
        return True
    except OSError:
        return False


# --- Reading a pipeline's file ---


def text(value, what, most=200):
    if not isinstance(value, str) or not value.strip():
        raise Problem(f"{what} has to be some text.")
    if len(value) > most:
        raise Problem(f"{what} can be up to {most} characters.")
    return value.strip()


def yes(value, what):
    word = value.lower() if isinstance(value, str) else ""
    if word in ("true", "yes", "on"):
        return True
    if word in ("false", "no", "off"):
        return False
    raise Problem(f"{what} is true or false.")


def number(value, what, least, most):
    try:
        found = float(value)
    except (TypeError, ValueError):
        raise Problem(f"{what} is a number.") from None
    if not least <= found <= most:
        raise Problem(f"{what} is from {least} to {most}.")
    return int(found) if found == int(found) else found


def mapping(value, what, keys):
    if not isinstance(value, dict):
        raise Problem(f"{what} needs its settings under it: {', '.join(keys)}.")
    for key in value:
        if key not in keys:
            raise Problem(f"{what} can't have “{str(key)[:60]}”. It can have {', '.join(keys)}.")
    return value


def variables(value, what):
    if value in (None, ""):
        return {}
    if not isinstance(value, dict) or any(not isinstance(each, str) for each in value.values()):
        raise Problem(f"{what}: env is a list of names, each with a value after a colon.")
    if len(value) > MOST_ENV:
        raise Problem(f"{what}: env can have {MOST_ENV} names.")
    for name in value:
        if not NAME.match(str(name)):
            raise Problem(f"{what}: “{str(name)[:60]}” can't be a variable's name. Use letters, digits and _.")
    return dict(value)


def folder(value, what):
    path = os.path.normpath(text(value, f"{what}: in", 500).lstrip("/"))
    if path == ".." or path.startswith("../"):
        raise Problem(f"{what}: in has to be a folder of the room.")
    return "" if path == "." else path


STEP_KEYS = ("name", "run", "in", "env", "timeout", "retry", "optional")
STAGE_KEYS = ("name", "ask", "run", "steps", "in", "env", "timeout", "retry", "optional")


def step_of(value, what, name=None):
    run = value.get("run")
    if not isinstance(run, str) or not run.strip():
        raise Problem(f"{what} needs a command: run.")
    if len(run) > MOST_COMMAND_CHARS:
        raise Problem(f"{what}: a command can be up to {MOST_COMMAND_CHARS} characters. Put a longer one in a script.")
    return {
        "name": name or (text(value["name"], f"{what}: name", 80) if "name" in value else run.strip().splitlines()[0][:80]),
        "run": run,
        "in": folder(value["in"], what) if "in" in value else "",
        "env": variables(value.get("env"), what),
        "timeout": number(value["timeout"], f"{what}: timeout", 0.05, MOST_MINUTES) if "timeout" in value else None,
        "retry": number(value["retry"], f"{what}: retry", 0, MOST_RETRIES) if "retry" in value else 0,
        "optional": yes(value["optional"], f"{what}: optional") if "optional" in value else False,
    }


def stage_of(value, index, last):
    what = f"{'Step' if last else 'Stage'} {index + 1}{' under finally' if last else ''}"
    mapping(value, what, STAGE_KEYS)
    name = text(value.get("name"), f"{what}: name", 80)
    what = f"“{name}”"
    if "steps" in value:
        for key in ("run", "in", "timeout", "retry", "optional"):
            if key in value:
                raise Problem(f"{what} has steps, so {key} goes with one of them.")
        steps = value["steps"]
        if not isinstance(steps, list) or not steps:
            raise Problem(f"{what}: steps is a list, each starting with a dash.")
        if len(steps) > MOST_STEPS:
            raise Problem(f"{what}: a stage can have {MOST_STEPS} steps.")
        shared = variables(value.get("env"), what)
        found = []
        for at, each in enumerate(steps):
            mapping(each, f"{what}, step {at + 1}", STEP_KEYS)
            step = step_of(each, f"{what}, step {at + 1}")
            found.append({**step, "env": {**shared, **step["env"]}})
    elif "run" in value:
        found = [step_of(value, what, name)]
    elif "ask" in value:
        found = []
    else:
        raise Problem(f"{what} needs something to do: run, steps or ask.")
    if last and "ask" in value:
        raise Problem(f"{what}: what's under finally always runs, so it can't ask.")
    return {"name": name, "ask": text(value["ask"], f"{what}: ask", 300) if "ask" in value else None, "last": last, "steps": found}


def starts_of(value):
    """`on`: what starts the pipeline once it's turned on. The API checks the schedule itself, as it's what keeps it."""
    if value in (None, ""):
        return None
    mapping(value, "on", ("schedule", "timezone", "commit", "push", "files", "chat"))
    files = value.get("files")
    if isinstance(files, list) and all(isinstance(each, str) for each in files):
        files = "\n".join(files)
    found = {
        "schedule": text(value["schedule"], "on: schedule", 100) if "schedule" in value else None,
        "timezone": text(value["timezone"], "on: timezone", 64) if "timezone" in value else "UTC",
        "commit": yes(value["commit"], "on: commit") if "commit" in value else False,
        "push": yes(value["push"], "on: push") if "push" in value else False,
        "files": text(files, "on: files", 500) if "files" in value else None,
        "chat": text(value["chat"], "on: chat", 100) if "chat" in value else None,
    }
    if "timezone" in value and not found["schedule"]:
        raise Problem("on: timezone goes with a schedule.")
    return found if any(found[key] for key in ("schedule", "commit", "push", "files", "chat")) else None


def pipeline_of(source, fallback):
    """A file's pipeline. Every value is read as text, so `no` and `1.10` stay what was written."""
    sys.path.append(YAML_IS_IN)
    import yaml

    try:
        value = yaml.load(source, Loader=yaml.BaseLoader)
    except yaml.YAMLError as error:
        mark = getattr(error, "problem_mark", None)
        why = getattr(error, "problem", None) or "it can't be read"
        hint = " Put a schedule in quotes: \"0 2 * * *\"." if "alias" in f"{why} {getattr(error, 'context', '')}" else ""
        raise Problem(f"{f'Line {mark.line + 1}: ' if mark else ''}{why}.{hint}") from None
    if value in (None, ""):
        raise Problem("It's empty. A pipeline has stages, each with a name and a command to run.")
    mapping(value, "A pipeline", ("name", "on", "env", "timeout", "stages", "finally"))
    stages = value.get("stages")
    if not isinstance(stages, list) or not stages:
        raise Problem("It needs stages: a list, each starting with a dash, with a name and a command to run.")
    after = value.get("finally")
    if after in (None, ""):
        after = []
    if not isinstance(after, list):
        raise Problem("finally is a list, each starting with a dash.")
    if len(stages) + len(after) > MOST_STAGES:
        raise Problem(f"A pipeline can have {MOST_STAGES} stages.")
    return {
        "name": text(value["name"], "name", 80) if "name" in value else fallback,
        "on": starts_of(value.get("on")),
        "env": variables(value.get("env"), "The pipeline"),
        "timeout": number(value["timeout"], "timeout", 1, MOST_MINUTES) if "timeout" in value else RUN_MINUTES,
        "stages": [stage_of(each, at, False) for at, each in enumerate(stages)] + [stage_of(each, at, True) for at, each in enumerate(after)],
    }


def is_pipeline(path):
    parts = path.split("/") if isinstance(path, str) else []
    return len(parts) == 2 and parts[0] == FOLDER and parts[1].endswith((".yaml", ".yml")) and not parts[1].startswith(".")


def read_pipeline(path):
    where = os.path.join(WORKSPACE, path)
    try:
        if os.path.getsize(where) > MOST_FILE_BYTES:
            raise Problem("It's too long for a pipeline. Put long commands in scripts of their own.")
        with open(where, encoding="utf-8") as file:
            source = file.read()
    except UnicodeDecodeError:
        raise Problem("It isn't text.") from None
    return pipeline_of(source, os.path.splitext(os.path.basename(path))[0])


# --- The room's .env ---

ENV_LINE = re.compile(r"^[ \t]*(?:export[ \t]+)?([A-Za-z_][A-Za-z0-9_]*)[ \t]*=[ \t]*")
MOST_ENV_CHARS = 64 * 1024
# What the sandbox only fills in so that SDKs start (apps/runner/src/sandbox.ts): a room's own value is better.
FILLED_IN = ("OPENAI_API_KEY",)


def read_env(source):
    """A .env's settings, by the rules Run has (readEnv in packages/contracts/src/env-file.ts): both change together."""
    lines = source[:MOST_ENV_CHARS].replace("\r\n", "\n").replace("\r", "\n").removeprefix("\ufeff")
    found, at = {}, 0
    while at < len(lines):
        end = lines.find("\n", at)
        end = len(lines) if end < 0 else end
        begins = ENV_LINE.match(lines[at:end])
        if begins:
            start = at + begins.end()
            quote = lines[start : start + 1]
            value = re.sub(r"(?:^|[ \t])#.*$", "", lines[start:end]).strip()
            if quote and quote in "\"'`":
                close = start + 1
                while close < len(lines) and lines[close] != quote:
                    close += 2 if quote == '"' and lines[close] == "\\" else 1
                if close < len(lines):
                    value = lines[start + 1 : close]
                    if quote == '"':
                        value = re.sub(r"\\([nrt\"\\])", lambda each: {"n": "\n", "r": "\r", "t": "\t"}.get(each[1], each[1]), value)
                    after = lines.find("\n", close)
                    end = len(lines) if after < 0 else after
            found[begins[1]] = value.replace("\0", "")
        at = end + 1
    return found


def room_env(inside):
    """The .env in a step's folder and those above it, the nearest winning. What the sandbox sets already stays, as for Run."""
    found = {}
    while True:
        try:
            with open(os.path.join(WORKSPACE, inside, ".env"), encoding="utf-8", errors="replace") as file:
                found = {**read_env(file.read(MOST_ENV_CHARS)), **found}
        except OSError:
            pass
        if not inside:
            return {name: value for name, value in found.items() if name in FILLED_IN or name not in os.environ}
        inside = os.path.dirname(inside)


# --- What's been run ---


def folder_of(identity):
    if not isinstance(identity, str) or not RUN_ID.match(identity):
        raise Refused("That isn't a run.")
    return os.path.join(RUNS, identity)


def record_of(identity):
    record = read_json(os.path.join(folder_of(identity), "run.json"))
    if not record:
        raise Refused("That run isn't kept any more.")
    return record


def save(record):
    write_json(os.path.join(RUNS, record["id"], "run.json"), record)


def records():
    """Newest first. Runs that the sandbox stopped in the middle of are marked as lost here, as nobody else is left to."""
    try:
        names = [name for name in os.listdir(RUNS) if RUN_ID.match(name)]
    except OSError:
        return []

    def read():
        found = [read_json(os.path.join(RUNS, name, "run.json")) for name in names]
        return sorted((each for each in found if each), key=lambda each: (each["queuedAt"], each["id"]), reverse=True)

    found = read()
    if any(each["state"] not in OVER for each in found) and not is_running():
        with Locked(QUEUE_LOCK):
            found = read()
            for each in found:
                late = now_ms() - each["queuedAt"] > LOST_AFTER_SECONDS * 1000
                if each["state"] not in OVER and (each["state"] != "waiting" or late) and not is_running():
                    end_early(each, "lost", "The sandbox stopped before this run ended.")
    return found


def end_early(record, state, message):
    """Ends a run nobody is running."""
    for stage in record["stages"]:
        for part in [stage, *stage["steps"]]:
            if part["state"] in ("waiting", "running", "asking"):
                part["state"] = "skipped" if part["state"] == "waiting" else state
    record.update(state=state, message=message, finishedAt=now_ms())
    save(record)


def summary(record):
    return {key: record.get(key) for key in ("id", "path", "name", "state", "by", "trigger", "queuedAt", "startedAt", "finishedAt", "message")}


def shown(record):
    """A run as the tool sees it, without what its commands were given."""
    return {key: value for key, value in record.items() if key != "plan"}


def forget_old():
    each = collections.Counter()
    for at, record in enumerate(records()):
        each[record["path"]] += 1
        if record["state"] in OVER and (at >= MOST_RUNS or each[record["path"]] > MOST_RUNS_EACH):
            shutil.rmtree(os.path.join(RUNS, record["id"]), ignore_errors=True)


# --- What the tool asks for ---


def list_pipelines(_request):
    place = os.path.join(WORKSPACE, FOLDER)
    try:
        names = sorted(name for name in os.listdir(place) if is_pipeline(f"{FOLDER}/{name}") and os.path.isfile(os.path.join(place, name)))
    except OSError:
        names = []
    last = {}
    for record in records():
        last.setdefault(record["path"], summary(record))
    found = []
    for name in names[:MOST_FILES]:
        path = f"{FOLDER}/{name}"
        entry = {"path": path, "name": os.path.splitext(name)[0], "problem": None, "on": None, "stages": [], "last": last.get(path)}
        try:
            read = read_pipeline(path)
            entry.update(
                name=read["name"],
                on=read["on"],
                stages=[{"name": stage["name"], "ask": stage["ask"], "last": stage["last"], "steps": [{"name": step["name"], "run": step["run"], "optional": step["optional"]} for step in stage["steps"]]} for stage in read["stages"]],
            )
        except Problem as problem:
            entry["problem"] = str(problem)
        except OSError:
            continue
        found.append(entry)
    return {"pipelines": found, "more": max(0, len(names) - MOST_FILES)}


def start(request):
    path = request.get("path")
    if not is_pipeline(path):
        raise Refused("That isn't a pipeline.")
    try:
        plan = read_pipeline(path)
    except FileNotFoundError:
        raise Refused(f"{path} isn't in the room any more.") from None
    except Problem as problem:
        raise Refused(f"{path} can't be run. {problem}") from None
    trigger = request.get("trigger") or "manual"
    stamp = now_ms()
    with Locked(QUEUE_LOCK):
        waiting = [each for each in records_waiting() if each["path"] == path and each["trigger"] != "manual"]
        if trigger != "manual" and waiting:
            # It's about to run with the files as they'll be then, so once is enough.
            return {"id": waiting[0]["id"], "on": plan["on"], "joined": True}
        if len(records_waiting()) >= MOST_WAITING:
            raise Refused(f"{MOST_WAITING} runs are waiting already.")
        identity = f"{time.strftime('%Y%m%d-%H%M%S', time.gmtime(stamp / 1000))}-{uuid.uuid4().hex[:6]}"
        record = {
            "id": identity,
            "path": path,
            "name": plan["name"],
            "state": "waiting",
            "by": str(request.get("by") or "")[:80] or None,
            "trigger": trigger,
            "queuedAt": stamp,
            "startedAt": None,
            "finishedAt": None,
            "message": None,
            "stopping": None,
            "stages": [
                {
                    "name": stage["name"],
                    "ask": stage["ask"],
                    "answer": None,
                    "last": stage["last"],
                    "state": "waiting",
                    "startedAt": None,
                    "finishedAt": None,
                    "steps": [{"name": step["name"], "run": step["run"], "optional": step["optional"], "state": "waiting", "startedAt": None, "finishedAt": None, "tries": 0, "message": None} for step in stage["steps"]],
                }
                for stage in plan["stages"]
            ],
            "plan": plan,
        }
        os.makedirs(os.path.join(RUNS, identity))
        if request.get("event"):
            write_json(os.path.join(RUNS, identity, "event.json"), request["event"])
        save(record)
    subprocess.Popen([sys.executable, os.path.abspath(__file__), "--supervise"], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True, cwd=WORKSPACE)
    return {"id": identity, "on": plan["on"]}


def records_waiting():
    """The queue, oldest first. For whoever holds its lock."""
    try:
        names = [name for name in os.listdir(RUNS) if RUN_ID.match(name)]
    except OSError:
        return []
    found = [read_json(os.path.join(RUNS, name, "run.json")) for name in names]
    return sorted((each for each in found if each and each["state"] == "waiting"), key=lambda each: (each["queuedAt"], each["id"]))


def status(_request):
    found = records()
    going = next((each for each in found if each["state"] in ("running", "asking")), None)
    return {"running": shown(going) if going else None, "waiting": [summary(each) for each in found if each["state"] == "waiting"], "last": summary(found[0]) if found else None}


def runs(request):
    path = request.get("path")
    return {"runs": [summary(each) for each in records() if not path or each["path"] == path]}


def one_run(request):
    records()
    return shown(record_of(request.get("id")))


def stop(request):
    """The first time, what's under finally still runs. Asked again, that stops too."""
    identity = request.get("id")
    by = str(request.get("by") or "")[:80]
    with Locked(QUEUE_LOCK):
        record = record_of(identity)
        if record["state"] in OVER:
            raise Refused("That run is over.")
        if record["state"] == "waiting":
            end_early(record, "stopped", f"Stopped by {by} before it started." if by else "Stopped before it started.")
            return shown(record)
        place = os.path.join(folder_of(identity), "stop.json")
        write_json(place, {"by": by, "times": (read_json(place) or {}).get("times", 0) + 1})
    return shown(record)


def answer(request):
    record = record_of(request.get("id"))
    at = request.get("stage")
    if record["state"] != "asking" or not isinstance(at, int) or not 0 <= at < len(record["stages"]) or record["stages"][at]["state"] != "asking":
        raise Refused("Nothing is being asked there any more.")
    place = os.path.join(folder_of(record["id"]), f"answer-{at}.json")
    try:
        # The first answer counts.
        with open(place, "x", encoding="utf-8") as file:
            json.dump({"yes": request.get("yes") is True, "by": str(request.get("by") or "")[:80]}, file)
    except FileExistsError:
        raise Refused("Someone has just answered.") from None
    return shown(record)


def log(request):
    """A step's output from a byte on, in whole lines. Without `from`, its end."""
    step = request.get("step")
    if not isinstance(step, str) or not STEP_ID.match(step):
        raise Refused("That isn't a step.")
    record_of(request.get("id"))
    try:
        with open(os.path.join(folder_of(request["id"]), f"{step}.log"), "rb") as file:
            size = file.seek(0, os.SEEK_END)
            begin = request.get("from")
            tail = not isinstance(begin, int)
            begin = max(0, size - LOG_CHUNK) if tail else max(0, min(begin, size))
            file.seek(begin)
            found = file.read(LOG_CHUNK)
    except OSError:
        return {"text": "", "from": 0, "next": 0, "size": 0}
    if tail and begin > 0:
        cut = found.find(b"\n") + 1
        begin, found = begin + cut, found[cut:]
    if begin + len(found) < size:
        found = found[: found.rfind(b"\n") + 1] or found
    return {"text": found.decode("utf-8", "replace"), "from": begin, "next": begin + len(found), "size": size}


# --- Running one ---


class Log:
    """A step's output as people read it: whole lines, no colours, a progress bar's last word only. Past its limit, only the end is kept."""

    def __init__(self, path):
        self.file = open(path, "ab")
        self.size = self.file.tell()
        self.rest = b""
        self.last = collections.deque(maxlen=LAST_LINES)
        self.left_out = 0
        self.guard = threading.Lock()

    def feed(self, data):
        self.rest += data
        *lines, self.rest = self.rest.split(b"\n")
        if len(self.rest) > MOST_LINE_CHARS * 4:
            lines.append(self.rest)
            self.rest = b""
        for line in lines:
            self.line(line.decode("utf-8", "replace"))
        self.file.flush()

    def line(self, line):
        line = ANSI.sub("", line.rstrip("\r"))
        line = CONTROLS.sub("", line.rsplit("\r", 1)[-1])
        if len(line) > MOST_LINE_CHARS:
            line = line[:MOST_LINE_CHARS] + "…"
        with self.guard:
            data = f"{line}\n".encode()
            if self.size + len(data) <= MOST_LOG_BYTES:
                self.file.write(data)
                self.size += len(data)
                return
            if not self.left_out and not self.last:
                self.file.write("… It has printed a lot. The end is shown when it's over …\n".encode())
            if len(self.last) == self.last.maxlen:
                self.left_out += 1
            self.last.append(data)

    def close(self):
        if self.rest:
            self.line(self.rest.decode("utf-8", "replace"))
        if self.last:
            if self.left_out:
                self.file.write(f"… {self.left_out:,} lines left out …\n".encode())
            self.file.write(b"".join(self.last))
        self.file.close()


class Running:
    """One run, from its first stage to what's under finally."""

    def __init__(self, record):
        self.record = record
        self.plan = record["plan"]
        self.place = os.path.join(RUNS, record["id"])
        self.guard = threading.RLock()
        self.stop_times = 0
        self.deadline = time.time() + self.plan["timeout"] * 60
        self.finishing = False
        self.over = threading.Event()

    def note(self, part, **values):
        with self.guard:
            part.update(values)
            save(self.record)

    def watch(self):
        """Sees when someone asks for a stop."""
        while not self.over.wait(0.2):
            asked = read_json(os.path.join(self.place, "stop.json"))
            if asked and asked["times"] > self.stop_times:
                self.stop_times = asked["times"]
                if not self.record["stopping"]:
                    self.note(self.record, stopping=asked["by"] or "someone")

    def why_stop(self):
        """Why what's running now has to end, if it does."""
        if self.stop_times > (1 if self.finishing else 0):
            return "stopped"
        return "late" if time.time() > self.deadline else None

    def go(self):
        threading.Thread(target=self.watch, daemon=True).start()
        state, message = "succeeded", None
        try:
            for at, (stage, plan) in enumerate(zip(self.record["stages"], self.plan["stages"])):
                if plan["last"] and not self.finishing:
                    # These have their time to themselves, and run whatever happened before.
                    self.finishing = True
                    self.deadline = time.time() + FINALLY_MINUTES * 60
                if not plan["last"] and state in ("failed", "stopped"):
                    self.skip(stage)
                    continue
                ended, why = self.stage(at, stage, plan)
                if ended == "warned" and state == "succeeded":
                    state = "warned"
                elif ended in ("failed", "stopped") and state not in ("failed", "stopped"):
                    state, message = ended, why
        except Exception as error:  # Whatever went wrong, whoever's watching needs to know the run is over.
            state, message = "failed", str(error)[:500] or "It couldn't be run."
        finally:
            self.over.set()
            with self.guard:
                for stage in self.record["stages"]:
                    if stage["state"] not in ("succeeded", "warned", "failed", "stopped", "skipped"):
                        self.skip(stage)
                self.record.update(state=state, message=message, finishedAt=now_ms())
                save(self.record)

    def skip(self, stage):
        with self.guard:
            for part in [stage, *stage["steps"]]:
                if part["state"] in ("waiting", "running", "asking"):
                    part["state"] = "skipped"
            save(self.record)

    def stage(self, at, stage, plan):
        """How it ended, and why if that's the run's end."""
        self.note(stage, state="running", startedAt=now_ms())
        if plan["ask"]:
            ended, why = self.ask(at, stage)
            if ended:
                self.skip_steps(stage)
                self.note(stage, state=ended, finishedAt=now_ms())
                return ended, why
        workers = [threading.Thread(target=self.step, args=(at, number, step, each), daemon=True) for number, (step, each) in enumerate(zip(stage["steps"], plan["steps"]))]
        for worker in workers:
            worker.start()
        for worker in workers:
            worker.join()
        states = [step["state"] for step in stage["steps"]]
        state = next((one for one in ("stopped", "failed", "warned") if one in states), "succeeded")
        self.note(stage, state=state, finishedAt=now_ms())
        if state == "stopped":
            return state, f"Stopped by {self.record['stopping']}." if self.record["stopping"] else "Stopped."
        if state == "failed":
            failed = [step for step in stage["steps"] if step["state"] == "failed"]
            names = " and ".join(f"“{step['name']}”" for step in failed)
            return state, f"{names} failed: {failed[0]['message']}" if len(failed) == 1 else f"{names} failed."
        return state, None

    def skip_steps(self, stage):
        with self.guard:
            for step in stage["steps"]:
                step["state"] = "skipped"

    def ask(self, at, stage):
        """Waits for someone to say yes or no. The time it takes isn't the run's."""
        asked = time.time()
        with self.guard:
            stage["state"] = "asking"
            self.note(self.record, state="asking")
        place = os.path.join(self.place, f"answer-{at}.json")
        try:
            while True:
                found = read_json(place)
                if found:
                    who = found["by"] or "Someone"
                    self.note(stage, answer={"yes": found["yes"], "by": who, "at": now_ms()}, state="running")
                    return (None, None) if found["yes"] else ("stopped", f"{who} said no at “{stage['name']}”.")
                if self.stop_times:
                    return "stopped", f"Stopped by {self.record['stopping'] or 'someone'}."
                if time.time() - asked > ASK_MINUTES * 60:
                    return "failed", f"Nobody answered “{stage['name']}” within an hour."
                time.sleep(0.2)
        finally:
            self.deadline += time.time() - asked
            self.note(self.record, state="running")

    def step(self, at, number, step, plan):
        output = Log(os.path.join(self.place, f"{at}-{number}.log"))
        try:
            tries = plan["retry"] + 1
            for attempt in range(1, tries + 1):
                self.note(step, state="running", tries=attempt, **({"startedAt": now_ms()} if attempt == 1 else {}))
                if attempt > 1:
                    output.line(f"— Try {attempt} of {tries} —")
                state, message = self.command(plan, output)
                if state != "failed" or attempt == tries:
                    break
                output.line(f"— {message} Trying again —")
                time.sleep(1)
            if state == "failed" and plan["optional"]:
                state = "warned"
        except Exception as error:
            state, message = "failed", str(error)[:300] or "It couldn't be run."
        output.close()
        self.note(step, state=state, message=message, finishedAt=now_ms())

    def command(self, plan, output):
        """One try: how it ended, and what to say about it."""
        if self.why_stop():
            return "stopped" if self.why_stop() == "stopped" else "failed", "There was no time left for it."
        place = os.path.join(WORKSPACE, plan["in"])
        if not os.path.isdir(place):
            return "failed", f"There's no folder {plan['in']}."
        event = os.path.join(self.place, "event.json")
        given = {
            **room_env(plan["in"]),
            # Tools the room got for itself come before the image's, as for Run (apps/runner/src/plans.ts).
            "PATH": f"{os.path.expanduser('~/.cc-tools/bin')}:{os.environ.get('PATH', os.defpath)}",
            "CI": "true",
            "TERM": "dumb",
            "PYTHONUNBUFFERED": "1",
            "PIPELINE": self.plan["name"],
            "PIPELINE_RUN": self.record["id"],
            "PIPELINE_TRIGGER": self.record["trigger"],
            "PIPELINE_BY": self.record["by"] or "",
            **({"PIPELINE_EVENT": event} if os.path.exists(event) else {}),
            **self.plan["env"],
            **plan["env"],
        }
        started = time.time()
        ends = started + plan["timeout"] * 60 if plan["timeout"] else None
        child = subprocess.Popen(["bash", "-eo", "pipefail", "-c", plan["run"]], cwd=place, env={**os.environ, **given}, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, start_new_session=True)

        def read():
            while True:
                data = os.read(child.stdout.fileno(), 65536)
                if not data:
                    return
                output.feed(data)

        reader = threading.Thread(target=read, daemon=True)
        reader.start()
        why, kill_at = None, None
        while child.poll() is None:
            time.sleep(0.05)
            if not why:
                why = self.why_stop() or ("slow" if ends and time.time() > ends else None)
                if why:
                    self.signal(child, signal.SIGTERM)
                    kill_at = time.time() + STOP_WAIT_SECONDS
            elif time.time() > kill_at:
                self.signal(child, signal.SIGKILL)
        # What a step leaves going ends with it: a server started with & would hold on to the output, and to its port.
        self.signal(child, signal.SIGKILL)
        reader.join(timeout=5)
        if why == "stopped":
            return "stopped", "Stopped."
        if why == "late":
            return "failed", "The run's time was up." if not self.finishing else "The time for what's under finally was up."
        if why == "slow":
            return "failed", f"It took longer than {plan['timeout']:g} minutes."
        if child.returncode == 0:
            return "succeeded", None
        if child.returncode in OUT_OF_MEMORY:
            return "failed", "The sandbox ran out of memory."
        return "failed", f"It ended with exit code {child.returncode}." if child.returncode > 0 else f"It was ended by {signal.Signals(-child.returncode).name}."

    @staticmethod
    def signal(child, which):
        try:
            os.killpg(child.pid, which)
        except (ProcessLookupError, PermissionError):
            pass


def supervise():
    """Waits for its turn, and runs the oldest one waiting. There's a supervisor for each, so none is left."""
    with Locked(RUNNING_LOCK):
        with Locked(QUEUE_LOCK):
            waiting = records_waiting()
            if not waiting:
                return
            record = waiting[0]
            record.update(state="running", startedAt=now_ms())
            save(record)
        Running(record).go()
    forget_old()


OPERATIONS = {"list": list_pipelines, "start": start, "status": status, "runs": runs, "run": one_run, "stop": stop, "answer": answer, "log": log}


def main():
    if "--supervise" in sys.argv:
        supervise()
        return
    request = json.loads(sys.stdin.read() or "{}")
    try:
        operation = OPERATIONS.get(request.get("op"))
        if not operation:
            raise Refused("That isn't something this can do.")
        result = operation(request)
    except Refused as refused:
        result = {"error": str(refused)}
    json.dump(result, sys.stdout)


if __name__ == "__main__":
    main()
