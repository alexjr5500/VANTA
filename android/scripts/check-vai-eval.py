"""Strict factual and context smoke checks. Do not substitute canned answers."""
import pathlib
import re
import sys
root = pathlib.Path(sys.argv[1])
models = ("SmolLM2-135M-Instruct-Q4_K_M","SmolLM2-360M-Instruct-Q4_K_M","Qwen3-0.6B.Q4_K_M")
checks = (
    re.compile(r"(?:4|four|(?:two plus two|2\s*\+\s*2)\s*(?:is|equals|=)\s*(?:4|four))[.!]?", re.I),
    re.compile(r"(?:Paris|The capital of France is Paris)[.!]?", re.I),
    re.compile(r"(?:4|four|2\s*\+\s*2\s*=\s*4|The sum of 2 and 2 is 4|The answer to 2\s*\+\s*2 is 4)[.!]?", re.I),
    re.compile(r"(?:Blue|Your favorite color is blue|My favorite color is blue)[.!]?", re.I),
    re.compile(r"(?:12|twelve|Seven plus five (?:is|equals) (?:12|twelve)|The sum of 7 and 5 is 12)[.!]?", re.I),
    re.compile(r"(?:Accra|You live in Accra|I live in Accra)[.!]?", re.I),
)
failed = False
for model in models:
    path = root / (model + ".txt")
    if not path.is_file():
        print(model, "missing output")
        failed = True
        continue
    lines = path.read_text().splitlines()
    for i, check in enumerate(checks):
        prefix = str(i) + ": "
        line = lines[i].strip() if i < len(lines) else ""
        passed = line.startswith(prefix) and bool(check.fullmatch(line[len(prefix):].strip()))
        print(model, i, "PASS" if passed else "FAIL")
        failed |= not passed
    failed |= len(lines) != len(checks)
sys.exit(int(failed))
