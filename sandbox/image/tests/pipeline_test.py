"""
What the Pipelines tool's side in the sandbox (pipeline.py) makes of a file, a .env, a step's output and the files a step keeps, and what it says
when something's wrong. Real runs are in apps/runner/test/pipelines.e2e.mjs. scripts/test-python.mjs runs this in the sandbox's own image.
"""
import json
import os
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import pipeline  # noqa: E402

FULL = """
name: Ship it
on:
  schedule: "0 2 * * *"
  timezone: Asia/Kolkata
  commit: yes
  push: off
  files: [src/**, docs/*.md]
  chat: ship
env:
  MODE: test
  VERSION: 1.10
timeout: 45
stages:
  - name: Test
    env: {CI: "true", MODE: all}
    steps:
      - run: |
          npm ci
          npm test
        env: {MODE: unit}
        in: /apps/web/
        timeout: 0.5
        retry: 2
        optional: true
        keep: [reports/**, ./coverage]
      - name: Lint
        run: npm run lint
  - name: Release?
    when: push, chat
    ask: Is it good to go?
  - name: Release
    run: ./release.sh
finally:
  - name: Tell
    when: [Failed, manual, failed]
    run: ./tell.sh
"""


def one(**stage):
    return json.dumps({"stages": [{"name": "Build", "run": "make", **stage}]})


def stages_of(source):
    return pipeline.pipeline_of(source, "check")["stages"]


def steps_of(count):
    return json.dumps({"stages": [{"name": "Build", "steps": [{"run": "make"}] * count}]})


class APipelinesFile(unittest.TestCase):
    maxDiff = None

    def test_everything_it_can_say(self):
        found = pipeline.pipeline_of(FULL, "from-its-file")
        self.assertEqual(found["name"], "Ship it")
        self.assertEqual(found["on"], {"schedule": "0 2 * * *", "timezone": "Asia/Kolkata", "commit": True, "push": False, "files": "src/**\ndocs/*.md", "chat": "ship"})
        self.assertEqual(found["env"], {"MODE": "test", "VERSION": "1.10"})
        self.assertEqual(found["timeout"], 45)
        test, ask, release, tell = found["stages"]
        self.assertEqual(test, {"name": "Test", "when": [], "ask": None, "last": False, "inTurn": False, "steps": [
            {"name": "npm ci", "run": "npm ci\nnpm test\n", "in": "apps/web", "tools": [], "env": {"CI": "true", "MODE": "unit"}, "timeout": 0.5, "retry": 2, "optional": True, "keep": ["reports/**", "coverage"]},
            {"name": "Lint", "run": "npm run lint", "in": "", "tools": [], "env": {"CI": "true", "MODE": "all"}, "timeout": None, "retry": 0, "optional": False, "keep": []},
        ]})
        self.assertEqual(ask, {"name": "Release?", "when": ["push", "chat"], "ask": "Is it good to go?", "last": False, "inTurn": False, "steps": []})
        self.assertEqual((release["steps"][0]["name"], release["steps"][0]["run"], release["last"]), ("Release", "./release.sh", False))
        self.assertEqual((tell["when"], tell["last"]), (["failed", "manual"], True))

    def test_the_least_it_can_say(self):
        found = pipeline.pipeline_of("stages: [{name: Build, run: make}]", "build")
        self.assertEqual({key: found[key] for key in ("name", "on", "env", "timeout")}, {"name": "build", "on": None, "env": {}, "timeout": pipeline.RUN_MINUTES})
        self.assertEqual(len(found["stages"]), 1)
        for empty in ("on:", "env:", "finally:", "on: {push: no}"):
            self.assertEqual(pipeline.pipeline_of(f"{empty}\nstages: [{{name: Build, run: make}}]", "build"), found, empty)

    def test_what_a_start_is_when_only_one_is_given(self):
        for key, value in {"schedule": "0 2 * * *", "commit": "yes", "push": "yes", "files": "src/**", "chat": "go"}.items():
            found = pipeline.pipeline_of(json.dumps({"on": {key: value}, "stages": [{"name": "Build", "run": "make"}]}), "x")["on"]
            nothing = {"schedule": None, "timezone": "UTC", "commit": False, "push": False, "files": None, "chat": None}
            self.assertEqual(found, {**nothing, key: True if value == "yes" else value})

    def test_what_fits(self):
        for fits in (one(name="n" * 80), one(ask="a" * 300), one(run="r" * pipeline.MOST_COMMAND_CHARS), one(retry="3"), one(retry="0"), one(timeout="0.05"), one(timeout="240"), one(keep=["a"] * 10),
                     one(env={f"A{at}": "" for at in range(50)}), one(**{"in": "a" * 500}), one(**{"in": "a/../b"}), one(keep="..a"), steps_of(10), json.dumps({"timeout": "1", "stages": [{"name": "Build", "run": "make"}] * 30})):
            self.assertTrue(pipeline.pipeline_of(fits, "x")["stages"])

    def test_the_same_thing_written_another_way(self):
        first = lambda source: pipeline.pipeline_of(source, "x")["stages"][0]["steps"][0]
        for word, is_so in {"true": True, "Yes": True, "ON": True, "false": False, "no": False, "Off": False}.items():
            self.assertIs(first(one(optional=word))["optional"], is_so)
        self.assertEqual(first(one(keep="/out/"))["keep"], ["out"])
        self.assertEqual(first(one(keep="X/X"))["keep"], ["X/X"])
        self.assertEqual(first(one(**{"in": "./"}))["in"], "")
        self.assertEqual(first(one(**{"in": "X/X"}))["in"], "X/X")
        self.assertEqual(first(one(env=""))["env"], {})
        self.assertEqual(first(steps_of(1).replace("make", "m" * 90))["name"], "m" * 80)

    def test_each_text_has_its_length(self):
        for key, most in {"schedule": 100, "timezone": 64, "files": 500, "chat": 100}.items():
            starts = lambda value: json.dumps({"on": {"schedule": "0 2 * * *", key: value}, "stages": [{"name": "Build", "run": "make"}]})
            self.assertEqual(pipeline.pipeline_of(starts("a" * most), "x")["on"][key], "a" * most)
            with self.assertRaises(pipeline.Problem) as problem:
                pipeline.pipeline_of(starts("a" * (most + 1)), "x")
            self.assertEqual(str(problem.exception), f"on: {key} can be up to {most} characters.")

    def test_what_is_wrong_and_what_it_says(self):
        both = json.dumps({"stages": [{"name": "Build", "run": "make"}] * 30, "finally": [{"name": "Build", "run": "make"}]})
        for source, says in [
            ("", "It's empty. A pipeline has stages, each with a name and a command to run."),
            ("- a", "A pipeline needs its settings under it: name, on, env, timeout, stages, finally."),
            ("steps: []", "A pipeline can't have “steps”. It can have name, on, env, timeout, stages, finally."),
            ("name: a", "It needs stages: a list, each starting with a dash, with a name and a command to run."),
            ("stages: []", "It needs stages: a list, each starting with a dash, with a name and a command to run."),
            ("stages: [{name: a, run: b}]\nfinally: no", "finally is a list, each starting with a dash."),
            (both, "A pipeline can have 30 stages."),
            ("stages:\n  - name: a\n  run: b", "Line 3: expected <block end>, but found '?'."),
            ("on:\n  schedule: * * * * *", "Line 2: expected alphabetic or numeric character, but found ' '. Put a schedule in quotes: \"0 2 * * *\"."),
            ("on: {timezone: UTC}\nstages: [{name: a, run: b}]", "on: timezone goes with a schedule."),
            ("on: {merge: yes}\nstages: [{name: a, run: b}]", "on can't have “merge”. It can have schedule, timezone, commit, push, files, chat."),
            ("on: {commit: maybe}\nstages: [{name: a, run: b}]", "on: commit is true or false."),
            ("name: ' '\nstages: [{name: a, run: b}]", "name has to be some text."),
            (json.dumps({"name": "n" * 81, "stages": [{"name": "a", "run": "b"}]}), "name can be up to 80 characters."),
            ("stages: [{name: a, steps: [{name: ' ', run: b}]}]", "“a”, step 1: name has to be some text."),
            (json.dumps({"stages": [{"name": "a", "steps": [{"name": "n" * 81, "run": "b"}]}]}), "“a”, step 1: name can be up to 80 characters."),
            ("stages: [{name: a, steps: [{run: b}], env: [c]}]", "“a”: env is a list of names, each with a value after a colon."),
            *[(json.dumps({"stages": [{"name": "a", "steps": [{"run": "b"}], key: "1"}]}), f"“a” has steps, so {key} goes with one of them.") for key in ("run", "in", "timeout", "optional", "keep")],
            (one(when={"push": "yes"}), "“Build”: when is one of manual, schedule, commit, push, files, chat, api, or a list of them."),
            (one(when=[["push"]]), "“Build”: when is one of manual, schedule, commit, push, files, chat, api, or a list of them."),
            (json.dumps({"stages": [{"name": "a", "run": "b"}], "finally": [{"name": "a", "run": "b", "when": " "}]}), "“a”: when is one of manual, schedule, commit, push, files, chat, api, passed, failed, or a list of them."),
            (one(keep=["a" * 201]), "“Build”: keep can be up to 200 characters."),
            (one(keep=".."), "“Build”: keep has to stay in the folder the command runs in."),
            (one(**{"in": "a" * 501}), "“Build”: in can be up to 500 characters."),
            ("on: {push: maybe}\nstages: [{name: a, run: b}]", "on: push is true or false."),
            ("on: {files: {a: b}}\nstages: [{name: a, run: b}]", "on: files has to be some text."),
            ("timeout: 0.5\nstages: [{name: a, run: b}]", "timeout is from 1 to 240."),
            ("env: [A]\nstages: [{name: a, run: b}]", "The pipeline: env is a list of names, each with a value after a colon."),
            ("stages: [a]", "Stage 1 needs its settings under it: name, when, ask, run, steps, matrix, in, tools, env, timeout, retry, optional, keep."),
            ("stages: [{run: a}]", "Stage 1: name has to be some text."),
            ("stages: [{name: a, run: b}, {name: a, uses: b}]", "Stage 2 can't have “uses”. It can have name, when, ask, run, steps, matrix, in, tools, env, timeout, retry, optional, keep."),
            ("stages: [{name: a, run: b}]\nfinally: [{run: b}]", "Step 1 under finally: name has to be some text."),
            ("stages: [{name: a, run: b}]\nfinally: [{name: a, ask: b}]", "“a”: what's under finally always runs, so it can't ask."),
            ("stages: [{name: a}]", "“a” needs something to do: run, steps or ask."),
            ("stages: [{name: a, keep: b}]", "“a” needs a command that makes what it's to keep: run."),
            ("stages: [{name: a, steps: []}]", "“a”: steps is a list, each starting with a dash."),
            ("stages: [{name: a, steps: [{run: b}], retry: 1}]", "“a” has steps, so retry goes with one of them."),
            ("stages: [{name: a, steps: [{run: b}, {name: c}]}]", "“a”, step 2 needs a command: run."),
            ("stages: [{name: a, steps: [{run: b, when: push}]}]", "“a”, step 1 can't have “when”. It can have name, run, in, tools, env, timeout, retry, optional, keep."),
            (steps_of(11), "“Build”: a stage can have 10 steps."),
            (one(name="n" * 81), "Stage 1: name can be up to 80 characters."),
            (one(ask="a" * 301), "“Build”: ask can be up to 300 characters."),
            (one(run=" "), "“Build” needs a command: run."),
            (one(run="r" * 8001), "“Build”: a command can be up to 8000 characters. Put a longer one in a script."),
            (one(retry="4"), "“Build”: retry is from 0 to 3."),
            (one(retry="1.5"), "“Build”: retry is a whole number."),
            (one(retry="often"), "“Build”: retry is a number."),
            (one(timeout="nan"), "“Build”: timeout is from 0.05 to 240."),
            (one(timeout=["1"]), "“Build”: timeout is a number."),
            (one(optional="maybe"), "“Build”: optional is true or false."),
            (one(optional=["yes"]), "“Build”: optional is true or false."),
            (one(when="merge"), "“Build”: when can't be “merge”. It can be manual, schedule, commit, push, files, chat, api."),
            (one(when="passed"), "“Build”: when: passed is for what's under finally. A stage runs only if those before it passed."),
            (one(when=[]), "“Build”: when is one of manual, schedule, commit, push, files, chat, api, or a list of them."),
            (one(env={f"A{at}": "" for at in range(51)}), "“Build”: env can have 50 names."),
            (one(env={"1A": ""}), "“Build”: “1A” can't be a variable's name. Use letters, digits and _."),
            (one(env={"A": ["b"]}), "“Build”: env is a list of names, each with a value after a colon."),
            (one(**{"in": "a/../../b"}), "“Build”: in has to be a folder of the room."),
            (one(**{"in": ".."}), "“Build”: in has to be a folder of the room."),
            (one(keep="../b"), "“Build”: keep has to stay in the folder the command runs in."),
            (one(keep=[]), "“Build”: keep is a file, a folder or a pattern such as reports/**, or a list of up to 10."),
            (one(keep=["a"] * 11), "“Build”: keep is a file, a folder or a pattern such as reports/**, or a list of up to 10."),
            (one(run="a\0b"), "It has a NUL character (\\0) in it, which no command or setting can have."),
            (json.dumps({"stages": [{"name": "a", "run": "b"}], "finally": [{"name": "a", "run": "b", "when": "x"}]}), "“a”: when can't be “x”. It can be manual, schedule, commit, push, files, chat, api, passed, failed."),
        ]:
            with self.subTest(source[:80]), self.assertRaises(pipeline.Problem) as problem:
                pipeline.pipeline_of(source, "x")
            self.assertEqual(str(problem.exception), says)

    def test_a_matrix_is_its_command_for_each_combination(self):
        stage = stages_of("""
stages:
  - name: Test
    matrix:
      PYTHON: [3.10, 3.13, 3.10]
      service: [api, web]
    tools: [python=$PYTHON, "ruff"]
    in: services/${service}
    keep: [report-$PYTHON.xml, $other]
    env: {PYTHON: "2", MODE: all}
    run: pytest $PYTHON
    retry: 1
""")[0]
        self.assertTrue(stage["inTurn"])
        self.assertEqual([step["name"] for step in stage["steps"]], ["PYTHON 3.10, service api", "PYTHON 3.10, service web", "PYTHON 3.13, service api", "PYTHON 3.13, service web"])
        last = stage["steps"][-1]
        self.assertEqual((last["tools"], last["in"], last["keep"]), (["python=3.13", "ruff"], "services/web", ["report-3.13.xml", "$other"]))
        # The command has them as variables, and the shell fills them in.
        self.assertEqual((last["run"], last["env"], last["retry"]), ("pytest $PYTHON", {"MODE": "all", "PYTHON": "3.13", "service": "web"}, 1))

    def test_a_matrix_of_one(self):
        stage = stages_of("stages: [{name: Test, matrix: {NODE: 22}, run: npm test}]")[0]
        self.assertEqual([(step["name"], step["env"], step["tools"]) for step in stage["steps"]], [("NODE 22", {"NODE": "22"}, [])])

    def test_steps_have_tools_of_their_own(self):
        stage = stages_of("stages: [{name: Test, steps: [{run: a, tools: python=3.12}, {run: b}]}]")[0]
        self.assertEqual([step["tools"] for step in stage["steps"]], [["python=3.12"], []])
        self.assertFalse(stage["inTurn"])

    def test_what_is_wrong_with_a_matrix(self):
        for source, says in [
            ("matrix: {A: [1, 2]}", "a command to run for each"),
            ("matrix: {A: [1, 2]}, steps: [{run: a}]", "one command"),
            ("tools: python, steps: [{run: a}]", "tools goes with one of them"),
            ("run: a, matrix: [1, 2]", "names under it"),
            ("run: a, matrix: {}", "names under it"),
            ("run: a, matrix: {A: []}", "has no values"),
            ("run: a, matrix: {A: [[1]]}", "has to be some text"),
            ("run: a, matrix: {1A: [1]}", "can't be a variable's name"),
            ("run: a, matrix: {A: [1, 2, 3, 4], B: [1, 2, 3]}", "makes 12 combinations"),
            ("run: a, matrix: {A: ['../..']}, in: $A", "in has to be a folder of the room"),
            ("run: a, matrix: {A: ['x; id']}, tools: python=$A", "tools can't have"),
            ("run: a, tools: -rf", "tools can't have"),
            ("run: a, tools: python=$PYTHON", "tools can't have"),
            ("run: a, tools: []", "tools is a package"),
        ]:
            with self.subTest(source), self.assertRaises(pipeline.Problem) as raised:
                stages_of(f"stages: [{{name: Test, {source}}}]")
            self.assertIn(says, str(raised.exception))

    def test_when_a_stage_runs(self):
        for when, trigger, went, runs in [
            ([], "push", "failed", True), (["push"], "push", "succeeded", True), (["push", "chat"], "chat", "succeeded", True), (["push"], "manual", "succeeded", False),
            (["passed"], "push", "succeeded", True), (["passed"], "push", "warned", True), (["passed"], "push", "failed", False), (["failed"], "push", "failed", True),
            (["failed"], "push", "stopped", False), (["passed", "failed"], "push", "stopped", False), (["push", "failed"], "push", "failed", True), (["push", "failed"], "chat", "failed", False),
        ]:
            self.assertIs(bool(pipeline.applies(when, trigger, went)), runs, (when, trigger, went))

    def test_which_files_are_pipelines(self):
        self.assertTrue(pipeline.is_pipeline("pipelines/a.yaml") and pipeline.is_pipeline("pipelines/a.yml"))
        for path in ("a.yaml", "pipelines/a.txt", "pipelines/b/a.yaml", "other/a.yaml", "pipelines/.a.yaml", "", None, 3):
            self.assertFalse(pipeline.is_pipeline(path), path)


class AnEnvFile(unittest.TestCase):
    def test_takes_what_run_takes(self):
        # The same as in packages/contracts/src/env-file.test.ts.
        lines = ["# a comment", "PLAIN=one", "export EXPORTED = two ", "EMPTY=", "HASH=a#b # and a comment", "ONLY_COMMENT= # nothing", "SINGLE='as it is \\n $HOME # still'", 'DOUBLE="two\\nlines and a \\"quote\\"" # comment',
                 'LONG="first', 'second"', "OPEN='it is", "NOT A SETTING", "#OFF=1", "URL=postgres://a:b@db/x?y=1&z=2", "PLAIN=last"]
        found = {"EXPORTED": "two", "EMPTY": "", "HASH": "a#b", "ONLY_COMMENT": "", "SINGLE": "as it is \\n $HOME # still", "DOUBLE": 'two\nlines and a "quote"', "LONG": "first\nsecond", "OPEN": "'it is",
                 "URL": "postgres://a:b@db/x?y=1&z=2", "PLAIN": "last"}
        for end in ("\r\n", "\n", "\r"):
            self.assertEqual(pipeline.read_env(end.join(lines)), found)

    def test_quotes_and_what_is_left_out(self):
        for source, found in [
            ("\ufeffA=1", {"A": "1"}), ('A="\\r\\t\\\\\\$"', {"A": "\r\t\\\\$"}), ("A=`x'y\"`z", {"A": "x'y\""}), ('A=""\nB=2', {"A": "", "B": "2"}), ("A=''", {"A": ""}), ("\t A\t=\t1", {"A": "1"}),
            ("A=1\0", {"A": "1"}), ("A='a\\'\nB=2", {"A": "a\\", "B": "2"}), ('A="a\\"\nB=2', {"A": '"a\\"', "B": "2"}), ("A='1'B=2\nC=3", {"A": "1", "C": "3"}), ("", {}), ("A", {}), ("1A=1", {}),
        ]:
            self.assertEqual(pipeline.read_env(source), found, source)
        self.assertEqual(pipeline.read_env("A=1\n" + "#" * (pipeline.MOST_ENV_CHARS - 7) + "\nB=23"), {"A": "1", "B": ""})


class ARoom(unittest.TestCase):
    """With a room's folder and a home of its own."""

    def setUp(self):
        made = tempfile.TemporaryDirectory()
        self.addCleanup(made.cleanup)
        self.room, self.home = os.path.join(made.name, "room"), os.path.join(made.name, "home")
        for folder in (self.room, os.path.join(self.home, "runs")):
            os.makedirs(folder)
        places = {"WORKSPACE": self.room, "HOME": self.home, "RUNS": os.path.join(self.home, "runs"), "RUNNING_LOCK": os.path.join(self.home, "running.lock"), "QUEUE_LOCK": os.path.join(self.home, "queue.lock")}
        for name, value in places.items():
            patch = mock.patch.object(pipeline, name, value)
            patch.start()
            self.addCleanup(patch.stop)

    def put(self, path, content=""):
        where = os.path.join(self.room, path)
        os.makedirs(os.path.dirname(where), exist_ok=True)
        with open(where, "wb") as file:
            file.write(content if isinstance(content, bytes) else content.encode())

    def test_a_pipeline_from_its_file(self):
        self.put("pipelines/build.yaml", "stages: [{name: Build, run: make}]")
        self.assertEqual(pipeline.read_pipeline("pipelines/build.yaml")["name"], "build")
        for content, says in ((b"\xff\xfe", "It isn't text."), (b"#" * (64 * 1024 + 1), "It's too long for a pipeline. Put long commands in scripts of their own."), (b"#" * 64 * 1024, "It's empty.")):
            self.put("pipelines/bad.yaml", content)
            with self.assertRaisesRegex(pipeline.Problem, says):
                pipeline.read_pipeline("pipelines/bad.yaml")

    def test_the_nearest_env_wins(self):
        self.put(".env", "A=room\nB=room\nPATH=/nowhere\nOPENAI_API_KEY=of the room")
        self.put("apps/web/.env", "A=web")
        with mock.patch.dict(os.environ, {"PATH": "/bin", "OPENAI_API_KEY": "filled in"}):
            self.assertEqual(pipeline.room_env("apps/web"), {"A": "web", "B": "room", "OPENAI_API_KEY": "of the room"})
            self.assertEqual(pipeline.room_env(""), {"A": "room", "B": "room", "OPENAI_API_KEY": "of the room"})

    def test_what_a_step_keeps(self):
        for path in ("out/a.txt", "out/b/c.txt", "out/b/.hidden", "report.html", "node_modules/x/report.html", "web/report.html", ".git/config"):
            self.put(path)
        outside = tempfile.TemporaryDirectory()
        self.addCleanup(outside.cleanup)
        with open(os.path.join(outside.name, "secret"), "w"):
            pass
        os.symlink(outside.name, os.path.join(self.room, "away"))

        def kept(*wanted):
            return sorted(os.path.relpath(path, self.room) for path in pipeline.matching(self.room, wanted))

        self.assertEqual(kept("out"), ["out/a.txt", "out/b/.hidden", "out/b/c.txt"])
        self.assertEqual(kept("out/*.txt"), ["out/a.txt"])
        self.assertEqual(kept("out/**"), ["out/a.txt", "out/b/.hidden", "out/b/c.txt"])
        self.assertEqual(kept("out/*"), ["out/a.txt", "out/b/.hidden", "out/b/c.txt"])
        self.assertEqual(kept("**/*.html"), ["report.html", "web/report.html"])
        self.assertEqual(kept("node_modules/**/*.html"), ["node_modules/x/report.html"])
        self.assertEqual(kept("report.html", "nothing.txt", "nothing/*"), ["report.html"])
        self.assertEqual(kept("away", "away/secret", "away/*", "../home"), [])
        self.assertNotIn(".git/config", kept("."))

    def run_of(self, identity, **values):
        record = {"id": identity, "queuedAt": pipeline.now_ms(), "state": "succeeded", "stages": [], **values}
        os.makedirs(os.path.join(pipeline.RUNS, identity), exist_ok=True)
        pipeline.save(record)
        return record

    def test_runs_come_newest_first(self):
        self.run_of("20260101-000000-aaaaaa", queuedAt=1)
        self.run_of("20260101-000000-bbbbbb", queuedAt=3)
        self.run_of("20260101-000000-cccccc", queuedAt=2)
        os.mkdir(os.path.join(pipeline.RUNS, "20260101-000000-dddddd"))
        self.assertEqual([each["id"][-1] for each in pipeline.records()], ["b", "c", "a"])

    def test_a_run_nobody_runs_is_lost(self):
        self.run_of("20260101-000000-aaaaaa", state="running")
        self.run_of("20260101-000000-bbbbbb", state="waiting")
        self.run_of("20260101-000000-cccccc", state="waiting", queuedAt=pipeline.now_ms() - 21_000)
        self.assertEqual({each["id"][-1]: each["state"] for each in pipeline.records()}, {"a": "lost", "b": "waiting", "c": "lost"})

    def test_what_a_lost_run_was_doing(self):
        steps = lambda *states: [{"state": state} for state in states]
        stages = [{"state": "succeeded", "steps": steps("succeeded")}, {"state": "running", "steps": steps("running", "waiting")}, {"state": "asking", "steps": []}, {"state": "waiting", "steps": steps("waiting")}]
        self.run_of("20260101-000000-aaaaaa", state="running", stages=stages)
        before = pipeline.now_ms()
        [found] = pipeline.records()
        self.assertEqual([(stage["state"], [step["state"] for step in stage["steps"]]) for stage in found["stages"]], [("succeeded", ["succeeded"]), ("lost", ["lost", "skipped"]), ("lost", []), ("skipped", ["skipped"])])
        self.assertEqual(found["message"], "The sandbox stopped before this run ended.")
        self.assertTrue(before <= found["finishedAt"] <= pipeline.now_ms())
        self.assertEqual(pipeline.record_of(found["id"]), found)

    def test_a_run_that_is_running_is_left_alone(self):
        self.run_of("20260101-000000-aaaaaa", state="running")
        self.assertIs(pipeline.is_running(), False)
        with pipeline.Locked(pipeline.RUNNING_LOCK):
            self.assertIs(pipeline.is_running(), True)
            self.assertEqual(pipeline.records()[0]["state"], "running")
        self.assertIs(pipeline.is_running(), False)

    def test_old_runs_and_their_files_go(self):
        kept = lambda size: [{"state": "succeeded", "steps": [{"state": "succeeded", "kept": {"files": 1, "bytes": size, "problem": None}}]}]
        for at, path in enumerate(["a", "a", "a", "b", "b", "a"]):
            identity = f"20260101-000000-00000{at}"
            self.run_of(identity, queuedAt=at, path=path, stages=kept(10))
            with open(pipeline.kept_in(identity, 0, 0), "w"):
                pass
        self.run_of("20260101-000000-000009", queuedAt=0, path="a", state="running", stages=kept(10))
        with mock.patch.multiple(pipeline, MOST_RUNS_EACH=3, MOST_RUNS=5, MOST_KEPT_IN_ROOM=20, is_running=lambda: True):
            pipeline.forget_old()
        left = pipeline.records()
        # The newest three of a, both of b, and the one that's running.
        self.assertEqual([each["id"][-1] for each in left], ["5", "4", "3", "2", "1", "9"])
        self.assertEqual([each["stages"][0]["steps"][0]["kept"]["bytes"] for each in left], [10, 10, 0, 0, 0, 10])
        self.assertEqual([os.path.exists(pipeline.kept_in(each["id"], 0, 0)) for each in left], [True, True, False, False, False, False])
        self.assertEqual(left[2]["stages"][0]["steps"][0]["kept"], {"files": 0, "bytes": 0, "problem": "Its files aren't kept any more, to make room for newer ones."})

    def test_only_a_run_that_is_kept_is_found(self):
        self.run_of("20260101-000000-aaaaaa")
        self.assertEqual(pipeline.record_of("20260101-000000-aaaaaa")["id"], "20260101-000000-aaaaaa")
        for identity, says in ((None, "That isn't a run."), ("../runs", "That isn't a run."), ("20260101-000000-aaaaaa\n", "That isn't a run."), ("20260101-000000-bbbbbb", "That run isn't kept any more.")):
            with self.assertRaisesRegex(pipeline.Refused, says):
                pipeline.record_of(identity)

    def printed(self, *pieces):
        self.run_of("20260101-000000-aaaaaa")
        path = os.path.join(pipeline.RUNS, "20260101-000000-aaaaaa", "0-0.log")
        log = pipeline.Log(path)
        for piece in pieces:
            log.feed(piece)
        log.close()
        with open(path, "rb") as file:
            return file.read().decode()

    def test_output_as_people_read_it(self):
        self.assertEqual(self.printed(b"\x1b[32mok\x1b[0m\r\n10%\r50%\r100%\nhalf a ", b"line\x07"), "ok\n100%\nhalf a line\n")
        self.assertEqual(len(self.printed(b"x" * 5000 + b"\n").splitlines()[-1]), pipeline.MOST_LINE_CHARS + 1)

    def test_a_lot_of_output_keeps_its_start_and_its_end(self):
        with mock.patch.object(pipeline, "MOST_LOG_BYTES", 6):
            lines = self.printed(b"".join(b"%d\n" % at for at in range(1000, 2000))).splitlines()
        self.assertEqual(lines[:3], ["1000", "… It has printed a lot. The end is shown when it's over …", "… 499 lines left out …"])
        self.assertEqual((lines[3], lines[-1], len(lines)), ("1500", "1999", 503))

    def test_reading_output_in_parts(self):
        self.printed(b"one\ntwo\nthree\n")
        ask = {"id": "20260101-000000-aaaaaa", "step": "0-0"}
        with mock.patch.object(pipeline, "LOG_CHUNK", 9):
            self.assertEqual(pipeline.log(ask), {"text": "three\n", "from": 8, "next": 14, "size": 14})
            self.assertEqual(pipeline.log({**ask, "from": 0}), {"text": "one\ntwo\n", "from": 0, "next": 8, "size": 14})
            self.assertEqual(pipeline.log({**ask, "from": 99}), {"text": "", "from": 14, "next": 14, "size": 14})
        self.assertEqual(pipeline.log({**ask, "step": "0-1"}), {"text": "", "from": 0, "next": 0, "size": 0})
        for step in (None, "0", "../run", "0-0\n"):
            with self.assertRaisesRegex(pipeline.Refused, "That isn't a step."):
                pipeline.log({**ask, "step": step})


if __name__ == "__main__":
    unittest.main()
