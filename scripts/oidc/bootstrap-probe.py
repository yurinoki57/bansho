"""隔離D1向けの既存対話CLIをPTYで実行し、資格情報と子の出力を記録しない。"""
import json
import os
import pty
import select
import signal
import sys
import time


def main():
    node, cli, state, credentials = sys.argv[1:]
    with open(credentials, encoding="utf-8") as stream:
        values = json.load(stream)
    pid, descriptor = pty.fork()
    if pid == 0:
        environment = {"PATH": os.environ.get("PATH", "/usr/bin:/bin"),
                       "WRANGLER_SEND_METRICS": "false", "CI": "true"}
        os.execve(node, [node, "--import", "tsx", cli, "--local", "--persist-to", state], environment)
    finished = False
    try:
        prompts = ["ユーザーID: ", "パスワード: ", "パスワード（確認）: "]
        inputs = [values["userId"], values["password"], values["password"]]
        buffer = b""
        sent = 0
        deadline = time.monotonic() + 60
        while time.monotonic() < deadline:
            available, _, _ = select.select([descriptor], [], [], 0.1)
            if available:
                try:
                    chunk = os.read(descriptor, 4096)
                except OSError:
                    chunk = b""
                buffer = (buffer + chunk)[-16384:]
                if sent < len(prompts) and prompts[sent].encode() in buffer:
                    os.write(descriptor, (inputs[sent] + "\n").encode())
                    sent += 1
                    buffer = b""
            waited, status = os.waitpid(pid, os.WNOHANG)
            if waited:
                finished = True
                print(json.dumps({"exit": os.waitstatus_to_exitcode(status), "prompts": sent}))
                return
        raise RuntimeError("PTY deadline")
    finally:
        os.close(descriptor)
        if not finished:
            if os.getpgid(pid) == pid:
                os.killpg(pid, signal.SIGTERM)
            else:
                os.kill(pid, signal.SIGTERM)
            os.waitpid(pid, 0)


if __name__ == "__main__":
    try:
        main()
    except Exception:
        print("PTY bootstrap probe failed", file=sys.stderr)
        sys.exit(1)
