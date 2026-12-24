# よくある質問

[English](../faq.md) · [简体中文](../zh-Hans/faq.md) · [繁體中文](../zh-Hant/faq.md) · 日本語 · [Deutsch](../de/faq.md) · [Español](../es/faq.md) · [Português (Brasil)](../pt-BR/faq.md)

Deskway についてよく寄せられる質問に、簡潔にお答えします。

<a name="is-deskway-free"></a>

## Deskway は無料ですか？

はい。Deskway は AGPL-3.0 のもとで公開されているオープンソースソフトウェアで、無料で使用できます。

<a name="can-claude-code-or-codex-control-a-computer-other-than-the-one-it-runs-on"></a>

## Claude Code や Codex で、それ自体が動作しているコンピューター以外を操作できますか？

はい。MCP で Deskway に接続すると、アカウント内で AI による操作が有効になっているすべてのコンピューターと、そこにつながる[スマートフォン、タブレット、エミュレーター、シミュレーター](devices.md)を使用できます。[AI クライアント](ai-clients.md)

<a name="which-ai-clients-are-supported"></a>

## どの AI クライアントに対応していますか？

Claude Code、Codex、ChatGPT をはじめとする MCP クライアントに対応しています。コンピューター上のクライアントは `deskway` プログラムを通じて接続します。スマートフォンやクラウドの AI アプリは、サーバーでリモート MCP が有効になっていれば HTTPS で接続します。

<a name="what-can-the-ai-do-on-a-computer"></a>

## AI はコンピューター上で何ができますか？

画面の確認、マウスとキーボードの操作、コマンドの実行、ファイルの読み書き、アプリの起動と終了ができます。Linux で画面とアプリを使うには、任意の[仮想デスクトップ](install-host-linux.md#virtual-desktop-optional)が必要です。どこまで許可されるかは、デバイスの AI の権限で決まります。[アクセス](devices.md#access)

<a name="how-is-the-ai-kept-under-control"></a>

## AI の操作はどのように管理されますか？

AI による操作は、権限を選んでオンにするまで、すべてのデバイスでオフになっています。各 AI クライアントには、サインイン済みのブラウザーでの承認が必要です。1 台のコンピューターを同時に使用できる AI デバイスは最大 8 台です。ブラウザーでは、AI セッションを一時停止または終了できます。Host のパネルでは、AI セッションを個別に切断したり、AI による操作をすべて停止したりできます。各コンピューターは、AI クライアントが呼び出したツールとその結果を記録します。

<a name="do-i-need-a-domain-or-a-public-server"></a>

## ドメインや公開サーバーは必要ですか？

ローカルネットワーク内で使う場合は、Windows または macOS の Deskway Host で **このコンピューターでローカルサービスを実行** を選択します。インターネット経由でアクセスする場合は、[セルフホスト](self-hosting.md#quick-install)を参照してください。

デバイスが同じ[仮想 LAN](self-hosting.md#virtual-lan) に参加していれば、別途サーバーを用意しなくても、操作対象のコンピューターでローカルサービスを実行できます。

<a name="can-i-connect-when-nobody-is-at-the-computer"></a>

## コンピューターの前に誰もいなくても接続できますか？

登録済みのコンピューターは、オンラインでリモートアクセスが有効になっていれば、無人でもアクセスできます。Windows では、ユーザーのパネルが接続されていれば、ロック画面でもデスクトップにアクセスできます。macOS では、有効にしていればログイン時に Host が起動し、ログイン後はロック画面でもアクセスできます。Linux では、systemd サービスがターミナルとファイルへのアクセスを提供します。[仮想デスクトップ](install-host-linux.md#virtual-desktop-optional)をインストールしていれば、そのデスクトップにもアクセスできます。

<a name="do-i-need-to-install-an-app-to-connect"></a>

## 接続するためにアプリのインストールは必要ですか？

いいえ。スマートフォン、タブレット、コンピューターのブラウザーでサーバーのアドレスを開くだけです。アプリ（PWA）としてのインストールは任意です。Deskway Host が必要なのは、操作対象のコンピューターだけです。

<a name="can-i-control-a-phone-an-emulator-or-a-simulator"></a>

## スマートフォンやエミュレーター、シミュレーターを操作できますか？

はい。Deskway Host を実行しているコンピューターにつなぎ、**マイデバイス** でオンにします。Android スマートフォンなら Deskway アプリを入れることもでき、その場合コンピューターは不要です。[デバイス](devices.md)

<a name="where-does-the-data-go"></a>

## データはどこを経由しますか？

画面、デスクトップの音声、入力はエンドツーエンドで暗号化されます。ネットワークが許せばブラウザーとコンピューターの間で直接やり取りされ、それができない場合はセルフホストのリレーを経由します。リレーは暗号化されたデータを転送するだけです。ローカルモードにはリレーがなく、仮想 LAN 経由の場合も含め、直接の経路が必要です。AI が操作している間、スクリーンショットとコマンドの出力は、使用している AI サービスに送信されます。

<a name="how-does-deskway-differ-from-rustdesk"></a>

## Deskway と RustDesk の違いは何ですか？

Deskway と RustDesk はどちらもセルフホストできます。Chrome リモート デスクトップは Google のサービス上で動作します。Deskway は MCP を内蔵し、AI のアクセス制御とアクティビティログを備えています。RustDesk は、Linux コンピューターがもともと表示しているデスクトップも表示できます。Deskway が Linux で動かすのは、専用の仮想デスクトップです。[詳しい比較](comparison.md)

<a name="does-closing-a-tab-stop-a-command"></a>

## タブを閉じるとコマンドは停止しますか？

いいえ。ペインやブラウザーのタブを閉じても、ターミナルはコンピューター上で実行され続けます。続けるには、サイドバーから開き直します。プログラムを停止するには、**ターミナルを終了** を選んで確定します。[ブラウザーで使うターミナル](overview.md#terminal)を参照してください。

<a name="why-does-a-locked-computer-ask-for-a-password"></a>

## ロック中のコンピューターでパスワードを求められるのはなぜですか？

既定では、コンピューターがロックされている間、ターミナルとファイルを使うには、サインインしているユーザーのシステムパスワードが必要です。Windows と macOS では、Deskway Host の **ロック中のアクセス** でこの確認をオフにできます。[セッションの確立](security.md#session-admission)を参照してください。
