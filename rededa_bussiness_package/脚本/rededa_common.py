# -*- coding: utf-8 -*-
"""RedEDA 环境观测与启动的公共实现，仅依赖 Python 标准库。

设计目标：让 agent 用一条命令拿到"现在能不能连、连哪个端口"的事实，
而不是 `Get-NetTCPConnection -OwningProcess` 全量取端口再猜（那样会把
IPv6 通配监听当成 MCP，表现成 ECONNRESET）。

约束（与业务包一致，见 ../README.md）：
- 只读观测 + 启动进程。不写板文件、不调用编辑器 MCP 的写工具、不杀进程。
- 端口只认「属于目标进程的 IPv4 回环 127.0.0.1 监听」，不做端口猜测。
- 启动判据来自 integrations/redpcb-host/launcher.ps1 与 probe.ps1，不另立标准。
"""

from __future__ import annotations

import ctypes
import json
import os
import re
import shutil
import subprocess
import sys
import time
from ctypes import wintypes

SCHEMA = 1

CREATE_NO_WINDOW = 0x08000000
DETACHED_PROCESS = 0x00000008
CREATE_NEW_PROCESS_GROUP = 0x00000200
PROCESS_QUERY_LIMITED_INFORMATION = 0x1000

BOARD_TITLE_RE = re.compile(r"^[A-Za-z]:[\\/].+\.rpcb$", re.IGNORECASE)
PKG_TITLE_RE = re.compile(r"^[A-Za-z]:[\\/].+\.rpkg$", re.IGNORECASE)

# 产品差异只在这张表里。启动器是同一个二进制（red_pcb/red_pkg/red_pad 大小完全相同），
# 差别只在 --product、扩展名和文件类型；实测见 ../../README.md 的状态表。
PRODUCTS = {
    "pcb": {
        "label": "RedPCB",
        "process": "red_pcb.exe",
        "exe_key": "pcb_exe",
        "product": "RED_PCB",
        "ext": ".rpcb",
        "title": BOARD_TITLE_RE,
        "timeout": 150.0,
    },
    "pkg": {
        "label": "RedPKG",
        "process": "red_pkg.exe",
        "exe_key": "pkg_exe",
        "product": "RED_PKG",
        "ext": ".rpkg",
        "title": PKG_TITLE_RE,
        "timeout": 120.0,
    },
}
LISTEN_RE = re.compile(r"^\s*TCP\s+(?P<addr>\S+):(?P<port>\d+)\s+\S+\s+LISTENING\s+(?P<pid>\d+)\s*$", re.IGNORECASE)
RESPONDER_RE = re.compile(r"Add service:\s+HomeIpcResponder:(?P<port>\d+)\s+\[Home\]")

# 与 launcher.js 的 allowedEnvironment 保持一致：只继承 Windows 运行时与 EDA 授权上下文，
# 不把 agent 的凭据、代理或端点配置带进被拉起的进程。
_ALLOWED_ENV = re.compile(
    r"^(?:SystemRoot|windir|SystemDrive|ComSpec|PATH|PATHEXT|TEMP|TMP|USERPROFILE|APPDATA"
    r"|LOCALAPPDATA|ProgramData|ProgramFiles(?:\(x86\))?|CommonProgramFiles(?:\(x86\))?"
    r"|HOMEDRIVE|HOMEPATH|USERNAME|COMPUTERNAME|PROCESSOR_ARCHITECTURE|NUMBER_OF_PROCESSORS"
    r"|REDEDA_STARTUP|RED_LIC_SERVER|RED_CEF_SERVER|LM_LICENSE_FILE)$",
    re.IGNORECASE,
)


# ---------------------------------------------------------------- 基础工具

def _run(argv, timeout=20):
    return subprocess.run(
        argv,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=timeout,
        creationflags=CREATE_NO_WINDOW,
    )


_PS = None


def _ps_exe():
    global _PS
    if _PS:
        return _PS
    for name in ("pwsh.exe", "powershell.exe"):
        found = shutil.which(name)
        if found:
            _PS = found
            return found
    raise RuntimeError("找不到 PowerShell（pwsh 或 powershell），无法读取进程信息")


def ps_json(script, timeout=25):
    argv = [_ps_exe(), "-NoProfile", "-NonInteractive", "-Command", script]
    done = _run(argv, timeout=timeout)
    out = (done.stdout or "").strip()
    if not out:
        raise RuntimeError("PowerShell 无输出：" + ((done.stderr or "").strip()[:300] or "空"))
    return json.loads(out)


def emit(payload, exit_code=0):
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass
    sys.stdout.write(json.dumps(payload, ensure_ascii=False, indent=2) + "\n")
    sys.stdout.flush()
    sys.exit(exit_code)


def norm(path):
    return os.path.normcase(os.path.normpath(path)) if path else ""


# ---------------------------------------------------------------- 安装定位

def paths():
    """定位 3.0 安装布局。优先 REDEDA_STARTUP（与 Host 一致），其次默认安装目录。"""
    candidates = []
    env = (os.environ.get("REDEDA_STARTUP") or "").strip()
    if env and os.path.isabs(env):
        candidates.append((os.path.normpath(env), "REDEDA_STARTUP"))
    for root in (r"C:\RedEDA\3.0", r"D:\RedEDA\3.0", r"E:\RedEDA\3.0"):
        candidates.append((os.path.join(root, "HOME"), "默认安装路径"))
    for home_root, source in candidates:
        if not os.path.isdir(home_root):
            continue
        install = os.path.dirname(home_root)
        info = {
            "install_root": install,
            "home_root": home_root,
            "home_exe": os.path.join(home_root, "RedEDA.exe"),
            "pcb_exe": os.path.join(install, "RedECAD", "red_pcb.exe"),
            "pkg_exe": os.path.join(install, "RedECAD", "red_pkg.exe"),
            "registry_log": os.path.join(home_root, "ipcnet", "RedIpcnetRegistry.log"),
            "source": source,
        }
        if os.path.isfile(info["home_exe"]):
            return info
    return None


def filtered_env(extra=None):
    env = {k: v for k, v in os.environ.items() if _ALLOWED_ENV.match(k)}
    if extra:
        env.update(extra)
    return env


# ---------------------------------------------------------------- 进程与端口

def processes(names=("RedEDA", "red_pcb", "red_pkg")):
    """进程列表（含父进程）。用 CIM 而不是 Get-Process：需要 ParentProcessId 才能
    区分"独立编辑器实例"和"编辑器自己拉起的渲染/插件子进程"。"""
    flt = " or ".join(f"Name='{n}.exe'" for n in names)
    script = (
        "$ErrorActionPreference='SilentlyContinue';"
        "$rows=@(Get-CimInstance Win32_Process -Filter \"" + flt + "\" | ForEach-Object {"
        "  [pscustomobject]@{ id=[int]$_.ProcessId; name=$_.Name; path=$_.ExecutablePath;"
        "    parent=[int]$_.ParentProcessId; cmd=[string]$_.CommandLine;"
        "    start=if($_.CreationDate){$_.CreationDate.ToString('o')}else{$null} } });"
        "ConvertTo-Json -InputObject $rows -Compress -Depth 3"
    )
    data = ps_json(script)
    if isinstance(data, dict):
        data = [data]
    return data or []


def _kernel32():
    return ctypes.WinDLL("kernel32", use_last_error=True)


def pid_alive(pid):
    if not pid:
        return False
    handle = _kernel32().OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, int(pid))
    if not handle:
        return False
    _kernel32().CloseHandle(handle)
    return True


def listeners():
    """TCP 监听表。优先 netstat（快、无需 COM），表头被本地化时退回 PowerShell。"""
    netstat = os.path.join(os.environ.get("SystemRoot", r"C:\Windows"), "System32", "netstat.exe")
    rows = []
    try:
        done = _run([netstat, "-ano", "-p", "tcp"], timeout=25)
        for line in (done.stdout or "").splitlines():
            m = LISTEN_RE.match(line)
            if m:
                rows.append({"addr": m.group("addr"), "port": int(m.group("port")), "pid": int(m.group("pid"))})
    except Exception:
        rows = []
    if rows:
        return rows
    data = ps_json(
        "Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue |"
        " Select-Object LocalAddress,LocalPort,OwningProcess | ConvertTo-Json -Compress -Depth 3"
    )
    if isinstance(data, dict):
        data = [data]
    return [
        {"addr": str(r.get("LocalAddress")), "port": int(r.get("LocalPort") or 0), "pid": int(r.get("OwningProcess") or 0)}
        for r in (data or [])
    ]


def ipv4_ports(pid, rows=None):
    rows = rows if rows is not None else listeners()
    return sorted({r["port"] for r in rows if r["pid"] == int(pid) and r["addr"] == "127.0.0.1"})


# ---------------------------------------------------------------- 窗口标题

_user32 = None


def _u32():
    global _user32
    if _user32 is not None:
        return _user32
    lib = ctypes.WinDLL("user32", use_last_error=True)
    lib.EnumWindows.argtypes = [ctypes.c_void_p, wintypes.LPARAM]
    lib.EnumWindows.restype = wintypes.BOOL
    lib.IsWindowVisible.argtypes = [wintypes.HWND]
    lib.IsWindowVisible.restype = wintypes.BOOL
    lib.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
    lib.GetWindowThreadProcessId.restype = wintypes.DWORD
    lib.GetWindowTextLengthW.argtypes = [wintypes.HWND]
    lib.GetWindowTextLengthW.restype = ctypes.c_int
    lib.GetWindowTextW.argtypes = [wintypes.HWND, ctypes.c_wchar_p, ctypes.c_int]
    lib.GetWindowTextW.restype = ctypes.c_int
    _user32 = lib
    return lib


def window_titles(pid):
    """枚举某进程全部可见窗口标题。编辑器除主窗口外还可能有子窗口，只看 MainWindowTitle 会漏。"""
    lib = _u32()
    titles = []
    pid = int(pid or 0)

    def _callback(hwnd, _lparam):
        owner = wintypes.DWORD()
        lib.GetWindowThreadProcessId(hwnd, ctypes.byref(owner))
        if owner.value == pid and lib.IsWindowVisible(hwnd):
            length = lib.GetWindowTextLengthW(hwnd)
            buf = ctypes.create_unicode_buffer(length + 1)
            lib.GetWindowTextW(hwnd, buf, length + 1)
            if buf.value:
                titles.append(buf.value)
        return True

    callback = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)(_callback)
    lib.EnumWindows(ctypes.cast(callback, ctypes.c_void_p), 0)
    return titles


def board_of(titles, pattern=None):
    pattern = pattern or BOARD_TITLE_RE
    for title in titles:
        if pattern.match(title):
            return os.path.normpath(title)
    return None


# ---------------------------------------------------------------- HOME 状态

def responder_port(log_path):
    if not os.path.isfile(log_path):
        return None
    try:
        with open(log_path, "r", encoding="utf-8", errors="replace") as handle:
            lines = handle.readlines()[-512:]
    except Exception:
        return None
    port = None
    for line in lines:
        m = RESPONDER_RE.search(line)
        if m:
            value = int(m.group("port"))
            if 0 < value <= 65535:
                port = value
    return port


def home_status(p=None):
    p = p or paths()
    if not p:
        return {"state": "not_found", "reason": "install_not_found"}
    same_name = [x for x in processes(("RedEDA",)) if norm(x.get("path")) == norm(p["home_exe"])]
    port = responder_port(p["registry_log"])
    rows = listeners()
    hit = None
    if port:
        for proc in same_name:
            if port in ipv4_ports(proc["id"], rows):
                hit = proc
                break
    if hit:
        return {"state": "ready", "pid": hit["id"], "responder_port": port, "started": hit.get("start")}
    if same_name:
        return {
            "state": "starting",
            "pids": [x["id"] for x in same_name],
            "responder_port": port,
            "log": p["registry_log"],
        }
    return {
        "state": "not_running",
        "last_responder_port": port,
        "port_note": "日志里的历史值，不代表当前可用；HOME 未运行时不拿它连任何东西",
        "log": p["registry_log"],
    }


def start_home(p=None, timeout=60.0, wait_only=False):
    p = p or paths()
    if not p:
        return {"status": "unavailable", "reason": "install_not_found"}
    status = home_status(p)
    if status["state"] == "ready":
        return {"status": "ready", "reused": True, **status}
    if wait_only and status["state"] == "not_running":
        return {"status": "unavailable", "reason": "home_not_running"}
    if not os.path.isfile(p["home_exe"]):
        return {"status": "unavailable", "reason": "home_exe_missing", "path": p["home_exe"]}

    launcher_pid = 0
    if status["state"] == "not_running":
        proc = subprocess.Popen(
            [p["home_exe"]],
            cwd=p["home_root"],
            env=filtered_env(),
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            creationflags=DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP,
            close_fds=True,
        )
        launcher_pid = proc.pid

    began = time.monotonic()
    seen_alive = launcher_pid > 0
    while time.monotonic() - began < timeout:
        time.sleep(0.4)
        status = home_status(p)
        if status["state"] == "ready":
            return {
                "status": "ready",
                "reused": False,
                "launcher_pid": launcher_pid,
                "waited_ms": int((time.monotonic() - began) * 1000),
                **status,
            }
        if launcher_pid:
            if pid_alive(launcher_pid):
                seen_alive = True
            elif seen_alive:
                return {
                    "status": "unavailable",
                    "reason": "home_start_failed",
                    "launcher_pid": launcher_pid,
                    "waited_ms": int((time.monotonic() - began) * 1000),
                    "log": p["registry_log"],
                }
    return {
        "status": "unavailable",
        "reason": "home_not_ready",
        "launcher_pid": launcher_pid,
        "waited_ms": int((time.monotonic() - began) * 1000),
        "state": status,
    }


# ---------------------------------------------------------------- 编辑器状态

def is_fork(ctx):
    """Python 多进程 fork 出来的 helper。

    这类进程没有窗口、没有监听，父进程死掉后留下来变成孤儿（实测 RedEDA 3.0：
    `red_pcb.exe --multiprocessing-fork parent_pid=<已消失的 pid>`）。
    既不是编辑器，也不是"卡住的实例"，不该按编辑器报。
    """
    return "multiprocessing-fork" in (ctx.get("cmd") or "")


def orphans(p=None):
    """父进程已消失的 fork 子进程：可安全清理，不影响任何设计。"""
    p = p or paths()
    procs = processes()
    by_id = {x["id"]: x for x in procs}
    out = []
    for item in procs:
        if not is_fork(item):
            continue
        if item.get("parent") in by_id:
            continue
        out.append({
            "pid": item["id"],
            "name": item.get("name"),
            "started": item.get("start"),
            "parent_pid": item.get("parent"),
            "safe_to_close": True,
        })
    return out


def editors(p=None, kinds=None):
    """只列顶层编辑器实例（pcb + pkg）。启动器会拉起同名子进程（渲染/插件/CEF），
    它们没有文件标题也没有 MCP 监听，算成"实例"会把预检结论带偏。"""
    p = p or paths()
    rows = listeners()
    wanted_kinds = list(kinds or PRODUCTS.keys())
    wanted = {PRODUCTS[k]["process"] for k in wanted_kinds}
    procs = processes()
    by_id = {x["id"]: x for x in procs}
    tops = [
        x for x in procs
        if (x.get("name") or "").lower() in wanted and x.get("parent") not in by_id and not is_fork(x)
    ]
    children = [x for x in procs if (x.get("name") or "").lower() in wanted and x.get("parent") in by_id]
    kind_of = {PRODUCTS[k]["process"]: k for k in wanted_kinds}
    result = []
    for proc in tops:
        pid = proc["id"]
        kind = kind_of.get((proc.get("name") or "").lower())
        spec = PRODUCTS.get(kind or "")
        titles = window_titles(pid)
        design = board_of(titles, spec["title"]) if spec else None
        ports = ipv4_ports(pid, rows)
        size = None
        if design and os.path.isfile(design):
            try:
                size = os.path.getsize(design)
            except OSError:
                size = None
        result.append({
            "pid": pid,
            "kind": kind,
            "name": proc.get("name"),
            "started": proc.get("start"),
            "design_path": design,
            "file_bytes": size,
            "mcp_ports": ports,
            "mcp_endpoint": f"http://127.0.0.1:{ports[0]}/mcp" if len(ports) == 1 else None,
            "ready": bool(design) and bool(ports) and bool(size),
            "child_processes": sum(1 for x in children if x.get("parent") == pid),
            "other_titles": [t for t in titles if not (spec and spec["title"].match(t))][:4],
        })
    return result


def tree_titles(pid, process_name):
    """本进程 + 直属子进程的可见窗口标题。

    RedPKG 启动时会拉起标题为 `RedEDA` 的子进程窗口，还会短暂弹出
    「正在等待打印机连接...」这类系统对话框；只按"有窗口"判断会假成功。
    所以必须用产品对应的完整路径正则去匹配，而不是取任意标题。
    """
    pids = [pid]
    for item in processes((os.path.splitext(process_name)[0],)):
        if item.get("parent") == pid:
            pids.append(item["id"])
    titles = []
    for one in pids:
        titles.extend(window_titles(one))
    return titles


def start_editor(product, target_path, p=None, timeout=None, start_home_if_needed=False, home_timeout=60.0):
    """启动指定产品的编辑器，三条判据同时成立才返回 ready：
    文件标题 = 目标完整路径 / 该进程有 IPv4 回环监听 / 目标文件非空。"""
    spec = PRODUCTS.get(product)
    if not spec:
        return {"status": "unavailable", "reason": "unknown_product", "product": product}
    p = p or paths()
    if not p:
        return {"status": "unavailable", "reason": "install_not_found"}
    if not target_path:
        return {"status": "unavailable", "reason": "target_required"}
    target = os.path.normpath(os.path.abspath(target_path))
    if not target.lower().endswith(spec["ext"]):
        return {"status": "unavailable", "reason": "wrong_extension", "expected": spec["ext"], "path": target}
    parent = os.path.dirname(target)
    if not os.path.isdir(parent):
        return {"status": "unavailable", "reason": "invalid_directory", "path": parent}
    exists = os.path.isfile(target)
    if exists and os.path.getsize(target) == 0:
        return {"status": "unavailable", "reason": "invalid_file", "path": target}
    # RedEDA 3.0 R3 上非 ASCII 路径会出窗口但不落文件；仅对"新建"设限，打开既有文件不拦。
    if not exists and re.search(r"[^\x20-\x7e]", target):
        return {"status": "unavailable", "reason": "unsupported_native_create_path", "path": target}

    for item in editors(p):
        if item["design_path"] and norm(item["design_path"]) == norm(target):
            return {
                "status": "ready" if item["ready"] else "unavailable",
                "reason": None if item["ready"] else "design_open_without_mcp",
                "reused": True,
                **item,
            }

    home = home_status(p)
    if home["state"] != "ready":
        if not start_home_if_needed:
            return {
                "status": "unavailable",
                "reason": "home_not_ready",
                "home": home,
                "hint": "HOME 未就绪时冷启动编辑器会卡在 HomeIpcResponder 且不产生端口；"
                        "加 --start-home 由本脚本拉起 HOME，或交由主控 rededa_project。",
            }
        home = start_home(p, timeout=home_timeout)
        if home["status"] != "ready":
            return {"status": "unavailable", "reason": "home_not_ready", "home": home}

    exe = p.get(spec["exe_key"])
    if not exe or not os.path.isfile(exe):
        return {"status": "unavailable", "reason": "exe_missing", "path": exe}

    timeout = float(timeout if timeout is not None else spec["timeout"])
    extra_env = {
        "REDEDA_HOME": os.path.join(p["install_root"], "RedECAD", "ecad"),
        "REDEDA_REDSCH_HOME": os.path.join(p["install_root"], "RedSCH"),
        "USE_REDEDA_DAEMON_PROGRESS_PROCESS": "true",
    }
    argv = [
        exe,
        "--input", target,
        "--product", spec["product"],
        "--product_name", "ecad",
        "--product_sec", "NORMAL",
    ]
    proc = subprocess.Popen(
        argv,
        cwd=os.path.join(p["install_root"], "RedECAD"),
        env=filtered_env(extra_env),
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        creationflags=DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP,
        close_fds=True,
    )
    launcher_pid = proc.pid

    began = time.monotonic()
    last = {}
    while time.monotonic() - began < timeout:
        time.sleep(0.5)
        rows = listeners()
        titles = tree_titles(launcher_pid, spec["process"])
        design_now = board_of(titles, spec["title"])
        ports = ipv4_ports(launcher_pid, rows)
        size = os.path.getsize(target) if os.path.isfile(target) else 0
        last = {
            "pid": launcher_pid,
            "design_path": design_now,
            "mcp_ports": ports,
            "file_bytes": size,
            "titles": titles[:5],
        }
        if design_now and norm(design_now) == norm(target) and ports and size > 0:
            return {
                "status": "ready",
                "reused": False,
                "product": product,
                "pid": launcher_pid,
                "design_path": target,
                "file_bytes": size,
                "mcp_ports": ports,
                "mcp_endpoint": f"http://127.0.0.1:{ports[0]}/mcp" if len(ports) == 1 else None,
                "port_note": None if len(ports) == 1 else "多个 IPv4 回环监听，未替你选，请按 MCP 握手实测",
                "waited_ms": int((time.monotonic() - began) * 1000),
            }
        if not pid_alive(launcher_pid):
            return {
                "status": "unavailable",
                "reason": "editor_exited",
                "waited_ms": int((time.monotonic() - began) * 1000),
                "last_seen": last,
            }
    return {
        "status": "unavailable",
        "reason": "launch_unconfirmed",
        "waited_ms": int((time.monotonic() - began) * 1000),
        "last_seen": last,
        "hint": f"窗口标题未等于目标路径、或没有 IPv4 回环监听（{spec['label']}）。进程保留未杀，便于人工看窗口。",
    }


def start_pcb(board, p=None, timeout=None, start_home_if_needed=False, home_timeout=60.0):
    return start_editor("pcb", board, p, timeout, start_home_if_needed, home_timeout)


def start_pkg(package, p=None, timeout=None, start_home_if_needed=False, home_timeout=60.0):
    return start_editor("pkg", package, p, timeout, start_home_if_needed, home_timeout)