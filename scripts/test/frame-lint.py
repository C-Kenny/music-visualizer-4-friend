#!/usr/bin/env -S sh -c 'exec "$(dirname "$0")/../python" "$0" "$@"'
"""frame-lint.py - find code that still moves "per frame" in scenes that draw every frame.

    scripts/docker.sh lint [--warn] [--all] [files...]
    python3 scripts/test/frame-lint.py [--warn] [--all] [files...]

A scene that returns true from rendersEveryFrame() draws on every screen
refresh (60-240 a second), so anything tuned "per 60 fps frame" runs too fast
at 144 Hz. This lists lines in such scene files that look frame-tied:

  frameCount                      -> animationFrames(), sceneSeconds() or Every
  x = lerp(x, target, 0.1)        -> lerp(x, target, ease(0.1))
  angle += 0.02 / life -= 2       -> += stepAt60(0.02)
  speed *= 0.95                   -> *= decay(0.95)
  random(1) < 0.1                 -> chance(0.1)
  analyzer.isBeat / .hit / isOnset() without newTick() or beatOnce()
  System.nanoTime()               -> frameNanos() (pretend time in the speed test)

It is a heuristic: it reads text, not Java. Code in applyController(),
onEnter(), onExit(), key handlers and constructors is skipped (it runs on the
60 Hz logic tick or once). A line ending in "// fps-ok: reason" is skipped,
for spots left as they are on purpose. See documentation/frame_rate_independence.md.

Files: by default every .pde under Music_Visualizer_CK/src/scenes; only files
with a class that opts in are checked unless --all. UnderwaterReefScene.pde
(also the Canada reef) has its own ease()/fade()/beatThisTick() and is skipped.

Exit 1 when anything is found, 0 when clean; --warn always exits 0.
"""
import argparse
import pathlib
import re
import sys

REPO_ROOT = pathlib.Path(__file__).resolve().parents[2]
SCENES_FOLDER = REPO_ROOT / "Music_Visualizer_CK" / "src" / "scenes"
SKIPPED_FILES = {"UnderwaterReefScene.pde"}  # own ease()/fade()/beatThisTick(); holds the Canada reef too
SILENCE_MARK = "fps-ok"
EXIT_CLEAN, EXIT_FOUND = 0, 1

# Methods that run on the 60 Hz logic tick or once, not per drawn frame.
TICK_OR_ONCE_METHODS = {
    "applyController", "onEnter", "onExit", "handleKey", "keyPressed", "keyReleased",
    "mousePressed", "mouseReleased", "mouseDragged", "mouseWheel",
    "getCodeLines", "getParams", "needsWarmUp", "warmUp", "rendersEveryFrame",
}
NOT_METHOD_WORDS = {"if", "for", "while", "switch", "catch", "synchronized", "else", "do", "try",
                    "finally", "return", "new"}

OPTS_IN = re.compile(r"boolean\s+rendersEveryFrame\s*\(\s*\)\s*\{\s*return\s+true\s*;")
CLASS_NAME = re.compile(r"\bclass\s+(\w+)")
METHOD_HEADER = re.compile(r"(\w+)\s*\([^()]*(?:\([^()]*\)[^()]*)*\)\s*(?:throws\s+[\w\s,.]+)?$")
# A constant expression: numbers, ALL_CAPS names, operators, brackets, casts.
CONSTANT_EXPRESSION = re.compile(r"^[\s\d.fFdD()+\-*/]*(?:[A-Z][A-Z0-9_]*[\s\d.fFdD()+\-*/]*)*$")
FRAME_COUNT = re.compile(r"\bframeCount\b")
CHASING_LERP = re.compile(r"([\w.\[\]]+)\s*=\s*lerp\s*\(\s*\1\s*,")
LERP_CALL = re.compile(r"(?<![.\w])lerp\s*\(")
CHASE_BY_HAND = re.compile(r"([\w.\[\]]+)\s*\+=\s*\(\s*[^;]*-\s*\1\s*\)\s*\*\s*([\w.]+)\s*;")
ADD_CONSTANT = re.compile(r"[\w\]\)]\s*([+-])=\s*([^;]+);")
MULTIPLY_CONSTANT = re.compile(r"\*=\s*([^;]+);")
RANDOM_CHANCE = re.compile(r"\brandom\s*\(\s*1(?:\.0*)?[fF]?\s*\)\s*<")
BEAT_FLAG = re.compile(r"\banalyzer\.isBeat\b|\.hit\b|\bisOnset\s*\(\s*\)")
BEAT_GUARD = re.compile(r"\bnewTick\s*\(|\bbeatOnce\s*\(")
NANO_TIME = re.compile(r"\bSystem\.nanoTime\s*\(")
FOR_HEADER = re.compile(r"\bfor\s*\(")
# Code under these runs once per tick or once per event, not per drawn frame.
GUARDED_IF = re.compile(r"\bif\s*\(.*(?:\bnewTick\s*\(|\bbeatOnce\s*\(|\.ready\s*\()")
# "if (newTick()) stepGame();": that method only runs on ticks.
TICK_CALL = re.compile(r"\bif\s*\(\s*newTick\s*\(\s*\)\s*\)\s*\{?\s*(\w+)\s*\(")
TICK_MARK = "fps-tick"  # "// fps-tick: reason" on or above a method header: it runs on ticks
# "if (h < 0) h += 360;": wrapping a value back into range, not motion.
WRAP_AROUND = re.compile(r"\bif\s*\(([^;]*)\)\s*\{?\s*([\w.\[\]]+)\s*[+-]=")


def strip_comments_and_strings(source):
    """Blank out comments and string/char literals, keeping every newline."""
    out, i, n = [], 0, len(source)
    while i < n:
        two = source[i:i + 2]
        if two == "//":
            end = source.find("\n", i)
            end = n if end < 0 else end
            out.append(" " * (end - i)); i = end
        elif two == "/*":
            end = source.find("*/", i + 2)
            end = n if end < 0 else end + 2
            out.append("".join(c if c == "\n" else " " for c in source[i:end])); i = end
        elif source[i] in "\"'":
            quote, j = source[i], i + 1
            while j < n and source[j] != quote and source[j] != "\n":
                j += 2 if source[j] == "\\" else 1
            j = min(j + 1, n)
            out.append(quote + " " * (j - i - 2) + quote if j - i >= 2 else source[i:j]); i = j
        else:
            out.append(source[i]); i += 1
    return "".join(out)


def enclosing_methods_per_line(code, raw_lines=None):
    """For each line, the methods it sits inside or opens (outermost first),
    and whether it sits inside a tick/beat-guarded block. Also returns the
    names of methods marked with TICK_MARK."""
    stack, statement_start = [], 0
    per_line = [[]]  # what encloses the start of each line
    guarded_per_line = [False]
    marked_methods = set()
    for index, char in enumerate(code):
        if char == "{":
            header = " ".join(code[statement_start:index].split())
            class_match = CLASS_NAME.search(header)
            method_match = METHOD_HEADER.search(header)
            if class_match and "new " not in header:
                stack.append(("class", class_match.group(1)))
            elif (method_match and method_match.group(1) not in NOT_METHOD_WORDS
                  and "=" not in header.split("(")[0]):
                stack.append(("method", method_match.group(1)))
                per_line[-1].append(method_match.group(1))  # one-line methods count too
                if raw_lines is not None:
                    header_line = code.count("\n", 0, index)
                    nearby = raw_lines[max(0, header_line - 2):header_line + 1]
                    if any(TICK_MARK in line for line in nearby):
                        marked_methods.add(method_match.group(1))
            elif GUARDED_IF.search(header):
                stack.append(("guard", ""))
                guarded_per_line[-1] = True
            else:
                stack.append(("block", ""))
            statement_start = index + 1
        elif char == "}":
            if stack:
                stack.pop()
            statement_start = index + 1
        elif char == ";":
            statement_start = index + 1
        elif char == "\n":
            per_line.append([name for kind, name in stack if kind == "method"])
            guarded_per_line.append(any(kind == "guard" for kind, _ in stack))
    return per_line, guarded_per_line, marked_methods


def third_argument_of_lerp(line, start):
    """Text of the third argument of the lerp( call whose '(' is at start, or None."""
    depth, arguments, current = 0, [], []
    for char in line[start:]:
        if char == "(":
            depth += 1
            if depth == 1:
                continue
        elif char == ")":
            depth -= 1
            if depth == 0:
                arguments.append("".join(current))
                break
        elif char == "," and depth == 1:
            arguments.append("".join(current)); current = []
            continue
        current.append(char)
    return arguments[2].strip() if len(arguments) >= 3 else None


def is_constant(expression):
    return bool(expression) and bool(CONSTANT_EXPRESSION.match(expression)) and any(c.isdigit() or c.isupper() for c in expression)


def findings_in_line(code_line):
    reasons = []
    if FRAME_COUNT.search(code_line):
        reasons.append("frameCount: use animationFrames(), sceneSeconds() or Every")
    for match in LERP_CALL.finditer(code_line):
        third = third_argument_of_lerp(code_line, match.end() - 1)
        if third and "ease(" not in third and is_constant(third) and CHASING_LERP.search(code_line):
            reasons.append(f"lerp chasing a target by {third} per frame: use ease({third})")
    chase = CHASE_BY_HAND.search(code_line)
    if chase and "ease(" not in code_line and is_constant(chase.group(2)):
        reasons.append(f"chasing a target by {chase.group(2)} per frame: use * ease({chase.group(2)})")
    if not FOR_HEADER.search(code_line):
        for match in ADD_CONSTANT.finditer(code_line):
            amount = match.group(2).strip()
            if "stepAt60(" not in amount and is_constant(amount):
                reasons.append(f"{match.group(1)}= {amount} per frame: use stepAt60({amount})")
    for match in MULTIPLY_CONSTANT.finditer(code_line):
        factor = match.group(1).strip()
        if "decay(" not in factor and is_constant(factor) and re.match(r"^\(?\s*(0?\.\d|[A-Z])", factor):
            reasons.append(f"*= {factor} per frame: use decay({factor})")
    if RANDOM_CHANCE.search(code_line):
        reasons.append("random(1) < p per frame: use chance(p)")
    if BEAT_FLAG.search(code_line) and not BEAT_GUARD.search(code_line):
        reasons.append("beat/hit flag lasts a whole tick (2-3 frames at 144 Hz): use beatOnce() or && newTick()")
    if NANO_TIME.search(code_line):
        reasons.append("System.nanoTime(): use frameNanos() so the speed test sees pretend time")
    return reasons


CALL = re.compile(r"(?<!\w)(\w+)\s*\(")  # also obj.method(


def methods_only_called_on_ticks(code_lines, enclosing, guarded, tick_methods):
    """Helpers like updateBall(), called only from stepGame() (a tick method)
    or inside a newTick()/beatOnce() block, run on ticks too. Repeats until
    nothing new is found, so helpers of helpers count."""
    defined = {name for methods in enclosing for name in methods}
    call_sites = {}  # method name -> list of (caller method or None, guarded)
    for index, line in enumerate(code_lines):
        methods = enclosing[index] if index < len(enclosing) else []
        caller = methods[-1] if methods else None
        is_guarded = (index < len(guarded) and guarded[index]) or bool(GUARDED_IF.search(line))
        for name in CALL.findall(line):
            if name in defined and name != caller and name not in NOT_METHOD_WORDS:
                call_sites.setdefault(name, []).append((methods, is_guarded))
    found = set(tick_methods)
    changed = True
    while changed:
        changed = False
        for name, sites in call_sites.items():
            if name in found:
                continue
            if all(is_guarded or any(m in found for m in methods) for methods, is_guarded in sites):
                found.add(name)
                changed = True
    return found - set(tick_methods)


def lint_file(path, check_all):
    source = path.read_text(encoding="utf-8", errors="replace")
    if not check_all and not OPTS_IN.search(strip_comments_and_strings(source)):
        return None
    raw_lines = source.split("\n")
    code = strip_comments_and_strings(source)
    code_lines = code.split("\n")
    class_names = set(CLASS_NAME.findall(code))
    enclosing, guarded, marked = enclosing_methods_per_line(code, raw_lines)
    tick_methods = TICK_OR_ONCE_METHODS | marked | set(TICK_CALL.findall(code))
    tick_methods |= methods_only_called_on_ticks(code_lines, enclosing, guarded, tick_methods | class_names)
    results = []
    for number, (raw, code_line) in enumerate(zip(raw_lines, code_lines), start=1):
        if SILENCE_MARK in raw or not code_line.strip():
            continue
        methods = enclosing[number - 1] if number - 1 < len(enclosing) else []
        # Tick-or-once methods, and constructors (named like their class).
        if any(name in tick_methods or name in class_names for name in methods):
            continue
        if (number - 1 < len(guarded) and guarded[number - 1]) or GUARDED_IF.search(code_line):
            continue
        wrap = WRAP_AROUND.search(code_line)
        if wrap and wrap.group(2) in wrap.group(1):
            continue
        for reason in dict.fromkeys(findings_in_line(code_line)):
            results.append((number, reason, raw.strip()))
    return results


def scene_files(arguments):
    if arguments:
        return [pathlib.Path(a) for a in arguments]
    return sorted(SCENES_FOLDER.rglob("*.pde"))


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("files", nargs="*", help="scene files to check (default: all scenes)")
    parser.add_argument("--warn", action="store_true", help="report only; always exit 0")
    parser.add_argument("--all", action="store_true", help="also check scenes that have not opted in yet")
    args = parser.parse_args()

    total, files_checked = 0, 0
    for path in scene_files(args.files):
        if path.name in SKIPPED_FILES:
            continue
        results = lint_file(path, args.all)
        if results is None:
            continue
        files_checked += 1
        try:
            shown = path.resolve().relative_to(REPO_ROOT)
        except ValueError:
            shown = path
        for number, reason, text in results:
            print(f"{shown}:{number}: {reason}\n    {text}")
        total += len(results)
    print(f"[frame-lint] {files_checked} scene file(s) checked, {total} finding(s)"
          + ("" if total == 0 else f" (silence a deliberate one with // {SILENCE_MARK}: reason)"))
    if total and not args.warn:
        return EXIT_FOUND
    return EXIT_CLEAN


if __name__ == "__main__":
    sys.exit(main())
