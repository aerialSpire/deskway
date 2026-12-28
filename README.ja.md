<p align="center"><img src="docs/images/logo.png" width="96" alt="Deyrion のロゴ"></p>

<h1 align="center">Deyrion</h1>

<p align="center"><b>どこからでも、すべてのデバイスを自在に。</b></p>

<p align="center"><a href="README.md">English</a> · <a href="README.zh-Hans.md">简体中文</a> · <a href="README.zh-Hant.md">繁體中文</a> · <b>日本語</b> · <a href="README.de.md">Deutsch</a> · <a href="README.es.md">Español</a> · <a href="README.pt-BR.md">Português (Brasil)</a></p>

<p align="center">
  <a href="https://github.com/aerialSpire/deyrion/releases/latest"><img src="https://img.shields.io/github/v/release/aerialSpire/deyrion" alt="最新リリース"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-blue" alt="AGPL-3.0"></a>
  <img src="https://img.shields.io/badge/platforms-Windows%20%7C%20macOS%20%7C%20Linux-lightgrey" alt="Windows | macOS | Linux">
</p>

Deyrion は、MCP を内蔵したオープンソースのセルフホスト型リモート操作ツールです。対応ブラウザーから Windows や macOS のリモートデスクトップを開き、Windows、macOS、Linux のターミナルとファイルにアクセスできます。コンピューターにつながるスマートフォン、タブレット、エミュレーター、シミュレーターも同じように開けます。Claude Code、Codex、ChatGPT などの AI クライアントは MCP 経由で接続します。

Deskway は Deyrion に名称を変更しました。`deskway` コマンド、配布ファイル名、データディレクトリは変わりません。

<p align="center"><img src="docs/images/workspace-ja.png" width="860" alt="左にリモートデスクトップ、右にターミナルとプロジェクトのファイルを上下に並べた画面"></p>

## ユースケース

**クロスプラットフォームのビルドとテスト**

> オフィスの開発マシンでコードを仕上げて、Windows と Mac でスクリーンショット付きのフルテストを実行したら、Linux のテストサーバーにリリースして。

<p align="center"><img src="docs/images/use-case-build-en.png" width="760" alt="クロスプラットフォームのビルドとテスト"></p>

開発マシンでビルドし、Windows と Mac でスクリーンショットを撮りながらテストして、Linux のテストサーバーにリリースしました。

**コンピューター間のファイル収集**

> すべてのコンピューターのデスクトップから、今月の調査資料をこのコンピューターに集めて。

<p align="center"><img src="docs/images/use-case-files-en.png" width="760" alt="コンピューター間のファイル収集"></p>

各デスクトップで今月のファイルを見つけ、このコンピューターにコピーして検証しました。

**人への引き継ぎ**

> Windows に新しいバージョンをインストールして、終わったらスクリーンショットを送って。

<p align="center"><img src="docs/images/use-case-handoff-en.png" width="760" alt="人への引き継ぎ"></p>

AI がインストールしてスクリーンショットを返します。その後はスマートフォンでリモートデスクトップを開き、実際に操作して確認できます。

**リモートでのトラブルシューティングと運用**

> 毎朝、テストクラスターのエラーログとサービスの状態をチェックして、点検レポートを作成して。

<p align="center"><img src="docs/images/use-case-operations-en.png" width="760" alt="リモートでのトラブルシューティングと運用"></p>

各サーバーのサービスの状態、リソース使用量、エラーログを確認し、レポートにまとめました。定期実行は AI クライアント側の機能です。

Claude Code、Codex、ChatGPT をはじめ、MCP に対応したクライアントで利用できます。

## 主な特長

- **AI のためのリモート操作**　MCP で AI クライアントを接続できます。1 台のコンピューターで、あなたと並行して最大 8 台の AI デバイスが作業できます。
- **リモートワーク**　スマートフォン、タブレット、コンピューターのブラウザーから、デスクトップ、ターミナル、ファイルを開けます。
- **クロスプラットフォームのホスト**　Windows と macOS ではデスクトップ全体を操作できます。Linux ではターミナル、ファイル、AI ツールを利用でき、任意で仮想デスクトップも使えます。リモートアクセスが有効なら、サインイン済みのブラウザーからオンラインのホストに接続できます。
- **スマートフォンとシミュレーター**　コンピューターから接続できる Android デバイス、iPhone、iPad、エミュレーター、シミュレーターを追加できます。Android スマートフォンには Deyrion アプリを入れることもできます。[デバイス](docs/ja/devices.md)
- **セルフホストとアクセス制御**　アカウント、Web アプリ、リレーは、セルフホストのサーバー上で動作します。コンピューターとブラウザーはアカウントのパスワードでサインインします。AI のアクセスはデバイスごとに 3 段階の権限で許可し、AI アクティビティはログに記録されます。

## クイックスタート

1. **サーバーをセットアップします。** インターネットから利用する場合は、systemd で動作する Debian または Ubuntu サーバーのパブリック IPv4 アドレスにドメインを向け、必要なポートを開放してから、次のコマンドの例のドメインを置き換えて実行します。[パブリック環境でのセットアップ](docs/ja/self-hosting.md#quick-install)

   ```sh
   releases=https://github.com/aerialSpire/deyrion/releases &&
     page=$(curl -q -fsSL --proto '=https' -o /dev/null -w '%{url_effective}' "$releases/latest") &&
     tag=${page##*/} &&
     installer=$(curl -q -fsSL --proto '=https' "$releases/download/$tag/install-server.sh") &&
     printf '%s\n' "$installer" | sudo sh -s -- --domain desk.example.net --version "$tag"
   ```

   ローカルネットワーク内で利用する場合は、Windows または macOS の Deyrion Host で **このコンピューターでローカルサービスを実行** を選択します。[ローカルモード](docs/ja/self-hosting.md#local-mode)

   コンピューターがすでに同じ仮想 LAN に参加している場合は、操作対象のコンピューターでローカルサービスを実行します。[仮想 LAN](docs/ja/self-hosting.md#virtual-lan)

2. **Deyrion Host をインストールします。** 使用するコンピューターごとに、[Releases](https://github.com/aerialSpire/deyrion/releases) からパッケージをダウンロードしてインストールし、そのコンピューターでサインインします。[Windows](docs/ja/install-host-windows.md) · [macOS](docs/ja/install-host-macos.md) · [Linux](docs/ja/install-host-linux.md)

   他人からアカウントを渡されて Deyrion のインストールを求められた場合、特に返金やアカウントの凍結解除などを理由にしている場合は、インストールしないでください。詐欺の可能性が高いです。[通報の方法](SECURITY.md#reporting-abuse)
3. **接続します。** ブラウザーでサーバーアドレスを開いてサインインするか、MCP で AI クライアントを接続します。[ブラウザーからのアクセス](docs/ja/overview.md#remote-control) · [ローカルの AI クライアント](docs/ja/ai-clients.md#connect-an-ai-client-with-a-local-install) · [リモートの AI アプリ](docs/ja/ai-clients.md#connect-a-remote-application)

## ドキュメント

| ガイド | 内容 |
|---|---|
| [概要](docs/ja/overview.md) | 構成要素、機能、対応プラットフォームを紹介します。 |
| [セルフホスト](docs/ja/self-hosting.md) | パブリック環境とローカル環境のセットアップ、Docker、リレーノード、アップグレードを説明します。 |
| [Windows のホスト](docs/ja/install-host-windows.md) | システムサービスをインストールし、コンピューターでサインインする手順です。 |
| [macOS のホスト](docs/ja/install-host-macos.md) | アプリをインストールし、macOS の権限を付与する手順です。 |
| [Linux のホスト](docs/ja/install-host-linux.md) | ヘッドレスのホストを登録し、systemd で実行する手順です。 |
| [AI クライアント](docs/ja/ai-clients.md) | ローカルの MCP クライアントやリモートアプリケーションを接続する方法です。 |
| [デバイス](docs/ja/devices.md) | スマートフォン、タブレット、エミュレーター、シミュレーターをオンにし、アクセスを設定し、2 つの項目をリンクする方法です。 |
| [ターミナルの状態ルール](docs/ja/terminal-status-rules.md) | ターミナルの状態の判定方法と Web Push および Webhook の通知設定。 |
| [アカウント](docs/ja/accounts.md) | メンバーの招待、サインインの管理、アクセスの回復について説明します。 |
| [ホストのリソース使用量](docs/ja/host-resources.md) | Windows、macOS、Linux で実測したメモリと CPU の使用量です。 |
| [よくある質問](docs/ja/faq.md) | 費用、AI クライアント、アクセス制御、データの流れについての質問に答えます。 |
| [セキュリティ](docs/ja/security.md) | コンピューターの鍵、セッションの暗号化、アクセス制御を説明します。 |
| [比較](docs/ja/comparison.md) | Deyrion、RustDesk、Chrome リモート デスクトップを比較します。 |

[ドキュメントの目次](docs/ja/README.md)

## ほかの製品との比較

Deyrion は MCP を内蔵し、Web アプリはセルフホストのサーバーが提供します。RustDesk はシグナリングサーバーとリレーサーバーのセルフホストに対応し、Chrome リモート デスクトップは Google のサービスを利用します。[詳しい比較](docs/ja/comparison.md)

## コントリビューションとセキュリティ

ビルド、テスト、リリースについては、[コントリビューションガイド](CONTRIBUTING.md)と[開発ガイド](docs/development.md)（英語）を参照してください。脆弱性は [SECURITY.md](SECURITY.md) に従って非公開で報告してください。

プロジェクトに関するディスカッションは [GitHub Discussions](https://github.com/aerialSpire/deyrion/discussions) で行っています。

## ライセンス

Deyrion は [GNU Affero General Public License v3.0](LICENSE)（AGPL-3.0）の下でライセンスされています。改変したバージョンをネットワーク経由で他者に提供する場合は、その利用者にソースコードを提供する必要があります。

配布チャネルごとの情報は、[リリースのソースとライセンス](docs/release-licenses.md)（英語）を参照してください。

どちらのターミナルにも、SIL Open Font License 1.1 の下で Maple Mono NL が同梱されています。[同梱フォントの詳細](web/static/vendor/README.md#maple-mono)

### WebView2 Loader に関する追加的許可

GNU Affero General Public License バージョン 3 の第 7 条に基づく追加的許可として、Deyrion は、Microsoft 公式の WebView2 SDK に含まれる未改変の Microsoft WebView2 Loader とリンクすることができます。その結果生じる著作物は、対応ソース（Corresponding Source）に Loader のソースコードを含めずに頒布することができます。AGPL のソースコードに関する要件は、対象著作物のその他の部分には引き続き適用されます。Loader には、引き続きそれ自体のライセンスが適用されます。
