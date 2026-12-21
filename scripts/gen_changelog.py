#!/usr/bin/env -S sh -c 'exec "$(dirname "$0")/python" "$0" "$@"'
"""
gen_changelog.py - lists the commits since the last release, as raw notes for
writing the next CHANGELOG.md entry. It never edits CHANGELOG.md.

CHANGELOG.md is written by hand for people downloading the app: a line or
two per version in plain words (what is new, better, fixed). Commit messages
are written for developers, so they are the source material, not the text.

Usage:
    scripts/gen_changelog.py              # commits since the last tag
    scripts/gen_changelog.py --all-types  # also docs/chore/ci/refactor commits

Release steps: run this, write a short user-facing entry at the top of
CHANGELOG.md from it, commit, then `git flow release finish`.
"""

import argparse
import pathlib
import re
import subprocess
import sys

REPO_ROOT = pathlib.Path(__file__).resolve().parent.parent

# Conventional-commit type -> section heading, in the order sections appear.
SECTION_FOR_TYPE = {
    "feat": "Features",
    "fix": "Fixes",
    "perf": "Performance",
    "docs": "Documentation",
    "refactor": "Maintenance",
    "chore": "Maintenance",
    "ci": "Maintenance",
    "build": "Maintenance",
    "test": "Maintenance",
    "style": "Maintenance",
}
SECTION_ORDER = ["Features", "Fixes", "Performance", "Documentation", "Maintenance", "Other changes"]

# "feat(reef): add boat" -> type "feat", scope "reef", text "add boat"
CONVENTIONAL_SUBJECT = re.compile(r"^(?P<type>[a-z]+)(?:\((?P<scope>[^)]*)\))?!?:\s*(?P<text>.+)$")




def git(*args):
    return subprocess.run(["git", *args], cwd=REPO_ROOT, check=True,
                          capture_output=True, text=True).stdout


def plain_text(text):
    """Repo style: no em dashes or ellipsis characters anywhere."""
    return text.replace("\u2014", "-").replace("\u2013", "-").replace("\u2026", "...").strip()


def tags_oldest_first():
    lines = git("for-each-ref", "--sort=creatordate",
                "--format=%(refname:short)\t%(creatordate:short)\t%(objecttype)\t%(contents:subject)",
                "refs/tags").splitlines()
    tags = []
    for line in lines:
        name, date, object_type, message = (line.split("\t") + ["", "", ""])[:4]
        # A lightweight tag has no message: git returns the commit's subject
        # instead, which the commit list already shows. Only annotated tags
        # ("tag" objects) carry a real release summary.
        summary = plain_text(message) if object_type == "tag" else ""
        tags.append({"name": name, "date": date, "message": summary})
    return tags


def commit_subjects(revision_range):
    output = git("log", "--no-merges", "--format=%s", revision_range)
    return [plain_text(subject) for subject in output.splitlines() if subject.strip()]


def section_of(subject):
    match = CONVENTIONAL_SUBJECT.match(subject)
    if match and match.group("type") in SECTION_FOR_TYPE:
        return SECTION_FOR_TYPE[match.group("type")]
    return "Other changes"


def group_by_section(subjects):
    sections = {}
    for subject in subjects:
        match = CONVENTIONAL_SUBJECT.match(subject)
        if match and match.group("type") in SECTION_FOR_TYPE:
            section = SECTION_FOR_TYPE[match.group("type")]
            scope = match.group("scope")
            line = f"**{scope}:** {match.group('text')}" if scope else match.group("text")
        else:
            section = "Other changes"
            line = subject
        sections.setdefault(section, []).append(line)
    return sections


def render_release(title, date, summary, subjects):
    lines = [f"## {title}" + (f" - {date}" if date else ""), ""]
    if summary:
        lines += [f"_{summary}_", ""]
    if not subjects:
        lines += ["No code changes (tag only).", ""]
        return lines
    sections = group_by_section(subjects)
    for section in SECTION_ORDER:
        if section in sections:
            lines.append(f"### {section}")
            lines += [f"- {entry}" for entry in sections[section]]
            lines.append("")
    return lines


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--all-types", action="store_true",
                        help="include documentation and maintenance commits")
    options = parser.parse_args()

    tags = tags_oldest_first()
    last_tag = tags[-1]["name"] if tags else None
    subjects = commit_subjects(f"{last_tag}..HEAD" if last_tag else "HEAD")
    if not options.all_types:
        user_facing = {"Features", "Fixes", "Performance", "Other changes"}
        subjects = [s for s in subjects if section_of(s) in user_facing]
    if not subjects:
        print(f"No user-facing commits since {last_tag}.")
        return 0
    print(f"Commits since {last_tag} (raw notes; summarise them for users in CHANGELOG.md):\n")
    print("\n".join(render_release("Next", "", "", subjects)[1:]).strip())
    return 0


if __name__ == "__main__":
    sys.exit(main())
