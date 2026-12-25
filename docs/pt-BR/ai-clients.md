# Clientes de IA

[English](../ai-clients.md) · [简体中文](../zh-Hans/ai-clients.md) · [繁體中文](../zh-Hant/ai-clients.md) · [日本語](../ja/ai-clients.md) · [Deutsch](../de/ai-clients.md) · [Español](../es/ai-clients.md) · Português (Brasil)

Com o Deskway, clientes de IA compatíveis com o [Model Context Protocol](https://modelcontextprotocol.io)
usam seus [dispositivos](devices.md) como ferramentas: computadores, celulares, tablets, emuladores e simuladores.
Eles veem a tela, usam o mouse, o teclado e o toque,
executam comandos, leem e gravam arquivos e abrem e encerram aplicativos. Funciona com o Claude Code, o Codex,
o ChatGPT e outros clientes MCP.

Abra **Meus dispositivos → Adicionar um cliente de IA** e escolha como o aplicativo de IA se conecta.

| Opção | Onde o Deskway roda | O que copiar |
|---|---|---|
| **Instalação local** · MCP via stdio | Instale o `deskway` no computador que executa o seu cliente de IA. Ele entra como um dos dispositivos da sua conta. | **Copiar prompt de instalação** |
| **Conexão remota** · MCP via HTTPS | O seu servidor Deskway executa o perfil do cliente. Um aplicativo de IA compatível com MCP remoto se conecta diretamente via HTTPS. | **Copiar endereço MCP** |

O Codex é compatível com as duas opções.

<a name="safeguards"></a>

## Proteções

Alterar a senha revoga os clientes de IA locais e remotos. Depois de entrar com a nova senha, aprove os clientes novamente. Cada computador verifica a autorização do cliente e o acesso do dispositivo a que a chamada se destina.

Um cliente de IA local entra com a própria chave de dispositivo. Você o aprova em um navegador conectado,
digitando o código de 16 caracteres que ele exibe. O servidor só aceita novos logins de IA locais
nos 10 minutos seguintes ao clique em **Copiar prompt de instalação**. Aplicativos remotos usam a aprovação
pelo navegador descrita abaixo.

A aprovação, por si só, não dá acesso a nenhum dispositivo. O controle por IA fica desativado em todos os dispositivos até
você escolher um nível para cada um em **Permitir controle por IA**, ao lado do nome em **Meus dispositivos** ou no cartão de IA
da página de detalhes do dispositivo. O nível define o que os clientes de IA podem
fazer: **Ver**, **Básico** ou **Completo** ([o que cada nível permite](devices.md#access)). Cada chamada é conferida com ele,
inclusive nas sessões que já estão abertas. Até oito dispositivos de IA
podem usar um computador ao mesmo tempo, junto com uma pessoa. O navegador e o host mostram quem está conectado.
No painel do host, **Desconectar** encerra uma sessão de IA e **Interromper controle por IA** encerra todas.
Para permitir o controle de novo, escolha um nível novamente no mesmo lugar.
Cada computador mantém o próprio registro da atividade de IA, com as chamadas aos celulares e simuladores que
oferece. Consulte-o na página de detalhes do dispositivo ou
com a ferramenta `audit_read`.

Em um computador, **Completo** inclui privilégios de administrador e pede confirmação ao ser escolhido. Um computador que já
estava em **Completo** sem eles passa a tê-los quando você escolhe **Completo** de novo. No Windows,
o usuário conectado precisa ser administrador. Em um Mac, cada uso precisa ser confirmado no próprio
Mac. Hosts Linux executam comandos e operações de arquivo como o usuário do host e recusam elevação de privilégios.
No Linux, `run` e `proc_start` com um comando usam `$SHELL -lc`. Um `proc_start` interativo
usa `$SHELL -l`. O shell padrão é `/bin/sh` quando `SHELL` não está definido. Para comandos, o Deskway
acrescenta ao PATH os diretórios que o shell interativo do usuário do host adiciona. Um perfil de login que
redefine o PATH, como o do Debian, os descarta.

<a name="requirements"></a>

## Requisitos

- Para uma conexão local, a máquina da IA roda Windows (x64 ou ARM64), macOS (Apple silicon ou
  Intel) ou Linux (x64 ou ARM64). No Linux, os binários de versão exigem glibc 2.35 ou posterior, OpenSSL
  3.0 e certificados de CA. O Debian 12 e o Ubuntu 22.04 ou posterior atendem a esses requisitos. Execute o `deskway` com
  o seu próprio usuário.
- As versões do servidor para Linux incluem os programas de cliente de IA para Windows x64, macOS e Linux. Um programa nativo para Windows ARM64 pode ser compilado separadamente. Um administrador pode
  fornecer os próprios arquivos, conforme descrito em [Auto-hospedagem, etapa 5](self-hosting.md#5-ai-client-programs).
- Os computadores a serem controlados executam uma versão atual do Deskway Host. Um computador com uma versão
  mais antiga mostra “Este Deskway Host é antigo demais para o controle por IA. Atualize-o para usar o controle por IA.”

<a name="connect-an-ai-client-with-a-local-install"></a>

## Conectar um cliente de IA com instalação local

1. No navegador, abra **Meus dispositivos** e escolha **Adicionar um cliente de IA**.
2. Clique em **Copiar prompt de instalação** e cole o prompt no seu cliente de IA. A cópia abre a janela de 10 minutos
   para novos logins de IA.
3. O cliente de IA segue o prompt por conta própria. Ele baixa do seu servidor o programa `deskway` para o
   próprio sistema, confere o hash SHA-256 e executa `deskway login`, que exibe um código de
   aprovação. Em seguida, adiciona `deskway mcp` como servidor MCP.
4. Quando a solicitação aparecer no navegador, cole ou digite o código em **Código exibido pelo cliente
   de IA** para habilitar **Aprovar**.
5. Em **Meus dispositivos**, escolha um nível ao lado do nome de cada dispositivo que a IA pode usar.

O cliente conectado aparece em **Meus dispositivos** como **Cliente de IA local**. Para a configuração manual, escolha
**Instalação local** e abra **Conectar manualmente, sem o prompt**. Ali estão o download para cada
sistema e os comandos descritos abaixo.

<a name="connect-a-remote-application"></a>

## Conectar um aplicativo remoto

1. Abra **Meus dispositivos → Adicionar um cliente de IA → Conexão remota** e clique em **Copiar endereço MCP**.
   O endereço HTTPS terminado em `/mcp` é o endereço a guardar para conexões futuras.
2. Insira esse endereço no seu aplicativo de IA e inicie a conexão por lá. O aplicativo abre no navegador uma página de
   aprovação do Deskway válida somente para este login.
3. No computador em que você iniciou a conexão, use um navegador conectado ao Deskway. Confira o nome do aplicativo e o endereço de retorno (callback) antes de clicar em **Aprovar**.
   Se a página abrir em um navegador não conectado ao Deskway, use **Copiar link da página** para abri-la em um navegador
   confiável no mesmo computador. Use **Cancelar** para recusar o acesso.

Quando o callback é um endereço de loopback, como `127.0.0.1:3123` ou `[::1]:3123`,
o navegador envia a aprovação para um programa no mesmo computador em que
o navegador está. Aprove ali somente se você iniciou a conexão a partir desse computador.

Um aplicativo aprovado tem uma única entrada **App remoto · HTTPS** em **Meus dispositivos**, mesmo que você entre
nele em vários dispositivos. Abra o menu dessa entrada e escolha **Remover** para encerrar todas as sessões dele. Uma conta
pode conectar até 32 aplicativos remotos. Para configurar o servidor, consulte
[Auto-hospedagem](self-hosting.md#remote-mcp).

<a name="connection-progress-and-diagnostics"></a>

### Progresso da conexão e diagnóstico

Abra **Meus dispositivos → Adicionar um cliente de IA → Conexão remota** para ver a tentativa mais recente que o Deskway
registrou para a sua conta. O registro começa quando um navegador conectado acessa uma página de aprovação ativa.

| Progresso | O que o Deskway registrou |
|---|---|
| Aguardando aprovação | Um navegador conectado abriu a página de aprovação. |
| Aprovado | O Deskway emitiu um código de login válido por dois minutos. |
| Código expirado | O Deskway emitiu o código, mas o aplicativo não o trocou a tempo. |
| Login concluído | O aplicativo trocou o código por um token. |
| Conectado | O Deskway recebeu a primeira solicitação autenticada do aplicativo para `/mcp`. |
| Cancelado, com falha ou solicitação expirada | A aprovação foi cancelada, retornou um erro ou a solicitação de aprovação expirou. |

O Deskway não tem como saber qual computador abriu o navegador, se havia um listener de callback em execução
nem se o aplicativo descobriu alguma ferramenta. O progresso fica na memória do servidor e começa vazio
após a reinicialização do servidor.

**Copiar diagnóstico** inclui a origem do Deskway e o endereço MCP, a etapa, o nome do aplicativo,
os user agents do cliente e do navegador, o código e a explicação do erro, quando disponíveis, o host e a
porta do callback, se ele é de loopback e os carimbos de data e hora em UTC. Não inclui o link de aprovação, a chave da solicitação,
o caminho e a query do callback, o código de autorização, o state do OAuth, tokens, cookies, chaves de dispositivo nem a
senha da conta.

Erros de OAuth podem incluir um `error_description` com a causa e o que verificar. Por exemplo,
um `invalid_request` pode informar que `resource` foi enviado mais de uma vez.

<a name="client-setup-notes"></a>

### Observações sobre a configuração dos clientes

- **Codex, local.** Depois de instalar o Deskway e entrar nele, execute
  `codex mcp add deskway -- /full/path/to/deskway mcp`.
- **Codex, remoto.** Execute `codex mcp add deskway --url https://desk.example.net/mcp`.
  Para refazer o login, execute `codex mcp login deskway`.
- **Claude Code, remoto.** Execute
  `claude mcp add --transport http deskway https://desk.example.net/mcp`.
- **ChatGPT na web.** Adicione um conector ou aplicativo personalizado com o endereço MCP e OAuth. Se
  for perguntado como registrar o cliente, escolha o registro dinâmico de cliente (DCR). O Deskway ainda não
  funciona com o documento de metadados de cliente (CIMD) do ChatGPT.

<a name="manual-setup"></a>

## Configuração manual

Em **Adicionar um cliente de IA → Instalação local**, abra **Conectar manualmente, sem o prompt**.
Baixe do servidor o arquivo para o seu sistema e verifique o SHA-256 dele. Salve-o na sua pasta de
usuário como `deskway` (`deskway.exe` no Windows). No macOS e no Linux, torne-o executável com
`chmod +x /full/path/to/deskway`. Clique em **Copiar prompt de instalação** e use o caminho completo para entrar
em até 10 minutos:

```sh
/full/path/to/deskway login --server https://desk.example.net --user me --name "Local AI client"
```

O comando exibe um código de aprovação e termina. Digite o código e aprove a solicitação no
navegador. Depois, execute `/full/path/to/deskway login --wait`, que termina assim que a solicitação é aprovada.
Em seguida, adicione
`deskway mcp` à configuração MCP do aplicativo, usando o caminho completo:

```json
{ "command": "/full/path/to/deskway", "args": ["mcp"] }
```

Para confirmar a configuração, execute `deskway devices`. O comando lista os dispositivos da conta e mostra, para cada um,
se o controle por IA está ativado e em qual nível.

<a name="commands"></a>

## Comandos

| Comando | O que faz |
|---|---|
| `deskway login URL --user NAME [--name NAME]` | Conecta esta máquina à conta. Use o endereço completo com fixação para um [servidor local](self-hosting.md#local-mode). Um navegador aprova o login. |
| `deskway logout [--forget]` | Sai da conta. `--forget` também exclui a chave do dispositivo |
| `deskway mcp` | O servidor MCP que um cliente de IA inicia (stdio) |
| `deskway gateway --listen IP:PORT` | Serve MCP via HTTP no loopback para clientes de IA remotos |
| `deskway gateway --listen unix:PATH` | Serve MCP via HTTP em um socket Unix privado no Linux e no macOS |
| `deskway devices` | Lista em JSON os dispositivos da conta: tipo, host, acesso, nível de IA e as ferramentas que faltam em cada um |
| `deskway call DEVICE TOOL [JSON] [--save FILE]` | Faz uma chamada de ferramenta, como faria um cliente de IA. `--save` grava a imagem de uma captura de tela em um arquivo |
| `deskway screenshot DEVICE FILE` | Salva uma captura de tela |
| `deskway run DEVICE COMMAND` | Executa um comando |
| `deskway open DEVICE APP` | Abre um app |
| `deskway install DEVICE PATH` | Instala um app em um celular, emulador ou simulador |
| `deskway type DEVICE TEXT`, `deskway key DEVICE KEYS` | Digita texto ou pressiona teclas |
| `deskway copy-to DEVICE FROM TO`, `deskway copy-from DEVICE FROM TO` | Copia um arquivo para um dispositivo ou a partir dele |

Os comandos de dispositivo são formas curtas de `deskway call` e terminam com o status 1 quando a chamada falha.
Em [Dispositivos](devices.md#from-the-command-line) há um exemplo com um celular, que explica de qual máquina é
cada caminho.

Por padrão, os clientes de IA que usam o mesmo perfil do Deskway compartilham um proxy e um link com cada
computador em uso. Um gateway iniciado com `--own-proxy` tem o próprio proxy e os próprios links.

O `deskway` guarda a sessão em `%LOCALAPPDATA%\Deskway\cli` no Windows e em
`~/Library/Application Support/Deskway/cli` no macOS. No Linux, usa
`$XDG_STATE_HOME/deskway/cli` quando `XDG_STATE_HOME` é um caminho absoluto, ou `~/.local/state/deskway/cli`
caso contrário. Defina `DESKWAY_CLI_HOME` para usar outra pasta. No Linux, a pasta de estado tem modo
`0700` e o `device.json` guarda a chave do dispositivo sem criptografia, com modo `0600`.

<a name="serve-mcp-over-http"></a>

## Servir MCP via HTTP

Execute o gateway para um cliente MCP remoto que se conecta via HTTPS. Primeiro, entre e aprove o
`deskway`; depois, inicie o gateway com o mesmo usuário e o mesmo perfil:

```sh
deskway gateway --listen 127.0.0.1:8765
```

O gateway serve Streamable HTTP em `http://127.0.0.1:8765/mcp`. Também é possível escutar em
`[::1]`. Todos os processos locais conseguem alcançar esse listener. Coloque à frente dele um servidor HTTPS com autenticação
antes de oferecer acesso remoto e limite o corpo das solicitações a 2 MiB antes de encaminhá-las.
Qualquer pessoa que alcance o gateway pode agir como aquele cliente de IA do Deskway aprovado. Para um servidor
de fachada que preserve o cabeçalho Host público, defina `--public-host mcp.example.net` (inclua uma
porta HTTPS não padrão, se houver). Se quem chama enviar um cabeçalho Origin, a origem dele precisa corresponder à
autoridade HTTP local da solicitação ou à autoridade HTTPS pública configurada.

No Linux e no macOS, um supervisor executado com o mesmo usuário pode se conectar por um socket Unix:

```sh
mkdir -m 700 "$HOME/deskway-gateway"
deskway gateway --listen "unix:$HOME/deskway-gateway/mcp.sock" --own-proxy
```

Use um caminho de socket absoluto em um diretório existente que pertença ao usuário do gateway e não tenha
permissões de grupo nem de outros. O gateway cria o socket com modo `0600`. No macOS, o
diretório também não pode ter listas de controle de acesso estendidas. Envie as solicitações HTTP para `/mcp` pelo
socket. As permissões Unix controlam o acesso, e o gateway não verifica `Host` nem `Origin`
nesse listener. O Windows não oferece a forma `unix:`.

Com `--own-proxy`, o gateway executa o próprio proxy no mesmo processo. Um supervisor precisa
iniciá-lo com um pipe de stdin e manter aberta a única ponta de escrita enquanto quiser que o
gateway continue em execução. Fechar o pipe ou encerrar o supervisor para o gateway. No Unix, `SIGTERM` e `SIGINT`
também o param. O gateway remove o socket ao sair normalmente. A inicialização falha se o caminho do socket
já existir. Após um encerramento forçado, como `SIGKILL`, o supervisor precisa confirmar que o
processo do gateway terminou e remover o arquivo de socket antes de reiniciá-lo.
Use um perfil separado se outros clientes do Deskway precisarem do proxy compartilhado ao mesmo tempo.

O gateway grava uma linha de prontidão no stderr quando começa a servir HTTP. O formato é
`Gateway listening at http://IP:PORT/mcp` para TCP, com o endereço e a porta efetivamente vinculados, ou
`Gateway listening at unix:PATH` para um socket Unix. Uma falha na inicialização termina com código diferente de zero e um
erro no stderr. Se `deskway logout` apagar a sessão do perfil ou o proxy próprio não conseguir renová-la,
o gateway libera os links e informa o erro no stderr. Ele termina com status 3
quando a sessão deixa de existir. Após um encerramento
forçado, a sessão de IA termina quando o computador detecta a perda do link.

O gateway serve MCP `2025-06-18` e `2025-11-25` com o handshake de inicialização e
`2026-07-28` com metadados por solicitação e `server/discover`. As solicitações independem da
conexão HTTP, e as respostas usam JSON. O gateway oferece `2025-11-25` aos clientes que
pedem a revisão não suportada `2025-03-26` durante a inicialização. Os clientes podem usar a
revisão oferecida se forem compatíveis com ela. O gateway aceita uma identidade aprovada por processo.
Use diretórios `DESKWAY_CLI_HOME` e processos separados para identidades distintas.

O gateway HTTP usa solicitações sem estado. As solicitações feitas por um mesmo perfil compartilham um único chamador.
Cada conexão `deskway mcp` tem o próprio chamador, mesmo quando compartilha um dispositivo de IA e um proxy
com outras janelas.

O computador mantém uma sessão de IA enquanto uma chamada de ferramenta aguarda resposta. Essa sessão termina
após 10 minutos sem chamada de ferramenta, resposta de ferramenta ou tráfego de túnel. O proxy compartilhado também
a encerra quando o último cliente se desconecta ou quando você chama `release`. O gateway oferece
as mesmas anotações de ferramentas que o `deskway mcp`. Use stdio para `copy_to`, `copy_from`, `tunnel`,
`tunnel_list` e `tunnel_close`, que usam caminhos ou portas na máquina que executa o Deskway.

O uso e o diagnóstico da CLI, assim como as mensagens de erro JSON-RPC e os erros de ferramentas do gateway,
estão em inglês.

<a name="remote-call-limits"></a>

### Limites das chamadas remotas

- `--call-timeout-seconds` tem padrão de 240 segundos, incluindo o tempo de conexão com o
  computador. O proxy descarta as chamadas que ainda estão na fila ao fim do prazo. Uma chamada já enviada pode
  surtir efeito após o tempo limite. Confira o resultado antes de tentar novamente. O gateway nunca
  repete uma chamada quando a conexão é encerrada.
- `--max-result-chars` tem padrão de 150.000 caracteres de JSON serializado do resultado da ferramenta. O
  mínimo é de 512 caracteres, para caber um erro de limite. Um resultado maior é recusado
  por inteiro. Peça menos dados quando a ferramenta permitir, ou peça ao operador do gateway que aumente o
  limite. O link com o computador continua tendo o próprio limite de 1 MiB por mensagem.

Um HTTP POST pode levar até 2 MiB de JSON, incluindo os metadados da solicitação MCP. O gateway
processa até 32 solicitações simultâneas e retorna HTTP `503` quando todas as vagas estão ocupadas.

Todas as chamadas encaminhadas podem levar tempo para estabelecer ou recuperar um link. Esta tabela trata
das esperas e saídas das próprias ferramentas depois que essa conexão está pronta.

| Ferramentas | Tempo e tamanho do resultado |
|---|---|
| `devices`, `device_info` | As informações do diretório e do dispositivo retornam sem espera solicitada. O resultado cresce com o número de dispositivos ou telas. |
| `release` | O proxy libera o link e retorna uma confirmação curta. |
| `audit_read` | Lê o log de auditoria, que tem tamanho limitado. Uma página pode exceder o limite de resultado. Reduza `limit` e use `offset` para continuar lendo. |
| `screenshot` | A captura pode aguardar até 15 segundos. O Base64 acrescenta cerca de um terço ao tamanho do JPEG, além dos campos JSON. Uma captura de tela detalhada pode exceder o limite. Peça um `max_width` menor. |
| `wait_for` | Pode aguardar até 60 segundos, mais uma consulta e uma captura adicionais. Retorna um resultado curto com status e tempos. |
| `click`, `move`, `drag`, `scroll`, `key`, `type` | Enviam entrada e retornam confirmações curtas. |
| `gesture` | Até 10 dedos, com 1 a 100 pontos cada. É executado durante `duration_ms`, 400 ms por padrão e 10 segundos no máximo. |
| `run`, `proc_read`, `proc_start` | `run` pode aguardar até 600 segundos, e `proc_read`, até 30 segundos. Use um `wait_ms` menor. `proc_start` aguarda brevemente a saída inicial. Qualquer um deles pode retornar uma saída grande. Redirecione saídas grandes para um arquivo e use `fs_read` em partes. Em um dispositivo Android por ADB não há `proc_read`, então `run` encerra o comando quando `wait_ms` termina. |
| `proc_write`, `proc_kill` | Enviam entrada a um programa ou o encerram. A escrita pode aguardar até que o programa aceite entrada. O encerramento aguarda até cinco segundos pela saída do programa. Ambos retornam resultados curtos. |
| `proc_list`, `fs_list` | Os registros de programas e as entradas de diretório podem exceder o limite de resultado. Sempre que possível, liste uma pasta menor. |
| `fs_read` | Lê até 256 KiB por chamada. Texto ou Base64 podem exceder o limite de resultado. Use um `length` menor e continue a partir de `next`. |
| `fs_stat`, `fs_write`, `fs_hash`, `fs_move`, `fs_delete` | Em uso normal, retornam resultados curtos. O tempo no sistema de arquivos depende do arquivo, do diretório e do armazenamento. O cálculo de hash lê o arquivo inteiro, e a exclusão recursiva percorre toda a árvore. |
| `clipboard_get`, `clipboard_set` | A leitura retorna o texto da área de transferência, que pode exceder o limite de resultado. A escrita retorna uma confirmação curta. |
| `windows`, `app_list`, `ui_tree` | As listas de janelas, aplicativos e acessibilidade podem exceder o limite. Para `ui_tree`, peça menos níveis ou nós. |
| `window_act`, `app_open`, `app_quit`, `ui_act` | Executam uma ação e, em uso normal, retornam um resultado curto. `app_quit` pode aguardar até cinco segundos, assim como `app_open` em um celular com o app Deskway, até o outro app ficar em primeiro plano. |
| `app_install`, `app_uninstall` | Retornam um resultado curto quando o dispositivo termina. Um app grande leva o tempo de que o dispositivo precisar. |
| `logs` | As últimas 200 linhas por padrão, 5.000 no máximo. Use `filter` e menos `lines` quando o resultado exceder o limite. |
| `notifications` | A lista cresce com as notificações exibidas. Responder a uma ou limpá-la retorna um resultado curto. |
| `virtual_devices` | Criar, iniciar e apagar o conteúdo de um simulador pode levar um minuto ou mais. |
| `copy_to`, `copy_from`, `tunnel`, `tunnel_list`, `tunnel_close` | Disponíveis via stdio. |

<a name="updates"></a>

## Reinstalação

Reinstale o cliente de IA local somente quando uma atualização do servidor mudar a versão do protocolo. Em um
navegador conectado, abra **Meus dispositivos → Adicionar um cliente de IA**, copie o prompt de instalação e
entregue-o novamente à sua IA. Mantenha o login e a chave do dispositivo atuais e substitua o Deskway no
caminho atual. Se o programa em execução bloquear o arquivo, renomeie o arquivo antigo no mesmo lugar (por exemplo, para
`deskway.old.exe`) e salve o novo com o nome original. A entrada MCP existente
já aponta para esse caminho. Instale ou reinstale somente a partir de um servidor de sua confiança.

<a name="tools"></a>

## Ferramentas

Por exemplo, você pode pedir ao seu cliente de IA:

- Copie o Design.pdf da estação de trabalho do escritório para a pasta Downloads do meu MacBook.
- Abra o aplicativo de imagens na estação de trabalho do escritório e gere uma paisagem de montanhas azuis.
- Se o seu cliente de IA oferecer tarefas agendadas, peça a ele que organize as anotações de trabalho do dia anterior no seu MacBook todas as manhãs, às 9h.

As ferramentas são definidas em [`proto/tools.json`](../../proto/tools.json). `devices` lista os
dispositivos da conta e, em `missing_tools`, as ferramentas que um dispositivo desse tipo pode ter e que faltam neste.
`copy_to` e `copy_from` funcionam com todos os dispositivos que têm as ferramentas de arquivos.

| Grupo | Ferramentas | Nível | Dispositivos |
|---|---|---|---|
| Dispositivo | `device_info` | Ver | todos |
| Registro de atividade | `audit_read` | Ver | hosts |
| Tela | `screenshot`, `wait_for` | Ver | todos com tela |
| Mouse e teclado | `click`, `move`, `drag`, `scroll`, `key`, `type` | Básico | todos com tela |
| Toque | `gesture` (até 10 dedos) | Básico | celulares |
| Janelas e aplicativos | `windows`, `app_list` | Ver | todos com tela |
| | `app_open`, `app_quit` | Básico | todos com tela |
| | `window_act` | Básico | computadores |
| Árvore de acessibilidade | `ui_tree` | Ver | todos com tela |
| | `ui_act` | Básico | todos com tela |
| Comandos | `run` | Completo | todos, menos iOS |
| Programas | `proc_start`, `proc_write`, `proc_read`, `proc_kill`, `proc_list` | Completo | hosts |
| Terminais do Deskway | `terminal_list`, `terminal_read`, `terminal_write`, `terminal_open`, `terminal_rename`, `terminal_close` | Completo | hosts |
| Arquivos | `fs_list`, `fs_stat`, `fs_read`, `fs_write`, `fs_hash`, `fs_move`, `fs_delete` | Completo | todos |
| Área de transferência | `clipboard_get`, `clipboard_set` | Completo | todos com tela |
| Instalar apps | `app_install`, `app_uninstall` | Completo | celulares |
| Log do sistema | `logs` | Completo | celulares |
| Notificações | `notifications` (listar, responder, limpar) | Completo | celulares com o app Deskway |
| Simuladores | `virtual_devices` (listar, criar, iniciar, parar, apagar o conteúdo, excluir) | Completo | um Mac com Xcode |
| Rede | `tunnel` (acessa, a partir da máquina da IA, uma porta no loopback do dispositivo), `tunnel_list`, `tunnel_close` | Completo | hosts |

Hosts são os computadores e celulares que executam o Deskway por conta própria. "Celulares" inclui aqui tablets, emuladores
e simuladores. Alguns dispositivos não têm todas as ferramentas do grupo:

- **Um computador Linux** tem as ferramentas de tela quando a
  [área de trabalho virtual](install-host-linux.md#virtual-desktop-optional) está instalada. Antes disso, `device_info` informa uma
  lista de telas vazia. `signed_in` é `true` para o usuário que executa o host.
- **O app Deskway para Android** não pode ler a área de transferência, encerrar apps, instalar apps nem ler o log.
  Os comandos e arquivos dele chegam ao armazenamento do celular quando **Arquivos** é permitido no app
  (`device_info` informa então a pasta como `files`); antes disso, só às pastas do app.
- **Um iPhone ou iPad real** não tem `run` nem ferramentas de arquivos, área de transferência ou log. Nos simuladores, só
  falta `run`.

No nível **Básico**, `app_open` aceita o nome de um app ou um endereço `http` ou `https`. Caminhos e argumentos exigem
**Completo**. `app_install` lê um arquivo do computador que oferece o dispositivo e, por isso, também exige **Completo** nesse
computador: copie o arquivo para lá antes, com `copy_to`. Quando uma chamada é recusada, o erro e o registro dizem o motivo:
`ai_off`, `not_allowed` (o nível não é suficiente), `paused` (alguém pausou a sessão) ou `in_use` (alguém está usando o celular
pela [outra entrada](devices.md#two-entries-of-one-phone)).

`devices` informa em `in_use_by` os dispositivos de IA que estão usando cada dispositivo. Os arquivos e a área de transferência
são compartilhados. Cada chamador tem a própria captura de tela mais recente. Se outro chamador agir depois que a sua última
chamada de `screenshot`, `ui_tree` ou `windows` começou, as ferramentas de ponteiro, de toque e de teclado retornam
`screen_changed`. Faça uma nova captura de tela e decida novamente. As ferramentas de ponteiro sempre exigem um
`screenshot` mais recente, porque as posições delas são os pixels dessa captura. `window_act`, `ui_act`, `app_open`
e `app_quit` ainda podem agir sobre os alvos indicados pelo nome.

`proc_list` mostra apenas os programas retidos que foram iniciados por clientes de IA. Cada registro tem `started_by`
(o nome de quem iniciou) e `mine` (se você está usando o mesmo dispositivo de cliente de IA que o iniciou).
Programas em execução também mostram `running_for`, em segundos. Qualquer cliente de IA pode ler ou encerrar
esses programas.

Os programas continuam em execução quando uma sessão de IA termina. Uma desconexão antes da resposta pode deixar
desconhecido o resultado de uma chamada enviada. Após reconectar, verifique em `proc_list` os programas que você iniciou
antes de repetir o trabalho. Use `proc_read` para obter a saída e o código de saída. Um offset além do fim
retorna texto vazio e o offset atual do fim.

Os terminais do Deskway são os que as pessoas abrem na janela Shell ou no navegador. Programas iniciados com
`run` e `proc_start` não estão entre eles. `terminal_list` mostra cada terminal com o número e o nome que as
pessoas veem. `terminal_read` retorna a tela atual ou a saída a partir de um offset, sem assumir o terminal.
`terminal_write` digita no terminal, e o cliente de IA o mantém como o dispositivo de uma pessoa faria. Se outra
pessoa estiver com ele aberto, a chamada retorna `held` até que `take` seja passado. Essa pessoa passa a ver que
o cliente de IA assumiu o terminal e pode retomá-lo do mesmo jeito. Se quem o mantém digitou nos últimos
10 segundos, `force` também é necessário. A descrição da ferramenta pede que os clientes de IA não retomem um
terminal por 20 segundos depois que alguém o assumir. O terminal fica livre de novo quando a sessão de IA termina.

`terminal_open` abre um terminal novo, na pasta indicada em `cwd`, se houver. Ele aparece na lista de terminais
das pessoas, que podem assumi-lo, e por isso serve para trabalhos que alguém queira acompanhar ou continuar,
como outra sessão de IA. Ele continua aberto quando a sessão de IA termina. `terminal_rename` dá nome a um
terminal sem assumi-lo. `terminal_close` encerra o shell e tudo o que estiver em execução nele; `take` e `force`
seguem as mesmas regras de `terminal_write`. Com o computador bloqueado, essas ferramentas ficam indisponíveis, mesmo com **Acesso com a tela bloqueada**
ativado.

<a name="troubleshooting"></a>

## Solução de problemas

| Sintoma | O que verificar |
|---|---|
| O login local é recusado imediatamente | Clique novamente em **Copiar prompt de instalação** em **Adicionar um cliente de IA**. Novos logins locais são aceitos por dez minutos após a cópia. |
| `timed out waiting for OAuth callback` | Verifique **Conexão remota**. Se a aprovação foi concluída e o código expirou, recomece pelo aplicativo e aprove nesse computador em um navegador conectado. |
| `invalid_client` mencionando o documento de metadados de cliente | O aplicativo se identifica com um documento de metadados de cliente (CIMD). O Deskway não conseguiu obtê-lo, ou ele não lista nenhum callback aceito pelo Deskway: `https`, `http://127.0.0.1` ou `http://[::1]`. Callbacks em `localhost` não são aceitos. Se o aplicativo oferecer registro dinâmico de cliente (DCR), use essa opção. |
| `invalid_request` com `resource` repetido | Verifique `error_description`. A solicitação de autorização deve enviar `resource` uma única vez, com o endereço MCP exato terminado em `/mcp`. Remova a configuração de resource duplicada, caso o aplicativo a tenha adicionado automaticamente. |
| O SHA-256 não confere | Não execute o arquivo. Baixe-o novamente do servidor; se ainda for diferente, avise o administrador do servidor |
| `devices` lista um dispositivo, mas as chamadas são recusadas com `ai_off` | Escolha um nível ao lado do nome do dispositivo em **Meus dispositivos**. Se alguém interrompeu o controle por IA no computador, escolha de novo nesse mesmo lugar |
| `not_allowed` | A ferramenta exige um nível mais alto que o do dispositivo. Escolha-o no mesmo lugar. |
| `offline` | Não é possível acessar o dispositivo ou o computador dele. Quando há uma entrada vinculada do mesmo celular, o erro informa qual é. |
| `full` | O computador já tem oito sessões de IA. Aguarde o término de uma delas ou peça a alguém junto ao computador que desconecte uma. |
| Uma ferramenta é informada como não suportada | Esse dispositivo não oferece a ferramenta. Chame `devices` para ver quais ferramentas faltam nele. |
| Uma operação de arquivo é negada | Verifique as permissões do usuário do espaço de trabalho no caminho. |
