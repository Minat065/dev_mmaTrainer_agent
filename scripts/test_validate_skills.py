import contextlib
import io
import tempfile
import unittest
from pathlib import Path

from validate_skills import main, parse_frontmatter

VALID = "---\nname: fight-plan\ndescription: Plans a fight.\n---\n\n# Fight plan\n"

FOLDED = """\
---
name: fight-plan
description: >-
  First sentence.
  Second sentence.
argument-hint: "[fighter] [target: opponent]"
---
"""


def write_skill(root: Path, dir_name: str, text: str) -> Path:
    path = root / ".claude" / "skills" / dir_name / "SKILL.md"
    path.parent.mkdir(parents=True)
    path.write_text(text, encoding="utf-8")
    return path


def run(root: Path) -> tuple[int, str, str]:
    stdout, stderr = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
        code = main([str(root)])
    return code, stdout.getvalue(), stderr.getvalue()


def text_with_lines(count: int) -> str:
    return VALID + "x\n" * (count - VALID.count("\n"))


class ValidateSkillsTest(unittest.TestCase):
    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)

    def assert_passes(self, *paths: Path) -> None:
        code, stdout, stderr = run(self.root)
        self.assertEqual((code, stderr), (0, ""))
        for path in paths:
            self.assertIn(str(path), stdout)

    def assert_fails_once_per_path(self, *paths: Path) -> None:
        code, _, stderr = run(self.root)
        self.assertEqual(code, 1)
        reported = [line.partition(": ")[0] for line in stderr.splitlines()]
        self.assertEqual(reported, [str(path) for path in paths])

    def test_valid_skill_passes(self) -> None:
        self.assert_passes(write_skill(self.root, "fight-plan", VALID))

    def test_name_that_differs_from_directory_fails(self) -> None:
        self.assert_fails_once_per_path(write_skill(self.root, "weight-cut", VALID))

    def test_name_with_invalid_characters_fails_even_when_it_matches_directory(self) -> None:
        text = VALID.replace("fight-plan", "My_Skill")
        self.assert_fails_once_per_path(write_skill(self.root, "My_Skill", text))

    def test_missing_name_fails(self) -> None:
        text = VALID.replace("name: fight-plan\n", "")
        self.assert_fails_once_per_path(write_skill(self.root, "fight-plan", text))

    def test_missing_description_fails(self) -> None:
        text = VALID.replace("description: Plans a fight.\n", "")
        self.assert_fails_once_per_path(write_skill(self.root, "fight-plan", text))

    def test_empty_description_fails(self) -> None:
        for description in ("description:", 'description: "  "', "description: >-"):
            with self.subTest(description), tempfile.TemporaryDirectory() as directory:
                self.root = Path(directory)
                text = VALID.replace("description: Plans a fight.", description)
                self.assert_fails_once_per_path(write_skill(self.root, "fight-plan", text))

    def test_500_lines_passes(self) -> None:
        self.assert_passes(write_skill(self.root, "fight-plan", text_with_lines(500)))

    def test_501_lines_fails(self) -> None:
        self.assert_fails_once_per_path(
            write_skill(self.root, "fight-plan", text_with_lines(501))
        )

    def test_501st_line_without_trailing_newline_fails(self) -> None:
        text = text_with_lines(500) + "x"
        self.assert_fails_once_per_path(write_skill(self.root, "fight-plan", text))

    def test_folded_description_passes(self) -> None:
        self.assert_passes(write_skill(self.root, "fight-plan", FOLDED))

    def test_folded_description_joins_lines_with_spaces(self) -> None:
        self.assertEqual(
            parse_frontmatter(FOLDED),
            {
                "name": "fight-plan",
                "description": "First sentence. Second sentence.",
                "argument-hint": "[fighter] [target: opponent]",
            },
        )

    def test_template_directory_with_placeholder_name_passes(self) -> None:
        text = VALID.replace("fight-plan", "skill-name")
        self.assert_passes(write_skill(self.root, "_template", text))

    def test_placeholder_name_outside_template_directory_fails(self) -> None:
        text = VALID.replace("fight-plan", "skill-name")
        self.assert_fails_once_per_path(write_skill(self.root, "fight-plan", text))

    def test_missing_frontmatter_fails(self) -> None:
        self.assert_fails_once_per_path(write_skill(self.root, "fight-plan", "# Fight plan\n"))

    def test_unclosed_frontmatter_fails(self) -> None:
        text = "---\nname: fight-plan\ndescription: Plans a fight.\n"
        self.assert_fails_once_per_path(write_skill(self.root, "fight-plan", text))

    def test_directory_without_skill_file_fails(self) -> None:
        directory = self.root / ".claude" / "skills" / "fight-plan"
        directory.mkdir(parents=True)
        self.assert_fails_once_per_path(directory / "SKILL.md")

    def test_missing_skills_directory_fails(self) -> None:
        self.assert_fails_once_per_path(self.root / ".claude" / "skills")

    def test_empty_skills_directory_passes(self) -> None:
        (self.root / ".claude" / "skills").mkdir(parents=True)
        self.assert_passes()

    def test_every_invalid_skill_is_reported_and_valid_ones_are_not(self) -> None:
        write_skill(self.root, "fight-plan", VALID)
        first = write_skill(self.root, "a-skill", VALID)
        last = write_skill(self.root, "z-skill", VALID)
        self.assert_fails_once_per_path(first, last)

    def test_this_repository_passes(self) -> None:
        self.root = Path(__file__).resolve().parents[1]
        self.assert_passes()


if __name__ == "__main__":
    unittest.main()
