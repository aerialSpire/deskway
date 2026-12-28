<p align="center"><img src="docs/images/logo.png" width="96" alt="Logotipo do Deyrion"></p>

<h1 align="center">Deyrion</h1>

<p align="center"><b>Todos os seus dispositivos, de qualquer lugar, sem esforço.</b></p>

<p align="center"><a href="README.md">English</a> · <a href="README.zh-Hans.md">简体中文</a> · <a href="README.zh-Hant.md">繁體中文</a> · <a href="README.ja.md">日本語</a> · <a href="README.de.md">Deutsch</a> · <a href="README.es.md">Español</a> · <b>Português (Brasil)</b></p>

<p align="center">
  <a href="https://github.com/aerialSpire/deyrion/releases/latest"><img src="https://img.shields.io/github/v/release/aerialSpire/deyrion" alt="Versão mais recente"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-blue" alt="AGPL-3.0"></a>
  <img src="https://img.shields.io/badge/platforms-Windows%20%7C%20macOS%20%7C%20Linux-lightgrey" alt="Windows | macOS | Linux">
</p>

O Deyrion é uma solução de controle remoto de código aberto e auto-hospedada, com MCP integrado. Em um navegador compatível, você abre a área de trabalho remota do Windows ou do macOS e acessa o terminal e os arquivos no Windows, no macOS e no Linux. Celulares, tablets, emuladores e simuladores conectados a um computador abrem da mesma forma. Clientes de IA como Claude Code, Codex e ChatGPT se conectam via MCP.

O Deskway agora se chama Deyrion. O comando `deskway`, os nomes dos arquivos de download e os diretórios de dados continuam iguais.

<p align="center"><img src="docs/images/workspace-pt-br.png" width="860" alt="Área de trabalho remota à esquerda; terminal e arquivos do projeto empilhados à direita"></p>

## Casos de uso

**Compilação e testes multiplataforma**

> Conclua o código na máquina de desenvolvimento do escritório, rode todos os testes no Windows e no Mac com capturas de tela e depois publique no servidor de testes Linux.

<p align="center"><img src="docs/images/use-case-build-en.png" width="760" alt="Compilação e testes multiplataforma"></p>

Compilado na máquina de desenvolvimento, testado com capturas de tela no Windows e no Mac e publicado no servidor de testes Linux.

**Arquivos entre computadores**

> Reúna neste computador os arquivos de pesquisa deste mês que estão na área de trabalho de todos os meus computadores.

<p align="center"><img src="docs/images/use-case-files-en.png" width="760" alt="Arquivos entre computadores"></p>

Arquivos do mês localizados em cada área de trabalho, copiados para cá e verificados.

**Transferência de controle para uma pessoa**

> Instale a nova versão no Windows e me envie uma captura de tela quando terminar.

<p align="center"><img src="docs/images/use-case-handoff-en.png" width="760" alt="Transferência de controle para uma pessoa"></p>

A IA faz a instalação e devolve uma captura de tela; em seguida, a área de trabalho remota é aberta em um celular para a conferência manual.

**Diagnóstico e operações remotas**

> Todas as manhãs, verifique os logs de erro e o status dos serviços do cluster de testes e escreva um relatório de inspeção.

<p align="center"><img src="docs/images/use-case-operations-en.png" width="760" alt="Diagnóstico e operações remotas"></p>

Status dos serviços, uso de recursos e logs de erro verificados em cada servidor e resumidos em um relatório. O agendamento fica a cargo do cliente de IA.

Compatível com Claude Code, Codex, ChatGPT e outros clientes MCP.

## Destaques

- **Controle remoto para IA.** Conecte clientes de IA via MCP. Até oito dispositivos de IA podem trabalhar em um computador ao mesmo tempo que você.
- **Trabalho remoto.** Abra a área de trabalho, o terminal ou os arquivos no navegador de um celular, tablet ou computador.
- **Hosts multiplataforma.** Windows e macOS oferecem controle completo da área de trabalho. O Linux oferece terminal, arquivos e ferramentas de IA, com uma área de trabalho virtual opcional. Navegadores conectados à conta podem acessar hosts online quando o acesso remoto está ativado.
- **Celulares e simuladores.** Um computador traz os dispositivos Android, iPhones, iPads, emuladores e simuladores que consegue acessar. Um celular Android também pode usar o app Deyrion. [Dispositivos](docs/pt-BR/devices.md)
- **Auto-hospedagem e controle de acesso.** As contas, o aplicativo web e o relay são executados em um servidor auto-hospedado. Computadores e navegadores entram com a senha da conta. O acesso da IA é concedido por dispositivo, em um de três níveis, e toda a atividade de IA fica registrada.

## Início rápido

1. **Configure o servidor.** Para acesso público, aponte o domínio para o endereço IPv4 público de um servidor Debian ou Ubuntu com systemd, libere as portas necessárias, substitua o domínio de exemplo no comando abaixo e execute-o. [Configuração pública](docs/pt-BR/self-hosting.md#quick-install)

   ```sh
   releases=https://github.com/aerialSpire/deyrion/releases &&
     page=$(curl -q -fsSL --proto '=https' -o /dev/null -w '%{url_effective}' "$releases/latest") &&
     tag=${page##*/} &&
     installer=$(curl -q -fsSL --proto '=https' "$releases/download/$tag/install-server.sh") &&
     printf '%s\n' "$installer" | sudo sh -s -- --domain desk.example.net --version "$tag"
   ```

   Para acesso na rede local, escolha **Executar um serviço local aqui** no Deyrion Host para Windows ou macOS. [Modo local](docs/pt-BR/self-hosting.md#local-mode)

   Se os computadores já compartilham uma LAN virtual, execute o serviço local no computador que será controlado. [LAN virtual](docs/pt-BR/self-hosting.md#virtual-lan)

2. **Instale o Deyrion Host** em cada computador que será usado. Baixe o pacote em [Releases](https://github.com/aerialSpire/deyrion/releases) e entre na conta no próprio computador. [Windows](docs/pt-BR/install-host-windows.md) · [macOS](docs/pt-BR/install-host-macos.md) · [Linux](docs/pt-BR/install-host-linux.md)

   Se alguém fornecer uma conta e pedir que o Deyrion seja instalado, principalmente para receber um reembolso ou desbloquear uma conta, não instale. Provavelmente é um golpe. [Como denunciar](SECURITY.md#reporting-abuse)
3. **Conecte-se.** Abra o endereço do servidor em um navegador e entre na conta, ou conecte um cliente de IA via MCP. [Acesso pelo navegador](docs/pt-BR/overview.md#remote-control) · [Cliente de IA local](docs/pt-BR/ai-clients.md#connect-an-ai-client-with-a-local-install) · [Aplicativo de IA remoto](docs/pt-BR/ai-clients.md#connect-a-remote-application)

## Documentação

| Guia | O que aborda |
|---|---|
| [Visão geral](docs/pt-BR/overview.md) | Componentes, recursos e plataformas compatíveis. |
| [Auto-hospedagem](docs/pt-BR/self-hosting.md) | Configuração pública e local, Docker, nós de relay e atualizações. |
| [Host no Windows](docs/pt-BR/install-host-windows.md) | Instale o serviço do sistema e entre na conta no computador. |
| [Host no macOS](docs/pt-BR/install-host-macos.md) | Instale o app e conceda as permissões do macOS. |
| [Host no Linux](docs/pt-BR/install-host-linux.md) | Registre um host sem interface gráfica e execute-o com systemd. |
| [Clientes de IA](docs/pt-BR/ai-clients.md) | Conecte um cliente MCP local ou um aplicativo remoto. |
| [Dispositivos](docs/pt-BR/devices.md) | Ative celulares, tablets, emuladores e simuladores, configure o acesso e vincule duas entradas. |
| [Regras de status do terminal](docs/pt-BR/terminal-status-rules.md) | Como identificar o estado do terminal e configurar avisos por Web Push e webhook. |
| [Contas](docs/pt-BR/accounts.md) | Convide membros, gerencie logins e recupere o acesso. |
| [Uso de recursos do host](docs/pt-BR/host-resources.md) | Consumo de memória e CPU medido no Windows, no macOS e no Linux. |
| [Perguntas frequentes](docs/pt-BR/faq.md) | Custos, clientes de IA, controle de acesso e fluxo de dados. |
| [Segurança](docs/pt-BR/security.md) | Chaves dos computadores, criptografia de sessão e controles de acesso. |
| [Comparação](docs/pt-BR/comparison.md) | Deyrion, RustDesk e Área de Trabalho Remota do Chrome lado a lado. |

[Índice da documentação](docs/pt-BR/README.md)

## Como se compara

O Deyrion tem MCP integrado, e o aplicativo web é fornecido pelo próprio servidor auto-hospedado. O RustDesk oferece servidores de sinalização e de relay auto-hospedados, e a Área de Trabalho Remota do Chrome usa o serviço do Google. [Comparação completa](docs/pt-BR/comparison.md)

## Contribuição e segurança

Consulte [Contribuição](CONTRIBUTING.md) e [Desenvolvimento](docs/development.md) para compilação, testes e publicação de versões. Relate vulnerabilidades de forma privada conforme o [SECURITY.md](SECURITY.md).

As discussões do projeto acontecem no [GitHub Discussions](https://github.com/aerialSpire/deyrion/discussions).

## Licença

O Deyrion é licenciado sob a [GNU Affero General Public License v3.0](LICENSE) (AGPL-3.0). Quem executa uma versão modificada para outras pessoas por meio de uma rede deve oferecer a elas o código-fonte dessa versão.

Consulte [Código-fonte e licenças das versões](docs/release-licenses.md) para cada canal de download.

Os dois terminais incluem a fonte Maple Mono NL, distribuída sob a SIL Open Font License 1.1. [Detalhes das fontes incluídas](web/static/vendor/README.md#maple-mono)

### Permissão adicional para o WebView2 Loader

Como permissão adicional nos termos da seção 7 da GNU Affero General Public License, versão 3,
o Deyrion pode ser vinculado ao Microsoft WebView2 Loader não modificado, proveniente do SDK
oficial do Microsoft WebView2. A obra resultante pode ser distribuída sem incluir o código-fonte do
Loader no Código-Fonte Correspondente. Os requisitos de código-fonte da AGPL continuam se aplicando
ao restante da obra coberta. O Loader permanece sujeito à sua própria licença.
