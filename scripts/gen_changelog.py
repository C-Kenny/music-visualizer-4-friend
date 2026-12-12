#!/usr/bin/env python3
"""
gen_changelog.py - builds CHANGELOG.md from git tags and commit messages.

Each release section lists the commits between that tag and the one before
it, grouped by their conventional-commit type (feat, fix, perf, ...). The
release's tag message, when it says more than "Release X", is shown as the
summary line. Commits not yet in any tag go under "Unreleased".

Usage:
    scripts/gen_changelog.py                 # rewrite CHANGELOG.md
    scripts/gen_changelog.py --next 2.7.0    # in a release branch: label the
                                             # unreleased commits as 2.7.0, today

Git flow: run with --next VERSION on the release (or hotfix) branch, commit
CHANGELOG.md, then `git flow release finish`. The tag does not exist yet at
that point, which is what --next is for.

There is deliberately no --check for CI: the changelog lists commits up to
HEAD, so committing CHANGELOG.md itself always makes it one commit behind.
Regenerate it at release time instead.
"""

import argparse
import datetime
import pathlib
import re
import subprocess
import sys

REPO_ROOT = pathlib.Path(__file__).resolve().parent.parent
CHANGELOG_PATH = REPO_ROOT / "CHANGELOG.md"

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

# Tag messages that only repeat the version say nothing worth showing.
EMPTY_TAG_MESSAGE = re.compile(r"^((release|hotfix)\s*)?(v?[\d.]+\s*)*$", re.IGNORECASE)

HEADER = """# Changelog

All notable changes to this project, newest first. Generated from git tags
and commit messages by `scripts/gen_changelog.py` - edit commit messages, not
this file. Versions are git tags (bare `X.Y.Z` since 2.3, `vX.Y.Z` before).
"""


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


def build_changelog(next_version=None):
    tags = tags_oldest_first()
    releases = []  # newest first, built below
    previous_tag = None
    for tag in tags:
        revision_range = f"{previous_tag}..{tag['name']}" if previous_tag else tag["name"]
        summary = tag["message"]
        version = "v?" + re.escape(tag["name"].lstrip("v"))
        # git flow adds the tag name on its own line, which reads as a trailing
        # " 2.6.0"; also drop a leading "Release 2.6.0 - " that repeats the heading.
        summary = re.sub(rf"\s+{version}$", "", summary)
        summary = re.sub(rf"^((release|hotfix)(\s+version)?\s+)?{version}\s*[-:]\s*", "", summary, flags=re.IGNORECASE)
        if EMPTY_TAG_MESSAGE.match(summary) or summary.lower().startswith("merge"):
            summary = ""
        releases.append(render_release(tag["name"], tag["date"], summary, commit_subjects(revision_range)))
        previous_tag = tag["name"]

    unreleased = commit_subjects(f"{previous_tag}..HEAD") if previous_tag else []
    if unreleased:
        if next_version:
            title, date = next_version, datetime.date.today().isoformat()
        else:
            title, date = "Unreleased", ""
        releases.append(render_release(title, date, "", unreleased))

    lines = [HEADER]
    for release in reversed(releases):
        lines += release
    return "\n".join(lines).rstrip() + "\n"


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--next", metavar="VERSION", help="label unreleased commits as this version")
    options = parser.parse_args()

    CHANGELOG_PATH.write_text(build_changelog(options.next))
    print(f"Wrote {CHANGELOG_PATH.relative_to(REPO_ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
