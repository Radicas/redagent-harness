# -*- coding: utf-8 -*-
"""启动 RedPCB 编辑器并等到"可连"才返回。

就绪判据（三条同时成立，缺一条都不算）：
  1. 该进程某个可见窗口标题等于板文件完整路径（^[A-Za-z]:[\\\\/].+\\.rpcb$）；
  2. 该进程在 127.0.0.1 上有 IPv4 回环监听（MCP 端口从这里取，不猜）；
  3. 板文件已落盘且非空。

注意：窗口标题和文件都会在插件初始化完成之前就出现，所以"有窗口"绝不等于就绪。

用法：
    python "脚本/项目管理/启动redpcb.py" --board "C:/run/board.rpcb"
    python "脚本/项目管理/启动redpcb.py" --board ... --start-home     # HOME 未起时连带拉起
    python "脚本/项目管理/启动redpcb.py" --board ... --timeout 200

退出码：0 就绪（新起或复用）/ 1 未找到安装 / 2 HOME 未就绪 / 6 启动未确认 / 7 进程异常退出

实测：冷启动约 91 秒才满足三条判据（此前的估算 ~40 秒偏乐观），默认超时给 150 秒。
"""

import argparse
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import rededa_common as c  # noqa: E402


def main():
    parser = argparse.ArgumentParser(description="启动 RedPCB 编辑器并等待可连接")
    parser.add_argument("--board", required=True, help="板文件绝对路径；不存在时编辑器会新建空白板")
    parser.add_argument("--timeout", type=float, default=150.0, help="等待就绪的秒数，默认 150（实测冷启动 91 秒，留余量）")
    parser.add_argument("--start-home", action="store_true", help="HOME 未就绪时由本脚本拉起")
    parser.add_argument("--home-timeout", type=float, default=60.0, help="连带启动 HOME 的等待秒数")
    args = parser.parse_args()

    install = c.paths()
    if not install:
        c.emit({"tool": "启动redpcb", "status": "unavailable", "reason": "install_not_found"}, 1)

    result = c.start_pcb(
        args.board,
        install,
        timeout=args.timeout,
        start_home_if_needed=args.start_home,
        home_timeout=args.home_timeout,
    )
    result["tool"] = "启动redpcb"
    result["install_source"] = install["source"]

    if result.get("status") == "ready":
        result["summary"] = (
            f"编辑器{'复用' if result.get('reused') else '已就绪'}："
            f"{result.get('design_path')} pid={result.get('pid')} MCP={result.get('mcp_endpoint')}"
        )
        c.emit(result, 0)

    reason = result.get("reason")
    if reason == "home_not_ready":
        code = 2
    elif reason == "editor_exited":
        code = 7
    else:
        code = 6
    result["summary"] = f"编辑器未就绪：{reason}"
    c.emit(result, code)


if __name__ == "__main__":
    main()