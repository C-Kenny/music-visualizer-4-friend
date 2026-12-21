#!/usr/bin/env -S sh -c 'exec "$(dirname "$0")/python" "$0" "$@"'
"""
check_reserved_names.py - fails if any .pde file uses a Java "contextual"
keyword as a variable, parameter or method name.

Why this exists: plain Java (javac) accepts names like `record` or `to`, but
Processing parses .pde files with its own grammar first, and that grammar
treats some of these words as reserved. Worse, it differs between Processing
versions: `void record(...)` compiled on 4.5.8 locally but broke CI on 4.5.2
("Syntax Error - Error on parameter or method declaration near metrics.record(").
A local variable named `to` broke the same way earlier.

This is a fast text check (no window, no compile), so it can run before the
smoke test in the pre-push hook and in CI.

Usage:
    scripts/check_reserved_names.py            # scan Music_Visualizer_CK/, exit 1 on hits
    scripts/check_reserved_names.py FILE ...   # scan only these files

To allow one line on purpose, end it with the comment:  // reserved-ok
"""

import pathlib
import re
import sys

SKETCH_FOLDER = pathlib.Path(__file__).resolve().parent.parent / "Music_Visualizer_CK"

# Words Java reserves only in some positions (records, var, switch
# expressions, sealed classes, module-info files). Safe for javac as names in
# most places, but not reliably safe for Processing's preprocessor.
CONTEXTUAL_KEYWORDS = [
    "record", "var", "yield", "sealed", "permits", "when",
    "module", "open", "opens", "requires", "transitive", "exports",
    "uses", "provides", "with", "to",
]

ALLOW_MARKER = "reserved-ok"

WORD = "(" + "|".join(CONTEXTUAL_KEYWORDS) + ")"

# A declaration: a type (word, optional generics/array brackets) then the
# reserved word as the NAME, followed by something a name is followed by:
#   float to,   int record =   void record(   String[] with;
DECLARATION = re.compile(
    r"\b[A-Za-z_][\w.]*(?:<[^<>;]*>)?(?:\[\])*\s+" + WORD + r"\s*[=;,)(\[]"
)

# A method call on an object: metrics.record(...)
METHOD_CALL = re.compile(r"\.\s*" + WORD + r"\s*\(")

# Words that look like a type in front of a name but are not, e.g.
# "return to;" or "new to(" would be odd, but "else open" etc. should not count.
NOT_A_TYPE = {"return", "new", "else", "case", "throw", "import", "package"}


def strip_strings_and_comments(line, in_block_comment):
    """Blank out string/char literals and comments, keep the code.
    Returns (code_only, still_in_block_comment)."""
    code = []
    i = 0
    while i < len(line):
        if in_block_comment:
            end = line.find("*/", i)
            if end == -1:
                return "".join(code), True
            i = end + 2
            in_block_comment = False
            continue
        two = line[i:i + 2]
        if two == "//":
            break
        if two == "/*":
            in_block_comment = True
            i += 2
            continue
        if line[i] in "\"'":
            quote = line[i]
            i += 1
            while i < len(line) and line[i] != quote:
                i += 2 if line[i] == "\\" else 1
            i += 1
            code.append(" ")
            continue
        code.append(line[i])
        i += 1
    return "".join(code), in_block_comment


def find_problems(path):
    problems = []
    in_block_comment = False
    for line_number, line in enumerate(path.read_text(errors="replace").splitlines(), 1):
        code, in_block_comment = strip_strings_and_comments(line, in_block_comment)
        if ALLOW_MARKER in line:
            continue
        for match in DECLARATION.finditer(code):
            type_word = code[match.start():match.start(1)].split()[0]
            if type_word in NOT_A_TYPE:
                continue
            problems.append((line_number, match.group(1), line.strip()))
        for match in METHOD_CALL.finditer(code):
            problems.append((line_number, match.group(1), line.strip()))
    return problems


def main():
    if len(sys.argv) > 1:
        files = [pathlib.Path(name) for name in sys.argv[1:]]
    else:
        files = sorted(SKETCH_FOLDER.rglob("*.pde"))

    total = 0
    for path in files:
        for line_number, word, text in find_problems(path):
            total += 1
            print(f"{path}:{line_number}: '{word}' used as a name -> rename it")
            print(f"    {text}")

    if total:
        print(f"\n[reserved-names] {total} problem(s). Processing's preprocessor may"
              f" reject these words as names (it did for 'record' and 'to').")
        print(f"[reserved-names] Rename, or end the line with // {ALLOW_MARKER} if it is a false alarm.")
        return 1
    print(f"[reserved-names] OK - {len(files)} .pde files checked.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
