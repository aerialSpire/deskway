# 设备

[English](../devices.md) · 简体中文 · [繁體中文](../zh-Hant/devices.md)

账号下的设备包括运行 Deskway Host 的电脑，以及由这些电脑接入的手机、平板、模拟器。人和 AI 客户端看到的是同一份列表，每台设备按各自的开关使用。

| 类型 | 加入方式 | 所属主机 |
|---|---|---|
| 电脑（Windows、macOS、Linux） | Deskway Host 登录账号 | 自身 |
| Android 手机或平板、Android 模拟器 | 电脑通过 ADB 接入 | 该电脑 |
| iPhone、iPad、iOS 模拟器 | 电脑通过 WebDriverAgent 接入 | 该电脑 |
| 安装 Deskway 应用的 Android 手机 | 应用登录账号 | 自身 |

每台设备有一个不透明的 ID。电脑沿用原有 ID；电脑接入的设备由该电脑生成 ID，不会对外暴露序列号、UDID 或地址。同一台手机接到另一台电脑上，会是另一条记录。

## 启用设备

电脑会上报它能接入的手机、平板和模拟器。这些设备出现在**我的设备**中，启用之前任何人都无法打开。启用本身不授予任何权限，启用后再设置访问权限。

服务端默认每个账号最多 10 台电脑、每台电脑最多启用 32 台设备（`deskway-server -max-hosts`、`-max-proxied`）。调低上限不会删除已有记录，只是不再接受新的。

## 访问权限

每台设备有独立的开关，由账号的浏览器签名，并由提供该设备的电脑校验：

| 设置 | 允许的操作 |
|---|---|
| 浏览器访问 | 账号的浏览器打开设备画面（电脑还包括终端和文件） |
| AI 控制：仅查看 | 截图、等待画面变化、读取界面元素、窗口和应用列表 |
| AI 控制：基础控制 | 仅查看的全部操作，另加点按、点击、手势、按键、输入、打开和关闭应用 |
| AI 控制：完全控制 | 基础控制的全部操作，另加命令、文件、剪贴板、安装卸载应用、日志、通知和开发工具 |
| 管理员权限 | AI 以管理员身份运行命令（仅电脑） |

关闭开关或降低档位后，已打开的会话从下一次调用起生效。系统自身的授权仍然有效：Android 和 iOS 的系统弹窗、macOS 的隐私设置。在电脑上，AI 工具以运行 Deskway Host 的用户权限执行，因此电脑上的完全控制可以触及该用户能访问的一切。

设备功能推出之前设置的开关保留原有范围：当时已开启的 AI 控制即为完全控制。

## 同一台手机的两条记录

手机安装了 Deskway 应用，同时又通过 ADB 接到电脑上时，会有两条记录。在设备详情中可以把两者关联，列表会标明是同一台手机，并可在两者之间切换。两条记录各自保留开关和 AI 操作记录。

## 通过 ADB 接入 Android

电脑需要安装 Android SDK Platform-Tools（`adb`），并运行 ADB 服务（`adb start-server`）。Deskway 只使用已运行的 ADB 服务，不会自行启动。

- **USB**：在手机上开启 USB 调试，连接后在手机上允许这台电脑。
- **无线调试**：按手机「无线调试」页面的提示，先用 `adb pair HOST:PORT` 配对，再用 `adb connect HOST:PORT` 连接。
- **模拟器**：启动后即出现在列表中。

画面由 scrcpy-server 5.2 提供，电脑首次使用时从 GitHub 上的 scrcpy 发布页下载，并在使用前校验 SHA-256。

| 显示为 | 含义 | 处理方法 |
|---|---|---|
| 未授权 | 手机尚未允许这台电脑 | 解锁手机并允许 USB 调试 |
| 离线 | ADB 与手机失去连接 | 重新插拔数据线，或运行 `adb reconnect` |
| 失败 | 手机没有响应电脑 | 在电脑上运行 `adb devices -l` 检查 |

## 操作记录

每台电脑保存 AI 客户端在本机及其接入设备上的操作记录。每条记录注明目标设备和接入方式。设备详情页只显示该设备的记录。

## 命令行

```sh
deskway devices                                   # 账号下的设备（JSON）
deskway call Pixel screenshot --save screen.jpg   # 截图保存为文件
deskway call Pixel app_install '{"path":"/home/me/app-debug.apk"}'
deskway call Pixel app_open '{"name":"com.example.app"}'
deskway call Pixel logs '{"lines":200,"filter":"example"}'
```

设备可以用 ID 指定；名称不重复时也可以用名称。`deskway call` 调用失败时退出码为 1，JSON 中给出原因。调用中的文件路径是设备所属主机上的路径：APK 在别处构建时，先由 AI 客户端用 `copy_to` 复制到该主机。
