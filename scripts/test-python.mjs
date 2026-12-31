// The sandbox's Python (sandbox/image/tests), in the sandbox's own image, which has the right Python, Node and YAML. What the tests need is fetched
// for the run, by its version. The image: SANDBOX_IMAGE, or codechatter-sandbox:dev (`pnpm sandbox:build`).
//
//   pnpm test:python             pipeline.py's, flow.py's, gradle's, flutter's and android.py's tests, and made-up input (Hypothesis)
//   pnpm test:python --mutants   changes pipeline.py in some 1,500 small ways (mutmut) and sees how many its tests notice: two minutes. With --show, which ones they don't
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
/** Of what the tests run at all. The rest is running real commands, which apps/runner/test/pipelines.e2e.mjs does. */
const LEAST_NOTICED = 85;

const fetched = (...packages) => `pip install --quiet --disable-pip-version-check --no-warn-conflicts --break-system-packages --target /tmp/with ${packages.join(" ")} && export PYTHONPATH=/tmp/with PYTHONDONTWRITEBYTECODE=1`;

const tests = `${fetched("hypothesis==6.179.0")} && cd /tmp && python3 /repo/sandbox/image/tests/pipeline_test.py && python3 /repo/sandbox/image/tests/flow_test.py && python3 /repo/sandbox/image/tests/android_test.py && python3 /repo/sandbox/image/tests/gradle_test.py && python3 /repo/sandbox/image/tests/flutter_test.py && python3 /repo/sandbox/image/tests/warm_gradle_test.py && python3 /repo/sandbox/image/tests/made_up_test.py`;

const mutants = `${fetched("mutmut==3.10.0", "pytest==9.0.2")} && mkdir -p /tmp/work/tests && cd /tmp/work && cp /repo/sandbox/image/pipeline.py . && cp /repo/sandbox/image/tests/pipeline_test.py tests/test_pipeline.py
printf '[mutmut]\\nsource_paths=pipeline.py\\npytest_add_cli_args_test_selection=tests/\\nmutate_only_covered_lines=true\\n' > setup.cfg
python3 -m mutmut run --max-children $(( $(nproc) * 3 / 4 + 1 )) > run.log 2>&1 || { tail -c 3000 run.log; exit 1; }
${process.argv.includes("--show") ? `for one in $(python3 -m mutmut results | grep survived | cut -d: -f1); do echo "== $one"; python3 -m mutmut show $one 2>/dev/null | grep -E '^[-+][^-+]'; done` : ""}
python3 -m mutmut export-cicd-stats > /dev/null
python3 -c "
import json, sys
found = json.load(open('mutants/mutmut-cicd-stats.json'))
noticed, missed = found['killed'] + found['timeout'], found['survived'] + found['suspicious']
share = 100 * noticed / max(1, noticed + missed)
print(f'{noticed} of {noticed + missed} changes noticed: {share:.1f}% (at least ${LEAST_NOTICED}%)')
sys.exit(share < ${LEAST_NOTICED})
"`;

const { status } = spawnSync("docker", ["run", "--rm", "-v", `${root}:/repo:ro`, "--entrypoint", "bash", process.env.SANDBOX_IMAGE ?? "codechatter-sandbox:dev", "-c", process.argv.includes("--mutants") ? mutants : tests], { stdio: "inherit" });
process.exit(status ?? 1);
