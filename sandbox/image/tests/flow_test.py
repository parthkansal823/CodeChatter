"""What the Flow tool says of a trained model an AutoML recipe kept (flow.py's kept_model). The room's own code writes the note about it, so a note can say anything."""
import json
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
import flow  # noqa: E402

NOTE = {"target": "bought", "features": ["visits", "area"], "task": "classification", "kind": "lgbm", "score": 0.92, "rows": 225, "at": 1798456012801}


class AKeptModel(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        flow.MODELS = self.folder.name

    def kept(self, note, name="will_buy", model=True):
        with open(os.path.join(flow.MODELS, f"{name}.json"), "w", encoding="utf-8") as file:
            file.write(note if isinstance(note, str) else json.dumps(note))
        if model:
            open(os.path.join(flow.MODELS, f"{name}.joblib"), "wb").close()
        return flow.kept_model(name)

    def test_what_it_says(self):
        self.assertEqual(self.kept(NOTE), NOTE)
        self.assertEqual(self.kept({**NOTE, "task": "regression", "score": 3})["task"], "regression")

    def test_none_without_both_files(self):
        self.assertIsNone(flow.kept_model("nothing"))
        self.assertIsNone(self.kept(NOTE, name="noted_only", model=False))

    def test_a_note_that_isnt_one(self):
        for note in ("{", "[]", "3", {}, {**NOTE, "target": 5}, {**NOTE, "features": "visits"}, {**NOTE, "features": [1]}, {**NOTE, "features": None}):
            self.assertIsNone(self.kept(note), note)

    def test_the_rest_of_a_note_is_left_out_when_it_is_odd(self):
        odd = self.kept('{"target": "bought", "features": ["a"], "task": "magic", "kind": null, "score": NaN, "rows": true, "at": "today"}')
        self.assertEqual(odd, {"target": "bought", "features": ["a"], "task": "classification", "kind": "", "score": None, "rows": None, "at": None})

    def test_a_long_note_is_cut(self):
        long = self.kept({**NOTE, "target": "x" * 900, "features": [f"column_{at}" for at in range(900)], "kind": "\x1b[31mred"})
        self.assertEqual(len(long["target"]), 200)
        self.assertEqual(len(long["features"]), flow.MOST_FEATURES)
        self.assertEqual(long["kind"], "red")


if __name__ == "__main__":
    unittest.main()
