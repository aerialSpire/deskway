# Hospedar o servidor Deyrion por conta própria

[English](../self-hosting.md) · [简体中文](../zh-Hans/self-hosting.md) · [繁體中文](../zh-Hant/self-hosting.md) · [日本語](../ja/self-hosting.md) · [Deutsch](../de/self-hosting.md) · [Español](../es/self-hosting.md) · Português (Brasil)

| Implantação | Quando usar | Onde o Deyrion roda |
|---|---|---|
| [Servidor público](#quick-install) | Dispositivos em redes diferentes, sem LAN virtual | Servidor público com domínio, pelo instalador ou com Docker |
| [Rede local](#local-mode) | Dispositivos na mesma rede local de casa ou do escritório | Serviço local em um computador com Windows ou macOS |
| [LAN virtual](#virtual-lan) | Dispositivos em lugares diferentes unidos em uma única rede privada | O mesmo serviço local, sem servidor separado |

As duas opções de rede local usam o modo local e exigem um caminho WebRTC direto entre o navegador e o computador. O Deyrion continua cuidando do login e das permissões.

<a name="local-mode"></a>

## Modo local

Execute o servidor em um computador da rede de casa ou do escritório. O modo local usa conexões
diretas nessa rede, sem domínio, servidor público, STUN ou TURN.

No Windows e no macOS, abra o Deyrion Host e escolha **Executar serviço local**. Selecione
**Concluir configuração** e defina a senha de administrador no navegador. No Deyrion Host, selecione
**Digitar senha do serviço local** para conectar este computador. **Abrir** abre o hub no navegador padrão. Aceite
o aviso de certificado do sistema quando ele aparecer. Ao iniciar o serviço, a inicialização automática
e a prevenção de suspensão também são ativadas. **Parar** e desativar a chave em Configurações abrem a
mesma confirmação. A caixa de seleção vem desmarcada por padrão, de modo que a conta, os computadores e o
endereço local continuam disponíveis na próxima vez que você iniciar o serviço. Escolha **Excluir também os
dados do serviço local** e **Parar e excluir** para apagar as contas, os computadores e os logins e
desconectar este Host do hub. Para iniciar de novo, será preciso refazer a configuração.
O Host move a pasta de dados para outro lugar antes de aplicar essas alterações. Se a movimentação falhar,
os dados e as configurações permanecem intactos. O Host tenta de novo, na inicialização, remover os
arquivos que tiverem sobrado.

Em uma máquina sem interface gráfica (headless), execute o servidor você mesmo:

```sh
deskway-server -local -listen :18499 -guide-listen :18498 -local-name "Office computer"
```

`-listen` define o endereço HTTPS. `-guide-listen` é obrigatório e define o endereço HTTP simples
da página de configuração do certificado. Use portas diferentes. Configure os dois listeners no mesmo
endereço de rede local privado que não seja de loopback, ou deixe vazio o endereço antes das duas portas
para escutar em todas as interfaces da rede local. O padrão `-listen 127.0.0.1:8080` é recusado no modo local.
`-local-name` usa por padrão o nome de host do computador e aceita até 40 caracteres UTF-8.
Omita `-domain`, `-tls-cert`, `-tls-key`, `-public-ip` e `-stun` no modo local.

No cliente web conectado à conta, use **Escanear para abrir** para compartilhar como QR code o endereço
HTTP simples do guia de certificado, quando o hub tiver um endereço IPv4 privado.

Você também pode abrir o nome de host `.local` normalizado, por exemplo `http://sean-asus.local:18498/`
para um computador chamado `SEAN_ASUS`. A normalização converte letras ASCII em minúsculas e substitui
sequências de caracteres não suportados por um hífen. Também é possível usar o IP do servidor na rede
local com a mesma porta. As respostas mDNS usam os endereços atuais das interfaces nas quais o servidor
entrou na inicialização. Reinicie o servidor para anunciá-lo em uma interface nova.

Compare a impressão digital da CA exibida pelo guia com a que aparece no log de inicialização, no próprio
computador do hub. Antes de instalar o certificado raiz baixado, confirme que ele tem a mesma impressão
digital SHA-256. Para o certificado DER, você pode usar
`openssl x509 -inform DER -in deskway-ca.crt -noout -fingerprint -sha256`. Siga o guia
para instalar o certificado e escolha **Continuar**. Se você abriu o guia pelo IP da rede local,
o navegador continua nesse IP, na porta HTTPS, mesmo quando o mDNS não está disponível. O
navegador verifica o endereço HTTPS usando a CA do hub. O IP da rede local, o nome `.local` e o
`localhost` em HTTPS usam a mesma identidade do hub para o login. Ao fazer backup do servidor,
mantenha `local-ca/` ao lado do arquivo de estado para que os dispositivos continuem confiando nele.

No painel do hub, use **Concluir configuração** para criar o administrador e depois escolha **Digitar senha do serviço local** para registrar o computador. **Abrir** abre a página de login comum no navegador.

Para entrar pelo painel do Deyrion Host, escolha o servidor local em **Encontrados nesta rede**.
O painel preenche **Endereço do servidor** com o endereço completo e seleciona automaticamente o
resultado quando há apenas um. Para digitar o endereço você mesmo, use
`https://sean-asus.local:18499#ca=<64 hex digits>` com a impressão digital do log de inicialização do
hub. Cole o endereço em **Endereço do servidor** ou passe-o para `deskway-host enroll --server` e, em
seguida, digite a senha da conta no computador. Para conectar um cliente de IA, execute
`deskway login '<address>' --user me` e digite o código dele na aprovação, em um navegador conectado à conta.

O Host e a CLI verificam e guardam a raiz fixada para as próprias conexões. Quando o próprio Host
executa o serviço local no Windows ou no macOS, ele também pode adicionar a raiz desse serviço ao
repositório de confiança do navegador. Aprove o aviso do sistema ao abrir o link de configuração ou da
conta. O Host remove a raiz que adicionou quando você sai. Para abrir outro servidor local no navegador,
siga o guia de certificado desse servidor.

<a name="virtual-lan"></a>

## LAN virtual

Para acessar um computador pelo celular quando estiver fora, execute o serviço local no computador com Windows ou macOS que será controlado e coloque os dois dispositivos na mesma rede virtual. Não é preciso um servidor Deyrion separado nem um domínio público. Mantenha esse computador e o cliente da rede virtual online.

O modo local só aceita uma conexão quando os dois endereços dela são privados: 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, endereços link-local ou endereços IPv6 locais exclusivos (ULA). Escolha entre eles uma faixa para a rede virtual que não se sobreponha às redes existentes.

Os [endereços IPv4 padrão do Tailscale](https://tailscale.com/docs/concepts/tailscale-ip-addresses) ficam no [espaço de endereços compartilhado](https://www.rfc-editor.org/rfc/rfc6598) 100.64.0.0/10. Nem o listener local nem o certificado intermediário local permitem essa faixa.

1. Coloque os dois dispositivos em uma rede privada, como a [ZeroTier](https://docs.zerotier.com/start/).
2. Inicie o serviço local, defina a senha de administrador e entre no Host como descrito em [Modo local](#local-mode). Restrinja o acesso ao guia de certificado e ao serviço HTTPS a dispositivos confiáveis. Permita tráfego UDP entre os pares pela rede virtual. Não é necessário redirecionar portas públicas.
3. Abra o guia de certificado no IP virtual do computador, na porta do guia. A descoberta, os nomes `.local` e os QR codes podem apontar para outro endereço.
4. Confira a impressão digital da CA com a exibida no computador antes de instalar o certificado. Continue para o HTTPS, entre e execute um comando em um terminal. Para confirmar o acesso remoto, desative o Wi-Fi do celular e conecte-se pelos dados móveis.

**Entrou, mas não consegue conectar?** Abrir o site só mostra que o serviço está acessível. O modo local não tem relay TURN, então o navegador e o Host precisam de um caminho WebRTC direto pela rede virtual. Verifique as rotas, as regras de acesso entre pares e os firewalls. Se não for possível um caminho direto, use um [servidor público](#quick-install).

<a name="quick-install"></a>

## Instalação rápida

No Debian ou no Ubuntu com systemd, aponte o registro DNS A do seu domínio para o endereço IPv4
público do servidor e [libere as portas no firewall](#open-the-firewall). Com `curl` e
`ca-certificates` instalados, execute isto no servidor, com o seu próprio domínio.

```sh
releases=https://github.com/aerialSpire/deyrion/releases &&
  page=$(curl -q -fsSL --proto '=https' -o /dev/null -w '%{url_effective}' "$releases/latest") &&
  tag=${page##*/} &&
  installer=$(curl -q -fsSL --proto '=https' "$releases/download/$tag/install-server.sh") &&
  printf '%s\n' "$installer" | sudo sh -s -- --domain desk.example.net --version "$tag"
```

O instalador consulta no DNS o endereço IPv4 público do domínio para o TURN, verifica o pacote da
versão e confirma que o serviço instalado está em execução. Se a configuração ainda estiver pendente, ele
exibe um link de administrador de uso único. Abra-o em até uma hora e siga [Primeiro login](#7-first-sign-in-and-adding-people).
Substitua `"$tag"` após `--version` pela tag da versão desejada. Use a [instalação manual](#install-by-hand) para
compilar a partir do código-fonte ou personalizar a instalação. Para permitir que aplicativos se conectem
diretamente ao endereço MCP do seu servidor, consulte [MCP remoto](#remote-mcp).

Os exemplos usam os valores abaixo. Substitua-os pelos seus:

| Exemplo | Significado |
|---|---|
| `desk.example.net` | Seu domínio |
| `203.0.113.10` | O endereço IPv4 público do servidor |
| `me` | O nome de login da primeira conta (de administrador) |

<a name="1-what-you-need"></a>

## 1. O que você precisa

- Um servidor Linux com systemd e endereço IPv4 público. Os comandos abaixo valem para Debian 12
  ou Ubuntu 22.04 e posteriores, em x86-64 (`amd64`) ou ARM64 (`arm64`). 1 vCPU e 512 MB de RAM
  bastam para algumas pessoas. A largura de banda disponível para o relay TURN importa mais que a CPU.
- Um nome de domínio com um registro DNS `A` apontando para esse endereço.
- Porta TCP 443 acessível diretamente no servidor (não por um balanceador de carga ou outro
  proxy), para que o servidor obtenha sozinho o certificado Let's Encrypt. Se você já tem um servidor
  web na porta 443, consulte [Atrás de um proxy reverso](#behind-a-reverse-proxy).
- Acesso `sudo`.

<a name="open-the-firewall"></a>

### Liberar as portas no firewall

Permita estas portas de entrada no firewall do provedor (grupo de segurança) e no firewall do próprio
servidor, se houver um ativo:

| Portas | Uso |
|---|---|
| TCP 443 | HTTPS, sinalização, emissão de certificados |
| TCP e UDP 3478 | STUN e TURN |
| UDP 49160–49359 | Tráfego do relay TURN |

Com `ufw`:

```sh
sudo ufw allow 443/tcp
sudo ufw allow 3478
sudo ufw allow 49160:49359/udp
```

Depois de entrar como administrador, abra **Relays** e escolha **Verificar**. Para o relay principal e
cada nó online, a verificação informa se cada listener está acessível e qual porta liberar caso não
esteja. Se pelo menos um listener responder, a verificação também informa se o tráfego deste navegador
passou pelo relay. Se não passou, libere a porta do listener UDP do relay e a faixa de portas UDP do
relay. Uma rede que bloqueia UDP para este navegador produz o mesmo resultado.

`getent -s dns ahostsv4 desk.example.net.` deve mostrar o endereço IPv4 público do servidor.

<a name="install-by-hand"></a>

## Instalação manual

<a name="2-download-the-server"></a>

### 2. Baixar o servidor

Baixe o pacote da sua arquitetura e verifique-o antes de extraí-lo.

```sh
sudo apt-get update && sudo apt-get install -y curl ca-certificates

tag=v0.3.0   # a versão a executar; consulte https://github.com/aerialSpire/deyrion/releases
arch=$(dpkg --print-architecture)   # amd64 ou arm64
base="https://github.com/aerialSpire/deyrion/releases/download/$tag"
curl -fLO "$base/deskway-server-linux-$arch.tar.gz"
curl -fLO "$base/SHA256SUMS"
sha256sum --check --ignore-missing SHA256SUMS &&
  tar -xzf "deskway-server-linux-$arch.tar.gz" &&
  cd "deskway-server-linux-$arch"
```

Confira se aparece `OK` ao lado do nome do pacote antes de extraí-lo. Continue no passo 4.

Para executar o servidor em um contêiner, consulte [Executar no Docker](#running-in-docker).

<a name="3-or-build-the-server-from-source"></a>

### 3. Ou compilar o servidor a partir do código-fonte

Se você já baixou uma versão, continue no passo 4. Para compilar a partir do código-fonte, instale o Git
e o [Go 1.26 ou posterior](https://go.dev/dl/).

`go version` deve exibir `go1.26` ou posterior. Em seguida, compile o servidor e reúna os mesmos arquivos
que uma versão publicada contém:

```sh
git clone https://github.com/aerialSpire/deyrion.git deskway
cd deskway
git checkout v0.3.0   # a versão que você quer executar; omita para compilar a main mais recente
go build -o bin/deskway-server ./cmd/deskway-server

mkdir -p ~/deskway-server
cp bin/deskway-server deploy/systemd/deskway.service LICENSE ~/deskway-server/
cd ~/deskway-server
```

O cliente web vem embutido no binário, então não há mais nada a implantar. Você também pode compilar
em outro computador e copiar o binário. O Go faz compilação cruzada sem ferramentas extras, então isso
funciona também a partir do Windows ou do macOS:

```sh
GOOS=linux GOARCH=amd64 go build -o bin/deskway-server ./cmd/deskway-server
```

<a name="4-install-the-server-and-prepare-its-state-directory"></a>

### 4. Instalar o servidor e preparar o diretório de estado

Na pasta que contém `deskway-server`, instale o binário e crie o usuário de sistema e o diretório de estado.

```sh
sudo install -m 755 deskway-server /usr/local/bin/deskway-server
sudo useradd --system --user-group --home-dir /var/lib/deskway --shell /usr/sbin/nologin deskway
sudo install -d -m 700 -o deskway -g deskway /var/lib/deskway
```

Depois de iniciar o serviço, crie o administrador no [passo 7](#7-first-sign-in-and-adding-people).

<a name="5-ai-client-programs"></a>

### 5. Programas de cliente de IA

O pacote da versão para Linux inclui os programas de IA para Windows x64, macOS e Linux.
O instalador e a imagem Docker os colocam em
`/usr/local/share/deskway/clients/`. Em uma instalação manual, copie para lá a pasta `clients/` do
pacote. O servidor a localiza em `../share/deskway/clients`, em relação ao executável real, e a
serve a partir do disco.

Você pode colocar arquivos personalizados ou compilados a partir do código-fonte diretamente em
`/var/lib/deskway/clients`, a pasta `clients` ao lado do arquivo de estado. A opção `-clients` muda esse
local. Arquivos com exatamente estes nomes têm prioridade sobre os arquivos incluídos no pacote:

| Nome do arquivo | Para |
|---|---|
| `deskway-windows-x64.exe` | Windows em x64 |
| `deskway-windows-arm64.exe` | Windows em ARM (compile você mesmo; veja abaixo) |
| `deskway-macos-arm64` | macOS com chip da Apple |
| `deskway-macos-x64` | macOS com processador Intel |
| `deskway-linux-x64` | Linux em x64 |
| `deskway-linux-arm64` | Linux em ARM64 |

Para uma instalação offline, use os arquivos correspondentes da versão publicada. Para compilar os
programas você mesmo, execute `scripts\build-ai-clients.ps1 <folder>` no Windows. Ele
compila o programa x64 e também o ARM64, se o target Rust `aarch64-pc-windows-msvc` estiver
instalado. `scripts/build-ai-clients.sh <folder>` compila os dois programas para macOS em um Mac e,
no Linux, compila para a arquitetura da máquina. No Debian ou no Ubuntu, instale `libssl-dev` e
`pkg-config` para compilar no Linux. Copie os resultados para `/var/lib/deskway/clients` com os nomes
acima.

O servidor lê as pastas a cada requisição.

Em **Adicionar um cliente de IA**, **Instalação local** lista os programas que o servidor consegue ler. Se
algum programa estiver faltando, verifique os nomes e as permissões dos arquivos.

<a name="6-start-the-service"></a>

### 6. Iniciar o serviço

A pasta do passo 2 ou 3 contém um modelo de unidade systemd com proteções reforçadas, `deskway.service`.
Nessa pasta, preencha seu domínio e seu endereço IP e instale-o:

```sh
deskway_domain=desk.example.net
deskway_public_ip=203.0.113.10

sed -e "s/@DOMAIN@/$deskway_domain/g" -e "s/@IP@/$deskway_public_ip/g" deskway.service \
  | sudo tee /etc/systemd/system/deskway.service >/dev/null
sudo systemctl daemon-reload
sudo systemctl enable --now deskway
```

A unidade executa o servidor como o usuário `deskway` na porta 443. `-domain` obtém automaticamente um
certificado Let's Encrypt e o armazena em cache em `/var/lib/deskway/certs`, e `-public-ip` ativa o
relay TURN integrado.
Com os dois ativos, a porta TCP 443 também transporta TURN sobre TLS para redes que bloqueiam a porta
TURN habitual. Mantenha as mesmas portas liberadas no firewall.

`sudo systemctl status deskway` deve mostrar `active (running)`, e
`sudo journalctl -u deskway -n 20 --no-pager` deve incluir `TURN relay on port 3478` e
`listening on :443`. `https://desk.example.net` já deve exibir a página de login. O primeiro carregamento
pode levar alguns segundos enquanto o certificado é emitido.

<a name="7-first-sign-in-and-adding-people"></a>

## 7. Primeiro login e inclusão de pessoas

Abra o link de uso único gerado pelo instalador. Se você instalou manualmente ou precisa de um novo link,
execute este comando como o usuário do serviço, com o Deyrion em execução. Assim, o serviço tem acesso
aos arquivos de link e de bloqueio que o comando cria.

```sh
sudo -u deskway /usr/local/bin/deskway-server admin-link -data /var/lib/deskway/state.json -url https://desk.example.net
```

Passe em `-url` a origem HTTPS pública, incluindo a porta, se não for a padrão. Use o mesmo caminho
`-data` do serviço. O link funciona uma única vez e expira após uma hora. Quando ainda não há
administrador, a página pede que você escolha o nome de login do administrador (por exemplo, `me`) e a
senha. Quando já existe um administrador, ela redefine a senha dessa conta. Em ambos os casos, o
navegador faz o login.

Para dar uma conta a alguém, abra o menu sob o seu nome, escolha **Membros** e depois **Criar
usuário**. Copie a mensagem com o link de convite e o nome da conta e envie-a de forma privada. O
membro tem sete dias para escolher uma senha e entrar pelo link. Use a senha da conta para
entrar em um navegador novo. Consulte [Contas](accounts.md).

<a name="8-add-your-first-computer"></a>

## 8. Adicionar o primeiro computador

Instale o Deyrion Host no computador que você quer controlar e conecte-o a
`https://desk.example.net` com a conta a que ele pertence:

- Windows: [Instalar o Deyrion Host no Windows](install-host-windows.md)
- macOS: [Instalar o Deyrion Host no macOS](install-host-macos.md)
- Linux: [Instalar o Deyrion Host no Linux](install-host-linux.md)

Uma conta pode ter no máximo 10 computadores.

<a name="9-verify-from-another-network"></a>

## 9. Verificar a partir de outra rede

No celular, desative o Wi-Fi e abra `https://desk.example.net` pelos dados móveis. Entre com a senha da sua conta. Abra o computador e teste a área de trabalho, o terminal ou os arquivos. A barra de ferramentas da sessão mostra **Direta** ou **Relay**. Uma sessão funcionando marcada como **Relay** confirma que ela usa TURN. Para testar separadamente se o relay está acessível, abra **Relays** como administrador e escolha **Verificar**.

<a name="relay-nodes"></a>

## Nós de relay

Execute nós de relay em regiões próximas dos seus computadores para encurtar o caminho quando as sessões
precisarem de TURN. Contas, sinalização e site continuam no servidor principal. Um nó de relay encaminha
o tráfego criptografado das sessões e precisa de um endereço IPv4 público acessível. Só o servidor
principal precisa de domínio e certificado HTTPS. O fallback pela porta TCP 443 continua no servidor principal.

Libere as portas de entrada abaixo em cada nó e permita HTTPS de saída para o servidor principal.

| Portas | Uso |
|---|---|
| TCP e UDP 3478 | STUN e TURN |
| UDP 49160–49359 | Tráfego do relay TURN |

Coloque o mesmo binário `deskway-server` no nó. Entre como administrador por HTTPS, abra
**Relays** no menu da sua conta e escolha **Adicionar um relay**. Execute o comando gerado no
nó em até 10 minutos. Cada token funciona uma única vez.

```sh
deskway-server relay -join https://desk.example.net -token TOKEN
```

O servidor principal consegue deduzir o endereço do relay quando vê um endereço IPv4 público na
solicitação de entrada. Se o servidor principal estiver atrás de um proxy reverso ou se o relay usar
outro endereço para o tráfego de entrada, passe `-public-ip` com o endereço IPv4 público do relay. Use
`-turn-port`, `-turn-min-port` e `-turn-max-port` para alterar as portas e libere as portas
correspondentes no nó.

O nó guarda sua identidade, seu segredo e o limite por conta recebido no registro em um arquivo
privado `relay.json` em `-data` (padrão `deskway-relay`). Reinicie-o com o mesmo diretório e as mesmas
configurações de porta. Depois da primeira execução, você pode omitir `-token`. Para alterar o endereço
anunciado ou a porta TURN, registre o nó de novo com um novo token e um novo diretório de dados e remova
a entrada antiga.

Para usar o systemd, use no nó o modelo de unidade principal. Registre o nó uma vez como usuário
`deskway` com `-data /var/lib/deskway`, encerre o processo em primeiro plano e substitua a linha
`ExecStart` da unidade.

```ini
ExecStart=/usr/local/bin/deskway-server relay -join https://desk.example.net -data /var/lib/deskway
```

Mantenha na unidade as opções personalizadas de porta e faixa TURN. Em **Relays**, use **Atualizar** para
ver o status online mais recente ou quando o nó foi visto pela última vez. Cada conexão recebe o relay
principal, quando há um configurado, e o nó online com o menor tempo de ida e volta até o computador; o
navegador ou a CLI e o computador recebem os mesmos dois e coletam candidatos de ambos. A conexão
decide se usa um relay e dá preferência a um caminho direto; uma reconexão obtém os relays
novamente. Remover um nó faz o servidor principal deixar de oferecê-lo e de renovar as credenciais dele.
Encerre o processo no nó para interromper qualquer tráfego restante.

<a name="running-in-docker"></a>

## Executar no Docker

O servidor também é publicado como imagem de contêiner, `ghcr.io/aerialspire/deskway-server`, para
`linux/amd64` e `linux/arm64`. Ela contém apenas o binário do servidor, roda como usuário sem privilégios
(uid 65532) e guarda os dados em `/data`. Use-a no lugar dos passos 2 a 6; o firewall (passo 1)
e tudo a partir do passo 7 continuam iguais.

Use a rede do host. O relay TURN precisa da porta UDP 3478 e de toda a faixa 49160–49359, e
precisa enxergar o endereço público real do servidor; mapear duzentas portas pelo proxy do Docker é
lento e frágil.

```sh
tag=0.3.0   # a versão publicada, sem o "v" inicial
image=ghcr.io/aerialspire/deskway-server:$tag

sudo install -d -m 700 -o 65532 -g 65532 /var/lib/deskway
sudo docker run -d --name deskway --restart unless-stopped --network host \
  -v /var/lib/deskway:/data "$image" \
  -data /data/state.json -listen :443 -domain desk.example.net -public-ip 203.0.113.10
```

O contêiner consegue usar a porta 443 mesmo como usuário sem privilégios. `sudo docker logs deskway`
mostra o log do servidor. Execute o comando do link dentro do contêiner em execução e abra o link como
no passo 7.

```sh
sudo docker exec deskway /usr/local/bin/deskway-server admin-link -data /data/state.json -url https://desk.example.net
```

A imagem contém os clientes de IA publicados. Para substituir um arquivo incluído, coloque-o em
`/var/lib/deskway/clients` no host, para que fique disponível como `/data/clients` no contêiner.
Os arquivos precisam ser legíveis pelo uid 65532.

Para atualizar, baixe a nova versão, pare o contêiner e faça backup dos dados:

```sh
sudo docker stop deskway && sudo docker rm deskway
sudo cp -a /var/lib/deskway /var/lib/deskway.bak-$(date +%F)
```

Para voltar a usar a versão incluída de um programa, retire o arquivo substituto da pasta `clients` do
host. Inicie o novo contêiner com o mesmo comando `docker run` e a nova tag.

<a name="server-options"></a>

## Opções do servidor

Defina estas opções na linha `ExecStart` da unidade.

| Opção | Padrão | Significado |
|---|---|---|
| `-listen` | `127.0.0.1:8080` | Endereço de escuta. Use `:443` com `-domain` ou `-tls-cert` |
| `-data` | `deskway-data/state.json` | Arquivo de estado. As pastas `certs`, `local-ca` e `clients` ficam ao lado dele, quando usadas |
| `-local` | desativado | Executa o [modo local](#local-mode) com uma CA local e descoberta por mDNS |
| `-guide-listen` | | Endereço HTTP simples do guia de certificado no modo local |
| `-local-name` | nome de host | Nome anunciado no modo local, com até 40 caracteres UTF-8 |
| `-domain` | | Obtém automaticamente um certificado Let's Encrypt para este domínio pela porta 443 (a porta 80 pode ficar fechada) |
| `-tls-cert`, `-tls-key` | | Usa seus próprios arquivos de certificado e chave em vez de `-domain` |
| `-public-host` | | Nome de host público para TURN sobre TLS com seu próprio certificado, quando ele não tem um único nome DNS concreto |
| `-public-ip` | | O endereço IPv4 público do servidor principal. Ativa o relay TURN integrado |
| `-turn-port` | `3478` | Porta TURN, UDP e TCP |
| `-turn-min-port`, `-turn-max-port` | `49160`, `49359` | Faixa de portas do relay. Libere a mesma faixa no firewall |
| `-relay-account-mbps` | `30` | Parcela de largura de banda de cada conta por relay, somando os dois sentidos. Novos nós recebem esse valor ao entrar |
| `-stun` | | URLs STUN separadas por vírgula, distribuídas quando o TURN está desativado |
| `-clients` | `clients` ao lado do arquivo de estado | Pasta dos programas de cliente de IA |
| `-remote-mcp` | desativado | Permite que aplicativos remotos aprovados se conectem por HTTPS em `/mcp` |
| `-mcp-public-url` | deduzido da configuração HTTPS quando possível | Origem HTTPS pública do MCP remoto, por exemplo `https://desk.example.net` |

<a name="remote-mcp"></a>

### MCP remoto

O MCP remoto vem desativado por padrão. Ele exige um servidor Linux x64 ou ARM64 e um endereço HTTPS
público. O contêiner publicado do servidor não consegue executar o programa de cliente de IA necessário,
porque não tem as bibliotecas compartilhadas desse programa. Use uma instalação nativa no Linux.

Quando ele está desativado, **Meus dispositivos → Adicionar um cliente de IA** ainda mostra **Conexão remota**.
Administradores veem a opção de inicialização `-remote-mcp`, e membros veem um aviso para pedir ao
administrador do servidor. No modo de rede local, todos veem que o MCP remoto precisa de um servidor
HTTPS público e não está disponível nesse modo.

O MCP remoto usa o cliente de IA incluído no pacote. O programa precisa da glibc 2.35 ou posterior, do
OpenSSL 3 (`libssl3` no Debian 12 e no Ubuntu 22.04) e dos certificados de CA do sistema. Um arquivo
correspondente colocado no diretório de clientes substitui o incluído no pacote. Cabe ao operador manter
esse arquivo atualizado.

- **Com o instalador**, execute o [comando de instalação rápida](#quick-install) com `--remote-mcp`.
  Use a mesma opção e o mesmo domínio para ativá-lo em um servidor já gerenciado pelo instalador, ou
  use `--no-remote-mcp` para desativá-lo. Executar de novo sem nenhuma das duas opções, assim como
  executar `deskway-server upgrade`, mantém a configuração. O instalador só consegue alternar o comando
  `ExecStart` original, com o espaçamento original e a opção `-remote-mcp` opcional.
  Para um comando personalizado ou um drop-in de `ExecStart`, use os passos manuais abaixo.
  O novo executável do servidor verifica o programa de cliente de IA antes que o instalador ative o MCP.
  Se o serviço não iniciar depois de uma alternância, o instalador mostra o journal recente,
  restaura a unidade de serviço anterior e a reinicia.
- **Manualmente**, adicione `-remote-mcp` à linha `ExecStart` da unidade e execute
  `sudo systemctl daemon-reload` e `sudo systemctl restart deskway`. Para desativá-lo, remova a opção e
  repita esses dois comandos. Para verificar o programa de cliente de IA antes, execute
  `deskway-server remote-mcp-check -data /var/lib/deskway/state.json` como o usuário do serviço.
  Passe o diretório `-clients` do serviço, se ele definir um. A verificação usa os programas que já estão
  no disco e pode ser feita com o serviço ativo.

Se um proxy reverso terminar o HTTPS, ou se o servidor não conseguir deduzir sua origem pública a partir
do domínio ou do certificado, defina `-mcp-public-url https://desk.example.net` no comando do servidor.
Encaminhe ao Deyrion `/mcp`, `/.well-known/oauth-*`, `/oauth/` e as rotas habituais do cliente web,
incluindo `/api/mcp/approval` e `/api/ai/remote`. Preserve os cabeçalhos `Authorization` e do MCP
e defina `X-Forwarded-Proto: https`. O cliente de IA do servidor precisa conseguir acessar e verificar
essa origem HTTPS pública para o login e a sinalização.

O servidor (na pasta `mcp/` ao lado do arquivo de estado) e os backups dele guardam as chaves de
dispositivo de IA dos aplicativos remotos aprovados; portanto, quem controla o servidor pode usar essas
chaves nos computadores com o controle por IA ativado ([Segurança](security.md#limits)).
Desativar o MCP remoto tira as rotas do ar e mantém os registros e perfis dos aplicativos aprovados.
Em **Meus dispositivos**, escolha **Remover** no menu da entrada **App remoto · HTTPS** para encerrar
todos os logins dela.

No cliente web, abra **Adicionar um cliente de IA → Conexão remota** e clique em **Copiar endereço MCP**.
A partir de uma cópia local do repositório Deyrion, execute isto na mesma máquina do navegador, com
Node.js 20 ou posterior, substituindo pelo endereço copiado.

```sh
node scripts/check-mcp.mjs https://desk.example.net/mcp
```

Abra a URL de autorização exibida em um navegador conectado à conta e aprove **Deyrion MCP check**.
A verificação informa a descoberta, a autorização, a inicialização, as ferramentas e os computadores
visíveis para o aplicativo. Adicione `--refresh` para verificar a rotação e a recusa do refresh token
antigo. Reutilizar o token antigo invalida esse login. Ao terminar, remova **Deyrion MCP check**
em **Meus dispositivos**. Informe o mesmo endereço HTTPS ao seu aplicativo, como descrito em
[Clientes de IA](ai-clients.md#connect-a-remote-application).

O servidor permite 16 autorizações pendentes por endereço e 256 no total, 32 registros de cliente não
usados por endereço e 1.024 registros no total, além de 32 concessões por conta.
Um registro sem concessão ativa expira após 24 horas sem uso. O endpoint MCP permite
240 requisições por minuto por concessão autenticada e, para chamadas não autenticadas, por endereço.

<a name="your-own-certificate"></a>

### Usar seu próprio certificado

Na unidade, substitua `-domain @DOMAIN@` por `-tls-cert /etc/deskway/fullchain.pem -tls-key
/etc/deskway/privkey.pem`. Os dois arquivos precisam ser legíveis pelo usuário `deskway` (por exemplo,
proprietário `root`, grupo `deskway`, modo `640`). `ProtectSystem=strict` mantém `/etc` legível. Quando
`-public-ip` ativa o relay, o Deyrion deduz o nome de host do TURN se o certificado listar um único nome
DNS sem curinga. Para um certificado com vários nomes DNS ou com curinga, defina `-public-host` com um
nome de host público concreto coberto pelo certificado, como `desk.example.net` para `*.example.net`. O
servidor lê o certificado na inicialização, então execute `sudo systemctl restart deskway` depois de
renová-lo.

<a name="behind-a-reverse-proxy"></a>

### Atrás de um proxy reverso

O recomendado é executar o Deyrion diretamente na porta 443. Se outro servidor web já usa a porta 443,
o Deyrion pode ficar atrás dele, com as seguintes limitações:

- O proxy precisa repassar os upgrades de WebSocket e definir `X-Forwarded-Proto: https`.
- Mantenha os cabeçalhos `Cache-Control`, `ETag` e `Vary: Accept-Encoding` da origem nos recursos web.
  Os arquivos em `/v/<version>/` são imutáveis. A página de entrada, o manifesto, o service worker e
  `/client-build.json` podem mudar a cada implantação e precisam ser revalidados.
- O Deyrion vê todas as requisições como vindas do proxy. Os pedidos de aprovação de clientes de IA mostram
  o endereço do proxy em vez do endereço do dispositivo, e o limite de tentativas de senha com falha vale
  para todos em conjunto; assim, senhas erradas repetidas de uma pessoa podem bloquear as demais por algum tempo.
- Os limites do MCP baseados no endereço de quem chama usam o endereço de socket do proxy, porque o
  Deyrion não usa cabeçalhos de endereço de cliente encaminhados.
- Com o listener HTTP simples atrás do proxy, o relay continua usando diretamente as portas 3478 e
  49160–49359. O TURN sobre TLS na porta HTTPS exige que o próprio Deyrion termine o TLS.

O Caddy atende aos dois requisitos de proxy por padrão. Um Caddyfile mínimo fica assim:

```
desk.example.net {
    reverse_proxy 127.0.0.1:8080
}
```

Na unidade do Deyrion, substitua `-listen :443 -domain @DOMAIN@` por `-listen 127.0.0.1:8080` e
remova as linhas `AmbientCapabilities=` e `CapabilityBoundingSet=`. Elas existem apenas para permitir
que o servidor use a porta 443.

<a name="upgrading"></a>

## Atualização

<a name="fresh-state-cutover"></a>

### Migração para um estado novo

Se o novo binário rejeitar o formato do estado existente, pare o servidor, guarde um backup e inicie com um diretório de estado novo. Emita novos links de conta, atualize cada Host e entre localmente em cada computador. Limpe os dados antigos do site, incluindo o service worker e o cache, e então abra a nova versão online antes de digitar a nova senha.

Leia antes as notas da versão e [faça backup dos dados do servidor](#backup-and-restore). Se o binário
instalado no momento tiver `upgrade-check`, execute-o para verificar se o protocolo está pronto. Ele lê
o último estado salvo enquanto o serviço está em execução.

```sh
sudo -u deskway /usr/local/bin/deskway-server upgrade-check -data /var/lib/deskway/state.json
```

O código de saída 0 significa que todos os computadores registrados informam a versão de protocolo deste
binário. O código 1 significa que pelo menos um computador está marcado como `older`, `newer` ou `unknown`.
O código 2 significa que a verificação falhou. Deixe online os computadores com versão desconhecida para
que informem a versão. O Host e os clientes de IA precisam corresponder à versão de protocolo do servidor
instalado.

<a name="automated-upgrade"></a>

### Atualização automática

Execute o instalador de novo em uma instalação com systemd. Ele verifica o download e executa o novo
binário com o arquivo de estado configurado antes de substituir o binário instalado e reiniciar.
Se a verificação indicar um estado incompatível, siga a [migração para um estado novo](#fresh-state-cutover).
Para unidades cujo caminho de estado o instalador não consegue identificar, [atualize manualmente](#upgrade-by-hand).
Substitua `"$tag"` após `--version` pela tag da versão desejada.

```sh
releases=https://github.com/aerialSpire/deyrion/releases &&
  page=$(curl -q -fsSL --proto '=https' -o /dev/null -w '%{url_effective}' "$releases/latest") &&
  tag=${page##*/} &&
  installer=$(curl -q -fsSL --proto '=https' "$releases/download/$tag/install-server.sh") &&
  printf '%s\n' "$installer" | sudo sh -s -- --domain desk.example.net --version "$tag"
```

<a name="upgrade-by-hand"></a>

### Atualização manual

Use o passo 2 para obter a nova versão ou o passo 3 para continuar compilando a partir do código-fonte.
Pare o serviço e execute `upgrade-check -state-only -data FILE` do binário candidato com o caminho de
estado configurado. Se a verificação passar, instale o binário como no passo 4 e inicie o serviço.
Em caso de estado incompatível, siga a [migração para um estado novo](#fresh-state-cutover).

<a name="after-upgrading"></a>

### Depois de atualizar

Atualize o Deyrion Host em cada computador. No Windows, execute o novo
`DeskwayHost-Setup-windows-x64.exe` e escolha **Atualizar**. No macOS, encerre o Deyrion Host e
substitua `Deskway.app` em Aplicativos. No Linux, siga [Atualização](install-host-linux.md#updating).
Consulte [Versões do protocolo](../protocol.md#versions-and-capabilities).

Ao atualizar manualmente, substitua a pasta `clients/` incluída pela do novo pacote verificado. O
instalador e o `deskway-server upgrade` fazem isso por você. Os arquivos colocados diretamente no
[diretório de clientes](#5-ai-client-programs) continuam tendo prioridade; por isso, substitua os
arquivos personalizados que você quer continuar servindo.

Reinstale os clientes de IA locais somente quando a versão do protocolo mudar. Em um navegador conectado à
conta, abra **Meus dispositivos → Adicionar um cliente de IA** e entregue de novo o prompt de instalação à
IA. O login local e a aprovação são mantidos. Os navegadores carregam o novo cliente web e mostram
“Uma nova versão está pronta”.

<a name="backup-and-restore"></a>

## Backup e restauração

A restauração devolve todos os dados do servidor ao momento do backup. Computadores que usaram uma alteração de senha posterior precisam de login local.

Tudo o que o serviço guarda fica em `/var/lib/deskway`: `state.json` (contas, logins de navegador, computadores e aprovações de clientes de IA),
`state.json.links` (links de conta), `certs/`, `clients/` e, com o MCP remoto, `mcp/`
(perfis de IA e chaves de dispositivo dos aplicativos aprovados). Para obter uma cópia consistente, pare o serviço e só emita links depois que ele estiver em execução de novo.

```sh
sudo systemctl stop deskway
sudo tar -C /var/lib -czf deskway-backup.tar.gz deskway
sudo systemctl start deskway
```

Para restaurar, pare o serviço, coloque a pasta de volta com proprietário `deskway` e modo `700` e
inicie o serviço novamente.

<a name="troubleshooting"></a>

## Solução de problemas

Se o arquivo de links de conta estiver ilegível, pare o servidor, mova `state.json.links` para outro lugar e reinicie. Emita novos links. Para se recuperar de uma redefinição não autorizada, retome o controle do servidor, use um novo link de redefinição e entre em cada computador com a nova senha.

Leia o log com `sudo journalctl -u deskway -n 100 --no-pager`.

| Sintoma | O que verificar |
|---|---|
| A página HTTPS não carrega | O registro DNS aponta para este servidor; a porta TCP 443 está liberada nos dois firewalls; nada mais escuta na porta 443 (`sudo ss -ltnp 'sport = :443'`); o log não mostra erros de certificado |
| Erros de certificado no log | A porta 443 precisa chegar diretamente a este servidor. O Let's Encrypt limita a taxa de falhas repetidas; corrija a causa e aguarde antes de tentar de novo |
| O link de administrador expirou ou já foi usado | Emita um novo link como descrito no passo 7 |
| As sessões funcionam na mesma rede, mas não pelos dados móveis | `-public-ip` é o endereço público do servidor; TCP/UDP 3478 e UDP 49160–49359 estão liberadas nos dois firewalls |
| Consegue entrar, mas não conectar em uma rede que só permite TCP 443 | Ative `-public-ip` e faça o Deyrion terminar o TLS na porta 443. Verifique se o log mostra `TURN over TLS at` com o nome de host público e se o navegador e o host confiam no certificado |
| O computador mostra “Entre novamente neste computador” | Digite a senha da conta no painel do Host ou registre o computador de novo pelo terminal da máquina sem interface gráfica |
| **Adicionar um cliente de IA → Instalação local** informa que o servidor não tem programas | Verifique o motivo na página e no log do servidor. Para programas fornecidos manualmente, confira os nomes exatos no passo 5 |
| O navegador mostra “Este computador precisa de uma atualização” | Atualize o Deyrion Host nesse computador para a versão do servidor |
