# Perguntas frequentes

[English](../faq.md) · [简体中文](../zh-Hans/faq.md) · [繁體中文](../zh-Hant/faq.md) · [日本語](../ja/faq.md) · [Deutsch](../de/faq.md) · [Español](../es/faq.md) · Português (Brasil)

Respostas diretas às dúvidas mais comuns sobre o Deskway: custo, clientes de IA compatíveis, segurança, acesso não assistido e para onde vão os seus dados.

<a name="is-deskway-free"></a>

## O Deskway é gratuito?

Sim. O Deskway é de código aberto, sob a licença AGPL-3.0, e de uso gratuito.

<a name="can-claude-code-or-codex-control-a-computer-other-than-the-one-it-runs-on"></a>

## O Claude Code ou o Codex podem controlar um computador diferente daquele em que estão rodando?

Sim. Conectado ao Deskway via MCP, ele pode usar todos os computadores da conta em que o controle por IA estiver ativado e os [celulares, tablets, emuladores e simuladores](devices.md) conectados a eles. [Clientes de IA](ai-clients.md)

<a name="which-ai-clients-are-supported"></a>

## Quais clientes de IA são compatíveis?

Claude Code, Codex, ChatGPT e outros clientes MCP. Um cliente instalado em um computador se conecta por meio do programa `deskway`. Aplicativos de IA para celular e na nuvem se conectam via HTTPS quando o MCP remoto está ativado no servidor.

<a name="what-can-the-ai-do-on-a-computer"></a>

## O que a IA pode fazer em um computador?

Ela pode ver a tela, usar o mouse e o teclado, executar comandos, ler e gravar arquivos e abrir ou encerrar aplicativos. No Linux, a tela e os aplicativos dependem da [área de trabalho virtual](install-host-linux.md#virtual-desktop-optional) opcional. O que é permitido depende do nível de IA do dispositivo. [Acesso](devices.md#access)

<a name="how-is-the-ai-kept-under-control"></a>

## Como a IA é mantida sob controle?

O controle por IA fica desativado em todos os dispositivos até você ativá-lo, no nível que escolher. Cada cliente de IA precisa ser aprovado em um navegador conectado. Até oito dispositivos de IA podem usar um computador ao mesmo tempo. No navegador, você pode pausar ou encerrar uma sessão de IA. O painel do host pode desconectar uma ou interromper todo o controle por IA. Cada computador registra as ferramentas que os clientes de IA chamam e os resultados.

<a name="do-i-need-a-domain-or-a-public-server"></a>

## Preciso de um domínio ou de um servidor público?

Para uma rede local, escolha **Executar um serviço local aqui** no Deskway Host, no Windows ou no macOS. Para acesso público, consulte [Auto-hospedagem](self-hosting.md#quick-install).

Se os dispositivos compartilham uma [LAN virtual](self-hosting.md#virtual-lan), o computador que será controlado pode executar o serviço local sem um servidor separado.

<a name="can-i-connect-when-nobody-is-at-the-computer"></a>

## Posso me conectar quando não há ninguém no computador?

Um computador registrado pode ser acessado sem ninguém presente enquanto estiver online e com o acesso remoto ativado. No Windows, o acesso à área de trabalho funciona na tela de bloqueio com o painel do usuário conectado. No macOS, o Host abre ao iniciar sessão, se essa opção estiver ativada, e pode ser acessado na tela de bloqueio depois que o usuário inicia sessão. Um serviço systemd no Linux oferece acesso ao terminal e a arquivos, e também à própria [área de trabalho virtual](install-host-linux.md#virtual-desktop-optional), quando instalada.

<a name="do-i-need-to-install-an-app-to-connect"></a>

## Preciso instalar um aplicativo para me conectar?

Não. Abra o endereço do servidor em um navegador, no celular, no tablet ou no computador. Instalá-lo como aplicativo (PWA) é opcional. Somente os computadores a serem controlados precisam do Deskway Host.

<a name="can-i-control-a-phone-an-emulator-or-a-simulator"></a>

## Posso controlar um celular, um emulador ou um simulador?

Sim. Conecte-o a um computador com o Deskway Host e ative-o em **Meus dispositivos**. Um celular Android também pode usar o app Deskway e, nesse caso, não precisa de computador. [Dispositivos](devices.md)

<a name="where-does-the-data-go"></a>

## Para onde vão os dados?

Tela, som da área de trabalho e entrada são criptografados de ponta a ponta. Esses dados trafegam diretamente entre o navegador e o computador quando a rede permite; caso contrário, passam pelo relay auto-hospedado, que apenas encaminha os dados criptografados. O modo local não tem relay e exige um caminho direto, inclusive por uma LAN virtual. Enquanto uma IA estiver no controle, as capturas de tela e a saída dos comandos vão para o serviço de IA em uso.

<a name="how-does-deskway-differ-from-rustdesk"></a>

## Qual a diferença entre o Deskway e o RustDesk?

O Deskway e o RustDesk podem ser auto-hospedados; a Área de Trabalho Remota do Chrome roda no serviço do Google. O Deskway tem MCP integrado, com controle de acesso da IA e registro de atividades. O RustDesk também mostra a área de trabalho que um computador Linux já tem. No Linux, o Deskway executa uma área de trabalho virtual própria. [Comparação completa](comparison.md)

<a name="does-closing-a-tab-stop-a-command"></a>

## Fechar uma aba interrompe um comando?

Não. Fechar um painel ou uma aba do navegador mantém o terminal em execução no computador. Reabra-o pela barra lateral para continuar. Para encerrar o programa, escolha **Encerrar terminal** e confirme. Consulte [Terminais](overview.md#terminal).

<a name="why-does-a-locked-computer-ask-for-a-password"></a>

## Por que um computador bloqueado pede uma senha?

Por padrão, com o computador bloqueado, o Terminal e os Arquivos pedem a senha do sistema do usuário conectado. **Acesso com a tela bloqueada**, no Deskway Host, desativa essa verificação no Windows e no macOS. Consulte [Admissão de sessões](security.md#session-admission).
