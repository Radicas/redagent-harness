# -*- coding: utf-8 -*-
"""启动 RedEDA HOME 宿主，并等到 HomeIpcResponder 真正可用才返回。

判据与 integrations/redpcb-host/launcher.ps1 的 home-wait 一致：
  ipcnet\\RedIpcnetRegistry.log 中最后一条 "Add service: HomeIpcResponder:<port> [Home]"
  且该端口由 RedEDA.exe（路径完全一致）在 127.0.0.1 上监听。

用法：
    python "脚本/项目管理/启动rededa_home.py"
    python "脚本/项目管理/启动rededa_home.py" --timeout 90 --wait-only

退出码：0 已就绪（新起或复用）/ 1 未找到安装 / 5 启动失败或超时
"""

import argparse
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import rededa_common as c  # noqa: E402


def main():
    parser = argparse.ArgumentParser(description="启动 RedEDA HOME 宿主并等待就绪")
    parser.add_argument("--timeout", type=float, default=60.0, help="等待就绪的秒数，默认 60")
    parser.add_argument("--wait-only", action="store_true", help="只等待，不主动拉起（用于别处已在启动的场景）")
    args = parser.parse_args()

    install = c.paths()
    if not install:
        c.emit({"tool": "启动rededa_home", "status": "unavailable", "reason": "install_not_found"}, 1)

    result = c.start_home(install, timeout=args.timeout, wait_only=args.wait_only)
    result["tool"] = "启动rededa_home"
    result["install_source"] = install["source"]

    if result.get("status") == "ready":
        result["summary"] = (
            f"HOME 已就绪（{'复用' if result.get('reused') else '本次启动'}）："
            f"pid={result.get('pid')} HomeIpcResponder={result.get('responder_port')}"
        )
        c.emit(result, 0)

    result["summary"] = f"HOME 未就绪：{result.get('reason')}"
    c.emit(result, 5)


if __name__ == "__main__":
    main()