# 终端状态规则

[English](../terminal-status-rules.md) · 简体中文 · [繁體中文](../zh-Hant/terminal-status-rules.md) · [日本語](../ja/terminal-status-rules.md) · [Deutsch](../de/terminal-status-rules.md) · [Español](../es/terminal-status-rules.md) · [Português (Brasil)](../pt-BR/terminal-status-rules.md)

Deskway 跟踪每个 Shell 的最近输出、终端响铃和通知，支持 OSC 9 文本通知和 OSC 777 `notify;title;body`。控制端连接到终端或本机终端窗格获得焦点时，响铃和通知会清除。

响铃和通知只是提醒。「待处理」筛选和跳到下一个等待终端的快捷键只包含需要输入的终端。Codex 提问后可能仍在运行，问题回答前该终端也会列在「需关注」中。查看终端会把提醒和未读结果标为已读，但不会回答问题或批准请求。「需关注」依次列出正在等待的终端、未读的失败和未读的完成。点击数字可查看所有电脑的列表，侧栏和竖屏筛选按同样规则只显示所选电脑。

## 消息通知

同时更新主机和服务器。从主菜单打开「消息通知」，开启 Web Push 或配置 Webhook，再打开「终端通知」。通知默认关闭。点右上角的铃铛可暂停或恢复整个账号的通知，已选的通知方式会保留。分别点击「测试」并在接收端确认。Web Push 依赖有效的登录和可用的推送服务。关闭浏览器后，服务器仍会发送 Webhook。

Webhook 只发送终端编号和状态。等待输入持续 5 秒后提醒，可分别开关「待处理」「已完成」「执行失败」，Web Push 和 Webhook 共用这组选项。同一终端的每种通知每 30 秒最多提醒一次，失败不重试。服务器状态文件和备份包含 Webhook 地址和推送密钥，请妥善保管。

接收端须支持公网 HTTPS 443 端口和 JSON POST，不可重定向。选择 **JSON** 可收到 `{"event":"waiting","terminal":2,"text":"Deskway · #2 · waiting"}`，选择 **JSON · msg_type / content.text** 可收到 `{"msg_type":"text","content":{"text":"Deskway · #2 · waiting"}}`。其他事件有 `done`、`failed` 和 `test`，测试消息不带终端编号。

## 程序报告

主机响应 [OSC 7501](https://www.superlogical.com/rex/docs/build/program-status) 查询，直接从 PTY 输出读取应用名称、状态和阻塞原因，无需匹配进程。报告中的消息和标题不会对外显示，应用名称不会改变按键处理方式。

- 任务同时报告阻塞和运行状态时，优先显示阻塞状态。子任务结束不代表父任务已完成。
- 根任务的状态报告（包括空闲状态）在清除前决定任务状态。Codex 任务运行时，Deskway 仍会根据标题识别待回答的问题。按 ID 清除会移除该节点及其子节点。重置终端会清空所有记录。
- Done 表示本轮结束，Error 表示失败。新的 Shell 提示符（OSC 133 A）或最后一个匹配进程退出时，会清除运行状态。未读结果会保留到查看或被新结果替换，空闲报告不会清除未读的根任务结果。

Claude Code 2.1.295 及之后的版本需要收到查询响应。部分终端复用器或 Windows ConPTY 版本可能会阻止响应到达程序。

## 后备规则

程序没有报告状态时，可用 JSON 规则根据标题、响铃或通知判断 `working`、`waiting` 或 `done`。规则文件只包含 JSON，不能执行命令。浏览器中的终端和 Deskway Shell 据此显示运行圆环、完成标记或提醒标记，分组和终端行上的标记见[终端分组](overview.md#terminal-groups)。

## 规则文件

将 `*.json` 放入主机配置目录的 `status-rules` 文件夹，重启主机端后生效。

| 主机端 | 默认目录 |
| --- | --- |
| Windows 服务 | `%ProgramData%\Deskway\status-rules` |
| Windows 独立运行 | `%APPDATA%\Deskway\status-rules` |
| macOS | `~/Library/Application Support/Deskway/status-rules` |
| Linux | `$XDG_STATE_HOME/deskway/status-rules` 或 `~/.local/state/deskway/status-rules` |

如果设置了 `DESKWAY_HOME`，请使用 `$DESKWAY_HOME/status-rules`。构建时会嵌入 `host/status-rules/` 下的所有 JSON 文件，新增内置规则只需在该目录中添加一个 JSON 文件。用户文件按文件名顺序加载，相同 `id` 会覆盖内置规则。无效文件会跳过，并在启动时记入日志。

内置的 `claude-code` 和 `codex` 规则可以用本地验证过的规则覆盖。Deskway 读取的是这些 CLI 自身发出的信号：

- `claude-code` 识别旋转标题、工作后恢复的空闲标题及明确的权限或输入通知。将 `preferredNotifChannel` 设为 `iterm2` 可开启 OSC 9 通知。
- `codex` 识别运行指示、工作后的 Agent turn complete 通知、两种 Action Required 标题以及批准和提问通知。运行指示停止只会清除运行标记。可在 Codex 中开启 `tui.notifications`。

能否收到通知取决于程序和终端焦点。

## 版本 1

下面的程序在编译时更新标题，需要确认时发送通知。

```json
{
  "version": 1,
  "id": "build-runner",
  "name": "Build Runner",
  "detect": { "process": ["build-runner"] },
  "states": [
    { "when": { "notice": { "contains_any": ["Approval required"] } }, "state": "waiting" },
    { "when": { "title": { "prefix_any": ["Build Runner compiling"] } }, "state": "working" },
    { "when": { "title": { "prefix_none": ["Build Runner compiling"] } }, "after": "working", "state": "done" }
  ]
}
```

- `id` 使用 1 到 64 个小写英文字母、数字或连字符。`name` 最多 64 个字符。
- `detect.process` 最多接受 32 个进程名，每个最多 64 个字符。匹配可执行文件去掉扩展名后的名称，忽略大小写。空列表会停用规则。
- Windows 按终端作业检查存活的进程，排除 Shell 本身，每轮只读取一次进程快照。中间启动程序退出后仍可识别子进程。macOS 和 Linux 检查前台进程组。最近十秒有输出或规则正在生效时，最多每秒采样一次。最后一个匹配进程退出后规则停止生效，未读结果仍可保留。
- macOS 和 Linux 可在 `detect` 中用 `version_dir` 匹配以版本号命名的程序。例如 `builder/versions/2.3.1` 填写 `builder/versions`。采样名称必须与解析后的文件名一致。覆盖已有进程的规则时，默认继承原来的版本目录。
- `when` 中的 `title`（OSC 0/2）、`notice`（OSC 9/777）和 `bell`（`true` 或 `false`）必须同时满足。每条通知只判断一次，文字保留到提醒清除。
- 标题和通知可选 `prefix_any`、`contains_any` 或 `equals_any`，按字面匹配，区分大小写。每项最多 32 个字符串，每串最多 64 个字符。
- 标题还可用 `prefix_none` 排除指定前缀。`after` 限制前一状态，例如仅在 `working` 后将停止转动的标题判为完成。
- 每个文件最多 256 KiB，最多 32 条 `states`。首条匹配规则决定状态，可用 `working`、`waiting`、`done`、`error` 或 `idle`。等待原因 `reason` 可选 `permission`、`question` 或 `auth`。空闲会清除标记，终端行不再包含 `status`。
