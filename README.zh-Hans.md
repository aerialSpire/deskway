<p align="center"><img src="docs/images/logo.png" width="96" alt="Deyrion 标志"></p>

<h1 align="center">Deyrion</h1>

<p align="center"><b>随时随地，方便地使用每一台设备</b></p>

<p align="center"><a href="README.md">English</a> · <b>简体中文</b> · <a href="README.zh-Hant.md">繁體中文</a> · <a href="README.ja.md">日本語</a> · <a href="README.de.md">Deutsch</a> · <a href="README.es.md">Español</a> · <a href="README.pt-BR.md">Português (Brasil)</a></p>

<p align="center">
  <a href="https://github.com/aerialSpire/deyrion/releases/latest"><img src="https://img.shields.io/github/v/release/aerialSpire/deyrion" alt="最新版本"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-blue" alt="AGPL-3.0"></a>
  <img src="https://img.shields.io/badge/platforms-Windows%20%7C%20macOS%20%7C%20Linux-lightgrey" alt="Windows | macOS | Linux">
</p>

Deyrion 是开源、可私有化部署的远程控制工具，内置 MCP。受支持的浏览器可打开 Windows 和 macOS 桌面，并访问 Windows、macOS 和 Linux 的终端和文件。接入电脑的手机、平板和模拟器也用同样的方式打开。Claude Code、Codex 和 ChatGPT 等 AI 客户端通过 MCP 连接。

Deskway 已更名为 Deyrion。`deskway` 命令、发布文件名和数据目录保持不变。

<p align="center"><img src="docs/images/workspace-zh-hans.png" width="860" alt="左侧是远程桌面，右侧上方是终端，下方是项目文件"></p>

## 使用场景

**跨平台开发测试**

> 在公司开发机上完成代码实现，到 Windows 和 Mac 上完成全量测试并截图确认，最终发布到 Linux 测试服务器。

<p align="center"><img src="docs/images/use-case-build-zh-hans.png" width="760" alt="跨平台开发测试"></p>

开发机提交并打包，Windows 与 Mac 完成测试并截图，Linux 测试服务器完成发布。

**跨电脑搬文件**

> 把我这个月的调研文件从所有电脑桌面收集到本地。

<p align="center"><img src="docs/images/use-case-files-zh-hans.png" width="760" alt="跨电脑搬文件"></p>

逐台筛选桌面上的本月文件，汇总到本机并校验完整性。

**人机接力**

> 在 Windows 上装好新版本，完成后截图给我。

<p align="center"><img src="docs/images/use-case-handoff-zh-hans.png" width="760" alt="人机接力"></p>

AI 完成安装后回传截图，随后可在手机上打开远程桌面接手操作。

**远程排障和运营**

> 每天早上检查测试服务集群的异常日志和运行状态，形成巡检报告。

<p align="center"><img src="docs/images/use-case-operations-zh-hans.png" width="760" alt="远程排障和运营"></p>

逐台检查服务状态、资源占用与错误日志，汇总生成巡检报告。定时执行由 AI 客户端提供。

支持 Claude Code、Codex、ChatGPT 及其他支持 MCP 的 AI 客户端。

## 功能亮点

- **AI 远程操控**　通过 MCP 接入 AI 客户端，一台电脑最多可同时供八个 AI 设备和你使用。
- **远程办公**　在手机、平板或电脑的浏览器中打开远程桌面、终端或文件。
- **跨平台远程控制**　Windows 和 macOS 支持完整的远程桌面。Linux 支持终端、文件和 AI 操作，可选装虚拟桌面。电脑在线时，已登录的浏览器可在无人值守的情况下连接。
- **手机和模拟器**　电脑可以接入 Android 设备、iPhone、iPad 和模拟器。Android 手机也可以安装 Deyrion 应用。[设备](docs/zh-Hans/devices.md)
- **私有化部署与权限管理**　账号、网页端和中继运行在自建服务器上。电脑和浏览器使用账号密码登录，AI 按设备逐台授权，分三个权限级别，AI 操作留有记录。

## 快速开始

1. **部署服务。** 如需从公网访问，把域名指向采用 systemd 的 Debian 或 Ubuntu 服务器的公网 IPv4 地址，开放所需端口，并将下列命令中的域名替换为实际域名后运行。[公网部署](docs/zh-Hans/self-hosting.md#quick-install)

   ```sh
   releases=https://github.com/aerialSpire/deyrion/releases &&
     page=$(curl -q -fsSL --proto '=https' -o /dev/null -w '%{url_effective}' "$releases/latest") &&
     tag=${page##*/} &&
     installer=$(curl -q -fsSL --proto '=https' "$releases/download/$tag/install-server.sh") &&
     printf '%s\n' "$installer" | sudo sh -s -- --domain desk.example.net --version "$tag"
   ```

   如需在局域网内使用，在 Windows 或 macOS 的 Deyrion Host 中选择「在这台电脑上运行本地服务」。[本地模式](docs/zh-Hans/self-hosting.md#local-mode)

   设备已加入同一个虚拟局域网时，在受控电脑上运行本地服务即可。[虚拟局域网](docs/zh-Hans/self-hosting.md#virtual-lan)

2. **安装 Deyrion Host。** 从 [Releases](https://github.com/aerialSpire/deyrion/releases) 下载，在每台要使用的电脑上安装。在电脑上输入账号密码登录。[Windows](docs/zh-Hans/install-host-windows.md) · [macOS](docs/zh-Hans/install-host-macos.md) · [Linux](docs/zh-Hans/install-host-linux.md)

   如有他人提供账号并要求安装 Deyrion，尤其以退款、解冻账户等为由，请勿安装，谨防诈骗。[如何举报](SECURITY.md#reporting-abuse)
3. **连接电脑。** 在浏览器中打开服务器地址并登录，或通过 MCP 接入 AI 客户端。[浏览器访问](docs/zh-Hans/overview.md#remote-control) · [本地安装 AI 客户端](docs/zh-Hans/ai-clients.md#connect-an-ai-client-with-a-local-install) · [连接远程 AI 应用](docs/zh-Hans/ai-clients.md#connect-a-remote-application)

## 文档

| 指南 | 内容 |
|---|---|
| [概览](docs/zh-Hans/overview.md) | 系统组成、功能和支持的平台。 |
| [私有化部署](docs/zh-Hans/self-hosting.md) | 公网和本地部署、Docker、中继节点及升级。 |
| [Windows 主机端](docs/zh-Hans/install-host-windows.md) | 安装系统服务并在电脑上登录。 |
| [macOS 主机端](docs/zh-Hans/install-host-macos.md) | 安装应用并授予 macOS 权限。 |
| [Linux 主机端](docs/zh-Hans/install-host-linux.md) | 注册无桌面主机并用 systemd 运行。 |
| [AI 客户端](docs/zh-Hans/ai-clients.md) | 接入本地 MCP 客户端或远程应用。 |
| [设备](docs/zh-Hans/devices.md) | 手机、平板和模拟器的启用、访问权限和记录关联。 |
| [终端状态规则](docs/zh-Hans/terminal-status-rules.md) | 了解终端状态识别规则，配置 Web Push 和 Webhook 提醒。 |
| [账号](docs/zh-Hans/accounts.md) | 邀请成员、管理登录及恢复账号。 |
| [主机资源占用](docs/zh-Hans/host-resources.md) | Windows、macOS 和 Linux 上实测的内存与 CPU 占用。 |
| [常见问题](docs/zh-Hans/faq.md) | 费用、AI 客户端、权限机制与数据流向。 |
| [安全](docs/zh-Hans/security.md) | 设备密钥、会话加密及信任边界。 |
| [产品对比](docs/zh-Hans/comparison.md) | Deyrion、RustDesk 和 Chrome 远程桌面的功能对比。 |

[文档索引](docs/zh-Hans/README.md)

## 产品对比

Deyrion 内置 MCP，网页端由自建服务器提供。RustDesk 支持自行部署信令和中继服务，Chrome 远程桌面使用 Google 的服务。[完整对比](docs/zh-Hans/comparison.md)

## 参与贡献与安全

参与项目请阅读[贡献指南](CONTRIBUTING.md)。构建、测试和发布流程见[开发指南](docs/development.md)。请按[安全政策](SECURITY.md)私下报告漏洞。

项目讨论见 [GitHub Discussions](https://github.com/aerialSpire/deyrion/discussions)。

## 许可证

Deyrion 采用 [GNU Affero 通用公共许可证 v3.0](LICENSE)（AGPL-3.0）。通过网络向他人提供修改版时，必须向这些用户提供其源代码。

各发布渠道的许可证声明和对应源码见[发布源码与许可证](docs/release-licenses.md)。

浏览器和主机终端均随附采用 SIL Open Font License 1.1 的 Maple Mono NL。[字体详情](web/static/vendor/README.md#maple-mono)

### WebView2 Loader 附加许可

根据 GNU Affero 通用公共许可证第 3 版第 7 条授予的附加许可，可将 Deyrion 与 Microsoft 官方 WebView2 SDK 中未经修改的 Microsoft WebView2 Loader 链接，并可在不将该加载器的源代码纳入对应源码的情况下分发生成的作品。AGPL 的源码要求仍适用于受该许可证约束的其余部分。该加载器仍受其自身许可证约束。
