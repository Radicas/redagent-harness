# -*- coding: utf-8 -*-
"""就绪预检：一条命令回答"现在能不能连、连哪个端口、缺的是哪一层"。

只读。不启动进程、不写文件、不调用 MCP。

用法：
    python "脚本/环境检查/就绪预检.py"
    python "脚本/环境检查/就绪预检.py" --design "C:/run/board.rpcb"
    python "脚本/环境检查/就绪预检.py" --all        # 连 red_pkg 进程一起列出

退出码：0 就绪 / 1 未找到安装 / 2 HOME 未就绪 / 3 无可用编辑器 / 4 编辑器在但无 MCP 监听
"""

import argparse
import os
import sys
from datetime import datetime

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import rededa_common as c  # noqa: E402


def main():
    parser = argparse.ArgumentParser(description="RedEDA 环境就绪预检（只读）")
    parser.add_argument("--design", help="期望已打开的设计文件绝对路径（.rpcb 或 .rpkg）")
    args = parser.parse_args()

    report = {
        "schema": c.SCHEMA,
        "at": datetime.now().astimezone().isoformat(timespec="seconds"),
        "tool": "就绪预检",
    }

    install = c.paths()
    if not install:
        report.update({
            "summary": "未找到 RedEDA 3.0 安装（缺 HOME\\RedEDA.exe），无法判断环境。",
            "install": None,
            "exit_code": 1,
        })
        c.emit(report, 1)

    report["install"] = install

    home = c.home_status(install)
    report["home"] = home
    editors = c.editors(install)
    report["editors"] = editors
    leftovers = c.orphans(install)
    report["orphans"] = leftovers

    warnings = []
    ready_editors = [e for e in editors if e["ready"]]

    if home["state"] != "ready" and editors:
        warnings.append(
            f"有 {len(editors)} 个编辑器进程但 HOME 未就绪，它们不会产生 MCP 监听。"
            "先起 HOME，再关掉这些编辑器重开；不要指望它们事后自愈。"
        )
    if leftovers:
        warnings.append(
            f"{len(leftovers)} 个孤儿子进程（multiprocessing-fork，父进程已消失）。"
            "可安全结束，不影响任何设计；它们各占 1 MB 左右，不拖慢启动。"
        )
    if home["state"] == "ready" and any(e["design_path"] and not e["mcp_ports"] for e in editors):
        warnings.append("编辑器窗口已出现但无 IPv4 监听：插件可能仍在初始化，等 10–20 秒复查，不要改建新设计。")
    if len(ready_editors) > 1:
        warnings.append(f"同时有 {len(ready_editors)} 个可用编辑器实例，端口按 pid 区分，不要混用。")
    if any(len(e["mcp_ports"]) > 1 for e in editors):
        warnings.append("某编辑器有多个 IPv4 回环监听，脚本未替你选端口；哪个是 MCP 需握手实测。")

    matched = None
    if args.design:
        want = c.norm(os.path.abspath(args.design))
        matched = next((e for e in ready_editors if e["design_path"] and c.norm(e["design_path"]) == want), None)

    if home["state"] != "ready":
        code = 2
        summary = f"HOME 未就绪（{home['state']}），缺这一层，编辑器起来也会卡住。"
    elif args.design and not matched:
        code = 3
        summary = f"HOME 已就绪，但目标设计未打开：{args.design}"
    elif not ready_editors:
        open_only = [e for e in editors if e["design_path"]]
        code = 4 if open_only else 3
        summary = (
            "编辑器已打开板但无 MCP 监听，缺的是编辑器 MCP 这一层。"
            if open_only
            else "HOME 已就绪，但没有可用编辑器实例，需启动编辑器。"
        )
    else:
        code = 0
        first = ready_editors[0]
        label = c.PRODUCTS.get(first.get("kind"), {}).get("label", first.get("kind"))
        summary = f"就绪：{label} {os.path.basename(first['design_path'])} pid={first['pid']} MCP={first['mcp_endpoint']}"

    report["matched_editor"] = matched
    report["warnings"] = warnings
    report["summary"] = summary
    report["exit_code"] = code
    c.emit(report, code)


if __name__ == "__main__":
    main()