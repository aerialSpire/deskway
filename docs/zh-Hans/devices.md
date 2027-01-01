# 设备

[English](../devices.md) · 简体中文 · [繁體中文](../zh-Hant/devices.md) · [日本語](../ja/devices.md) · [Deutsch](../de/devices.md) · [Español](../es/devices.md) · [Português (Brasil)](../pt-BR/devices.md)

账号下的设备包括运行 Deyrion Host 的电脑，以及由这些电脑接入的手机、平板和模拟器。人和 AI 客户端看到的是同一份列表，每台设备按各自的开关使用。

| 类型 | 加入方式 | 所属主机 |
|---|---|---|
| 电脑（Windows、macOS、Linux） | Deyrion Host 登录账号 | 自身 |
| Android 手机或平板、Android 模拟器 | 电脑通过 ADB 接入 | 该电脑 |
| iPhone、iPad、iOS 模拟器 | 电脑通过 WebDriverAgent 接入 | 该电脑 |
| 安装 Deyrion 应用的 Android 手机或平板 | 应用登录账号 | 自身 |

每台设备有一个不透明的 ID。电脑沿用原有 ID；电脑接入的设备由该电脑生成 ID，不会对外暴露序列号、UDID 或地址。同一台手机接到另一台电脑上，会是另一条记录。

<a name="turn-a-device-on"></a>

## 启用设备

电脑会上报它能接入的手机、平板和模拟器，最多 64 台。它们显示在「我的设备」的「手机和平板」中，点击「启用」之前任何人都无法打开。启用本身不授予任何权限，启用后再设置访问权限。

也可以让电脑自动启用新发现的设备。打开这台电脑的详情页，在「自动启用新设备」中选择类型：手机、平板、Android 模拟器、iOS 模拟器。这项设置只对这台电脑生效，已经发现的设备也适用。手动停用过的设备不会被自动启用，访问权限仍需单独开启。电脑发现过设备后才会显示这项设置。

在设备菜单中选择「停用」，设备会从工作区移除，它的访问设置、关联以及 Deyrion 页面中的 AI 记录都会清除。只要电脑还能找到它，就可以重新启用。

服务器默认每个账号最多 10 台电脑、每台电脑最多启用 32 台设备（`deskway-server -max-hosts`、`-max-proxied`）。调低上限不会删除已有记录，只是不再接受新的。

<a name="access"></a>

## 访问权限

每台设备有独立的开关，由账号的浏览器签名，并由提供该设备的电脑校验。两项设置都在设备详情页，AI 控制也可以在「我的设备」中设备名称旁边修改。放宽 AI 权限时会先请你确认：

| 设置 | 允许的操作 |
|---|---|
| 「允许浏览器访问」 | 账号的浏览器打开设备画面（自身运行 Deyrion 的设备还包括终端和文件） |
| 「允许 AI 控制」：「查看」 | 截图、等待画面变化、读取界面元素、窗口和应用列表 |
| 「基本」 | 「查看」的全部操作，另加点按、点击、手势、按键、输入、打开和关闭应用 |
| 「完全」 | 「基本」的全部操作，另加命令、文件、剪贴板、安装和卸载应用、日志、通知和开发者工具；在 Windows 电脑和 Mac 上还能以管理员身份运行命令 |

电脑和安装了 Deyrion 应用的手机默认允许账号的浏览器访问，可以关闭。由电脑接入的设备在你允许之前，任何人都无法访问。

「允许浏览器访问」在设备详情页关闭和重新开启，不影响 AI 控制。「远程访问」是电脑或手机本机上的另一个开关，关闭后浏览器和 AI 都无法访问，只能在本机重新开启。任一开关关闭时，浏览器不会收到该设备的画面、运行状态、终端列表和通知，设备详情页会说明是哪个开关已关闭。

关闭开关或降低权限后，已打开的会话从下一次调用起生效。系统自身的授权仍然有效，例如 Android 和 iOS 的系统弹窗、macOS 的隐私设置。在电脑上，AI 工具以运行 Deyrion Host 的用户权限执行，因此电脑上的「完全」可以触及该用户能访问的一切。「基本」可以操作屏幕上的任何内容，包括终端窗口。

设备功能推出之前设置的开关保留原有范围：当时已开启的 AI 控制即为「完全」。

<a name="two-entries-of-one-phone"></a>

## 同一台手机的两条记录

手机安装了 Deyrion 应用，同时又接到电脑上时，会有两条记录。接到两台电脑上也一样。要关联两条记录，打开其中一条的详情页，在「同一台设备」中选择另一条。选好后，菜单中会多出两项：

- 「优先使用这一项」把这条记录设为首选。
- 「一项离线时自动切换」让另一条记录在首选离线时接替。不开启时，离线记录的页面会提示改用另一条，由你决定。

两条记录各自保留 ID、开关和 AI 操作记录。无论从哪条打开，同一时间只有一个人能使用这台手机的屏幕。有人通过其中一条使用手机时，AI 通过另一条发送的输入会被拒绝，返回 `in_use`。

开启「一项离线时自动切换」后，AI 客户端用任意一条的名称都会得到首选记录；首选离线时得到另一条。ID 始终指那一条记录。已发出的调用不会改由另一条重发。

<a name="what-the-browser-offers"></a>

## 浏览器中可用的功能

| 设备 | 画面和输入 | 多指触控 | 共享剪贴板 | 向桌面发送文件和图片 | 终端和文件 |
|---|---|---|---|---|---|
| 有屏幕的电脑 | 支持 | 不支持 | 支持 | 支持 | 支持 |
| 通过 ADB 接入的 Android | 支持 | 支持 | 仅文本 | 不支持 | 不支持 |
| iPhone、iPad、iOS 模拟器 | 支持 | 支持 | 不支持 | 不支持 | 不支持 |
| Deyrion Android 应用 | 支持 | 支持 | 不支持 | 不支持 | 支持，需在手机上允许「文件」 |

AI 客户端可用的功能更多，各设备支持的工具见 [AI 客户端](ai-clients.md#tools)。

<a name="look-into-a-device"></a>

## 查看设备内部

这些视图在画面之外显示设备上的内容。设备支持时才会出现。

| 视图 | 显示内容 | 可执行的操作 | 适用设备 |
|---|---|---|---|
| 「应用」 | 已安装的应用；电脑上还包括正在运行的程序 | 打开、退出；手机上还可卸载 | 所有有屏幕的设备 |
| 「界面元素」 | 窗口中的元素及其类型、值和位置，选中的元素会在画面上框出 | 按下、聚焦、设置值、切换、选择、展开、收起 | 所有有屏幕的设备 |
| 「日志」 | 系统日志的最新内容 | 筛选、暂停 | 通过 ADB 接入的 Android、模拟器 |
| 「通知」 | 手机当前显示的通知 | 回复 | Deyrion Android 应用 |

- **手机和模拟器**：点击画面工具栏中的「设备工具」，面板会在画面旁边打开，窗口较窄时在画面下方。点击面板中的「单独打开」，可以把视图放到单独的位置。
- **任何设备**：在工作区打开设备菜单，选择要看的视图。

电脑上的这些视图和终端、文件一样，需要工作区处于解锁状态。要操作设备，请在同一页面中保持该设备的桌面打开。

<a name="while-an-ai-client-works"></a>

## AI 客户端操作期间

- 画面上会标出 AI 客户端点击、拖动的位置和正在操作的元素。标记只画在你的浏览器里，不会出现在截图或录屏中。
- 画面工具栏和设备详情页的 AI 卡片会显示客户端名称。点击名称，可以选择「暂停」「继续」或「结束会话」。暂停后客户端保持连接，但它对这台电脑及其接入设备的调用都会被拒绝，直到你选择继续。结束会话后，只要 AI 控制仍然开启，客户端可以重新连接。

<a name="android-over-adb"></a>

## 通过 ADB 接入 Android

电脑通过 ADB 服务接入 Android 设备。如果 ADB 服务已在运行，Deyrion 会直接使用。没有时，用以下任一方式安装 `adb`：

- 运行 `deskway-host android setup --install-adb --accept-sdk-license`，把 Google 的 Platform-Tools 下载到 Deyrion 自己的目录。带上这个选项表示你接受 [Google 的条款](https://developer.android.com/studio/terms)。之后没有 ADB 服务运行时，Deyrion 会自动启动它。Google 没有提供 ARM64 Linux 版本，请安装发行版的 `adb` 软件包。
- 使用已有的 `adb`，每次开机后运行 `adb start-server`。Deyrion 不会启动不是由它安装的 `adb`。

然后连接设备：

- **USB**：在手机上开启 USB 调试，连接后在手机上允许这台电脑。
- **无线调试**：先用 `deskway-host android pair HOST:PORT CODE` 配对一次，再用 `deskway-host android connect HOST:PORT` 连接。配对码和两个地址都显示在手机的「无线调试」页面中。断开时运行 `deskway-host android disconnect HOST:PORT`。
- **模拟器**：启动后即出现在列表中。

同时通过 USB 和无线调试连接的手机只算一台设备。`deskway-host android status` 列出找到的设备。这些命令由电脑前的人运行，AI 工具无法执行。

| 显示为 | 含义 | 处理方法 |
|---|---|---|
| 需要授权 | 手机尚未允许这台电脑 | 解锁手机并允许 USB 调试 |
| 离线 | ADB 与手机失去连接 | 重新插拔数据线，或运行 `adb reconnect` |
| 无法连接 | 手机没有响应电脑 | 在电脑上运行 `adb devices -l` 检查 |
| 无法与其他设备区分 | 手机没有提供序列号，或序列号与另一台已连接的手机相同 | 每次只连接其中一台 |

没有对应按键的文字（例如中文或带重音的字母）会经过手机的剪贴板输入，并留在剪贴板中。

<a name="ios-over-webdriveragent"></a>

## 通过 WebDriverAgent 接入 iOS

iPhone、iPad 和 iOS 模拟器通过 WebDriverAgent 接入。有人打开设备或 AI 使用设备时启动，最后一次使用约一分钟后停止。

- **模拟器**需要装有 Xcode 的 Mac。启动后的模拟器会自动出现。首次使用时要编译 WebDriverAgent，需要几分钟。
- **Mac 上的真机**还需要你的 Apple 开发团队。用 USB 连接，点按「信任」，打开「开发者模式」，然后运行一次：

  ```sh
  deskway-host ios setup --team TEAM_ID --bundle-prefix com.example.deskway
  ```

  该命令用你的团队编译并签名 WebDriverAgent，并在每台已连接的设备上启动一次。使用免费 Apple 账号时，签名 7 天后过期，再次打开设备即可续签。
- **Windows 或 Linux 上的真机**需要先在 Mac 上签名并安装好 WebDriverAgent，并在这台电脑上安装 go-ios。请传入签名时使用的 bundle 前缀：

  ```sh
  deskway-host ios setup --go-ios --bundle-prefix com.example.deskway
  ```

  Windows 还需要「Apple 设备」应用或 iTunes，Linux 还需要 `usbmuxd` 软件包。

`deskway-host ios status` 列出找到的设备，`deskway-host ios diagnose` 说明需要修复什么。对于尚未运行过 WebDriverAgent 的已连接真机，这两个命令都会启动它一次。完成这一步后才能打开真机。

| 显示为 | 含义 | 处理方法 |
|---|---|---|
| 需要授权 | 设备尚未信任这台电脑 | 解锁设备，用 USB 连接并点按「信任」 |
| 需要设置 | 缺少签名、开发者模式或首次检查 | 运行 `deskway-host ios diagnose` |
| 离线 | 设备未连接 | 重新插拔数据线 |
| 无法连接 | 模拟器没有画面 | 在「模拟器」应用中检查 |

与电脑或 Android 手机的不同之处：

- 触摸在手指抬起后才在设备上执行，因此拖动结束后才能看到效果。
- 文件、日志和剪贴板的 AI 工具仅限模拟器。文件路径以应用开头：`/<bundle id>/…` 是该应用的数据目录，例如 `/com.example.app/Documents`。
- 在 Mac 上，macOS 允许 Deyrion Host 使用摄像头时，真机画面经 USB 传输，因为 macOS 把它当作摄像头。否则由 WebDriverAgent 发送，帧率较低。
- WebDriverAgent 没有登录验证。它只监听本机回环地址，网络上的其他设备无法访问。但在它运行期间，这台电脑上的任何程序都能通过它控制设备。

<a name="the-deskway-app-for-android"></a>

## Deyrion Android 应用

应用让 Android 11 或更高版本的手机成为独立的主机，不需要 root、ADB 或电脑。

1. 从 [Releases](https://github.com/aerialSpire/deyrion/releases) 下载 `Deskway-android-unsigned.apk`，按[签名说明](../../android/README.md#sign-a-release)用自己的密钥签名。Android 只能安装签过名的应用。请保存好密钥，更新时必须使用同一个。
2. 在手机上安装签名后的 APK 并打开。
3. 用账号名和密码登录你自己的 Deyrion 服务器。
4. 核对账号和服务器。选择「允许远程访问」即可开放连接。选择「暂不允许」会保持登录，远程访问仍然关闭。之后可随时切换「远程访问」。如果应用无法确认设置，主机会保持停止。可直接重试或选择「暂不允许」，无需重新登录。再按需允许以下功能：

| 应用中的名称 | Android 权限 | 用途 |
|---|---|---|
| 「操控」 | Deyrion 无障碍服务 | 来自浏览器和 AI 客户端的输入、截图、读取界面元素、打开应用 |
| 「实时画面」 | 屏幕录制，每次启动时 Android 都会询问 | 在浏览器中查看实时画面 |
| 「通知」 | 通知使用权 | 列出、回复和清除通知 |
| 「文件」 | 所有文件访问权限 | 在浏览器的文件、终端中，以及通过 AI 客户端使用手机里的照片、下载内容、文档和其他文件 |

允许实时画面期间，浏览器才显示屏幕；开启操控期间，浏览器才能输入。

如果应用原本正在运行并且已打开远程访问，更新应用后，或者重启手机并解锁一次后，应用会自动恢复在线，但需要重新允许实时画面。

远程打开手机画面时会自动亮屏，并在画面打开期间保持常亮；AI 工具查看或操作屏幕时也会亮屏，持续一分钟。文件和终端不需要亮屏。

应用无法绕过锁屏密码、PIN 或图案：手机锁定后，需要有人在手机上解锁；在较新的 Android 上（从 Android 15 的一次更新开始），锁定还会结束**实时画面**。如果手机固定放在一处，并且需要在无人看管时使用，请关闭锁屏密码。关闭后，拿到手机的人都能直接使用它。应用中的**不设锁屏密码**会显示当前的设置，并可打开对应的设置页面。

小米、Redmi 和 POCO 手机还会拦下一个应用打开另一个应用，而且没有任何提示。要使用 `app_open`，请在手机设置的应用权限里，允许 Deyrion“后台弹出界面”。

Android 不允许应用执行以下操作，因此 Deyrion 应用做不到：

- 读取剪贴板、退出其他应用、安装或卸载应用、读取系统日志。需要这些功能时，请通过 ADB 把手机接到电脑上。
- 显示锁屏和受应用保护的画面。这些画面在浏览器中为黑色，AI 截图会被拒绝。
- 在其他应用中按下所有按键。文字、编辑键和手机自身的按键可以使用；按键无法执行时，AI 工具会返回错误。Android 13 及以上支持的按键更多。

允许「文件」后，文件工具会打开手机的共享存储（`/storage/emulated/0`，也就是 `/sdcard`），AI 客户端可以从 `device_info` 得知这个目录。终端和命令以应用自身的权限运行，同样可以访问它。未允许时，只能使用应用自己的目录。其他应用的私有数据（例如聊天软件的聊天记录）以及 `Android/data`、`Android/obb`，Android 始终不开放。

<a name="a-linux-computers-virtual-desktop"></a>

## Linux 电脑的虚拟桌面

Linux 电脑提供终端和文件。用 `install-linux-desktop.sh` [安装可选的虚拟桌面](install-host-linux.md#virtual-desktop-optional)后，还会有屏幕，用法和其他有屏幕的电脑相同，开关也一样。

- **何时启动**：有人打开屏幕，或者 AI 客户端打开应用、发送输入时启动。「我的设备」中的预览、截图和其他只读的 AI 工具不会启动已停止的桌面。没有人连接时，桌面和其中的应用会继续运行。
- **桌面上有什么**：Dock 上有终端、文件管理器、Firefox 和文本编辑器。可以搜索应用和窗口（**Super+空格**），也可以使用拼音输入（**Ctrl+空格**）。
- **显示在哪里**：只显示在 Deyrion 中，其中的程序不会出现在电脑自身显示的桌面上。
- **AI 工具**：屏幕工具、剪贴板、`windows`、`window_act`、`app_list`、`app_open`、`app_quit`、`ui_tree` 和 `ui_act`。程序通过 AT-SPI 描述自己的控件，GTK、Qt 和 Firefox 都支持。对于不支持的程序，`ui_tree` 会说明，AI 客户端改用截图操作。
- **多人观看**：开启 `desktop adaptive on` 后，屏幕大小跟随正在控制它的浏览器。其他观看者不会改变屏幕大小。

<a name="optional-components"></a>

## 可选组件

Deyrion Host 不包含这些组件。首次需要或运行对应命令时，它会从发布方下载，并核对 Deyrion 中保存的 SHA-256。不匹配的下载文件会被删除，不会使用。下载遵循电脑的代理设置（`HTTPS_PROXY`）。

| 组件 | 用途 | 检查 | 安装或修复 |
|---|---|---|---|
| scrcpy-server 5.2 | 通过 ADB 接入的 Android 设备的画面 | `deskway-host android status` | `deskway-host android setup` |
| Platform-Tools（`adb`）37.0.3 | 电脑上没有 ADB 服务时使用 | `deskway-host android status` | `deskway-host android setup --install-adb --accept-sdk-license` |
| WebDriverAgent 16.15.3（源代码） | 在 Mac 上接入 iPhone、iPad 和模拟器 | `deskway-host ios diagnose` | 带上开发团队运行 `deskway-host ios setup`，或首次使用模拟器时自动安装 |
| go-ios 1.3.2 | 在 Windows 和 Linux 上接入 iPhone 和 iPad | `deskway-host ios status` | 带上 bundle 前缀运行 `deskway-host ios setup --go-ios` |
| Linux 桌面软件包 | 虚拟桌面 | `deskway-host desktop diagnose` | `sudo sh install-linux-desktop.sh`，然后重启服务 |
| Cisco OpenH264 2.7.0 | 虚拟桌面的画面编码 | `deskway-host desktop diagnose` | 启动桌面 |

scrcpy-server 和 OpenH264 每次使用前都会重新校验，校验不通过时会重新下载。Platform-Tools、go-ios 和 WebDriverAgent 在解压前校验。要修复它们，请在 Deyrion Host 的目录中删除已解压的文件夹（Platform-Tools 在 `android` 中，另外两个在 `ios` 中），再运行一次对应命令。

<a name="records"></a>

## 操作记录

每台电脑保存 AI 客户端在本机及其接入设备上的操作记录。每条记录注明目标设备和接入方式。设备详情页的「AI 操作记录」只显示该设备的记录。

<a name="from-the-command-line"></a>

## 命令行

`deskway` 是 [AI 客户端程序](ai-clients.md)。下面的例子在一台电脑上编译应用，再到手机 `Pixel` 上试用。手机接在名为 `Mac mini` 的电脑上。`deskway devices` 的 `host` 给出设备所属的主机。

```sh
# 在运行 deskway 的电脑上：APK 在这里编译。
./gradlew assembleDebug

deskway devices                                     # 账号下的设备（JSON）

# 从这台电脑复制到手机所连接的电脑。
deskway copy-to "Mac mini" "$PWD/app/build/outputs/apk/debug/app-debug.apk" /Users/me/app-debug.apk

deskway install Pixel /Users/me/app-debug.apk       # Mac mini 上的路径，不是手机上的
deskway open Pixel com.example.app                  # app_list 给出的包名
deskway call Pixel logs '{"lines":200,"filter":"example"}'
deskway screenshot Pixel screen.jpg                 # 保存在这台电脑上
```

| 路径所在的命令 | 指哪台机器上的路径 |
|---|---|
| `copy-to DEVICE FROM TO` | `FROM` 在运行 `deskway` 的电脑上，`TO` 在指定的设备上 |
| `copy-from DEVICE FROM TO` | `FROM` 在指定的设备上，`TO` 在运行 `deskway` 的电脑上 |
| `install DEVICE PATH` | 在提供该设备的电脑上，且必须是它自己的磁盘 |
| `screenshot DEVICE FILE`、`call … --save FILE` | 在运行 `deskway` 的电脑上 |
| `run` 和 `fs_*` 工具 | 在指定的设备上 |

安装应用时，手机和提供文件的电脑都需要「完全」权限。

设备可以用 ID 指定；名称不重复时也可以用名称。调用失败时命令的退出码为 1，JSON 中给出原因。其他命令见 [AI 客户端](ai-clients.md#commands)。
