#!/usr/bin/env python3
"""Bundle every level collection into app/src/main/assets/levels-bundle.js.

The output is a plain <script> (window.COLLECTIONS = [...]) so the app never
has to fetch anything.  It contains commercial level data and is gitignored;
run this before every build (android/build.sh does).

Each board is one 448-character row-major string in the repo's own alphabet:

    .  empty     #  brick     =  steel     H  ladder    -  rope
    X  trap      S  hidden ladder          $  gold      G  guard    P  player
"""

import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.normpath(os.path.join(HERE, "..", ".."))
OUT = os.path.join(HERE, "..", "app", "src", "main", "assets", "levels-bundle.js")
REF = os.path.join(REPO, "FOR-REFERENCE", "levels")

TW, TH = 28, 16
VALID = set(".#=H-XS$GP")

# (id, display name, source).  The id is the key that saved progress uses, so
# never change one once it has been installed.
COLLECTIONS = [
    ("classic",          "Classic Lode Runner",           os.path.join(REF, "classic-levels.json")),
    ("professional",     "Professional Lode Runner",      os.path.join(REF, "professional-levels.json")),
    ("revenge-of",       "Revenge of Lode Runner",        os.path.join(REF, "revenge-of-levels.json")),
    ("fan-book-mod",     "Lode Runner Fan Book",          os.path.join(REF, "fan-book-mod-levels.json")),
    ("championship",     "Championship Lode Runner",      os.path.join(REF, "championship-levels.json")),
    ("hyper",            "Hyper Lode Runner",             os.path.join(REF, "hyper-levels.json")),
    ("super-LR-I",       "Super Lode Runner",             os.path.join(REF, "super-LR-I.json")),
    ("quickies",         "Quickies",                      os.path.join(REF, "quickies-levels.json")),
    ("pics",             "Pictures",                      os.path.join(REF, "pics-levels.json")),
    ("fujionkyo",        "Fujionkyo Micom Center RAM",    os.path.join(REF, "fujionkyo-levels.json")),
    ("big-red-apple",    "Big Red Apple Computer Club",   os.path.join(REF, "big-red-apple-levels.json")),
    ("cgw-contest",      "Computer Gaming World Contest", os.path.join(REF, "cgw-contest-levels.json")),
    ("french-screens",   "French Screens",                os.path.join(REF, "french-screens-levels.json")),
    ("fred-pence",       "Fred Pence",                    os.path.join(REF, "fred-pence-levels.json")),
    ("jim-pivarski",     "Jim Pivarski",                  os.path.join(REPO, "levels.json")),
    ("stephen-linhart",  "Stephen Linhart",               os.path.join(REPO, "stephen-linhart-sneaky-levels.json")),
    ("jessica-petersen", "Jessica Petersen",              os.path.join(REF, "jessica-petersen-levels.json")),
    ("rob-smith",        "Rob Smith",                     None),   # see rob_smith_levels()
]

# Rob's own levels live only in his Fan Book, written as single 448-character
# strings (his levels 64, 65 and 90); every other level in his repository is
# a copy of one in the sets above.
ROB_FILE = os.path.join(REPO, "FOR-REFERENCE", "LodeRunner", "lodeRunner.v.fanBookMod.js")
TOTAL_RECALL = {" ": ".", "#": "#", "@": "=", "H": "H", "-": "-", "X": "X",
                "S": "S", "$": "$", "0": "G", "&": "P"}


def json_levels(path):
    """The level files put literal newlines inside strings, so they are not
    strict JSON; pull the boards out directly, the way index.html's
    flattenBoard sees them."""
    text = open(path, encoding="utf-8").read()
    boards = re.findall(r'"board"\s*:\s*"(.*?)"', text, re.S)
    out = []
    for i, b in enumerate(boards):
        rows = [r.rstrip() for r in b.strip().splitlines()]
        if len(rows) != TH or any(len(r) != TW for r in rows):
            raise SystemExit("%s level %d: bad shape %r" % (path, i + 1, [len(r) for r in rows]))
        out.append("".join(rows))
    return out


def rob_smith_levels():
    text = open(ROB_FILE, encoding="utf-8").read()
    out = []
    for m in re.finditer(r'^\s*"(.{448})"', text, re.M):
        out.append("".join(TOTAL_RECALL[c] for c in m.group(1)))
    return out


def validate(cid, boards):
    problems = []
    for i, b in enumerate(boards):
        where = "%s level %d" % (cid, i + 1)
        bad = set(b) - VALID
        if len(b) != TW * TH:
            problems.append(where + ": %d chars" % len(b))
        if bad:
            problems.append(where + ": bad chars %r" % sorted(bad))
        if b.count("P") != 1:
            problems.append(where + ": %d players" % b.count("P"))
        if "$" not in b:
            problems.append(where + ": no gold")
    return problems


def main():
    result, problems, total = [], [], 0
    for cid, name, src in COLLECTIONS:
        boards = rob_smith_levels() if src is None else json_levels(src)
        if not boards:
            problems.append(cid + ": no levels")
        problems += validate(cid, boards)
        result.append({"id": cid, "name": name, "levels": boards})
        total += len(boards)
        print("%-18s %-32s %4d" % (cid, name, len(boards)))
    print("%-51s %4d" % ("total", total))
    if problems:
        print("\n".join(problems), file=sys.stderr)
        raise SystemExit("level validation failed")
    with open(OUT, "w", encoding="utf-8") as f:
        f.write("/* GENERATED by android/tools/bundle_levels.py - do not edit, do not commit */\n")
        f.write("window.COLLECTIONS = ")
        json.dump(result, f, separators=(",", ":"))
        f.write(";\n")
    print("wrote " + os.path.relpath(OUT, REPO))


if __name__ == "__main__":
    main()
