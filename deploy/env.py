#!/usr/bin/env python3
"""Turns variables pasted from Railway's Raw Editor (stdin) into a Docker env file (stdout).
Docker takes each line as it is, so the quotes are removed here. Usage: env.py <new address>"""
import json, re, sys

DROP = {"PORT", "DATA_DIR", "APP_URL", "NODE_ENV", "MOVE_TOKEN", "RESET_CODE", "MOVED_TO", "LISTFLOW_PAUSED", "DISABLE_SCHEDULER", "EBAY_DELETION_ENDPOINT"}
ESC = {"n": "\n", "r": "\r", "t": "\t"}


def read(text):
    text = text.replace("\r\n", "\n").strip()
    if text.startswith("{"):
        return {k: str(v) for k, v in json.loads(text).items()}
    out = {}
    # KEY="..." (may hold \" and line breaks), KEY='...' or KEY=plain
    for m in re.finditer(r"""^[ \t]*(?:export[ \t]+)?([A-Za-z_]\w*)[ \t]*=[ \t]*(?:"((?:\\.|[^"\\])*)"|'([^']*)'|([^\n]*))""", text, re.M):
        k, dq, sq, plain = m.groups()
        if dq is not None:
            out[k] = re.sub(r"\\(.)", lambda e: ESC.get(e[1], e[1] if e[1] in "\"\\$`" else e[0]), dq, flags=re.S)
        else:
            out[k] = sq if sq is not None else plain.strip()
    return out


def main():
    v = read(sys.stdin.read())
    if not v.get("SESSION_SECRET"):
        sys.exit("SESSION_SECRET is missing from what you pasted. Copy everything from Railway's Raw Editor and try again.")
    lines = []
    for k, x in v.items():
        if k in DROP or k.startswith(("RAILWAY_", "NIXPACKS_")):
            continue
        if "\n" in x or "\r" in x:
            sys.exit(f"{k} has a line break in it, which this server cannot take. Tell Claude the name {k} (not the value).")
        lines.append(f"{k}={x}")
    lines += [f"APP_URL={sys.argv[1]}", "DATA_DIR=/data"]
    print("\n".join(lines))


if __name__ == "__main__":
    main()
