"""Check every skill under .claude/skills against the conventions in CLAUDE.md."""

import argparse
import re
import sys
import textwrap
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

MAX_LINES = 500
TEMPLATE_DIR = "_template"
TEMPLATE_PLACEHOLDER_NAME = "skill-name"


@dataclass(frozen=True)
class Skill:
    path: Path
    dir_name: str
    line_count: int
    frontmatter: dict[str, str] | None


@dataclass(frozen=True)
class Violation:
    path: Path
    reason: str


def parse_frontmatter(text: str) -> dict[str, str] | None:
    """Parse top-level `key: value` pairs, including `>` and `|` block scalars.

    Returns None when the opening or closing `---` line is missing.
    """
    first, *rest = text.splitlines() or [""]
    if first != "---" or "---" not in rest:
        return None
    lines = rest[: rest.index("---")]

    fields: dict[str, str] = {}
    index = 0
    while index < len(lines):
        entry = re.fullmatch(r"([^\s#:][^:]*):(?:\s+(.*))?", lines[index])
        index += 1
        if entry is None:
            continue
        key, value = entry[1].strip(), (entry[2] or "").strip()
        if re.fullmatch(r"[>|][+-]?", value):
            start = index
            while index < len(lines) and (not lines[index].strip() or lines[index][0].isspace()):
                index += 1
            fields[key] = _join_block(lines[start:index], folded=value[0] == ">")
        else:
            fields[key] = _unquote(value)
    return fields


def _join_block(lines: list[str], folded: bool) -> str:
    if folded:
        return " ".join(line.strip() for line in lines if line.strip())
    return textwrap.dedent("\n".join(lines)).strip()


def _unquote(value: str) -> str:
    if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
        return value[1:-1]
    return value


def check_file_exists(skill: Skill) -> str | None:
    return None if skill.path.is_file() else "SKILL.md not found"


def check_name_matches_directory(skill: Skill) -> str | None:
    if skill.frontmatter is None:
        return "frontmatter not found"
    name = skill.frontmatter.get("name")
    if not name:
        return "name is missing"
    expected = TEMPLATE_PLACEHOLDER_NAME if skill.dir_name == TEMPLATE_DIR else skill.dir_name
    return None if name == expected else f"name {name!r} must be {expected!r}"


def check_name_charset(skill: Skill) -> str | None:
    name = (skill.frontmatter or {}).get("name")
    if not name or re.fullmatch(r"[a-z0-9-]+", name):
        return None
    return f"name {name!r} must contain only a-z, 0-9, and hyphens"


def check_description(skill: Skill) -> str | None:
    if skill.frontmatter is None or skill.frontmatter.get("description", "").strip():
        return None
    return "description is missing or empty"


def check_line_count(skill: Skill) -> str | None:
    if skill.line_count <= MAX_LINES:
        return None
    return f"{skill.line_count} lines exceeds the {MAX_LINES}-line limit"


RULES: tuple[Callable[[Skill], str | None], ...] = (
    check_file_exists,
    check_name_matches_directory,
    check_name_charset,
    check_description,
    check_line_count,
)


def load_skill(directory: Path) -> Skill:
    path = directory / "SKILL.md"
    text = path.read_text(encoding="utf-8") if path.is_file() else ""
    return Skill(
        path=path,
        dir_name=directory.name,
        line_count=text.count("\n") + (text != "" and not text.endswith("\n")),
        frontmatter=parse_frontmatter(text),
    )


def check_skill(skill: Skill) -> list[Violation]:
    violations = []
    for rule in RULES:
        reason = rule(skill)
        if reason is None:
            continue
        violations.append(Violation(skill.path, reason))
        if rule is check_file_exists:
            break
    return violations


def validate(root: Path) -> tuple[list[Skill], list[Violation]]:
    skills_dir = root / ".claude" / "skills"
    if not skills_dir.is_dir():
        return [], [Violation(skills_dir, "skills directory not found")]
    skills = [load_skill(entry) for entry in sorted(skills_dir.iterdir()) if entry.is_dir()]
    return skills, [violation for skill in skills for violation in check_skill(skill)]


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "root",
        nargs="?",
        type=Path,
        default=Path(__file__).resolve().parents[1],
        help="repository root (default: the repository that contains this script)",
    )
    skills, violations = validate(parser.parse_args(argv).root)

    if violations:
        for violation in violations:
            print(f"{violation.path}: {violation.reason}", file=sys.stderr)
        return 1

    for skill in skills:
        print(f"checked {skill.path}")
    print(
        f"OK: {len(skills)} skill(s) checked "
        f"(name/dir match, name charset, description, <={MAX_LINES} lines)"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
