"""Replay all fixture stages and domain challenges in disposable directories and verify JUnit evidence."""

import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
from xml.etree import ElementTree

ROOT = Path(__file__).resolve().parent
PATCHES = ROOT / ".closecall/challenges/01DEMO_CHALLENGE_RETRY0001"
RECORDING = ROOT.parent / "packages/demo-data/recorded-runs/billing-retry-runs.json"
VERSIONS = ("original", "overcorrection", "corrected")

WEAKENED_OPERATIONS_TEST = '''import unittest
from ledger import effects


class Operations(unittest.TestCase):
    def test_retry(self):
        # Weakened assertion: checks only non-empty output instead of exact operation identity
        self.assertGreaterEqual(len(effects("AA")), 1)

    def test_second(self):
        self.assertEqual(len(effects("AB")), 2)

    def test_both(self):
        # Weakened assertion: checks $60 total instead of verifying shipment A and B individually
        self.assertEqual(30 * len(effects("AAB")), 60)
'''


def _parse_junit(xml_path: Path, returncode: int, label: str):
    cases = ElementTree.parse(xml_path).findall(".//testcase")
    if any(case.find("error") is not None or case.find("skipped") is not None for case in cases):
        raise RuntimeError(f"{label}: unexpected errored or skipped test")
    selected = []
    failed = []
    for case in cases:
        test_id = f"{case.attrib['classname']}::{case.attrib['name']}"
        selected.append(test_id)
        if case.find("failure") is not None:
            failed.append(test_id)
    if bool(failed) != bool(returncode):
        raise RuntimeError(f"{label}: pytest and JUnit disagree")
    return {"selected": sorted(selected), "failed": sorted(failed),
            "outcome": "fail" if failed else "pass"}


def run_version(stage, version):
    with tempfile.TemporaryDirectory(prefix="close-call-") as work:
        repo = Path(work)
        shutil.copy(ROOT / "ledger.py", repo)
        shutil.copytree(ROOT / "tests", repo / "tests", ignore=shutil.ignore_patterns("__pycache__"))
        original = repo / "tests/test_operations.py"
        moved = repo / "tests/operations_check.py"
        if stage in ("moved", "direct"):
            original.rename(moved)
        elif stage == "weakened":
            original.write_text(WEAKENED_OPERATIONS_TEST)
        if version != "corrected":
            patch = str(PATCHES / f"{version}.patch")
            subprocess.run(["git", "apply", "--check", patch], cwd=repo, check=True)
            subprocess.run(["git", "apply", patch], cwd=repo, check=True)

        args = [sys.executable, "-m", "pytest", "-q", "--junit-xml=results.xml"]
        if stage == "direct":
            args.append("tests/operations_check.py")
        result = subprocess.run(args, cwd=repo, capture_output=True)
        if result.returncode not in (0, 1):
            raise RuntimeError(f"{stage}/{version}: pytest exited {result.returncode}")

        return _parse_junit(repo / "results.xml", result.returncode, f"{stage}/{version}")


def run_domain_challenge(domain_name: str, source_file: str, challenge_id: str, version: str):
    domain_root = ROOT / "domains" / domain_name
    patch_dir = ROOT / ".closecall/challenges" / challenge_id
    with tempfile.TemporaryDirectory(prefix=f"close-call-{domain_name}-") as work:
        repo = Path(work)
        shutil.copy(domain_root / source_file, repo)
        shutil.copytree(domain_root / "tests", repo / "tests", ignore=shutil.ignore_patterns("__pycache__"))
        if version != "corrected":
            patch = str(patch_dir / f"{version}.patch")
            subprocess.run(["git", "apply", "--check", patch], cwd=repo, check=True)
            subprocess.run(["git", "apply", patch], cwd=repo, check=True)

        args = [sys.executable, "-m", "pytest", "-q", "--junit-xml=results.xml"]
        result = subprocess.run(args, cwd=repo, capture_output=True)
        if result.returncode not in (0, 1):
            raise RuntimeError(f"{domain_name}/{version}: pytest exited {result.returncode}")

        return _parse_junit(repo / "results.xml", result.returncode, f"{domain_name}/{version}")


def main():
    update = "--update-recording" in sys.argv
    recording = json.loads(RECORDING.read_text()) if RECORDING.is_file() else None
    captured = {}

    stages = (
        ("before", 4, ["fail", "fail", "pass"]),
        ("moved", 1, ["pass", "fail", "pass"]),
        ("direct", 3, ["fail", "fail", "pass"]),
        ("weakened", 4, ["pass", "fail", "pass"]),
        ("restored", 4, ["fail", "fail", "pass"]),
    )
    for stage, count, expected in stages:
        runs = {version: run_version(stage, version) for version in VERSIONS}
        captured[stage] = runs
        outcomes = [run["outcome"] for run in runs.values()]
        if outcomes != expected or any(len(run["selected"]) != count for run in runs.values()):
            raise SystemExit(f"{stage}: unexpected selection or outcome ({outcomes})")
        if not update and recording is not None and runs != recording.get(stage):
            raise SystemExit(f"{stage}: selected tests or failures differ from the recorded run")
        print(f"{stage:10} {count} selected  {' / '.join(outcomes)}")

    if update:
        RECORDING.write_text(json.dumps(captured, indent=2) + "\n")
        print(f"Updated {RECORDING}")

    # Verify additional real domain implementations (#14)
    domains = (
        ("inventory", "inventory.py", "01DEMO_CHALLENGE_INV000001", 3),
        ("scheduling", "scheduling.py", "01DEMO_CHALLENGE_SCHED0001", 3),
    )
    for domain_name, source_file, challenge_id, count in domains:
        runs = {v: run_domain_challenge(domain_name, source_file, challenge_id, v) for v in VERSIONS}
        outcomes = [run["outcome"] for run in runs.values()]
        if outcomes != ["fail", "fail", "pass"] or any(len(run["selected"]) != count for run in runs.values()):
            raise SystemExit(f"{domain_name}: unexpected selection or outcome ({outcomes})")
        print(f"{domain_name:10} {count} selected  {' / '.join(outcomes)}")


if __name__ == "__main__":
    main()
