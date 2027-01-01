# Dispositivos

[English](../devices.md) · [简体中文](../zh-Hans/devices.md) · [繁體中文](../zh-Hant/devices.md) · [日本語](../ja/devices.md) · [Deutsch](../de/devices.md) · [Español](../es/devices.md) · Português (Brasil)

Os dispositivos de uma conta são os computadores com o Deyrion Host e os celulares, tablets, emuladores e simuladores conectados a eles. Pessoas e clientes de IA veem a mesma lista e usam cada dispositivo de acordo com as permissões dele.

| Tipo | Como entra na conta | Host |
|---|---|---|
| Computador (Windows, macOS, Linux) | o Deyrion Host entra na conta | ele mesmo |
| Celular, tablet ou emulador Android | um computador se conecta a ele por ADB | esse computador |
| iPhone, iPad, simulador iOS | um computador se conecta a ele pelo WebDriverAgent | esse computador |
| Celular ou tablet Android com o app Deyrion | o app entra na conta | ele mesmo |

Cada dispositivo tem um ID que não revela a origem. Os computadores mantêm o ID que já tinham. O ID de um dispositivo conectado é criado pelo computador, que não mostra o número de série, o UDID nem o endereço. O mesmo celular conectado a outro computador é outra entrada.

<a name="turn-a-device-on"></a>

## Ativar um dispositivo

Um computador informa até 64 celulares, tablets, emuladores e simuladores que consegue acessar. Eles aparecem em **Meus dispositivos**, em **Celulares e tablets**. Ninguém pode abri-los até você escolher **Ativar**. Ativar não dá acesso por si só: configure o acesso em seguida.

Um computador também pode ativar sozinho os dispositivos que encontrar. Abra a página de detalhes dele e escolha os tipos em **Ativar novos dispositivos**: celulares, tablets, emuladores Android e simuladores iOS. A opção vale só para esse computador e inclui os dispositivos que ele já encontrou. Os que você desativou continuam desativados, e o acesso é concedido à parte. A opção aparece depois que o computador encontra algum dispositivo.

**Desativar**, no menu de um dispositivo, tira o dispositivo do espaço de trabalho. O acesso, o vínculo e o registro de IA dele nas páginas do Deyrion são apagados. Você pode ativá-lo de novo enquanto o computador o encontrar.

Por padrão, o servidor permite 10 computadores por conta e 32 dispositivos ativados por computador (`deskway-server -max-hosts`, `-max-proxied`). Diminuir um limite não remove nada que já existe, só impede novas entradas.

<a name="access"></a>

## Acesso

Cada dispositivo tem as próprias permissões. Um navegador da conta as assina, e o computador que oferece o dispositivo as confere. As duas ficam na página de detalhes do dispositivo; o controle por IA também fica ao lado do nome em **Meus dispositivos**. Dar mais permissões à IA pede confirmação:

| Opção | O que permite |
|---|---|
| **Permitir acesso pelo navegador** | os navegadores da conta abrem a tela do dispositivo e, se o próprio dispositivo executa o Deyrion, também o terminal e os arquivos |
| **Permitir controle por IA**: **Ver** | capturas de tela, esperar mudanças na tela, ler os elementos e as listas de janelas e apps |
| **Básico** | tudo de **Ver**, e também tocar, clicar, gestos, teclas, digitar, abrir e fechar apps |
| **Completo** | tudo de **Básico**, e também comandos, arquivos, área de transferência, instalar e remover apps, log, notificações e ferramentas de desenvolvedor; em computadores Windows e Macs, também comandos como administrador |

Um computador e um celular com o app Deyrion já começam aceitando os navegadores da conta. Você pode desativar isso. Um dispositivo conectado a um computador não aceita ninguém até você permitir.

O acesso pelo navegador é desativado e reativado na página do dispositivo e não afeta o controle por IA. O acesso remoto é outro controle, no próprio computador ou celular: ele fecha o dispositivo para navegadores e IA e só pode ser reativado ali. Enquanto um dos dois estiver desativado, os navegadores não recebem do dispositivo imagem, carga, lista de terminais nem notificações, e a página dele informa qual é.

Quando você desativa uma permissão ou reduz o nível, a mudança vale também para as sessões abertas, a partir da próxima chamada. As permissões do próprio sistema continuam necessárias, como os avisos do Android e do iOS e os ajustes de privacidade do macOS. Em um computador, as ferramentas de IA agem com as permissões do usuário que executa o Deyrion Host. Por isso, **Completo** alcança tudo o que esse usuário pode acessar. **Básico** pode usar qualquer coisa que esteja na tela, inclusive uma janela de terminal.

Permissões definidas antes de existirem os dispositivos mantêm o alcance que tinham: o controle por IA que estava ativado agora é **Completo**.

<a name="two-entries-of-one-phone"></a>

## Duas entradas do mesmo celular

Um celular com o app Deyrion que também está conectado a um computador tem duas entradas. O mesmo vale para um celular conectado a dois computadores. Para vinculá-las, abra a página de detalhes de uma e escolha a outra em **Mesmo dispositivo que**. O menu passa a ter mais duas opções:

- **Usar esta entrada primeiro** torna essa entrada a preferida.
- **Alternar quando uma ficar offline** faz a outra assumir enquanto a preferida estiver offline. Sem essa opção, a página da entrada offline oferece a outra e você decide.

Cada entrada mantém o próprio ID, as próprias permissões e a própria atividade de IA. Só uma pessoa por vez usa a tela do celular, seja qual for a entrada. Enquanto alguém usa o celular por uma, o que a IA enviar pela outra é recusado com `in_use`.

Com **Alternar quando uma ficar offline** ativado, qualquer um dos dois nomes leva o cliente de IA à entrada preferida, ou à outra quando a preferida está offline. Um ID sempre se refere à própria entrada. Uma chamada já enviada nunca é repetida pela outra.

<a name="what-the-browser-offers"></a>

## O que o navegador oferece

| Dispositivo | Tela e entrada | Vários dedos | Área de transferência compartilhada | Enviar arquivos e imagens para a área de trabalho | Terminal e arquivos |
|---|---|---|---|---|---|
| Computador com tela | sim | não | sim | sim | sim |
| Android por ADB | sim | sim | só texto | não | não |
| iPhone, iPad, simulador iOS | sim | sim | não | não | não |
| App Deyrion para Android | sim | sim | não | não | sim, com **Arquivos** permitido no celular |

Os clientes de IA podem fazer mais. As ferramentas de cada dispositivo estão em [Clientes de IA](ai-clients.md#tools).

<a name="look-into-a-device"></a>

## Ver o que há em um dispositivo

Estas visualizações mostram o que há no dispositivo, além da tela. Elas só aparecem quando o dispositivo as oferece.

| Visualização | O que mostra | O que você pode fazer | Dispositivos |
|---|---|---|---|
| **Apps** | os apps instalados e, em um computador, os programas em execução | abrir, encerrar e, em celulares, desinstalar | todos com tela |
| **Elementos** | os elementos de uma janela, com tipo, valor e posição. O escolhido ganha um contorno na imagem | pressionar, focar, definir um valor, alternar, selecionar, expandir e recolher | todos com tela |
| **Log** | as linhas mais recentes do log do sistema | filtrar, pausar | Android por ADB, simuladores |
| **Notificações** | o que o celular mostra agora | responder | app Deyrion para Android |

- **Celulares e simuladores:** clique em **Ferramentas do dispositivo** na barra da tela. O painel abre ao lado da imagem, ou abaixo dela em uma janela estreita. **Abrir em visualização própria**, no painel, dá a ela um espaço separado.
- **Qualquer dispositivo:** abra o menu do dispositivo no espaço de trabalho e escolha a visualização.

Em um computador, essas visualizações exigem o espaço de trabalho desbloqueado, como o terminal e os arquivos. Para agir sobre algo, mantenha a área de trabalho do dispositivo aberta na mesma página.

<a name="while-an-ai-client-works"></a>

## Enquanto um cliente de IA trabalha

- Marcas na tela mostram onde o cliente de IA clica e arrasta e qual elemento ele usa. Só o seu navegador as desenha. Elas não aparecem em capturas de tela nem em gravações.
- A barra da tela e o cartão de IA da página de detalhes mostram o nome do cliente. Clique no nome para escolher **Pausar**, **Retomar** ou **Encerrar sessão**. Um cliente pausado continua conectado, mas as chamadas dele ao computador e aos dispositivos conectados a ele são recusadas até você retomar. Depois de encerrar a sessão, o cliente pode se conectar de novo enquanto o controle por IA estiver ativado.

<a name="android-over-adb"></a>

## Android por ADB

Um computador se conecta a dispositivos Android por meio de um servidor ADB. Se já houver um em execução, o Deyrion o usa. Se não houver, obtenha o `adb` de uma destas formas:

- `deskway-host android setup --install-adb --accept-sdk-license` baixa o Platform-Tools do Google para a pasta do próprio Deyrion. Com essa opção, você aceita os [termos do Google](https://developer.android.com/studio/terms). A partir daí, o Deyrion inicia esse `adb` quando nenhum servidor estiver em execução. O Google não oferece uma versão para Linux ARM64: instale o pacote `adb` da sua distribuição.
- Um `adb` que você já tem: execute `adb start-server` sempre que ligar o computador. O Deyrion não inicia um `adb` que não tenha instalado.

Depois, conecte um dispositivo:

- **USB:** ative a depuração USB no celular, conecte-o e autorize o computador no celular.
- **Depuração por Wi-Fi:** pareie uma vez com `deskway-host android pair HOST:PORT CODE` e conecte com `deskway-host android connect HOST:PORT`. O celular mostra o código e os dois endereços na página "Depuração por Wi-Fi". `deskway-host android disconnect HOST:PORT` encerra a conexão.
- **Emuladores:** aparecem quando estão em execução.

Um celular conectado por USB e por Wi-Fi é um dispositivo só. `deskway-host android status` lista os que foram encontrados. Esses comandos são executados por uma pessoa no computador. Nenhuma ferramenta de IA pode fazer isso.

| Aparece como | Significado | O que fazer |
|---|---|---|
| Permissões necessárias | o celular ainda não autorizou este computador | desbloqueie o celular e permita a depuração USB |
| Offline | o ADB perdeu o celular | reconecte o cabo ou execute `adb reconnect` |
| Não foi possível conectar | o celular não respondeu ao computador | verifique no computador com `adb devices -l` |
| Não dá para diferenciar de outro dispositivo | o celular não informa um número de série ou informa o mesmo de outro conectado | conecte só um deles por vez |

Texto que não tem uma tecla própria, como letras acentuadas ou escrita chinesa, passa pela área de transferência do celular e fica nela.

<a name="ios-over-webdriveragent"></a>

## iOS pelo WebDriverAgent

O acesso a iPhones, iPads e simuladores iOS é feito pelo WebDriverAgent. Ele inicia quando alguém abre o dispositivo ou a IA o usa e termina cerca de um minuto depois do último uso.

- **Simuladores** precisam de um Mac com Xcode. Os que estão em execução aparecem sozinhos. O primeiro uso compila o WebDriverAgent, o que leva alguns minutos.
- **Dispositivos reais em um Mac** também precisam da sua equipe de desenvolvimento da Apple. Conecte o dispositivo por USB, toque em "Confiar", ative o "Modo de Desenvolvedor" e execute uma vez:

  ```sh
  deskway-host ios setup --team TEAM_ID --bundle-prefix com.example.deskway
  ```

  O comando compila e assina o WebDriverAgent com a sua equipe e o inicia uma vez em cada dispositivo conectado. Com uma conta Apple gratuita, a assinatura expira em 7 dias. Abrir o dispositivo de novo a renova.
- **Dispositivos reais no Windows ou no Linux** precisam de um WebDriverAgent assinado e instalado a partir de um Mac, e do go-ios neste computador. Informe o prefixo de bundle usado na assinatura:

  ```sh
  deskway-host ios setup --go-ios --bundle-prefix com.example.deskway
  ```

  O Windows também precisa do app "Dispositivos Apple" ou do iTunes, e o Linux, do pacote `usbmuxd`.

`deskway-host ios status` lista os dispositivos encontrados, e `deskway-host ios diagnose` diz o que corrigir. Os dois iniciam o WebDriverAgent uma vez em cada dispositivo real conectado que ainda não o tenha executado. Um dispositivo real só pode ser aberto depois disso.

| Aparece como | Significado | O que fazer |
|---|---|---|
| Permissões necessárias | o dispositivo ainda não confia neste computador | desbloqueie-o, conecte por USB e toque em "Confiar" |
| Requer configuração | falta a assinatura, o modo de desenvolvedor ou a primeira verificação | execute `deskway-host ios diagnose` |
| Offline | o dispositivo não está conectado | reconecte o cabo |
| Não foi possível conectar | um simulador está sem tela | verifique no app Simulator |

Diferenças em relação a um computador ou a um celular Android:

- Um toque só é executado no dispositivo quando o dedo se levanta, então o resultado de um arraste aparece no fim.
- As ferramentas de IA para arquivos, log e área de transferência funcionam só em simuladores. Os caminhos de arquivo começam pelo app: `/<bundle id>/…` é a pasta de dados desse app, por exemplo `/com.example.app/Documents`.
- Em um Mac, a imagem de um dispositivo real chega por USB quando o macOS permite que o Deyrion Host use a câmera, porque o macOS a trata como uma câmera. Sem essa permissão, o WebDriverAgent a envia com menos quadros por segundo.
- O WebDriverAgent não tem login. Ele só escuta no loopback do computador, então a rede não o alcança. Mas, enquanto está em execução, qualquer programa nesse computador pode controlar o dispositivo.

<a name="the-deskway-app-for-android"></a>

## O app Deyrion para Android

Com o app, um celular com Android 11 ou posterior é um host por si só, sem root, sem ADB e sem computador.

1. Baixe `Deskway-android-unsigned.apk` em [Releases](https://github.com/aerialSpire/deyrion/releases) e assine-o com a sua própria chave ([instruções](../../android/README.md#sign-a-release)). O Android só instala apps assinados. Guarde a chave: as atualizações precisam da mesma.
2. Instale o APK assinado no celular e abra o app.
3. Entre no seu servidor Deyrion com o nome e a senha da conta.
4. Confira a conta e o servidor. Escolha **Permitir acesso remoto** ou **Agora não** para manter a sessão sem permitir conexões. Você pode mudar isso em **Acesso remoto**. Se o aplicativo não puder confirmar a configuração, o host continuará parado. Tente novamente ou escolha **Agora não** sem precisar entrar de novo. Depois, permita os recursos necessários:

| No app | Permissão do Android | Para que serve |
|---|---|---|
| **Controle** | Serviço de acessibilidade do Deyrion | entrada de navegadores e clientes de IA, capturas de tela, ler os elementos, abrir apps |
| **Imagem ao vivo** | Gravação de tela. O Android pergunta a cada início | a imagem ao vivo no navegador |
| **Notificações** | Acesso às notificações | listar as notificações, respondê-las e limpá-las |
| **Arquivos** | Acesso a todos os arquivos | as fotos, downloads, documentos e outros arquivos do celular, em Arquivos e no terminal do navegador e para os clientes de IA |

Um navegador mostra a tela enquanto **Imagem ao vivo** está permitido e aceita entrada enquanto **Controle** está ativado.

Se o app estava em execução com o acesso remoto ativado, ele volta a ficar online sozinho depois de uma atualização e também depois que o celular é reiniciado e desbloqueado uma vez. Só é preciso permitir **Imagem ao vivo** de novo.

Ao abrir a tela do celular a distância, ela acende e continua acesa enquanto estiver aberta. Quando uma ferramenta de IA vê a tela ou age nela, a tela também acende por um minuto. Arquivos e terminal não precisam da tela.

Nenhum app passa por um PIN, padrão ou senha: se o celular for bloqueado, alguém precisa desbloqueá-lo manualmente. Nas versões recentes do Android (a partir de uma atualização do Android 15), o bloqueio também encerra a **Imagem ao vivo**. Se o celular fica sempre no mesmo lugar e precisa funcionar sem ninguém por perto, desative o bloqueio de tela. Qualquer pessoa que o pegar poderá usá-lo. **Sem bloqueio de tela**, no app, mostra a configuração atual e abre a página correspondente.

Celulares Xiaomi, Redmi e POCO também impedem, sem avisar, que um app abra outro. Para o `app_open` funcionar, permita que o Deyrion abra novas janelas enquanto é executado em segundo plano, nas permissões do app nas configurações do celular.

O Android não permite que um app faça o seguinte, então o app Deyrion também não pode:

- Ler a área de transferência, encerrar outros apps, instalar ou remover apps e ler o log do sistema. Para isso, conecte o celular a um computador por ADB.
- Mostrar a tela de bloqueio e as telas que um app protege. Elas ficam pretas no navegador, e a captura de tela da IA é recusada.
- Pressionar qualquer tecla em outro app. Texto, teclas de edição e as teclas do próprio celular funcionam. Para as demais, a ferramenta de IA retorna um erro. O Android 13 e posteriores aceitam mais teclas.

Com **Arquivos** permitido, a ferramenta de arquivos abre o armazenamento compartilhado do celular (`/storage/emulated/0`, também `/sdcard`), e `device_info` informa essa pasta aos clientes de IA. O terminal e os comandos são executados com as permissões do app e também chegam a ela. Sem essa permissão, só as pastas do app ficam acessíveis. O Android nunca abre os dados privados de outros apps, como o histórico de conversas, nem `Android/data` e `Android/obb`.

<a name="a-linux-computers-virtual-desktop"></a>

## A área de trabalho virtual de um computador Linux

Um computador Linux oferece terminal e arquivos. Com a [área de trabalho virtual opcional](install-host-linux.md#virtual-desktop-optional), instalada pelo `install-linux-desktop.sh`, ele também tem uma tela, usada como a de qualquer outro computador e com as mesmas permissões.

- **Quando inicia:** quando alguém abre a tela ou um cliente de IA abre um app ou envia entrada. A prévia em **Meus dispositivos**, uma captura de tela e as outras ferramentas de IA só de leitura não iniciam uma área de trabalho parada. Ela e os apps continuam em execução quando ninguém está conectado.
- **O que há nela:** um Dock com terminal, gerenciador de arquivos, Firefox e editor de texto, uma busca de apps e janelas (**Super+Espaço**) e entrada Pinyin (**Ctrl+Espaço**).
- **Onde aparece:** só no Deyrion. Os programas dela nunca aparecem em uma área de trabalho que o próprio computador mostra.
- **Ferramentas de IA:** as de tela, a área de transferência, `windows`, `window_act`, `app_list`, `app_open`, `app_quit`, `ui_tree` e `ui_act`. Os programas descrevem os próprios controles por AT-SPI. GTK, Qt e Firefox fazem isso. Quando um programa não faz, `ui_tree` avisa e o cliente de IA trabalha a partir de capturas de tela.
- **Várias pessoas assistindo:** com `desktop adaptive on`, o tamanho da tela acompanha o navegador que a controla. Quem só assiste não muda o tamanho.

<a name="optional-components"></a>

## Componentes opcionais

O Deyrion Host não inclui estes componentes. Ele os baixa de quem os publica na primeira vez em que são necessários ou quando você executa o comando, e os compara com o SHA-256 registrado no Deyrion. Um download que não confere é excluído e não é usado. Os downloads seguem as configurações de proxy do computador (`HTTPS_PROXY`).

| Componente | Para que serve | Verificar | Instalar ou reparar |
|---|---|---|---|
| scrcpy-server 5.2 | a tela de dispositivos Android por ADB | `deskway-host android status` | `deskway-host android setup` |
| Platform-Tools (`adb`) 37.0.3 | Android em um computador sem servidor ADB | `deskway-host android status` | `deskway-host android setup --install-adb --accept-sdk-license` |
| WebDriverAgent 16.15.3 (código-fonte) | iPhones, iPads e simuladores em um Mac | `deskway-host ios diagnose` | `deskway-host ios setup` com a sua equipe, ou o primeiro uso de um simulador |
| go-ios 1.3.2 | iPhones e iPads no Windows e no Linux | `deskway-host ios status` | `deskway-host ios setup --go-ios` com o seu prefixo de bundle |
| Pacotes de desktop do Linux | a área de trabalho virtual | `deskway-host desktop diagnose` | `sudo sh install-linux-desktop.sh` e depois reinicie o serviço |
| OpenH264 2.7.0 da Cisco | a imagem da área de trabalho virtual | `deskway-host desktop diagnose` | inicie a área de trabalho |

O scrcpy-server e o OpenH264 são verificados de novo antes de cada uso e baixados outra vez se não conferirem. O Platform-Tools, o go-ios e o WebDriverAgent são verificados antes de serem descompactados. Para repará-los, exclua a pasta descompactada dentro da pasta do Deyrion Host (o Platform-Tools em `android`, os outros dois em `ios`) e execute o comando de novo.

<a name="records"></a>

## Registros

Cada computador mantém um registro do que os clientes de IA fizeram nele e nos dispositivos conectados a ele. Cada item indica o dispositivo e como ele foi acessado. A **Atividade de IA** na página de detalhes de um dispositivo mostra só os itens dele.

<a name="from-the-command-line"></a>

## Pela linha de comando

`deskway` é o [programa para clientes de IA](ai-clients.md). Este exemplo compila um app em um computador e o testa no celular `Pixel`, conectado a outro computador chamado `Mac mini`. `deskway devices` informa em `host` o host de cada dispositivo.

```sh
# No computador que executa o deskway: o APK é compilado aqui.
./gradlew assembleDebug

deskway devices                                     # os dispositivos da conta, em JSON

# Deste computador para o computador ao qual o celular está conectado.
deskway copy-to "Mac mini" "$PWD/app/build/outputs/apk/debug/app-debug.apk" /Users/me/app-debug.apk

deskway install Pixel /Users/me/app-debug.apk       # um caminho no Mac mini, não no celular
deskway open Pixel com.example.app                  # o nome do pacote, como app_list mostra
deskway call Pixel logs '{"lines":200,"filter":"example"}'
deskway screenshot Pixel screen.jpg                 # salvo neste computador
```

| Caminho em | De qual máquina é |
|---|---|
| `copy-to DEVICE FROM TO` | `FROM` é do computador que executa o `deskway`, e `TO`, do dispositivo indicado |
| `copy-from DEVICE FROM TO` | `FROM` é do dispositivo indicado, e `TO`, do computador que executa o `deskway` |
| `install DEVICE PATH` | do computador que oferece o dispositivo, em uma das unidades dele |
| `screenshot DEVICE FILE`, `call … --save FILE` | do computador que executa o `deskway` |
| `run` e as ferramentas `fs_*` | do dispositivo indicado |

Instalar exige o nível **Completo** no celular e no computador cujo arquivo é lido.

Indique um dispositivo pelo ID, ou pelo nome quando nenhum outro tiver o mesmo. Quando uma chamada falha, o comando termina com o status 1 e o JSON diz o motivo. Os outros comandos estão em [Clientes de IA](ai-clients.md#commands).
