"""给每个 QA 套件起一个自己的静态服务器。

为什么：早先好几个套件不自己起服务，全靠 127.0.0.1:4173 上那个
"还活着"的旧服务。于是改了 mvp/parser.js 之后，测试跑的还是旧构建，
看起来像"改了没生效"，其实是测错了文件。

现在每个套件自己选一个空闲端口、自己指定根目录，跑完就关。
"""

import socket
import subprocess
import time
import urllib.request


def _free_port(start=4180):
    for port in range(start, start + 60):
        with socket.socket() as s:
            try:
                s.bind(("127.0.0.1", port))
                return port
            except OSError:
                continue
    raise RuntimeError("找不到空闲端口")


def start_server(root):
    """返回 (进程, base_url)。调用方负责 terminate。"""
    port = _free_port()
    srv = subprocess.Popen(
        ["python3", "-m", "http.server", str(port), "--directory", root],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    base = f"http://127.0.0.1:{port}/"
    for _ in range(60):
        try:
            urllib.request.urlopen(base + "index.html", timeout=1).read()
            return srv, base
        except Exception:
            time.sleep(0.1)
    srv.terminate()
    raise RuntimeError(f"服务器没起来：{root}")
