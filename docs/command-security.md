# 终端权限与安全边界（workspace 模式）

> 适用版本：`run_command` 在 workspace 权限下开放的这一版。规范以 `src/ai/commandGuard.ts` 为准。

## 1. 为什么改

以前终端只在「完全权限」下可用。但实际工作里，`npm test`、`git status`、`npm run build`
这类命令是刚需，逼用户开完全权限反而更危险：为了跑个测试就把整个文件系统交出去。

这一版把终端下放到 **workspace（工作区内）** 权限，同时把「工作区内」从一个文案变成真正
可执行的约束。全量权限（full）保持原样：`sh -c` 执行，不做限制。

## 2. 权限模型

| 权限 | 文件 | 终端 | 边界 |
| --- | --- | --- | --- |
| `readonly` | 读、列目录 | 不可用 | 不能写、不能执行 |
| `workspace` | 目录内读写 | 可用；**不经过 shell**，包在 Landlock 沙箱里 | argv、路径、命令、环境变量受检查，内核再兜一层 |
| `full` | 任意路径 | 可用，`sh -c` | 无限制，仅靠用户信任 |

关键区别不是「工具名单」，而是 `executeTool` 里的 `allowOutside`：
只有 full 会把 `allowOutside = true` 传下去，workspace 下所有路径解析都被限制在项目根内。

## 3. workspace 终端怎么执行

```
模型参数 command + cwd
        │
        ├─ tokenizeCommand()     字符串 → argv，不调用 shell
        ├─ 解包 wrapper / env     timeout、nice、nohup、env …
        ├─ 命令与参数审查         拒绝表、eval 参数、全局参数、路径
        ├─ 环境变量清洗           去掉密钥与注入变量
        ├─ ragtag-sandbox        Landlock 规则集 + no_new_privs
        └─ execvp(file, args)    整个进程树继承限制
```

两个核心决定：

1. **不用 shell**。`execFile` 直接执行程序，`;`、`&&`、`|`、`>`、`$()`、反引号、通配符
   全部按普通字符处理。这样「命令注入」这一类越界从根上消失。
2. **不留隐式状态**。没有 `cd`，所有相对路径都相对同一个 `cwd` 解析，检查一次就够；
   需要换目录就传 `cwd` 参数，而 `cwd` 同样被限制在项目根内。

## 4. 规则清单

### 4.1 语法

以下字符在引号外直接拒绝，并返回可读的错误（模型不能绕过；用户可以逐条批准，见 4.8）：

| 类别 | 例子 |
| --- | --- |
| 命令连接 | `;` `&&` `||` `&` |
| 管道 / 重定向 | `\|` `>` `<` |
| 命令替换与变量 | `` ` `` `$` `$()` |
| 花括号展开 | `{a,b}` |
| 通配符 | `*` `?` |

需要管道的场景（`npm test | tail`）请显式升级到 full；或者把逻辑写进项目脚本。

反斜杠只在保护 shell 会解释的字符（空白、引号、`;` `&` `|` `<` `>` `$` 等）时才作为转义，
其余位置按字面保留。因此 `code a\ b` 是一个参数 `a b`，而 `C:\Users\dev\a.txt` 保持
原样——否则 Windows 路径会在分词时被吃成 `C:Usersdeva.txt`，从而绕过下面的路径检查。

### 4.2 路径

- 绝对路径、`~`、任意包含 `..` 的路径段都会解析后与项目根比较，越界即拒绝。
- 同时检查 `--flag=value` 形式，防止 `--out=/etc/passwd` 绕过。
- `cwd` 参数同样必须在项目根内。

```text
cat /etc/passwd            → blocked: path escapes the workspace
cat ../secrets             → blocked: path escapes the workspace
cat ~/.ssh/id_rsa          → blocked: "~" points outside the workspace
node x.js --out=/etc/cron.d/x → blocked: path escapes the workspace
cat C:\Windows\System32\config → blocked: path escapes the workspace
```

### 4.3 拒绝执行的命令

按程序名（去掉路径和 `.exe` 后缀）匹配，包一层同样生效：

- 提权：`sudo` `su` `doas` `pkexec` `runuser` `chroot` `setpriv` `passwd` …
- 系统：`systemctl` `service` `mount` `umount` `sysctl` `modprobe` `iptables` `crontab` `shutdown` …
- 磁盘：`dd` `mkfs` `fdisk` `parted` `losetup` `cryptsetup` …
- 进程：`kill` `killall` `pkill`
- 容器 / 集群：`docker` `podman` `nerdctl` `kubectl` `helm`（都可能挂载宿主或读取集群凭据）
- 远程与下载：`ssh` `scp` `sftp` `rsync` `telnet` `nc` `socat` `curl` `wget`（外传通道）
- 会吃掉限制的启动器：`sh` `bash` `zsh` `fish` `eval` `exec` `source` `xargs` `watch`
- `cd`：会破坏「所有路径相对同一 cwd」的前提

### 4.4 包装器解包

`timeout 30 nice -n 5 sudo …` 这种写法不会因为只看第一个词而漏掉，`nohup`、`timeout`、
`nice`、`ionice`、`stdbuf` 会先被剥掉，再审查真正要执行的命令。`env` 单独处理：
跳过 `-i`、`-u NAME` 和 `KEY=VALUE`，审查剩下的命令；`env env …` 会继续剥到底。
嵌套层数超过上限（8 层）直接拒绝，避免用长链把真正的命令藏起来。

### 4.5 参数级限制

| 规则 | 原因 |
| --- | --- |
| `node -e/-p`、`python -c`、`perl -e`、`ruby -e`、`php -r`、`deno eval` 拒绝 | 一行代码即可绕过所有路径检查 |
| `git --global/--system`、`npm/pnpm/yarn/bun -g/--global` 拒绝 | 写入工作区外的配置或全局目录 |
| `find -exec/-execdir/-ok/-okdir` 拒绝 | `find` 会代为执行任意程序的任意参数 |
| `git -c alias.*='!cmd'`、`git -c core.pager/editor/hooksPath/…`、`git --exec-path`、`git --config-env` 拒绝 | 这些配置会让 git 自己去起 shell 或执行外部程序 |

### 4.6 破坏性保护

即使目标「在目录内」，以下也直接拒绝：

- `rm` / `rmdir` / `mv` / `shred` / `truncate` 指向项目根本身（`rm -rf .` 不行）；
- 同一批命令涉及 `.git` 路径（保护仓库历史）。

普通清理（`rm -rf dist`、`rm -rf node_modules`）不受影响。

### 4.7 环境变量清洗

子进程拿到的是 `sanitizedEnv()` 的结果：

- 名称匹配 `KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|PRIVATE|AUTH|SESSION|COOKIE`
  的变量全部移除，`printenv` 拿不到 Ragtag 自己的 API Key；
- 移除代码注入类变量：`NODE_OPTIONS`、`NODE_PATH`、`LD_PRELOAD`、`DYLD_*`、
  `BASH_ENV`、`PYTHONPATH`、`PERL5OPT`、`GIT_SSH_COMMAND`、`SSH_ASKPASS` 等；
- 保留 `PATH`、`HOME`、`LANG`、`TERM`、`npm_config_*` 等正常运行所需变量。

副作用：依赖令牌构建的项目在 workspace 下可能失败。这类目录应使用 full，或显式
在命令里传参（参数里的路径仍然受检查）。

### 4.8 越权审批（逐条放行）

检查层拒绝的命令并不全是「永远不能做」：有些只是离开了工作区，或属于高危类别。这类拒绝会
带上 `escalation` 元数据（`workspace` / `high-risk` / `network` / `shell`），终端据此弹出
一次性审批框，而不是直接把错误丢回给模型。

流程：

```text
run_command(command, reason?)
        │
        ├─ planCommand() 正常通过        → 照常执行
        └─ CommandRejected + escalation
                ├─ 没有 reason            → 返回错误，要求模型补充理由后重试
                ├─ 没有 approve 回调      → 维持原来的 blocked 结果（脚本/测试默认安全）
                └─ 有 reason + approve
                        ├─ 用户 y        → approvedCommandPlan() 执行一次
                        └─ 用户 n / esc  → denied，工具结果要求模型不要重试
```

审批框显示四项内容：

| 字段 | 来源 |
| --- | --- |
| 命令 | 模型传入的 `command` 原文，不截断语义 |
| 目录 | 实际执行目录 |
| 执行理由 | 模型传入的 `reason`（必填，最多 400 字），归一化空白 |
| 触发规则 | `escalation.detail`，例如 `path escapes the workspace: /etc/passwd` |

按键：`y` 仅允许这一次；`n` 或 `esc` 拒绝；`ctrl+c` 取消整轮生成并视为拒绝。没有
「本会话永久允许」——每次越界都要重新审核。

被允许后的执行方式（`approvedCommandPlan()`）：

- 命令仍能被分词时，**继续不走 shell**，用 `execFile` 直接执行，只是跳过路径/命令拒绝表；
- 只有因为 shell 语法（`|`、`>`、`$()`、通配符等）被拦的命令，才按用户看到的原字符串交给
  `sh -c`；
- **不再套用 Landlock 沙箱**，也不清洗环境变量：否则用户刚批准的外部路径、网络或密钥相关
  命令会再次被内核拒绝。工具结果会标注 `approved` 和审批类别，便于在记录里追溯。

可审批的类别：路径/`cwd` 越界、拒绝表命令（`sudo`、`docker`、`curl`…）、写全局配置、
`node -e` 一类内联代码、`find -exec`、危险的 git 配置、破坏项目根/`.git`、shell 语法、
以及沙箱禁止的网络访问。参数格式错误、命令为空、超长、NUL、未闭合引号等**不可审批**，仍然
直接失败。

## 5. 两层边界：检查层与 OS 沙箱

一条命令要经过两层：

| 层 | 代码 | 作用 | 绕过方式 |
| --- | --- | --- | --- |
| 检查层 | `src/ai/commandGuard.ts` | 分词、拒绝表、路径检查、环境清洗、网络预判 | 程序内部行为不受约束 |
| 执行层 | `crates/ragtag-sandbox`（Rust） | Linux Landlock 在内核中约束**整个进程树** | 内核漏洞、Landlock 不覆盖的接口 |

### 5.1 检查层单独做不到什么

- 执行的程序以**当前系统用户**身份运行，拥有该用户的一切权限；
- 写一个 `build.js` 让 Node 去读 `/etc/passwd`，`node build.js` 依然能读到——
  路径检查只约束命令参数，不约束程序内部行为；
- 子进程可以自己 `fork`、自己联网；
- 依赖 `npm`、`make` 等工具间接执行的脚本同样不受控；
- 符号链接未做 `realpath` 校验：工作区内的软链指向外部时，参数检查看不到真实目标。

检查层的目标是拦截**误操作和顺手越界**、让越界**显式失败**，并把密钥从环境变量里拿走。
真正的边界由执行层提供。用户逐条批准的命令（4.8）两层都会跳过，此时等价于一次 full 执行。

### 5.2 执行层：Linux Landlock

`workspace` 模式下，命令不是直接 `exec`，而是交给 `ragtag-sandbox`：launcher 先对自身
应用 Landlock 规则集，再 `execvp` 目标程序。规则随进程树继承，`fork` / `exec` / 脚本
内部再起进程都逃不掉，且进程无法重新获得权限（`no_new_privs`）。

| 路径 | 沙箱内的权限 |
| --- | --- |
| 项目根目录 | 读、写、创建、删除、执行 |
| 每个 Ragtag 进程一个私有临时目录（`TMPDIR`） | 读、写 |
| `/usr` `/bin` `/sbin` `/lib*` `/etc` `/opt` `/nix` 等 | 只读 |
| `/dev/null` `/dev/zero` `/dev/full` `/dev/random` `/dev/urandom` `/dev/tty` | 读、写 |
| `/proc/self`、`/proc/thread-self` 与少量系统文件 | 只读 |

明确拒绝：

- `$HOME` 整体（包括 `~/.ssh`、`~/.ragtag/config.json`、`~/.aws`）；
- 工作区之外的任何写入、创建、删除、重命名；
- 共享 `/tmp`（只有私有临时目录可写）；
- `/proc/<其他 pid>`（包括父进程 `/proc/<ppid>/environ` 里的 API Key）；
- 执行工作区之外的二进制。

网络：默认**连 TCP 都拒绝**（`connect` 直接返回 `EACCES`），需要 `RAGTAG_SANDBOX_NETWORK=1`
才放开。`npm install` 这类必然联网的命令会在检查层就被拦下并给出提示，而不是让模型
在 `connect` 处看到一个难懂的错误。

### 5.3 配置

| 变量 | 作用 |
| --- | --- |
| `RAGTAG_SANDBOX` | `auto`（默认，能沙箱就沙箱）/ `required`（没有沙箱就拒绝执行）/ `off` |
| `RAGTAG_SANDBOX_BIN` | 指定 launcher 路径（测试与打包用） |
| `RAGTAG_SANDBOX_NETWORK` | `1` 允许沙箱内命令联网 |
| `RAGTAG_SANDBOX_READ` | 额外只读路径，`:` 分隔，例如 `~/.cargo:~/.rustup` |

构建：`npm run build:sandbox`（Rust，零第三方依赖）。CI 会先构建再跑测试，未构建时
Node 测试自动跳过沙箱用例。

### 5.4 仍然存在的风险

- **审批放行是人为决定**：被批准的单条命令跳过检查层与沙箱，理由由模型提供，用户必须
  自己核对命令本身；批准后没有任何后置拦截。
- **只在 Linux 生效**。macOS / Windows / 未构建 launcher 时退回检查层，工具结果会明确
  标注 `Sandbox: not enforced`，不会假装被隔离。
- Landlock 的网络规则只覆盖 TCP，**UDP 和 Unix socket 不受约束**；`ioctl` 也不受限。
- 以当前用户身份运行，`/etc` 只读可见；该用户能读的 `/etc` 凭据仍然可见。
- 私有临时目录在进程退出时删除；被 `SIGKILL` 时可能残留。
- 不防内核漏洞，也不防同一用户下的侧信道；父进程的密钥靠“子进程读不到
  `/proc/<ppid>/environ`”来保护，而不是靠内存隔离。
- `$HOME` 下的工具链（nvm、cargo、volta）默认不可读；需要时用 `RAGTAG_SANDBOX_READ`
  显式加白，不要直接放开 `$HOME`。

## 6. 在对话里的表现

被拦截时工具调用会失败，但不会中断会话：

```text
>_ 终端 (cat /etc/passwd)
⎿  failed: Command blocked: path escapes the workspace: /etc/passwd. Switch this directory to full access in /mode if you really need it.
```

如果模型补充了 `reason`，终端改为弹出审批框（不会中断会话）：

```text
╭──────────────────────────────────────────────────────────╮
│ ⚠ 需要你的批准                              越出工作区 │
│ 命令       cat /etc/passwd                                │
│ 目录       ~/Projects/Ragtag                              │
│ 执行理由   需要读取系统账号清单来核对运行用户             │
│ 触发规则   path escapes the workspace: /etc/passwd        │
│                                                          │
│ y 仅允许这一次 · n / esc 拒绝                             │
╰──────────────────────────────────────────────────────────╯
```

按 `y` 后命令执行一次，工具结果标注「已批准一次」；按 `n` / `esc` 会把拒绝结果交回模型。

系统提示词也会告诉模型：workspace 下没有 shell 语法、路径受限、环境变量被清洗、命令运行在
OS 沙箱里；越界或高危命令需要补充理由并由用户逐条批准；被拒绝时应解释限制并换一种做法，
而不是尝试绕过。

## 7. 测试

- `src/test/command-guard.test.ts`：tokenizer、路径、拒绝表、包装器、`env`、eval 参数、
  全局参数、`.git` 保护、环境变量清洗、`cwd` 边界、审批元数据与 `approvedCommandPlan`；
- `src/test/tools.test.ts`：权限与工具名单、workspace 实际执行、只读下终端不可用、
  `cwd` 越界、缺少理由时要求重试、用户拒绝、批准后单次执行；
- `src/test/sandbox.test.js`：模式解析、网络预判、缺失 launcher 时的降级、以及
  「工作区内脚本硬编码读取外部路径」被内核拒绝；
- `crates/ragtag-sandbox/tests/confinement.rs`：真实内核下的读写越界、共享 `/tmp`、
  外部二进制执行、`/proc` 泄漏、TCP 默认拒绝与 `--network` 放开。

`npm test`、`npm run test:sandbox` 必须全绿。

## 8. 后续可以做的

- macOS Seatbelt（`sandbox-exec` / `sandbox_init`）与 Windows 的等价实现，现在 launcher
  在这两个平台会明确返回 125 并降级；
- seccomp-bpf：补上 Landlock 不覆盖的 UDP、Unix socket 与危险 `ioctl`；
- UDP / Unix socket 策略（例如只允许访问 `$XDG_RUNTIME_DIR`）；
- 为 workspace 终端增加一次性确认（类似「这次允许 `npm install`」），而不是全有或全无；
- 对 `realpath` 做符号链接校验（Landlock 生效后风险已降低，但报错信息仍可更准确）；
- 命令白名单模式（`git`、`npm`、`node` …），配合可配置的项目脚本清单；
- 把拒绝事件写进项目级审计日志。
