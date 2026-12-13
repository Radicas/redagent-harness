# -*- coding: utf-8 -*-
"""启动 RedPKG 并等到"可连"才返回。

契约来源：HOME\\boots\\03_redpkg.toml + 2026-12-11 实测（RedEDA 3.0 R3）。
  launcher : <install>\\RedECAD\\red_pkg.exe（与 red_pcb.exe 同一二进制，仅 --product 不同）
  args     : --input <*.rpkg> --product RED_PKG --product_name ecad --product_sec NORMAL
  cwd      : <install>\\RedECAD
  env      : REDEDA_HOME / REDEDA_REDSCH_HOME / USE_REDEDA_DAEMON_PROGRESS_PROCESS

就绪判据（三条同时成立）：
  1. 某可见窗口标题等于包文件完整路径（^[A-Za-z]:[\\\\/].+\\.rpkg$）；
  2. 该进程在 127.0.0.1 上有 IPv4 回环监听；
  3. 包文件已落盘且非空。

两个必须知道的实测现象：
  - 启动过程中会拉起标题为 `RedEDA` 的子进程窗口，还会短暂弹「正在等待打印机连接...」；
    所以判据必须匹配完整路径，不能"有窗口就算起来"。
  - 文件约 21 秒落盘，MCP 监听约 40 秒才出现；文件存在不等于就绪。

用法：
    python "脚本/项目管理/启动redpkg.py" --package "C:/run/design.rpkg"
    python "脚本/项目管理/启动redpkg.py" --package ... --start-home

退出码：0 就绪（新起或复用）/ 1 未找到安装 / 2 HOME 未就绪 / 6 启动未确认 / 7 进程异常退出 / 8 扩展名不符
"""

import argparse
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import rededa_common as c  # noqa: E402


def main():
    parser = argparse.ArgumentParser(description="启动 RedPKG 并等待可连接")
    parser.add_argument("--package", required=True, help="包文件绝对路径（*.rpkg）；不存在时编辑器会新建空白包")
    parser.add_argument("--timeout", type=float, default=None, help="等待就绪的秒数，默认 120（实测 40 秒）")
    parser.add_argument("--start-home", action="store_true", help="HOME 未就绪时由本脚本拉起")
    parser.add_argument("--home-timeout", type=float, default=60.0, help="连带启动 HOME 的等待秒数")
    args = parser.parse_args()

    install = c.paths()
    if not install:
        c.emit({"tool": "启动redpkg", "status": "unavailable", "reason": "install_not_found"}, 1)

    result = c.start_pkg(
        args.package,
        install,
        timeout=args.timeout,
        start_home_if_needed=args.start_home,
        home_timeout=args.home_timeout,
    )
    result["tool"] = "启动redpkg"
    result["install_source"] = install["source"]

    if result.get("status") == "ready":
        result["summary"] = (
            f"RedPKG 编辑器{'复用' if result.get('reused') else '已就绪'}："
            f"{result.get('design_path')} pid={result.get('pid')} MCP={result.get('mcp_endpoint')}"
        )
        c.emit(result, 0)

    reason = result.get("reason")
    code = {
        "home_not_ready": 2,
        "editor_exited": 7,
        "wrong_extension": 8,
    }.get(reason, 6)
    result["summary"] = f"RedPKG 未就绪：{reason}"
    c.emit(result, code)


if __name__ == "__main__":
    main()