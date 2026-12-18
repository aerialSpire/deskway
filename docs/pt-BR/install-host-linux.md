# Instalar o Deskway Host no Linux

[English](../install-host-linux.md) · [简体中文](../zh-Hans/install-host-linux.md) · [繁體中文](../zh-Hant/install-host-linux.md) · [日本語](../ja/install-host-linux.md) · [Deutsch](../de/install-host-linux.md) · [Español](../es/install-host-linux.md) · Português (Brasil)

No Linux, o Deskway Host roda como um serviço sem interface gráfica (headless). Use o navegador para acessar o terminal e os arquivos, ou um cliente de IA aprovado para executar comandos, trabalhar com arquivos e abrir túneis.

<a name="what-you-need"></a>

## O que você precisa

- Debian 12 ou Ubuntu 22.04 ou posterior, em x86-64 (`amd64`) ou ARM64 (`arm64`), com systemd.
  As versões publicadas usam a glibc 2.35 e vinculam dinamicamente o OpenSSL 3.0
  (`libssl.so.3` e `libcrypto.so.3`). Instale o runtime do OpenSSL e os certificados de CA da sua
  distribuição.
- O endereço de um servidor Deskway, o nome e a senha da conta e um navegador conectado
  a essa conta. Consulte [Hospedar o servidor por conta própria](self-hosting.md) para executar o seu.
- Acesso de administrador para instalar o serviço e um usuário comum dedicado, com diretório pessoal,
  para executá-lo. Um navegador conectado à conta ou um cliente de IA aprovado pode fazer tudo o que esse
  usuário pode fazer. Use uma conta sem privilégios e conceda a ela direitos de sudo somente se você
  pretende permitir esse acesso.

<a name="1-download-and-verify"></a>

## 1. Baixar e verificar

Use a tag de uma versão que contenha os pacotes do host para Linux na
[página de Releases](https://github.com/aerialSpire/deskway/releases). Execute estes comandos em um
diretório de download novo.

```sh
tag=RELEASE_TAG
arch=$(dpkg --print-architecture)
package="deskway-host-linux-$arch"
base="https://github.com/aerialSpire/deskway/releases/download/$tag"
curl -fLO "$base/$package.tar.gz" &&
  curl -fLO "$base/SHA256SUMS" &&
  awk -v file="$package.tar.gz" '$2 == file' SHA256SUMS | sha256sum --check &&
  tar -xzf "$package.tar.gz" &&
  cd "$package"
```

A verificação do checksum precisa exibir `OK` para o pacote antes que ele seja extraído.

<a name="2-install-and-enroll"></a>

## 2. Instalar e registrar

Este exemplo usa o usuário Linux `deskway-host`. Substitua o endereço do servidor e o nome da conta
Deskway pelos seus. Digite a senha da conta quando ela for solicitada.

```sh
sudo useradd --create-home --shell /bin/bash deskway-host
sudo install -m 755 deskway-host /usr/local/bin/deskway-host
sudo -H -u deskway-host /usr/local/bin/deskway-host enroll \
  --server https://desk.example.net --user me --name "Build server"
```

Para um [servidor local](self-hosting.md#local-mode), passe para `--server` o endereço completo
`https://name.local:port#ca=<64 hex digits>`. Use a impressão digital
do log de inicialização do hub. O registro salva a raiz verificada no diretório de estado do Host
para as próprias conexões dele. Para abrir o hub em um navegador neste computador, siga o
[guia de certificado](self-hosting.md#local-mode) do hub.

O registro salva o login do computador e encerra. O host e o registro usam o mesmo diretório de estado,
`$XDG_STATE_HOME/deskway` ou `~/.local/state/deskway` do usuário do host. Os comandos aqui usam o padrão
no diretório pessoal. Se você definir `XDG_STATE_HOME`, use o mesmo valor absoluto no registro, no
serviço e nos comandos locais.

Depois de digitar a senha, confira a conta e o servidor e responda `y` para permitir conexões remotas.
Para um registro não assistido, passe `--allow-remote` para ativar o acesso. Sem um terminal
ou essa opção, o registro deixa o acesso desativado. Para ativá-lo depois, execute
`sudo -H -u deskway-host /usr/local/bin/deskway-host remote-access on` no computador do Host.

<a name="3-start-the-host"></a>

## 3. Iniciar o serviço

```sh
sed 's/@USER@/deskway-host/' deskway-host.service | sudo tee /etc/systemd/system/deskway-host.service >/dev/null
sudo systemctl daemon-reload
sudo systemctl enable --now deskway-host.service
sudo journalctl -u deskway-host.service -f
```

O computador aparece depois que você entra. Para entrar localmente de novo, pare o serviço, execute o comando de registro como o usuário do serviço, com o mesmo diretório de estado, e reinicie o serviço.

Para permitir que um [cliente de IA](ai-clients.md) aprovado use o computador, ative **Permitir controle por IA**
para ele em **Meus dispositivos**, em **Permissões**, no navegador.

<a name="terminal-and-files"></a>

## Terminal e Arquivos

Quando o computador Linux estiver online, escolha **Terminal** ou **Arquivos** abaixo do
aviso sobre a área de trabalho na página dele. **Arquivos** pode abrir o diretório pessoal do usuário do host sem iniciar um shell. Use o caminho acima das entradas para ir a uma pasta superior ou à
raiz. Role para ver mais entradas e use **Atualizar** para ver as alterações. O menu da pasta cria
pastas. O menu de cada entrada permite renomeá-la ou excluí-la.
Abrir um link simbólico para uma pasta mostra o caminho resolvido e opera sobre as entradas dessa
pasta. Excluir um link simbólico remove apenas o próprio link. Arquivos usa as permissões do usuário do
host e pode mostrar entradas ocultas. O host grava o dispositivo, o caminho e o resultado de cada
operação na saída dele, que o systemd envia para o journal.

Use **Enviar** na barra de Arquivos ou solte arquivos na pasta. Para baixar um arquivo comum,
escolha **Baixar** no menu da entrada. As transferências são feitas uma de cada vez. A faixa inferior
abre, nas duas visualizações, uma lista das transferências em espera, interrompidas, ativas, concluídas
e com falha. As transferências são retomadas automaticamente depois que a sessão se reconecta, desde que
a mesma página continue aberta. A lista marca os arquivos aprovados na verificação SHA-256. Use **Tentar
novamente** em uma transferência com falha ou cancelada enquanto a origem estiver disponível.

Os envios não têm limite de tamanho do Deskway. Se o nome pertencer a um arquivo comum, escolha **Ignorar** ou
**Substituir** depois de comparar o tamanho e a data dos dois arquivos. Uma escolha pode valer para os
demais conflitos de nome desse lote. Ao substituir um arquivo, o original permanece intacto até que o
envio seja concluído e verificado. Se o original mudar, Arquivos pergunta de novo. Use **Escolher** na
linha da transferência para reabrir a pergunta. Pastas e links simbólicos são recusados.

Quando o navegador oferece um seletor para salvar com acesso de gravação ao arquivo, o download é
transmitido para o arquivo selecionado sem limite de tamanho do Deskway. É possível cancelar até o
navegador começar a fechar o arquivo. Um arquivo recém-criado pelo seletor pode ficar vazio se a
transferência for cancelada.
Se a página for controlada pelo service worker de streaming de arquivos do Deskway, Arquivos pode
transmitir diretamente para o gerenciador de downloads do navegador, sem limite de tamanho do Deskway.
Se nenhum dos dois métodos estiver disponível, Arquivos mantém até 64 MiB por download na memória.
Depois da verificação, selecione **Salvar** na linha da transferência para entregar o arquivo ao
navegador. Dispensar a linha ou sair da sessão libera o download da memória.

Consulte [Arquivos](overview.md#files) para busca, sugestões de pastas e outras operações com arquivos.

O host prepara os envios ao lado do destino, usando os nomes reservados
`.deskway-upload-<32 lowercase hex digits>.partial`. Arquivos lista os arquivos parciais ativos e se
recusa a renomeá-los ou excluí-los. O host os remove quando a transferência é cancelada ou quando a
sessão responsável não pode mais ser retomada. Os parciais deixados por um host que parou
inesperadamente são removidos após uma hora: na inicialização, no diretório pessoal do usuário do
host, e sempre que qualquer pasta é listada.
O journal registra uma vez por transferência o dispositivo, o sentido, o caminho, o tamanho do arquivo,
o resultado e uma eventual substituição.

Escolha **Terminal** na página do computador para abrir um shell existente ou iniciar um novo. A
[barra lateral](overview.md#workspace) lista os terminais, os locais e as unidades dele. Consulte
[Terminal](overview.md#terminal) para a escolha do shell, a pasta inicial e os controles do terminal.

**Desconectar** deixa o terminal e os programas dele em execução. Se outro dispositivo ou outra aba
estiver usando o computador, o Deskway pergunta antes de assumir. Na volta, a reprodução restaura modos
privados como o bracketed paste e a tela alternativa. Cores, posição do cursor em programas que não
ocupam a tela inteira, regiões de rolagem e conjuntos de caracteres podem se perder quando a saída mais
antiga é descartada. Programas em tela cheia são redesenhados ao serem notificados do tamanho do
terminal, e os shells redesenham o prompt.

Na caixa de diálogo Desconectar do terminal, escolha **Fechar o terminal e desconectar** para encerrar o
shell e os jobs dele. Se o fechamento falhar, o Deskway mostra um erro no terminal conectado.
Você também pode digitar `exit`. Os shells continuam em execução quando desanexados ou quando o acesso
remoto é desativado. Parar, atualizar ou reiniciar o host encerra todos os terminais dele e os jobs
correspondentes. O host grava na saída dele as aberturas, saídas, retornos e fechamentos de terminais,
que o systemd envia para o journal.
Para usar outro navegador, entre nele com a senha da conta.

Clientes de IA aprovados também podem executar comandos, trabalhar com arquivos e abrir túneis. Você
aprova o computador e gerencia o acesso de IA dele no navegador.

Os comandos de IA usam `$SHELL -lc`, ou `/bin/sh -lc` se `SHELL` não estiver definido. O Deskway
acrescenta ao PATH os diretórios que o shell interativo do usuário do host adiciona. Um perfil de login
que redefine o PATH, como o do Debian, os descarta.

<a name="stop-ai-control-locally"></a>

## Interromper o controle por IA localmente

Execute isto como o usuário do host, que pode ler o diretório de estado e enviar sinais ao host em
execução.

```sh
sudo -H -u deskway-host /usr/local/bin/deskway-host stop-ai
```

O comando encerra uma sessão de IA ativa e mantém o controle por IA interrompido até que um navegador conectado
ative **Permitir controle por IA** de novo em **Meus dispositivos**. O comando também funciona
com o serviço parado, usando a configuração de IA salva do computador. Ele informa se o controle por IA
foi interrompido ou se já estava inativo. Se não conseguir confirmar o resultado, ele retorna um código
de saída diferente de zero.

Um cliente de IA que pode executar comandos trabalha com o mesmo usuário do host; portanto, este comando
é uma conveniência, não uma barreira contra um cliente que já esteja se comportando mal. Para cortar o
acesso com certeza, pare o serviço, o que também encerra tudo o que os clientes de IA iniciaram:
`sudo systemctl stop deskway-host.service`.

<a name="updating"></a>

## Atualização

Baixe e verifique o novo pacote como acima. No diretório extraído, execute:

```sh
sudo systemctl stop deskway-host.service
sudo install -m 755 deskway-host /usr/local/bin/deskway-host
sed 's/@USER@/deskway-host/' deskway-host.service | sudo tee /etc/systemd/system/deskway-host.service >/dev/null
sudo systemctl daemon-reload
sudo systemctl start deskway-host.service
```

O serviço inicia com o registro e as configurações de IA existentes. Parar o serviço
encerra os comandos e programas que os clientes de IA iniciaram neste computador.

<a name="uninstalling"></a>

## Desinstalação

Em **Meus dispositivos**, abra a página do computador Linux e escolha **Remover da conta** no menu; depois, desative e remova o serviço.

```sh
sudo systemctl disable --now deskway-host.service
sudo rm /etc/systemd/system/deskway-host.service /usr/local/bin/deskway-host
sudo systemctl daemon-reload
```

Para apagar também o login local e as configurações, exclua o diretório de estado do Deskway do usuário do host.
