r"""Ask the PipelineDeep coordinator (DeepSeek via localhost:8877) a question.

Usage:
  python deep.py "message text"
  python deep.py --file path\to\message.txt

Prints the coordinator's full reply. The conversation id is persisted so the
project keeps ONE ongoing conversation with the coordinator.
"""
import json
import os
import sys
import urllib.request

BASE = "http://localhost:8877"
HERE = os.path.dirname(os.path.abspath(__file__))
CONV_FILE = os.path.join(HERE, "conv_id.txt")
TITLE = "They Drown - project"
TIMEOUT = 900  # website bot can be slow


def _post(url: str, obj: dict):
    req = urllib.request.Request(
        url, data=json.dumps(obj).encode("utf-8"),
        headers={"Content-Type": "application/json"}, method="POST")
    return urllib.request.urlopen(req, timeout=TIMEOUT)


def get_conv_id() -> int:
    if os.path.exists(CONV_FILE):
        with open(CONV_FILE) as f:
            txt = f.read().strip()
        if txt.isdigit():
            return int(txt)
    resp = _post(BASE + "/api/conversations", {"title": TITLE})
    conv = json.loads(resp.read().decode("utf-8"))["conversation"]
    with open(CONV_FILE, "w") as f:
        f.write(str(conv["id"]))
    return conv["id"]


def ask(message: str) -> str:
    conv_id = get_conv_id()
    resp = _post(BASE + "/api/chat",
                 {"conversation_id": conv_id, "message": message})
    parts = []
    for raw in resp:
        line = raw.decode("utf-8", "replace").rstrip("\n")
        if not line.startswith("data:"):
            continue
        payload = line[5:].strip()
        if payload == "[DONE]":
            break
        try:
            obj = json.loads(payload)
        except ValueError:
            continue
        if "error" in obj:
            return "DEEPSEEK ERROR: " + obj["error"]
        for ch in obj.get("choices", []):
            delta = ch.get("delta", {}).get("content")
            if delta:
                parts.append(delta)
    return "".join(parts)


def main():
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass
    if len(sys.argv) >= 3 and sys.argv[1] == "--file":
        with open(sys.argv[2], encoding="utf-8") as f:
            message = f.read()
    elif len(sys.argv) >= 2:
        message = " ".join(sys.argv[1:])
    else:
        message = sys.stdin.read()
    reply = ask(message)
    print(reply)
    # Save a transcript copy for the project log.
    log_dir = os.path.join(HERE, "transcripts")
    os.makedirs(log_dir, exist_ok=True)
    stamp = __import__("time").strftime("%Y%m%d_%H%M%S")
    with open(os.path.join(log_dir, stamp + ".txt"), "w", encoding="utf-8") as f:
        f.write("=== USER ===\n" + message + "\n\n=== DEEPSEEK ===\n" + reply)


if __name__ == "__main__":
    main()
