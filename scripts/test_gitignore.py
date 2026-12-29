"""Check that athlete data paths are ignored and their public templates are not.

The rule lives in .gitignore. The reason lives in docs/COACHING_LAYER.md section 4.
"""

import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

MUST_BE_IGNORED = (
    "profile.md",
    "coaching/goal.md",
    "coaching/strategy.md",
    "coaching/program.md",
    "coaching/corrections.md",
    "coaching/knowledge-base.md",
    "coaching/baselines.md",
    "coaching/weeks/2026-W01.md",
    "coaching/logs/checkin/2026-01.md",
    "coaching/logs/training/2026-01.md",
    "coaching/research/rotation.md",
    "coaching/research/log.md",
    "coaching/research/queue.md",
    "inputs/coaching/heart-rate-note.md",
    # The app (docs/APP.md section 7) writes its runtime state here.
    "coaching/app/schedule.json",
    "coaching/app/runs/2026-01-01-morning.json",
    "coaching/app/relay.json",
    "coaching/app/relay.lock",
    # The domain model (docs/DOMAIN.md section 5) adds athlete-facing JSON here.
    "coaching/days/2026-01-01.json",
    "coaching/weeks/2026-W01.json",
    "coaching/app/jobs/2026-01-01-plan.json",
    "coaching/app/threads/2026-01-01-day.json",
    "app/node_modules/marked/package.json",
)

MUST_BE_PUBLIC = (
    "profile.example.md",
    "coaching/README.md",
    "app/package.json",
    "app/fixtures/coaching-daily-plan.md",
)


def is_ignored(path: str) -> bool:
    # --no-index applies the ignore rules even to paths that are already tracked,
    # so the test checks the rules themselves, not the current index.
    result = subprocess.run(
        ["git", "check-ignore", "-q", "--no-index", path],
        cwd=ROOT,
        capture_output=True,
        check=False,
    )
    if result.returncode not in (0, 1):
        raise RuntimeError(result.stderr.decode("utf-8", errors="replace"))
    return result.returncode == 0


class GitignoreTest(unittest.TestCase):
    def test_athlete_data_paths_are_ignored(self) -> None:
        for path in MUST_BE_IGNORED:
            with self.subTest(path):
                self.assertTrue(is_ignored(path), f"{path} must be ignored")

    def test_public_templates_are_not_ignored(self) -> None:
        for path in MUST_BE_PUBLIC:
            with self.subTest(path):
                self.assertFalse(is_ignored(path), f"{path} must not be ignored")

    def test_public_templates_exist(self) -> None:
        for path in MUST_BE_PUBLIC:
            with self.subTest(path):
                self.assertTrue((ROOT / path).is_file(), f"{path} must exist")


if __name__ == "__main__":
    unittest.main()
