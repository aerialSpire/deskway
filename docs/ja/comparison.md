# Deskway とほかのツールの比較

[English](../comparison.md) · [简体中文](../zh-Hans/comparison.md) · [繁體中文](../zh-Hant/comparison.md) · 日本語 · [Deutsch](../de/comparison.md) · [Español](../es/comparison.md) · [Português (Brasil)](../pt-BR/comparison.md)

このページでは、Deskway、RustDesk、Chrome リモート デスクトップを比較します。内容は、2026 年 11 月時点の各プロジェクトの公開ドキュメントとリポジトリに基づいています。Deskway の機能については [Deskway の概要](overview.md)を、RustDesk と Chrome リモート デスクトップについては下記の出典を参照してください。記載内容が古い場合や誤りがある場合は、出典へのリンクを添えて Issue を作成してください。

| | Deskway | RustDesk | Chrome リモート デスクトップ |
|---|---|---|---|
| MCP による AI の操作 | 標準搭載 | コミュニティのプロジェクトあり。標準搭載はアップストリームのプルリクエストで提案中だが、未マージ [1](#source-1) [2](#source-2) | なし [6](#source-6) |
| AI のアクセス制御 | AI クライアントごとに承認し、デバイスごとに 3 段階の権限で許可 | 同じ未マージのプルリクエストで提案中。コミュニティのプロジェクトでは、トークンによるサインインかツールごとの確認にとどまる [2](#source-2) [3](#source-3) | なし [6](#source-6) |
| 1 台のコンピューターを人と AI で共用 | 別々のセッションで同時に使用 | 未マージのプルリクエストで提案中：人が様子を見守り、操作を引き継げる [2](#source-2) | なし [6](#source-6) |
| AI の操作記録 | すべてのツール呼び出しをコンピューター上に記録 | なし。Server Pro の監査ログは接続を対象とする [4](#source-4) | なし [6](#source-6) |
| シグナリングとリレー | 自分のサーバー：直接接続、または組み込みの TURN リレー | 既定では公開サーバー。ID サーバーとリレーサーバーのセルフホストも可能 [5](#source-5) | Google のサービス [7](#source-7) |
| Web クライアント | 自分のサーバーから配信 | 一定規模以上の Server Pro プランでセルフホストの Web クライアントを提供 [4](#source-4) | Google が remotedesktop.google.com で提供 [6](#source-6) |
| アカウント | 自分のサーバーで管理 | デバイス ID とパスワード。Server Pro ではユーザーアカウント、OIDC シングルサインオン、LDAP [4](#source-4) | Google アカウント [7](#source-7) |
| 操作する側のデバイス | デスクトップとモバイルのブラウザー | デスクトップ、モバイル、Web のクライアント [5](#source-5) | コンピューターの Web ブラウザー、モバイルアプリ [6](#source-6) |
| 操作される側のデバイス | Windows、macOS、Linux（ターミナル、ファイル、AI ツール、任意で仮想デスクトップ）。コンピューターにつながる Android、iPhone、iPad とそのエミュレーター、シミュレーター。Deskway アプリを入れた Android | Windows、macOS、Linux、Android [5](#source-5) | Windows、macOS、Linux [6](#source-6) |

Chrome リモート デスクトップの AI 関連の行の「なし」は、そのドキュメントにそうした機能の記載がないことを意味します。

<a name="sources"></a>

## 出典

1. <a name="source-1"></a>RustDesk 向けのコミュニティ MCP プロジェクト。たとえば [YaoxinCS/RustdeskMCP](https://github.com/YaoxinCS/RustdeskMCP)、[sandraschi/rustdesk-mcp](https://github.com/sandraschi/rustdesk-mcp)、[Cocos666a/rustdesk-mcp](https://github.com/Cocos666a/rustdesk-mcp) など。
2. <a name="source-2"></a>RustDesk のプルリクエスト [#16470](https://github.com/rustdesk/rustdesk/pull/16470)「built-in MCP
   server so AI agents can control remote sessions」（オープン）。ディスカッション [#16246](https://github.com/rustdesk/rustdesk/discussions/16246) を受けたもの。
3. <a name="source-3"></a>[1](#source-1) に挙げたコミュニティプロジェクトの README。
4. <a name="source-4"></a>[RustDesk の料金と Server Pro の FAQ](https://rustdesk.com/pricing/)。
5. <a name="source-5"></a>RustDesk のドキュメント：[クライアント](https://rustdesk.com/docs/en/client/)、[セルフホスト](https://rustdesk.com/docs/en/self-host/)。
6. <a name="source-6"></a>Chrome リモート デスクトップ ヘルプ：[Chrome リモート デスクトップを使用して別のパソコンにアクセスする](https://support.google.com/chrome/answer/1649523)。
7. <a name="source-7"></a>Chrome Enterprise ヘルプ：[管理者向けの Chrome リモート デスクトップ](https://support.google.com/chrome/a/answer/2799701)。
