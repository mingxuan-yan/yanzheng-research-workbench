"""Start a roadshow workspace with its own local database."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import socket
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
import webbrowser

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / "deploy/live/assets"
sys.path.insert(0, str(ROOT / "webapp"))


def identity(url):
    try:
        with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(url + "/stage-info", timeout=2) as response:
            return json.load(response)
    except (OSError, ValueError, urllib.error.URLError):
        return {}


def main():
    import engine
    import uvicorn
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, choices=range(1, 65536), metavar="PORT")
    parser.add_argument("--no-browser", action="store_true")
    args = parser.parse_args()
    from fastapi.staticfiles import StaticFiles
    digest = hashlib.sha256(engine.runtime_build_identity()["id"].encode())
    for name in ("index.html", "live.css", "live.js", "history.js", "road.js", "road-data.js", "site.svg"):
        digest.update((ASSETS / name).read_bytes())
    digest.update(Path(__file__).read_bytes())
    build = digest.hexdigest()[:20]
    url = ""

    def ours():
        state = identity(url)
        return state.get("competition_demo") is True and state.get("stage_id") == build

    def open_demo():
        print("研证 VERITHEO  |  路演现场\n\n    " + url + "/live/\n\n"
              "备用案例   " + url + "/showcase\n"
              "按 F 全屏，按 0 查看路演全览，数字 1 至 6 切换。请保留此窗口，演示后按 Ctrl+C 退出。", flush=True)
        if not args.no_browser:
            webbrowser.open(url + "/live/")

    for port in ([args.port] if args.port else [8108,8118,8128,8138,0]):
        url = f"http://127.0.0.1:{port}"
        sock = socket.socket()
        if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        try:
            sock.bind(("127.0.0.1",port))
            sock.listen(128)
            url = f"http://127.0.0.1:{sock.getsockname()[1]}"
            break
        except OSError:
            sock.close()
            if ours():
                open_demo()
                return 0
    else:
        print("端口已被占用，请双击备用回放文件。", file=sys.stderr)
        return 1
    os.environ["YANZHENG_COMPETITION_DEMO"] = "1"
    os.environ["YANZHENG_HEARTBEAT_SCHEDULER"] = "0"
    state = Path(tempfile.gettempdir()) / "VERITHEO-Finals"
    state.mkdir(exist_ok=True)
    os.environ["YANZHENG_DB_PATH"] = str(Path(tempfile.mkdtemp(prefix="stage-",dir=state)) / "research.db")
    print("准备研究工作台和公开论文，请稍候…", flush=True)
    from app import app
    import lean_worker
    lean_installed = lean_worker._lean_candidate() is not None
    app.mount("/live", StaticFiles(directory=str(ASSETS), html=True), name="live")

    @app.get("/stage-info", include_in_schema=False)
    def stage_info():
        return {"stage_id": build, "competition_demo": True, "lean_installed": lean_installed}

    def when_ready():
        for _ in range(120):
            if ours():
                open_demo()
                return
            time.sleep(.25)

    threading.Thread(target=when_ready, daemon=True).start()
    try:
        uvicorn.Server(uvicorn.Config(app, log_level="warning", access_log=False)).run(sockets=[sock])
    finally:
        sock.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
