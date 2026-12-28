"""
Made-up input for the Pipelines tool's side in the sandbox (pipeline.py), with Hypothesis: files nobody would write, and a .env read by the same
rules as Run's, which are in TypeScript (packages/contracts/src/env-file.ts) and asked here through Node. scripts/test-python.mjs runs this in
the sandbox's own image, with the repository at /repo.
"""
import io
import json
import os
import subprocess
import sys
import tempfile
import unittest

from hypothesis import HealthCheck, example, given, settings, strategies as st

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import pipeline  # noqa: E402

settings.register_profile("all", max_examples=600, deadline=None, suppress_health_check=[HealthCheck.too_slow])
settings.load_profile("all")

SPACE = ["\n", "\r", "\t", " ", "\u00a0", "\u2028", "\ufeff", "\x1c", "\x85"]
ENV_BITS = ["A", "B_1", "=", '"', "'", "`", "#", "\\", "\\n", "$", "export ", "x y", "é", "🔑", "\0", *SPACE]
env_text = st.lists(st.sampled_from(ENV_BITS), max_size=30).map("".join)

NODE = """
import { createInterface } from "node:readline";
import { readEnv } from "/repo/packages/contracts/src/env-file.ts";
for await (const line of createInterface({ input: process.stdin })) console.log(JSON.stringify(readEnv(JSON.parse(line)).map(({ name, value }) => [name, value])));
"""


class Env(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.node = subprocess.Popen(["node", "--no-warnings", "--input-type=module", "-e", NODE], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, encoding="utf-8")

    @classmethod
    def tearDownClass(cls):
        cls.node.stdin.close()
        cls.node.stdout.close()
        cls.node.wait()

    def as_run_has_it(self, source):
        self.node.stdin.write(json.dumps(source) + "\n")
        self.node.stdin.flush()
        return {name: value.replace("\0", "") for name, value in json.loads(self.node.stdout.readline())}

    @given(env_text)
    @example('A="one\\ntwo" # said\nB=\'x\nexport C = y # z')
    @example("A=1\r\nB=2\rC=3")
    def test_a_pipeline_and_run_read_the_same(self, source):
        self.assertEqual(pipeline.read_env(source), self.as_run_has_it(source))


words = st.lists(st.sampled_from(["a", "B", "1", ".", "/", "..", "*", " ", "\n", "é", "~", "-", "\0", "$"]), max_size=12).map("".join)
# Mostly right, so that what's beside it is read too.
named = st.one_of(st.sampled_from(["Build", "npm test"]), words)
anything = st.recursive(st.one_of(st.none(), st.booleans(), st.integers(), st.floats(), words), lambda inner: st.one_of(st.lists(inner, max_size=3), st.dictionaries(words, inner, max_size=3)), max_leaves=8)


def some(keys, of=anything):
    """A mapping with some of these keys, each with nearly anything under it."""
    return st.fixed_dictionaries({}, optional={key: of for key in keys})


likely = {
    "name": named, "run": named, "in": words, "keep": st.one_of(words, st.lists(words, max_size=12)), "ask": words, "optional": st.sampled_from(["yes", "no", "maybe"]),
    "timeout": st.sampled_from(["0", "0.1", "5", "1e3", "nan", "inf", "-1", "x"]), "retry": st.sampled_from(["0", "1", "3", "1.5", "4", "nan", "1_0", "٣"]),
    "when": st.sampled_from(["push", "failed", "push, passed", "", "no"]), "env": st.dictionaries(words, words, max_size=3),
}
step = st.fixed_dictionaries({"run": named}, optional={key: st.one_of(likely[key], likely[key], anything) for key in ("name", "in", "keep", "optional", "timeout", "retry", "env")})
# One setting at a time, beside what's right: with several, one of them is nearly always refused, and hides the rest.
alone = st.sampled_from(sorted(likely)).flatmap(lambda key: likely[key].map(lambda value: {"name": "Build", "run": "npm test", key: value}))
stage = st.one_of(alone, st.fixed_dictionaries({"name": named, "run": named}, optional={key: likely[key] for key in likely if key not in ("name", "run")}), st.fixed_dictionaries({"name": named, "steps": st.lists(step, max_size=3)}), some(likely))
whole = st.fixed_dictionaries({"stages": st.lists(stage, max_size=3)}, optional={"finally": st.lists(stage, max_size=2), "name": named, "env": likely["env"], "timeout": likely["timeout"], "on": some(["schedule", "timezone", "commit", "push", "files", "chat"], st.one_of(words, st.lists(words, max_size=2)))})


def with_setting(**setting):
    return {"stages": [{"name": "Build", "run": "npm test", **setting}]}


class Files(unittest.TestCase):
    def read(self, source):
        try:
            return pipeline.pipeline_of(source, "fallback")
        except pipeline.Problem as problem:
            self.assertTrue(str(problem).strip())
            return None

    @given(st.one_of(st.text(max_size=60), st.lists(st.sampled_from(["stages:", "- ", "name: a", "run: b", "\n", "  ", "&a", "*a", "<<: *a", "!!python/object:os.system ", "{", "[", "|", ">", '"', "? ", "\t", "%"]), max_size=20).map("".join)))
    def test_any_text_is_a_pipeline_or_says_why_not(self, source):
        self.read(source)

    # Mistakes it has made, tried every time.
    @example(with_setting(retry="1.5"))
    @example(with_setting(retry="nan"))
    @example(with_setting(timeout="nan"))
    @example(with_setting(run="a\0b"))
    @example(with_setting(keep=["a\0b"]))
    @example(with_setting(env={"A\n": "1"}))
    @example(with_setting(env={"A": "\0"}))
    @example(with_setting(when={"push": "yes"}))
    @given(st.one_of(alone.map(lambda one: {"stages": [one]}), whole, anything))
    def test_what_comes_out_can_be_run(self, value):
        # JSON is YAML, and every value is read as text anyway.
        found = self.read(json.dumps(value, ensure_ascii=False))
        if not found:
            return
        self.assertTrue(1 <= found["timeout"] <= pipeline.MOST_MINUTES)
        for at in found["stages"]:
            self.assertTrue(at["name"])
            self.assertFalse(at["ask"] and at["last"])
            self.assertTrue(at["steps"] or at["ask"])
            for each in at["steps"]:
                self.assertTrue(each["run"].strip() and each["name"])
                self.assertIsInstance(each["retry"], int)
                self.assertIn(each["retry"], range(pipeline.MOST_RETRIES + 1))
                for path in [each["in"], *each["keep"]]:
                    self.assertTrue(os.path.normpath(os.path.join("/workspace/x", path)).startswith("/workspace/x"), path)
                    self.assertNotIn("\0", path)
                for name, set_to in each["env"].items():
                    self.assertRegex(name, r"\A[A-Za-z_][A-Za-z0-9_]*\Z")
                    self.assertNotIn("\0", set_to)
                self.assertNotIn("\0", each["run"])

    @example("\n", "20260101-000000-abcdef")
    @example("\n", "0-1")
    @given(words, st.sampled_from(["20260101-000000-abcdef", "0-1"]))
    def test_an_id_is_only_an_id(self, more, identity):
        for rule in (pipeline.RUN_ID, pipeline.STEP_ID, pipeline.NAME):
            found = rule.match(identity + more)
            if found:
                self.assertEqual(found[0], identity + more)


class Logs(unittest.TestCase):
    printed = st.lists(st.sampled_from([b"a line", b"\n", b"\r", b"\r\n", b"\x1b[31m", b"\x1b[0m", b"\x1b]0;title\x07", b"\x00", "é🔑".encode(), b"\xff", b"50%\r"]), max_size=25).map(b"".join)

    def kept(self, pieces):
        with tempfile.TemporaryDirectory() as folder:
            path = os.path.join(folder, "log")
            log = pipeline.Log(path)
            for piece in pieces:
                log.feed(piece)
            log.close()
            with open(path, "rb") as file:
                return file.read()

    @given(printed, st.lists(st.integers(0, 80), max_size=5))
    def test_says_the_same_however_it_arrives(self, data, cuts):
        places = sorted({min(cut, len(data)) for cut in cuts} | {0, len(data)})
        kept = self.kept([data[a:b] for a, b in zip(places, places[1:])])
        self.assertEqual(kept, self.kept([data]))
        shown = kept.decode("utf-8")
        self.assertNotRegex(shown, r"[\x00-\x08\x0b-\x1f\x7f]")

    @given(printed, st.integers(1, 40))
    def test_comes_whole_in_parts(self, data, chunk):
        with tempfile.TemporaryDirectory() as home:
            before, limit = pipeline.RUNS, pipeline.LOG_CHUNK
            pipeline.RUNS, pipeline.LOG_CHUNK = home, chunk
            try:
                identity = "20260101-000000-abcdef"
                os.mkdir(os.path.join(home, identity))
                with open(os.path.join(home, identity, "run.json"), "w") as file:
                    json.dump({"id": identity, "stages": []}, file)
                with open(os.path.join(home, identity, "0-0.log"), "wb") as file:
                    file.write(data)
                at, all_of_it = 0, 0
                while True:
                    part = pipeline.log({"id": identity, "step": "0-0", "from": at})
                    self.assertEqual(part["from"], at)
                    self.assertGreaterEqual(part["next"], at)
                    if part["next"] == at:
                        break
                    all_of_it += part["next"] - at
                    at = part["next"]
                self.assertEqual(all_of_it, len(data))
            finally:
                pipeline.RUNS, pipeline.LOG_CHUNK = before, limit


if __name__ == "__main__":
    unittest.main()
