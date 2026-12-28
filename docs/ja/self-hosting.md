# Deyrion サーバーのセルフホスト

[English](../self-hosting.md) · [简体中文](../zh-Hans/self-hosting.md) · [繁體中文](../zh-Hant/self-hosting.md) · 日本語 · [Deutsch](../de/self-hosting.md) · [Español](../es/self-hosting.md) · [Português (Brasil)](../pt-BR/self-hosting.md)

| 構成 | 用途 | Deyrion の実行場所 |
|---|---|---|
| [パブリックサーバー](#quick-install) | 仮想 LAN を使わず、異なるネットワーク上のデバイスを接続する場合 | ドメインを持つパブリックサーバー。インストーラーまたは Docker で構築 |
| [ローカルネットワーク](#local-mode) | 同じ自宅やオフィスの LAN 内にあるデバイスを接続する場合 | Windows または macOS のコンピューターで動くローカルサービス |
| [仮想 LAN](#virtual-lan) | 別々の場所にあるデバイスを 1 つのプライベートネットワークにまとめる場合 | 同じローカルサービス。別途サーバーは不要 |

2 つの LAN 構成は、どちらもローカルモードで動作し、ブラウザーとコンピューターの間に WebRTC の直接経路が必要です。サインインと権限の管理は引き続き Deyrion が行います。

<a name="local-mode"></a>

## ローカルモード

自宅やオフィスのネットワーク内にあるコンピューターでサーバーを実行します。ローカルモードではそのネットワーク内で直接接続するため、ドメイン、パブリックサーバー、STUN、TURN はいずれも不要です。

Windows と macOS では、Deyrion Host を開いて **ローカルサービスを実行** を選択します。**セットアップを完了** を選択し、ブラウザーで管理者パスワードを設定します。続いて Deyrion Host で **サービスのパスワードを入力** を選択し、このコンピューターをサインインさせます。**開く** を選ぶと、既定のブラウザーでハブが開きます。証明書のインストールを求めるシステムのプロンプトが表示されたら承認してください。ローカルサービスを開始すると、自動起動とスリープ防止も有効になります。**停止** を選択した場合も、設定のスイッチをオフにした場合も、同じ確認ダイアログが開きます。チェックボックスは既定でオフのため、次回サービスを開始したときもアカウント、コンピューター、ローカルアドレスはそのまま使えます。アカウント、コンピューター、サインイン情報を消去し、この Host をハブからサインアウトさせるには、**ローカルサービスのデータも削除する** をオンにして **停止して削除** を選択します。再び開始するにはセットアップが必要です。Host はこれらの変更を適用する前に、データフォルダーを別の場所へ移動します。移動に失敗した場合、データと設定はそのまま残ります。残ったファイルのクリーンアップは、Host の起動時に再試行されます。

ヘッドレスのマシンでは、サーバーを直接実行します。

```sh
deskway-server -local -listen :18499 -guide-listen :18498 -local-name "Office computer"
```

`-listen` は HTTPS のアドレスを指定します。`-guide-listen` は必須で、証明書セットアップページ用のプレーンな HTTP アドレスを指定します。ポートはそれぞれ別にしてください。2 つのリスナーには、ループバックではない同じプライベート LAN アドレスを指定するか、両方のポートの前のアドレスを省略してすべての LAN インターフェイスで待ち受けます。既定値の `-listen 127.0.0.1:8080` はローカルモードでは拒否されます。`-local-name` の既定値はコンピューターのホスト名で、UTF-8 で最大 40 文字まで指定できます。ローカルモードでは `-domain`、`-tls-cert`、`-tls-key`、`-public-ip`、`-stun` を指定しないでください。

ハブにプライベート IPv4 アドレスがある場合は、サインイン済みの Web クライアントで **スキャンして開く** を使うと、証明書ガイドのプレーンな HTTP アドレスを QR コードで共有できます。

正規化された `.local` ホスト名で開くこともできます。たとえば `SEAN_ASUS` という名前のコンピューターなら `http://sean-asus.local:18498/` です。正規化では ASCII 英字が小文字になり、使用できない文字の連続はハイフン 1 つに置き換えられます。同じポートでサーバーの LAN IP を使うこともできます。mDNS の応答には、起動時に参加したインターフェイスの現在のアドレスが使われます。新しいインターフェイスでアドバタイズするには、サーバーを再起動してください。

ガイドに表示される CA フィンガープリントを、ハブのコンピューター上で起動ログに出力されたものと照合してください。ダウンロードしたルート証明書の SHA-256 フィンガープリントが一致することを確認してから、インストールします。DER 形式の証明書は `openssl x509 -inform DER -in deskway-ca.crt -noout -fingerprint -sha256` で確認できます。ガイドに従って証明書をインストールしたら、**続行** を選択します。LAN IP でガイドを開いた場合は、mDNS が使えない環境でも、ブラウザーはその IP の HTTPS ポートへそのまま進みます。ブラウザーは HTTPS アドレスをハブの CA で検証します。LAN IP、`.local` 名、HTTPS の `localhost` は、いずれもサインイン時に同じハブ ID を使います。サーバーをバックアップするときは、デバイスが引き続き信頼できるよう、状態ファイルと同じ場所にある `local-ca/` も保存してください。

ハブのパネルで **セットアップを完了** を選んで管理者を作成し、**サービスのパスワードを入力** を選んでこのコンピューターを登録します。**開く** を選ぶと、通常のブラウザーのサインインページが開きます。

Deyrion Host のパネルから参加するには、**このネットワーク上で検出** の下でローカルサーバーを選択します。パネルが **サーバーアドレス** に完全なアドレスを入力します。結果が 1 件だけの場合は自動的に選択されます。アドレスを手動で入力する場合は、ハブの起動ログにあるフィンガープリントを使って `https://sean-asus.local:18499#ca=<64 hex digits>` の形式で指定します。このアドレスを **サーバーアドレス** に貼り付けるか `deskway-host enroll --server` に渡し、そのコンピューターでアカウントのパスワードを入力します。AI クライアントをサインインさせるには `deskway login '<address>' --user me` を実行し、表示されたコードをサインイン済みのブラウザーの承認画面で入力します。

Host と CLI は、それぞれの接続で固定（ピン留め）されたルート証明書を検証して保持します。Windows または macOS で Host 自体がローカルサービスを実行している場合は、そのサービスのルート証明書をブラウザーの信頼ストアに追加することもできます。セットアップリンクまたはアカウントリンクを開くときに、システムのプロンプトを承認してください。Host は、サインアウト時に自分が追加したルート証明書を削除します。別のローカルサーバーをブラウザーで開くには、そのサーバーの証明書ガイドに従ってください。

<a name="virtual-lan"></a>

## 仮想 LAN

外出先からスマートフォンでコンピューターにアクセスするには、操作対象の Windows または macOS のコンピューターでローカルサービスを実行し、両方のデバイスを同じ仮想ネットワークに参加させます。別途 Deyrion サーバーやパブリックドメインを用意する必要はありません。そのコンピューターと仮想ネットワーククライアントは常にオンラインにしておいてください。

ローカルモードが接続を受け付けるのは、両端のアドレスがどちらもプライベートアドレス（10.0.0.0/8、172.16.0.0/12、192.168.0.0/16、リンクローカル、または IPv6 のユニークローカルアドレス）である場合だけです。仮想ネットワークのアドレス範囲は、これらの中から既存のネットワークと重複しないものを選んでください。

[Tailscale の既定の IPv4 アドレス](https://tailscale.com/docs/concepts/tailscale-ip-addresses)は、[共有アドレス空間](https://www.rfc-editor.org/rfc/rfc6598)である 100.64.0.0/10 に含まれます。ローカルリスナーとローカル中間証明書のどちらも、この範囲を許可していません。

1. 両方のデバイスを、[ZeroTier](https://docs.zerotier.com/start/) などのプライベートネットワークに参加させます。
2. [ローカルモード](#local-mode)の説明に従ってローカルサービスを開始し、管理者パスワードを設定して Host にサインインします。証明書ガイドと HTTPS サービスへのアクセスは、信頼できるデバイスだけに制限してください。仮想ネットワーク上のピア間で UDP を許可します。パブリック側のポート転送は不要です。
3. コンピューターの仮想 IP とガイドポートで証明書ガイドを開きます。自動検出、`.local` 名、QR コードは別のアドレスを指している場合があります。
4. 証明書をインストールする前に、CA フィンガープリントをコンピューター上のものと照合します。HTTPS に進んでサインインし、ターミナルでコマンドを 1 つ実行します。リモートアクセスを確認するには、スマートフォンの Wi-Fi をオフにし、モバイルデータ通信で接続します。

**サインインはできるのに接続できませんか？** Web サイトにアクセスできても、わかるのはサービスに到達できることだけです。ローカルモードには TURN リレーがないため、ブラウザーと Host の間に、仮想ネットワーク経由の WebRTC の直接経路が必要です。ルート、ピアのアクセスルール、ファイアウォールを確認してください。直接経路を確保できない場合は、[パブリックサーバー](#quick-install)を使用してください。

<a name="quick-install"></a>

## クイックインストール

systemd を使用する Debian または Ubuntu で、ドメインの DNS A レコードをサーバーのパブリック IPv4 アドレスに向け、[ファイアウォールのポートを開放](#open-the-firewall)します。`curl` と `ca-certificates` をインストールしたうえで、ご自身のドメインを指定してサーバー上で次のコマンドを実行します。

```sh
releases=https://github.com/aerialSpire/deyrion/releases &&
  page=$(curl -q -fsSL --proto '=https' -o /dev/null -w '%{url_effective}' "$releases/latest") &&
  tag=${page##*/} &&
  installer=$(curl -q -fsSL --proto '=https' "$releases/download/$tag/install-server.sh") &&
  printf '%s\n' "$installer" | sudo sh -s -- --domain desk.example.net --version "$tag"
```

インストーラーは、TURN 用にドメインのパブリック IPv4 アドレスを DNS で調べ、リリースアーカイブを検証し、インストールしたサービスが動作していることを確認します。セットアップが未完了の場合は、1 回限り有効な管理者リンクが表示されます。1 時間以内に開き、[初回のサインイン](#7-first-sign-in-and-adding-people)の手順に従ってください。リリースを指定するには `--version` の後の `"$tag"` を目的のタグに置き換えます。ソースからビルドする場合やインストール内容をカスタマイズする場合は、[手動インストール](#install-by-hand)の手順を使います。アプリケーションからサーバーの MCP アドレスに直接接続できるようにするには、[リモート MCP](#remote-mcp) を参照してください。

以下の例では次の値を使っています。ご自身の値に置き換えてください。

| 例 | 意味 |
|---|---|
| `desk.example.net` | ご自身のドメイン |
| `203.0.113.10` | サーバーのパブリック IPv4 アドレス |
| `me` | 最初の（管理者）アカウントのサインイン名 |

<a name="1-what-you-need"></a>

## 1. 必要なもの

- systemd とパブリック IPv4 アドレスを備えた Linux サーバー。以下のコマンドは、x86-64（`amd64`）または ARM64（`arm64`）上の Debian 12、Ubuntu 22.04 以降を想定しています。数人で使うなら 1 vCPU、512 MB の RAM で十分です。CPU よりも、TURN リレーが使える帯域幅のほうが重要です。
- そのアドレスを指す DNS `A` レコードを持つドメイン名。
- サーバーが Let's Encrypt の証明書を自力で取得できるよう、TCP ポート 443 にサーバーへ直接（ロードバランサーやほかのプロキシを経由せずに）到達できること。すでにポート 443 で Web サーバーを運用している場合は、[リバースプロキシの背後で使用する](#behind-a-reverse-proxy)を参照してください。
- `sudo` を使える権限。

<a name="open-the-firewall"></a>

### ファイアウォールの開放

プロバイダーのファイアウォール（セキュリティグループ）と、有効になっていればサーバー自体のファイアウォールで、次の受信ポートを許可します。

| ポート | 用途 |
|---|---|
| TCP 443 | HTTPS、シグナリング、証明書の発行 |
| TCP および UDP 3478 | STUN と TURN |
| UDP 49160–49359 | TURN のリレートラフィック |

`ufw` を使う場合は次のとおりです。

```sh
sudo ufw allow 443/tcp
sudo ufw allow 3478
sudo ufw allow 49160:49359/udp
```

管理者としてサインインしたら、**リレー** を開いて **チェック** を選択します。メインリレーとオンラインの各ノードについて、各リスナーに到達できるかどうか、到達できない場合はどのポートを開放すればよいかが表示されます。少なくとも 1 つのリスナーが応答した場合は、このブラウザーのトラフィックがリレーを通過したかどうかも表示されます。通過しなかった場合は、リレーの UDP リスナーポートと UDP リレーポートの範囲を開放してください。このブラウザーに対して UDP をブロックしているネットワークでも、同じ結果になります。

`getent -s dns ahostsv4 desk.example.net.` を実行すると、サーバーのパブリック IPv4 アドレスが表示されるはずです。

<a name="install-by-hand"></a>

## 手動インストール

<a name="2-download-the-server"></a>

### 2. サーバーのダウンロード

アーキテクチャに合ったアーカイブをダウンロードし、展開する前に検証します。

```sh
sudo apt-get update && sudo apt-get install -y curl ca-certificates

tag=v0.3.0   # the release to run; see https://github.com/aerialSpire/deyrion/releases
arch=$(dpkg --print-architecture)   # amd64 or arm64
base="https://github.com/aerialSpire/deyrion/releases/download/$tag"
curl -fLO "$base/deskway-server-linux-$arch.tar.gz"
curl -fLO "$base/SHA256SUMS"
sha256sum --check --ignore-missing SHA256SUMS &&
  tar -xzf "deskway-server-linux-$arch.tar.gz" &&
  cd "deskway-server-linux-$arch"
```

展開する前に、アーカイブ名の横に `OK` と表示されていることを確認してください。続いて手順 4 に進みます。

代わりにコンテナーでサーバーを実行する場合は、[Docker で実行する](#running-in-docker)を参照してください。

<a name="3-or-build-the-server-from-source"></a>

### 3. またはソースからサーバーをビルドする

リリースをすでにダウンロードした場合は、手順 4 に進みます。ソースからビルドするには、Git と [Go 1.26 以降](https://go.dev/dl/)をインストールします。

`go version` で `go1.26` 以降が表示されることを確認します。続いてサーバーをビルドし、リリースに含まれるものと同じファイルをまとめます。

```sh
git clone https://github.com/aerialSpire/deyrion.git deskway
cd deskway
git checkout v0.3.0   # the release you want to run; omit to build the latest main
go build -o bin/deskway-server ./cmd/deskway-server

mkdir -p ~/deskway-server
cp bin/deskway-server deploy/systemd/deskway.service LICENSE ~/deskway-server/
cd ~/deskway-server
```

Web クライアントはバイナリに組み込まれているため、ほかにデプロイするものはありません。別のコンピューターでビルドしてバイナリをコピーすることもできます。Go は追加ツールなしでクロスコンパイルできるため、Windows や macOS からでもビルドできます。

```sh
GOOS=linux GOARCH=amd64 go build -o bin/deskway-server ./cmd/deskway-server
```

<a name="4-install-the-server-and-prepare-its-state-directory"></a>

### 4. サーバーのインストールと状態ディレクトリの準備

`deskway-server` があるフォルダーで、バイナリをインストールし、システムユーザーと状態ディレクトリを作成します。

```sh
sudo install -m 755 deskway-server /usr/local/bin/deskway-server
sudo useradd --system --user-group --home-dir /var/lib/deskway --shell /usr/sbin/nologin deskway
sudo install -d -m 700 -o deskway -g deskway /var/lib/deskway
```

サービスを開始したら、[手順 7](#7-first-sign-in-and-adding-people) で管理者を作成します。

<a name="5-ai-client-programs"></a>

### 5. AI クライアントプログラム

Linux 版のリリースアーカイブには、Windows x64、macOS、Linux 用の AI プログラムが含まれています。インストーラーと Docker イメージは、これらを `/usr/local/share/deskway/clients/` に配置します。手動でインストールする場合は、アーカイブの `clients/` フォルダーをそこにコピーしてください。サーバーは実際の実行ファイルからの相対パス `../share/deskway/clients` でこのフォルダーを見つけ、ディスクから配信します。

独自のファイルやソースからビルドしたファイルは、`/var/lib/deskway/clients`（状態ファイルと同じ場所にある `clients` フォルダー）に直接置くことができます。この場所は `-clients` フラグで変更できます。次の名前と完全に一致するファイルは、同梱のファイルより優先されます。

| ファイル名 | 対象 |
|---|---|
| `deskway-windows-x64.exe` | x64 版 Windows |
| `deskway-windows-arm64.exe` | ARM 版 Windows（自分でビルドします。下記参照） |
| `deskway-macos-arm64` | Apple シリコン搭載の macOS |
| `deskway-macos-x64` | Intel プロセッサー搭載の macOS |
| `deskway-linux-x64` | x64 版 Linux |
| `deskway-linux-arm64` | ARM64 版 Linux |

オフライン環境でリリースをインストールする場合は、対応するリリースアセットを使います。プログラムを自分でビルドするには、Windows で `scripts\build-ai-clients.ps1 <folder>` を実行します。x64 版のプログラムがビルドされ、Rust の `aarch64-pc-windows-msvc` ターゲットがインストールされていれば ARM64 版もビルドされます。`scripts/build-ai-clients.sh <folder>` は、Mac では macOS 用の 2 つのプログラムをビルドし、Linux ではそのマシンのアーキテクチャ向けにビルドします。Debian または Ubuntu で Linux 版をビルドするには、`libssl-dev` と `pkg-config` をインストールしてください。ビルドしたファイルは、上記の名前で `/var/lib/deskway/clients` にコピーします。

サーバーは、リクエストのたびにこれらのフォルダーを読み込みます。

**AI クライアントを追加** の **ローカルインストール** には、サーバーが読み取れるプログラムが一覧表示されます。プログラムが表示されない場合は、ファイル名と権限を確認してください。

<a name="6-start-the-service"></a>

### 6. サービスの開始

手順 2 または 3 のフォルダーには、堅牢化された systemd ユニットのテンプレート `deskway.service` が含まれています。そのフォルダーで、ドメインと IP アドレスを記入してインストールします。

```sh
deskway_domain=desk.example.net
deskway_public_ip=203.0.113.10

sed -e "s/@DOMAIN@/$deskway_domain/g" -e "s/@IP@/$deskway_public_ip/g" deskway.service \
  | sudo tee /etc/systemd/system/deskway.service >/dev/null
sudo systemctl daemon-reload
sudo systemctl enable --now deskway
```

このユニットは、`deskway` ユーザーとしてポート 443 でサーバーを実行します。`-domain` は Let's Encrypt の証明書を自動的に取得して `/var/lib/deskway/certs` にキャッシュし、`-public-ip` は組み込みの TURN リレーを有効にします。両方を有効にすると、通常の TURN ポートをブロックしているネットワーク向けに、TCP 443 で TURN over TLS も提供されます。ファイアウォールのポートは同じものを開放したままにしてください。

`sudo systemctl status deskway` で `active (running)` と表示され、`sudo journalctl -u deskway -n 20 --no-pager` の出力に `TURN relay on port 3478` と `listening on :443` が含まれていれば正常です。この時点で `https://desk.example.net` にサインインページが表示されます。初回の読み込みは、証明書の発行中に数秒かかることがあります。

<a name="7-first-sign-in-and-adding-people"></a>

## 7. 初回のサインインとメンバーの追加

インストーラーが表示した 1 回限りのリンクを開きます。手動でインストールした場合や新しいリンクが必要な場合は、Deyrion の実行中に、サービスユーザーとして次のコマンドを実行します。こうすることで、コマンドが作成するリンクファイルとロックファイルにサービスがアクセスできます。

```sh
sudo -u deskway /usr/local/bin/deskway-server admin-link -data /var/lib/deskway/state.json -url https://desk.example.net
```

`-url` には、既定以外のポートを含め、公開されている HTTPS のオリジンを指定します。`-data` にはサービスと同じパスを指定します。リンクは 1 回だけ使用でき、1 時間で失効します。管理者がまだいない場合は、管理者のサインイン名（例：`me`）とパスワードを設定する画面が表示されます。管理者がすでにいる場合は、そのアカウントのパスワードをリセットします。いずれの場合も、ブラウザーはそのままサインインした状態になります。

ほかのユーザーにアカウントを発行するには、自分の名前の下にあるメニューを開き、**メンバー**、**ユーザーを作成** の順に選択します。招待リンクとアカウント名を含むメッセージをコピーし、相手に個別に送ってください。メンバーは 7 日以内に、そのリンクからパスワードを設定してサインインする必要があります。新しいブラウザーでは、アカウントのパスワードでサインインします。[アカウント](accounts.md)を参照してください。

<a name="8-add-your-first-computer"></a>

## 8. 最初のコンピューターの追加

操作したいコンピューターに Deyrion Host をインストールし、そのコンピューターを所有するアカウントで `https://desk.example.net` にサインインさせます。

- Windows: [Windows に Deyrion Host をインストールする](install-host-windows.md)
- macOS: [macOS に Deyrion Host をインストールする](install-host-macos.md)
- Linux: [Linux に Deyrion Host をインストールする](install-host-linux.md)

1 つのアカウントに登録できるコンピューターは最大 10 台です。

<a name="9-verify-from-another-network"></a>

## 9. 別のネットワークからの動作確認

スマートフォンの Wi-Fi をオフにし、モバイル通信で `https://desk.example.net` を開きます。アカウントのパスワードでサインインします。コンピューターを開き、デスクトップ、ターミナル、ファイルのいずれかを試します。セッションのツールバーには **直接** または **リレー** と表示されます。**リレー** と表示された状態でセッションが正常に動作していれば、TURN が使われていることを確認できます。リレーへの到達性を個別にテストするには、管理者として **リレー** を開き、**チェック** を選択します。

<a name="relay-nodes"></a>

## リレーノード

セッションで TURN が必要になったときの経路を短くするため、コンピューターに近いリージョンでリレーノードを実行できます。アカウント、シグナリング、Web サイトはメインサーバーに残ります。リレーノードは暗号化されたセッショントラフィックを転送するもので、到達可能なパブリック IPv4 アドレスが必要です。ドメインと HTTPS 証明書が必要なのはメインサーバーだけです。TCP 443 でのフォールバックもメインサーバーに残ります。

各ノードで次の受信ポートを開放し、メインサーバーへの送信 HTTPS を許可します。

| ポート | 用途 |
|---|---|
| TCP および UDP 3478 | STUN と TURN |
| UDP 49160–49359 | TURN のリレートラフィック |

ノードには同じ `deskway-server` バイナリを配置します。HTTPS で管理者としてサインインし、アカウントメニューから **リレー** を開いて **リレーを追加** を選択します。生成されたコマンドを、10 分以内にノード上で実行します。各トークンは 1 回だけ使用できます。

```sh
deskway-server relay -join https://desk.example.net -token TOKEN
```

参加リクエストにパブリック IPv4 アドレスが含まれていれば、メインサーバーはリレーのアドレスを推定できます。メインサーバーがリバースプロキシの背後にある場合や、リレーが受信トラフィックに別のアドレスを使う場合は、`-public-ip` にリレーのパブリック IPv4 アドレスを指定してください。ポートを変更するには `-turn-port`、`-turn-min-port`、`-turn-max-port` を使い、ノード上で対応するポートを開放します。

ノードは、登録時に受け取った ID、シークレット、アカウントごとの上限を、`-data`（既定値は `deskway-relay`）内の非公開ファイル `relay.json` に保存します。再起動するときは、同じディレクトリとポート設定を使ってください。2 回目以降は `-token` を省略できます。アドバタイズするアドレスや TURN ポートを変更するには、新しいトークンとデータディレクトリで登録し直し、古いエントリを削除します。

systemd を使う場合は、ノードでもメインのユニットテンプレートを使います。`deskway` ユーザーとして `-data /var/lib/deskway` を指定して一度登録し、フォアグラウンドのプロセスを停止してから、ユニットの `ExecStart` 行を置き換えます。

```ini
ExecStart=/usr/local/bin/deskway-server relay -join https://desk.example.net -data /var/lib/deskway
```

TURN ポートや範囲を独自に指定するフラグは、ユニットに残しておいてください。**リレー** で **更新** を使うと、最新のオンライン状態または最終確認日時を確認できます。各接続には、メインリレー（設定されている場合）と、コンピューターからの往復時間が最も短いオンラインのノードが割り当てられます。ブラウザーまたは CLI とコンピューターは同じ 2 つのリレーを受け取り、両方から候補を収集します。リレーを使うかどうかは接続ごとに決まり、直接経路が優先されます。再接続時にはリレーが改めて割り当てられます。ノードを削除すると、メインサーバーはそのノードを提供しなくなり、資格情報の更新も停止します。残っているトラフィックを終了するには、ノード上でプロセスを停止してください。

<a name="running-in-docker"></a>

## Docker で実行する

サーバーは、`linux/amd64` と `linux/arm64` 向けのコンテナーイメージ `ghcr.io/aerialspire/deskway-server` としても公開されています。イメージにはサーバーのバイナリだけが含まれ、特権のないユーザー（uid 65532）として実行され、データは `/data` に保存されます。手順 2 ～ 6 の代わりに使用します。ファイアウォール（手順 1）と手順 7 以降は変わりません。

ホストのネットワークを使用してください。TURN リレーには UDP 3478 と 49160–49359 の範囲全体が必要で、さらにサーバーの実際のパブリックアドレスを認識できなければなりません。Docker のプロキシ経由で 200 個のポートをマッピングすると、遅く不安定になります。

```sh
tag=0.3.0   # the release version, without the leading "v"
image=ghcr.io/aerialspire/deskway-server:$tag

sudo install -d -m 700 -o 65532 -g 65532 /var/lib/deskway
sudo docker run -d --name deskway --restart unless-stopped --network host \
  -v /var/lib/deskway:/data "$image" \
  -data /data/state.json -listen :443 -domain desk.example.net -public-ip 203.0.113.10
```

コンテナーは、特権のないユーザーのままポート 443 にバインドできます。サーバーのログは `sudo docker logs deskway` で確認できます。実行中のコンテナー内でリンクを発行するコマンドを実行し、手順 7 と同様にリンクを開きます。

```sh
sudo docker exec deskway /usr/local/bin/deskway-server admin-link -data /data/state.json -url https://desk.example.net
```

イメージにはリリース版の AI クライアントが含まれています。同梱のファイルを上書きするには、ホストの `/var/lib/deskway/clients` にファイルを置きます。コンテナー内では `/data/clients` として参照されます。ファイルは uid 65532 から読み取れる必要があります。

アップグレードするには、新しいバージョンをプルしてから、コンテナーを停止してデータをバックアップします。

```sh
sudo docker stop deskway && sudo docker rm deskway
sudo cp -a /var/lib/deskway /var/lib/deskway.bak-$(date +%F)
```

プログラムを同梱版に戻すには、上書き用のファイルをホストの `clients` フォルダーから移動します。同じ `docker run` コマンドに新しいタグを指定して、新しいコンテナーを起動します。

<a name="server-options"></a>

## サーバーのオプション

これらのフラグは、ユニットの `ExecStart` 行で指定します。

| フラグ | 既定値 | 意味 |
|---|---|---|
| `-listen` | `127.0.0.1:8080` | 待ち受けるアドレス。`-domain` または `-tls-cert` と組み合わせる場合は `:443` を指定 |
| `-data` | `deskway-data/state.json` | 状態ファイル。使用する場合、`certs`、`local-ca`、`clients` フォルダーはこのファイルと同じ場所に置かれる |
| `-local` | オフ | ローカル CA と mDNS 検出を使う[ローカルモード](#local-mode)で実行 |
| `-guide-listen` | | ローカルモードで証明書ガイドに使うプレーンな HTTP アドレス |
| `-local-name` | ホスト名 | ローカルモードでアドバタイズする名前。UTF-8 で最大 40 文字 |
| `-domain` | | このドメインの Let's Encrypt 証明書をポート 443 経由で自動取得（ポート 80 は閉じたままで可） |
| `-tls-cert`, `-tls-key` | | `-domain` の代わりに、独自の証明書ファイルと鍵ファイルを使用 |
| `-public-host` | | 独自の証明書で TURN over TLS を使う場合のパブリックホスト名。証明書に具体的な DNS 名が 1 つだけ含まれているのではない場合に指定 |
| `-public-ip` | | メインサーバーのパブリック IPv4 アドレス。組み込みの TURN リレーを有効にする |
| `-turn-port` | `3478` | TURN ポート（UDP と TCP） |
| `-turn-min-port`, `-turn-max-port` | `49160`, `49359` | リレーのポート範囲。ファイアウォールでも同じ範囲を開放する |
| `-relay-account-mbps` | `30` | リレーごとに各アカウントへ割り当てる帯域幅（送受信の合計）。新しいノードは参加時にこの値を受け取る |
| `-stun` | | TURN がオフのときに配布する STUN URL（カンマ区切り） |
| `-clients` | 状態ファイルと同じ場所の `clients` | AI クライアントプログラムのフォルダー |
| `-remote-mcp` | オフ | 承認済みのリモートアプリケーションが HTTPS 経由で `/mcp` に接続できるようにする |
| `-mcp-public-url` | 可能な場合は HTTPS 設定から推定 | リモート MCP の公開 HTTPS オリジン（例：`https://desk.example.net`） |

<a name="remote-mcp"></a>

### リモート MCP

リモート MCP は既定でオフです。Linux x64 または ARM64 のサーバーと、公開 HTTPS アドレスが必要です。公開されているサーバーコンテナーには必要な共有ライブラリが含まれていないため、必要な AI クライアントプログラムを実行できません。ネイティブの Linux インストールを使用してください。

オフの場合でも、**マイデバイス → AI クライアントを追加** には **リモート接続** が表示されます。管理者には `-remote-mcp` 起動オプションが、メンバーにはサーバー管理者に問い合わせるよう促すメモが表示されます。LAN モードでは、リモート MCP には公開 HTTPS サーバーが必要で LAN モードでは利用できない旨が全員に表示されます。

リモート MCP は同梱の AI クライアントを使用します。このプログラムには glibc 2.35 以降、OpenSSL 3（Debian 12 と Ubuntu 22.04 では `libssl3`）、システムの CA 証明書が必要です。clients ディレクトリに同じ名前のファイルを置くと、同梱版より優先されます。その場合、運用者がそのファイルを最新の状態に保つ必要があります。

- **インストーラーを使う場合**は、[クイックインストールのコマンド](#quick-install)に `--remote-mcp` を付けて実行します。インストーラーで管理している既存のサーバーで有効にするには、同じオプションとドメインを指定します。オフにするには `--no-remote-mcp` を使います。どちらのオプションも付けずに再実行した場合や、`deskway-server upgrade` を実行した場合、設定はそのまま維持されます。インストーラーが切り替えられるのは、出荷時の `ExecStart` コマンド（元の空白の入れ方のまま、`-remote-mcp` フラグの有無だけが異なるもの）に限られます。コマンドをカスタマイズしている場合や、`ExecStart` をドロップインで指定している場合は、下記の手動の手順を使ってください。インストーラーが MCP を有効にする前に、新しいサーバー実行ファイルが AI クライアントプログラムを確認します。切り替え後にサービスの起動に失敗した場合、インストーラーは直近のジャーナルを表示し、以前のサービスユニットに戻して再起動します。
- **手動の場合**は、ユニットの `ExecStart` 行に `-remote-mcp` を追加し、`sudo systemctl daemon-reload` と `sudo systemctl restart deskway` を実行します。オフにするには、フラグを削除して同じ 2 つのコマンドを実行します。事前に AI クライアントプログラムを確認するには、サービスユーザーとして `deskway-server remote-mcp-check -data /var/lib/deskway/state.json` を実行します。サービスで `-clients` ディレクトリを指定している場合は、それも渡してください。このチェックはディスク上の既存のプログラムを使い、サービスの実行中でも実行できます。

リバースプロキシで HTTPS を終端する場合や、サーバーがドメインや証明書から公開オリジンを推定できない場合は、サーバーのコマンドに `-mcp-public-url https://desk.example.net` を指定します。`/mcp`、`/.well-known/oauth-*`、`/oauth/`、および `/api/mcp/approval` と `/api/ai/remote` を含む通常の Web クライアントのルートを Deyrion に転送してください。`Authorization` ヘッダーと MCP のヘッダーを保持し、`X-Forwarded-Proto: https` を設定します。サインインとシグナリングのため、サーバーの AI クライアントがその公開 HTTPS オリジンに到達し、検証できる必要があります。

サーバー（状態ファイルと同じ場所にある `mcp/` フォルダー）とそのバックアップには、承認済みのリモートアプリケーションの AI デバイスキーが保存されます。そのため、サーバーを管理できる人は、AI による操作が有効なコンピューターでそれらのキーを使用できます（[セキュリティ](security.md#limits)）。リモート MCP をオフにするとルートはオフラインになりますが、承認済みアプリケーションの記録とプロファイルは保持されます。そのすべてのサインインを終了するには、**マイデバイス** で **リモートアプリ · HTTPS** エントリのメニューから **削除** を選択します。

Web クライアントで **AI クライアントを追加 → リモート接続** を開き、**MCP アドレスをコピー** をクリックします。Deyrion のチェックアウトから、ブラウザーと同じマシン上で Node.js 20 以降を使い、コピーしたアドレスに置き換えて次のコマンドを実行します。

```sh
node scripts/check-mcp.mjs https://desk.example.net/mcp
```

表示された認可 URL をサインイン済みのブラウザーで開き、**Deyrion MCP check** を承認します。チェックでは、検出、認可、初期化、ツール、アプリケーションから見えるコンピューターが報告されます。`--refresh` を付けると、リフレッシュトークンのローテーションと古いトークンの拒否も確認します。古いトークンを再利用すると、そのサインインは無効になります。確認が終わったら、**マイデバイス** で **Deyrion MCP check** を削除してください。アプリケーションには、[AI クライアント](ai-clients.md#connect-a-remote-application)の説明に従って同じ HTTPS アドレスを指定します。

サーバーが許可する上限は、保留中の認可がアドレスごとに 16 件・全体で 256 件、未使用のクライアント登録がアドレスごとに 32 件・全体で 1,024 件、付与（グラント）がアカウントごとに 32 件です。有効な付与のない登録は、24 時間使用されないと失効します。MCP エンドポイントが受け付けるリクエストは、認証済みの付与ごと、および未認証の呼び出し元についてはアドレスごとに、1 分あたり 240 件までです。

<a name="your-own-certificate"></a>

### 独自の証明書を使用する

ユニット内の `-domain @DOMAIN@` を `-tls-cert /etc/deskway/fullchain.pem -tls-key /etc/deskway/privkey.pem` に置き換えます。どちらのファイルも `deskway` ユーザーが読み取れる必要があります（例：所有者 `root`、グループ `deskway`、モード `640`）。`ProtectSystem=strict` でも `/etc` は読み取り可能なままです。`-public-ip` でリレーを有効にしている場合、証明書にワイルドカードを含まない DNS 名が 1 つだけ記載されていれば、Deyrion は TURN のホスト名を推定します。複数の DNS 名やワイルドカードを含む証明書では、`*.example.net` に対する `desk.example.net` のように、証明書の対象となる具体的なパブリックホスト名を `-public-host` に指定してください。サーバーは起動時に証明書を読み込むため、証明書を更新したら `sudo systemctl restart deskway` を実行します。

<a name="behind-a-reverse-proxy"></a>

### リバースプロキシの背後で使用する

Deyrion はポート 443 で直接実行することをお勧めします。別の Web サーバーがすでにポート 443 を使用している場合は、その背後で Deyrion を実行できますが、次の制限があります。

- プロキシは WebSocket のアップグレードを通過させ、`X-Forwarded-Proto: https` を設定する必要があります。
- Web アセットでは、オリジンの `Cache-Control`、`ETag`、`Vary: Accept-Encoding` ヘッダーを保持してください。`/v/<version>/` のファイルは変更されません。エントリーページ、マニフェスト、Service Worker、`/client-build.json` はデプロイ時に変わる可能性があるため、再検証が必要です。
- Deyrion からは、すべてのリクエストがプロキシから来ているように見えます。AI クライアントの承認プロンプトにはデバイスではなくプロキシのアドレスが表示され、パスワードの試行失敗回数の制限も全員にまとめて適用されます。そのため、1 人が誤ったパスワードを繰り返し入力すると、ほかのユーザーも一時的にロックアウトされることがあります。
- Deyrion は転送されたクライアントアドレスのヘッダーを使用しないため、呼び出し元のアドレスに基づく MCP の制限には、プロキシのソケットアドレスが使われます。
- プロキシの背後でプレーンな HTTP リスナーを使う場合でも、リレーはポート 3478 と 49160–49359 を直接使用します。HTTPS ポートで TURN over TLS を使うには、Deyrion 側で TLS を終端する必要があります。

Caddy は、既定でプロキシの 2 つの要件をどちらも満たしています。最小構成の Caddyfile は次のとおりです。

```
desk.example.net {
    reverse_proxy 127.0.0.1:8080
}
```

Deyrion のユニットで、`-listen :443 -domain @DOMAIN@` を `-listen 127.0.0.1:8080` に置き換え、`AmbientCapabilities=` 行と `CapabilityBoundingSet=` 行を削除します。これらの行は、サーバーがポート 443 にバインドできるようにするためだけのものです。

<a name="upgrading"></a>

## アップグレード

<a name="fresh-state-cutover"></a>

### 新しい状態での移行

新しいバイナリが既存の状態形式を受け付けない場合は、サーバーを停止し、バックアップを残したうえで、新しい状態ディレクトリから開始します。新しいアカウントリンクを発行し、各 Host を更新して、各コンピューターでローカルにサインインします。古いサイトデータ（Service Worker とキャッシュを含む）を消去し、新しいパスワードを入力する前に、オンラインの状態で新しいビルドを開いてください。

まずリリースノートを読み、[サーバーのデータをバックアップ](#backup-and-restore)してください。現在インストールされているバイナリに `upgrade-check` がある場合は、それを実行してプロトコルの準備状況を確認します。このコマンドは、サービスの実行中に最後に保存された状態を読み取ります。

```sh
sudo -u deskway /usr/local/bin/deskway-server upgrade-check -data /var/lib/deskway/state.json
```

終了ステータス 0 は、登録済みのすべてのコンピューターがこのバイナリのプロトコルバージョンを報告していることを意味します。ステータス 1 は、少なくとも 1 台のコンピューターが `older`、`newer`、`unknown` のいずれかと判定されたことを意味します。ステータス 2 はチェックの失敗を意味します。バージョンが不明なコンピューターは、オンラインにしてバージョンを報告させてください。Host と AI クライアントは、インストールされているサーバーのプロトコルバージョンと一致している必要があります。

<a name="automated-upgrade"></a>

### 自動アップグレード

systemd でインストールした場合は、インストーラーを再実行します。インストーラーはダウンロードを検証し、インストール済みのバイナリを置き換えて再起動する前に、設定済みの状態ファイルに対して新しいバイナリを実行します。チェックで互換性のない状態と報告された場合は、[新しい状態での移行](#fresh-state-cutover)に従ってください。インストーラーが状態ファイルのパスを特定できないユニットの場合は、[手動でアップグレード](#upgrade-by-hand)してください。リリースを指定するには `--version` の後の `"$tag"` を目的のタグに置き換えます。

```sh
releases=https://github.com/aerialSpire/deyrion/releases &&
  page=$(curl -q -fsSL --proto '=https' -o /dev/null -w '%{url_effective}' "$releases/latest") &&
  tag=${page##*/} &&
  installer=$(curl -q -fsSL --proto '=https' "$releases/download/$tag/install-server.sh") &&
  printf '%s\n' "$installer" | sudo sh -s -- --domain desk.example.net --version "$tag"
```

<a name="upgrade-by-hand"></a>

### 手動でアップグレードする

新しいリリースは手順 2 で入手するか、手順 3 でソースからのビルドを続けます。サービスを停止し、設定済みの状態ファイルのパスを指定して、新しいバイナリで `upgrade-check -state-only -data FILE` を実行します。チェックに成功したら、手順 4 と同様にバイナリをインストールしてサービスを開始します。互換性のない状態の場合は、[新しい状態での移行](#fresh-state-cutover)に従ってください。

<a name="after-upgrading"></a>

### アップグレード後の作業

各コンピューターの Deyrion Host を更新します。Windows では、新しい `DeskwayHost-Setup-windows-x64.exe` を実行して **更新** を選択します。macOS では、Deyrion Host を終了し、「アプリケーション」フォルダー内の `Deskway.app` を置き換えます。Linux では、[更新](install-host-linux.md#updating)の手順に従ってください。[プロトコルのバージョン](../protocol.md#versions-and-capabilities)も参照してください。

手動でアップグレードする場合は、同梱の `clients/` フォルダーを、検証済みの新しいアーカイブに含まれるものに置き換えます。インストーラーと `deskway-server upgrade` は、これを自動で行います。[clients ディレクトリ](#5-ai-client-programs)に直接置いたファイルは引き続き優先されるため、配信を続けたい独自のファイルも置き換えてください。

ローカルの AI クライアントの再インストールが必要なのは、プロトコルのバージョンが変わった場合だけです。サインイン済みのブラウザーで **マイデバイス → AI クライアントを追加** を開き、インストール用のプロンプトを改めて AI に渡します。ローカルのサインインと承認は引き継がれます。ブラウザーは新しい Web クライアントを読み込み、「Deyrion の新しいバージョンの準備ができました」と表示します。

<a name="backup-and-restore"></a>

## バックアップと復元

復元すると、サーバーのすべてのデータがバックアップ時点の状態に戻ります。バックアップ後にパスワードを変更して使っていたコンピューターでは、ローカルでのサインインが必要になります。

サービスが保持するデータはすべて `/var/lib/deskway` にあります。`state.json`（アカウント、ブラウザーのログイン、コンピューター、AI クライアントの承認）、`state.json.links`（アカウントリンク）、`certs/`、`clients/`、さらにリモート MCP を使う場合は `mcp/`（承認済みアプリケーションの AI プロファイルとデバイスキー）です。整合性のあるコピーを取るには、サービスを停止してください。リンクの発行は、サービスが再び動作してから行います。

```sh
sudo systemctl stop deskway
sudo tar -C /var/lib -czf deskway-backup.tar.gz deskway
sudo systemctl start deskway
```

復元するには、サービスを停止し、所有者 `deskway`、モード `700` でフォルダーを元の場所に戻してから、サービスを再び開始します。

<a name="troubleshooting"></a>

## トラブルシューティング

アカウントリンクのファイルが読み取れない場合は、サーバーを停止し、`state.json.links` を別の場所に移動してから再起動します。そのうえで新しいリンクを発行してください。不正なリセットから復旧するには、サーバーの管理権を取り戻し、新しいリセットリンクを使用したうえで、各コンピューターで新しいパスワードを使ってサインインします。

ログは `sudo journalctl -u deskway -n 100 --no-pager` で確認できます。

| 症状 | 確認事項 |
|---|---|
| HTTPS のページが表示されない | DNS レコードがこのサーバーを指しているか。両方のファイアウォールで TCP 443 が開放されているか。443 でほかに待ち受けているものがないか（`sudo ss -ltnp 'sport = :443'`）。ログに証明書のエラーがないか |
| ログに証明書のエラーがある | ポート 443 がこのサーバーに直接到達している必要があります。Let's Encrypt は失敗が続くとレート制限をかけるため、原因を解消してから時間を置いて再試行してください |
| 管理者リンクの有効期限が切れた、または使用済み | 手順 7 の説明に従って新しいリンクを発行します |
| 同じネットワークではセッションが動作するが、モバイル通信からは動作しない | `-public-ip` がサーバーのパブリックアドレスになっているか。両方のファイアウォールで TCP/UDP 3478 と UDP 49160–49359 が開放されているか |
| TCP 443 しか許可されていないネットワークで、サインインできるのに接続できない | `-public-ip` を有効にし、ポート 443 で Deyrion に TLS を終端させます。ログにパブリックホスト名付きで `TURN over TLS at` が出力されているか、ブラウザーとホストがその証明書を信頼しているかを確認します |
| コンピューターに「このコンピューターでもう一度サインインしてください」と表示される | Host のパネルでアカウントのパスワードを入力するか、ヘッドレスの場合はターミナルから再登録します |
| **AI クライアントを追加 → ローカルインストール** に、サーバーにプログラムがないと表示される | ページに表示された理由とサーバーのログを確認します。手動で配置したプログラムは、手順 5 の正確なファイル名になっているか確認します |
| ブラウザーに「このコンピューターは更新が必要です」と表示される | そのコンピューターの Deyrion Host を、サーバーと同じバージョンに更新します |
