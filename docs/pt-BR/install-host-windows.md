# Instalar o Deskway Host no Windows

[English](../install-host-windows.md) · [简体中文](../zh-Hans/install-host-windows.md) · [繁體中文](../zh-Hant/install-host-windows.md) · [日本語](../ja/install-host-windows.md) · [Deutsch](../de/install-host-windows.md) · [Español](../es/install-host-windows.md) · Português (Brasil)

O Deskway Host roda no computador que você quer controlar. Depois que o Windows inicia, alguém precisa
entrar no computador para que ele possa ser acessado remotamente. Ele continua acessível com a sessão do
Windows bloqueada, desde que o painel do Deskway Host dessa sessão esteja conectado.

Você precisa de:

- Windows 10 ou Windows 11 de 64 bits em um processador x64.
- Uma conta de administrador nesse computador, para a instalação.
- O endereço de um servidor Deskway, como `https://desk.example.net`, e a conta à qual o computador
  pertence. Consulte [Hospedar o servidor por conta própria](self-hosting.md) para executar o seu.

<a name="1-download"></a>

## 1. Baixar

Abra a [página de Releases](https://github.com/aerialSpire/deskway/releases), escolha a versão mais recente e baixe
**`DeskwayHost-Setup-windows-x64.exe`** na lista **Assets**. (O outro `.exe` dessa lista,
`deskway-windows-x64.exe`, é o programa de cliente de IA, não o host.)

As versões publicadas não têm assinatura de código. Ao abrir o arquivo, o Windows SmartScreen pode mostrar
“O Windows protegeu o computador”. Escolha **Mais informações**, confirme que o arquivo é
`DeskwayHost-Setup-windows-x64.exe` e escolha **Executar assim mesmo**.

Para compilá-lo você mesmo, consulte [Compilar a partir do código-fonte](#building-from-source).

<a name="2-install"></a>

## 2. Instalar

1. Execute `DeskwayHost-Setup-windows-x64.exe`. A janela **Instalar o Deskway Host** é aberta.
2. Clique em **Instalar**. Quando o Windows pedir privilégios de administrador, clique em **Sim**.
3. O instalador instala e inicia o serviço do sistema e depois mostra **Instalação concluída**.
   Clique em **Concluir**.

O Deskway Host inicia junto com o Windows. Procure o bloco escuro com o celular de vidro e a lente na
área de notificação (bandeja do sistema).

Se o painel se desconectar, todas as sessões remotas terminam. O agente do Deskway tenta até três vezes
reabrir o painel. Se ainda assim não conseguir conectar, os dois serviços do Deskway param e o computador
fica offline. Os serviços podem iniciar de novo com o Windows ou quando alguém abrir o Deskway Host.

Ao escolher **Encerrar** no ícone da bandeja, o Deskway pergunta se deve parar. Confirme e aprove a solicitação
de administrador do Windows para parar os dois serviços, fechar o painel e deixar o computador offline.

<a name="3-sign-in-this-computer"></a>

## 3. Entrar com este computador

O painel do Deskway Host abre quando a instalação termina. Para abri-lo depois, escolha
**Abrir o Deskway Host** no ícone da bandeja.

1. Em **Entrar com este computador**, informe o **Endereço do servidor**, a **Conta** e a
   **Senha** e clique em **Entrar**.
2. Confira a conta e o servidor exibidos na confirmação. Escolha **Permitir** somente para a sua própria
   conta, ou **Agora não** para entrar com o acesso remoto desativado. Em seguida, o Windows pede a
   aprovação de um administrador. Para ativar o acesso mais tarde, escolha **Permitir conexões remotas**
   no painel.
3. O painel mostra **Online**. O computador passa a aparecer na lista de computadores do navegador.

Quando a faixa na tela indicar controle remoto, passe o mouse sobre ela ou clique no ícone de aviso.
Escolha **Desativar acesso remoto** e depois **Confirmar** para encerrar as sessões remotas, manter os
shells do Deskway em execução e parar os programas iniciados por clientes de IA.

Para um [servidor local](self-hosting.md#local-mode), escolha-o em **Encontrados nesta rede**
para preencher o **Endereço do servidor**. Quando há apenas um resultado, ele é selecionado automaticamente.
Você também pode colar o endereço completo `https://name.local:port#ca=<64 hex digits>`, com a impressão
digital do log de inicialização do hub. O Host usa a raiz verificada nas próprias conexões. Para abrir
esse hub em um navegador neste computador, siga o [guia de certificado](self-hosting.md#local-mode) do hub.

Para atender à sua própria rede, escolha **Executar um serviço local aqui** na tela de login. Se você já
estiver conectado, abra **Avançado** e escolha **Executar um serviço local aqui…**.
Confirme com **Executar serviço local** e depois escolha **Concluir configuração**.
O Windows pede a aprovação de um administrador para iniciar o serviço local. Somente a conta do Windows
cujo painel solicitou a inicialização e os membros do grupo Administradores podem abrir **Concluir configuração**.
O Windows pede permissão para adicionar a raiz deste hub à confiança do navegador em todo o computador.
Sair ou desinstalar remove a raiz que o Host tiver adicionado. Depois de definir a senha de administrador
no navegador, escolha **Digitar senha do serviço local** para registrar este computador. Use **Abrir** para acessar a
página de login do hub. O instalador permite conexões de entrada
para o servidor incluído em redes privadas. Enquanto o serviço local estiver em execução,
**Iniciar com o Windows** e **Manter este computador ativo** ficam ativados.

Sair do Host com privilégios elevados também desativa o serviço local e restaura as configurações de
inicialização automática e de prevenção de suspensão, exatamente como parar o serviço local.

A caixa de diálogo de parada mantém os dados do hub por padrão. Marque **Excluir também os dados do
serviço local**, escolha **Parar e excluir** e aprove a solicitação de administrador para apagá-los e
desconectar o Host do hub.

<a name="4-allow-the-devices-you-control-from"></a>

## Conectar pelo navegador

Entre no site do Deskway com a senha da conta e abra o computador na lista. Use **Meus dispositivos** para remover um login. Se o computador mostrar **Entre novamente neste computador**, entre pelo painel do Host com a senha atual.

<a name="terminal-and-files"></a>

## Terminal e Arquivos

Depois de entrar no Windows, abra a página do computador e escolha **Terminal** ou **Arquivos**.
Os comandos comuns de IA usam o primeiro `pwsh.exe` do `PATH`, depois
`%ProgramFiles%\PowerShell\7\pwsh.exe` e, por fim, o Windows PowerShell da pasta de sistema do Windows.
Arquivos começa na pasta do seu perfil. A raiz lista as unidades, e você pode navegar, enviar, substituir
e baixar arquivos com as permissões da sua conta do Windows.

Abra **Terminal** na página do computador para escolher um shell em execução ou iniciar um novo.
A [barra lateral](overview.md#workspace) lista os terminais do computador; os ícones das ferramentas, no
topo, alternam para Área de trabalho e Arquivos. Consulte [Terminal](overview.md#terminal) para a escolha do shell
e a pasta inicial.
Com o Windows bloqueado, abra Terminal ou Arquivos e digite a senha da conta do Windows
conectada. A tela continua bloqueada. Este dispositivo pode se reconectar com o mesmo login do Deskway
sem digitar a senha de novo até que o Windows seja desbloqueado. Use
a área de trabalho para fechar um aviso seguro ou desbloquear o próprio Windows. **Acesso com a tela bloqueada**, desativado por padrão, dispensa a senha para os navegadores admitidos do usuário conectado; a área de trabalho continua bloqueada e o acesso da IA não muda.
Os terminais mantidos continuam em execução enquanto a tela está bloqueada. Sair da conta ou trocar de
usuário no Windows encerra os terminais desse usuário. Envios interrompidos podem ser retomados na mesma
página do navegador. Um computador configurado como somente visualização oferece apenas a visualização
da área de trabalho.

<a name="deskway-shell"></a>

### Deskway Shell

No painel do Host, escolha **Abrir** na linha **Terminal** para usar o Deskway Shell. Use **+** para abrir uma aba e os atalhos de divisão em **Configurações** para
criar painéis. Arraste um divisor para redimensionar os painéis. As configurações também listam as fontes
monoespaçadas instaladas e permitem ajustar o tamanho do texto, mudar os atalhos e restaurar os padrões.

Arraste uma aba ao longo da faixa para mudar a posição salva dela. Segure-a perto de uma borda para rolar
por mais abas, ou pressione **Esc** para devolvê-la à posição original. **Ctrl+Shift+Page Up** e
**Ctrl+Shift+Page Down** movem a aba selecionada uma posição para a esquerda ou para a direita.

Use **Alt+Shift+J** para ir ao próximo terminal em espera, **Ctrl+Shift+Home** e **Ctrl+Shift+End**
para rolar até o início ou o fim e **Ctrl+Shift+A** para selecionar todo o texto do terminal.

Quando houver mais de um shell disponível, **Novos terminais usam**, em **Configurações**, muda o shell das novas abas e dos novos painéis.

A barra lateral **Grupos** lista os terminais por grupo. Arraste a borda dela para mudar a largura, ou
clique duas vezes na borda para redefini-la. Selecione o cabeçalho de um grupo para recolher ou expandir
as linhas dele. O cabeçalho mostra quantos terminais estão trabalhando e o total. Uma linha expandida
mostra o número, o nome e as tags do terminal na primeira linha, o status na segunda e o título na
terceira. Consulte [Grupos de terminais](overview.md#terminal-groups) para saber como funcionam a
participação e a ordenação.

Arraste o cabeçalho de um painel ou uma linha da barra lateral sobre um painel para dividi-lo. Os terços
esquerdo e direito ocupam toda a altura do painel. Na coluna do meio, os terços superior e inferior
dividem acima e abaixo. A pré-visualização mostra **Colocar à esquerda**, **Colocar à direita**,
**Colocar acima** ou **Colocar abaixo**. Solte o cabeçalho de um painel no centro de outro painel da
mesma aba para **Trocar de posição**. Quando uma ação de soltar é recusada, o motivo é explicado, inclusive
quando uma linha da barra lateral é solta no centro ou quando se tenta uma troca entre abas.

Erros ao abrir ou fechar aparecem no painel afetado, com **Tentar novamente** e **Fechar este painel**.
Se uma conexão de terminal estiver ocupada, aguarde um momento e selecione **Tentar novamente**. Mesmo assim, você ainda pode mudar o shell padrão em **Configurações**.
Um painel em uso em outro dispositivo oferece **Assumir**. Quando o outro dispositivo libera o shell,
o painel se reconecta com a saída recente. Se a conexão cair, o outro dispositivo tem até
60 segundos para voltar. Fechar a janela ou desativar o acesso remoto mantém os shells em execução.
A confirmação de fechamento de uma aba identifica os shells ocupados que continuarão abertos. Eles
reaparecem como novas abas quando liberados.

<a name="settings-in-the-panel"></a>

## Configurações no painel

| Configuração | O que faz |
|---|---|
| **Iniciar com o Windows** | Ativada por padrão. Quando desativada, o host não é executado após uma reinicialização e aparece como offline |
| **Manter este computador ativo** | Solicita que o Windows impeça a suspensão por inatividade enquanto o Deskway Host estiver em execução. A tela ainda pode se desligar |
| **Bloquear ao desconectar** | Bloqueia o Windows quando uma sessão de área de trabalho remota termina |
| **Modo de privacidade** | Desativado por padrão. Cobre todas as telas locais enquanto uma pessoa estiver conectada a Tela, Terminal ou Arquivos. Quem controla pode continuar usando essas visualizações. Sessões só de IA não ativam a cobertura |
| **Sair** | Faz este computador deixar de usar a conta. Entrar de novo com a mesma conta o traz de volta como estava. Para tirá-lo da conta, abra a página dele em **Meus dispositivos** e escolha **Remover da conta** no menu |

Na bateria, abaixo de 15%, o Deskway libera a solicitação de manter o computador ativo feita por essa
configuração. Ele a solicita de novo com alimentação externa ou com a carga em 15% ou mais.
As sessões ativas mantêm as próprias solicitações. Em dispositivos com Modern Standby funcionando na
bateria, o Windows pode encerrar por conta própria uma solicitação para manter o computador ativo. O
Deskway a emite de novo quando a alimentação externa volta.

A pessoa diante do computador sempre consegue ver quando ele está sendo controlado e pode encerrar
qualquer sessão pelo aviso na tela ou pelo painel.

O modo de privacidade exige o Windows 10 versão 2004 ou posterior para a exclusão da captura. A entrada
de mouse e teclado continua ativa, inclusive a entrada feita no próprio computador. O painel do host,
as confirmações dele e a faixa de controle continuam visíveis localmente. A janela do terminal fica
sob a cobertura. A cobertura não pode aparecer na área de trabalho segura do Windows, incluindo a tela de
bloqueio, Ctrl+Alt+Del e os avisos seguros do UAC.

<a name="keeping-a-laptop-reachable-with-its-lid-closed"></a>

### Manter um notebook acessível com a tampa fechada

No Windows, abra **Painel de Controle → Hardware e Sons → Opções de Energia → Escolher a função do
fechamento da tampa**. Defina **Ao fechar a tampa** como **Nada a fazer** na coluna **Conectado**
e salve as alterações.

<a name="updating"></a>

## Atualização

Baixe o `DeskwayHost-Setup-windows-x64.exe` da nova versão e execute-o. Ele detecta a versão instalada e
oferece **Atualizar**. Os dados de login e os dispositivos permitidos são mantidos.

<a name="uninstalling"></a>

## Desinstalação

Execute `DeskwayHost-Setup-windows-x64.exe` de novo, ou use **Configurações → Aplicativos → Deskway Host → Desinstalar**, e escolha
**Desinstalar**. O instalador mantém os dados de login deste computador e os dispositivos permitidos para
uma reinstalação futura, a menos que você marque a opção para excluí-los.
A caixa de diálogo de desinstalação tem a própria caixa de seleção **Excluir também os dados do serviço
local** para `%ProgramData%\Deskway\local-server\`.
A desinstalação fecha todos os terminais do Deskway e os programas em execução neles. Quando há terminais abertos, a
caixa de diálogo de desinstalação informa quantos são.

<a name="building-from-source"></a>

## Compilar a partir do código-fonte

No Windows, instale o [Rust](https://rustup.rs/) (stable, com a toolchain MSVC), as ferramentas de build
C++ do Visual Studio e o CMake e execute:

```powershell
cargo build --locked --release -p deskway-host
```

O resultado é `target\release\deskway-host.exe`. Copie-o ou renomeie-o para `DeskwayHost-Setup-windows-x64.exe`
e execute-o. Quando o nome do arquivo do programa contém “setup”, ele abre o instalador.
Para incluir o servidor local, compile `./cmd/deskway-server` com Go e defina `DESKWAY_SERVER_EXE`
com o caminho absoluto do `deskway-server.exe` resultante antes de compilar o Host.

Para experimentar o Deskway sem instalar o serviço, execute `scripts\try-local.ps1`. Ele compila e inicia
um servidor e o host em um único computador Windows. Na primeira execução, abra o link exibido e
configure a conta de administrador; depois, use essa conta para registrar o host de teste.
Na mesma sessão do PowerShell, execute `.\target\release\deskway-host.exe remote-access on` para
permitir conexões ao host de teste.

<a name="troubleshooting"></a>

## Solução de problemas

| Sintoma | O que verificar |
|---|---|
| “Cancelado na solicitação do Windows” | Execute o instalador de novo e clique em **Sim** quando o Windows pedir |
| **Não é possível acessar o servidor** | O endereço do servidor está correto e abre em um navegador neste computador |
| O login falha com senha incorreta | Use a senha escolhida ao configurar ou recuperar a conta |
| **Entre novamente neste computador** | Entre localmente com a senha atual da conta |
| A conta não consegue adicionar mais computadores | Cada conta pode ter até 10 computadores. Em **Meus dispositivos**, abra a página de um computador sem uso e remova-o pelo menu |
| O navegador mostra “Este computador precisa de uma atualização” | Atualize o Deskway Host para a versão do servidor |
