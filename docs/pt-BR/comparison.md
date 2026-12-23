# Deskway comparado a outras ferramentas

[English](../comparison.md) · [简体中文](../zh-Hans/comparison.md) · [繁體中文](../zh-Hant/comparison.md) · [日本語](../ja/comparison.md) · [Deutsch](../de/comparison.md) · [Español](../es/comparison.md) · Português (Brasil)

Esta página compara o Deskway, o RustDesk e a Área de Trabalho Remota do Chrome, com base na documentação e nos repositórios públicos de cada projeto em
novembro de 2026. Consulte a [visão geral do Deskway](overview.md) para conhecer os recursos do Deskway e as fontes abaixo para o RustDesk e a Área de Trabalho Remota do Chrome. Se algo aqui estiver
desatualizado ou incorreto, abra uma issue com um link para a fonte.

| | Deskway | RustDesk | Área de Trabalho Remota do Chrome |
|---|---|---|---|
| Controle por IA via MCP | Integrado | Projetos da comunidade; suporte integrado proposto em um pull request upstream ainda não incorporado [1](#source-1) [2](#source-2) | Não [6](#source-6) |
| Controle de acesso da IA | Cada cliente de IA é aprovado e depois autorizado por dispositivo, em um de três níveis | Proposto no mesmo pull request não incorporado; os projetos da comunidade oferecem, no máximo, entrada por token ou confirmação por ferramenta [2](#source-2) [3](#source-3) | Não [6](#source-6) |
| Pessoa e IA no mesmo computador | Sessões separadas ao mesmo tempo | Proposto no pull request não incorporado: uma pessoa acompanha e pode assumir o controle [2](#source-2) | Não [6](#source-6) |
| Registro das ações da IA | Cada chamada de ferramenta é registrada no computador | Não; os logs de auditoria do Server Pro cobrem as conexões [4](#source-4) | Não [6](#source-6) |
| Sinalização e relay | O seu servidor: conexão direta ou o relay TURN integrado | Servidores públicos por padrão, ou servidores de ID e relay auto-hospedados [5](#source-5) | Serviço do Google [7](#source-7) |
| Cliente web | Fornecido pelo seu servidor | Cliente web auto-hospedado nos planos do Server Pro acima de determinado porte [4](#source-4) | Fornecido pelo Google em remotedesktop.google.com [6](#source-6) |
| Contas | Gerenciadas no seu servidor | ID e senha do dispositivo; contas de usuário, logon único via OIDC e LDAP no Server Pro [4](#source-4) | Conta do Google [7](#source-7) |
| Dispositivo de controle | Navegadores de desktop e de dispositivos móveis | Clientes de desktop, móveis e web [5](#source-5) | Navegador da web em um computador, apps para dispositivos móveis [6](#source-6) |
| Dispositivos controlados | Windows, macOS, Linux (terminal, arquivos e ferramentas de IA, com uma área de trabalho virtual opcional); Android, iPhone, iPad e seus emuladores e simuladores por meio de um computador; Android com o app Deskway | Windows, macOS, Linux, Android [5](#source-5) | Windows, macOS, Linux [6](#source-6) |

“Não” nas linhas sobre IA da Área de Trabalho Remota do Chrome significa que a documentação dela não descreve esse recurso.

<a name="sources"></a>

## Fontes

1. <a name="source-1"></a>Projetos MCP da comunidade para o RustDesk, por exemplo,
   [YaoxinCS/RustdeskMCP](https://github.com/YaoxinCS/RustdeskMCP),
   [sandraschi/rustdesk-mcp](https://github.com/sandraschi/rustdesk-mcp) e
   [Cocos666a/rustdesk-mcp](https://github.com/Cocos666a/rustdesk-mcp).
2. <a name="source-2"></a>Pull request [#16470](https://github.com/rustdesk/rustdesk/pull/16470) do RustDesk, “built-in MCP
   server so AI agents can control remote sessions” (aberto), originado da discussão
   [#16246](https://github.com/rustdesk/rustdesk/discussions/16246).
3. <a name="source-3"></a>Os READMEs dos projetos da comunidade citados em [1](#source-1).
4. <a name="source-4"></a>[Preços do RustDesk e perguntas frequentes do Server Pro](https://rustdesk.com/pricing/).
5. <a name="source-5"></a>Documentação do RustDesk: [cliente](https://rustdesk.com/docs/en/client/) e
   [auto-hospedagem](https://rustdesk.com/docs/en/self-host/).
6. <a name="source-6"></a>Ajuda da Área de Trabalho Remota do Chrome:
   [Acessar outro computador com a Área de Trabalho Remota do Chrome](https://support.google.com/chrome/answer/1649523).
7. <a name="source-7"></a>Ajuda do Chrome Enterprise:
   [Área de Trabalho Remota do Chrome para administradores](https://support.google.com/chrome/a/answer/2799701).
