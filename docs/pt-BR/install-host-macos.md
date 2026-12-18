# Instalar o Deskway Host no macOS

[English](../install-host-macos.md) · [简体中文](../zh-Hans/install-host-macos.md) · [繁體中文](../zh-Hant/install-host-macos.md) · [日本語](../ja/install-host-macos.md) · [Deutsch](../de/install-host-macos.md) · [Español](../es/install-host-macos.md) · Português (Brasil)

O Deskway Host roda no Mac que você quer controlar e fica na barra de menus. No navegador, abra a área
de trabalho do Mac para usar a tela, o teclado, a área de transferência e a transferência de arquivos da
área de trabalho. O controle da área de trabalho exige Gravação de Tela e Acessibilidade. Você também pode
usar **Terminal** ou **Arquivos** na página do computador. Antes de você entrar no macOS, o Mac aparece offline.

Você precisa de:

- macOS 15 ou posterior, em um Mac com chip da Apple ou com processador Intel. O app publicado é um
  binário universal, então o mesmo download funciona nos dois.
- O endereço de um servidor Deskway, como `https://desk.example.net`, e a conta à qual o Mac pertence.
  Consulte [Hospedar o servidor por conta própria](self-hosting.md) para executar o seu.

<a name="1-download-and-install"></a>

## 1. Baixar e instalar

1. Abra a [página de Releases](https://github.com/aerialSpire/deskway/releases), escolha a versão mais recente e baixe
   **`DeskwayHost-macos-universal.dmg`** na lista **Assets**. (Os arquivos `deskway-macos-arm64` e
   `deskway-macos-x64` dessa lista são os programas de cliente de IA, não o host.)
2. Abra o DMG e arraste **Deskway.app** para **Aplicativos**.
3. Abra o Deskway a partir de Aplicativos. Procure o bloco escuro com o celular de vidro e a lente.

O app publicado tem assinatura ad hoc e não é autenticado pela Apple. Se o macOS disser que não consegue
verificar o app, abra **Ajustes do Sistema → Privacidade e Segurança**, encontre a mensagem sobre o
Deskway perto do fim da página e escolha **Abrir Mesmo Assim**. Isso é necessário uma vez a cada versão.

Para compilá-lo você mesmo, consulte [Compilar a partir do código-fonte](#building-from-source).

<a name="3-sign-in-this-mac"></a>

## 2. Entrar com este Mac

1. Em **Entrar com este computador**, informe o **Endereço do servidor**, a **Conta** e a
   **Senha** e clique em **Entrar**.
2. Confira a conta e o servidor exibidos na confirmação. Escolha **Permitir** somente para a sua própria
   conta, ou **Agora não** para entrar com o acesso remoto desativado. Para ativar o acesso mais tarde,
   escolha **Permitir conexões remotas** no painel.

Para um [servidor local](self-hosting.md#local-mode), escolha-o em **Encontrados nesta rede**
para preencher o **Endereço do servidor**. Quando há apenas um resultado, ele é selecionado automaticamente.
Você também pode colar o endereço completo `https://name.local:port#ca=<64 hex digits>`, com a impressão
digital do log de inicialização do hub. O Host usa a raiz verificada nas próprias conexões. Para abrir
esse hub em um navegador neste Mac, siga o [guia de certificado](self-hosting.md#local-mode) do hub.

Para atender à sua própria rede, escolha **Executar um serviço local aqui** na tela de login. Se você já
estiver conectado, abra **Avançado** e escolha **Executar um serviço local aqui…**.
Confirme com **Executar serviço local** e depois escolha **Concluir configuração**. Aprove a solicitação
para confiar na raiz deste hub para SSL nas suas chaves de início de sessão e defina a senha de
administrador no navegador. Escolha **Digitar senha do serviço local** para conectar este computador. O serviço
local mantém **Abrir ao iniciar sessão** e **Manter este computador ativo** ativados.
Para remover os arquivos do servidor e desconectar-se do hub, marque **Excluir também os dados do serviço
local** na caixa de diálogo de parada e escolha **Parar e excluir**.
Os arquivos ficam em `~/Library/Application Support/Deskway/local-server/`.

<a name="2-grant-permissions"></a>

## 3. Conceder permissões

Clique no ícone monocromático do Deskway Host na barra de menus para abrir o painel. Enquanto faltar uma
permissão obrigatória, o status mostra **Permissões do macOS necessárias**.

1. Clique em **Permitir Gravação de Tela** e ative o Deskway Host na página dos Ajustes do Sistema que
   for aberta. Quando o macOS oferecer encerrar e reabrir o app, aceite, ou clique em **Reiniciar o Deskway**
   no painel.
2. Clique em **Permitir Acessibilidade** e ative o Deskway Host nos Ajustes do Sistema. Isso permite que
   a entrada remota de mouse e teclado chegue ao Mac.

À medida que você concede as permissões obrigatórias, o painel mostra **Gravação de Tela permitida** ou
**Acessibilidade permitida** até que as duas estejam concedidas. Se você tiver dispensado uma solicitação,
o painel oferece **Abrir ajustes de Gravação de Tela** ou **Abrir ajustes de Acessibilidade**.

Para evitar as solicitações pasta por pasta durante transferências de arquivos ou operações de arquivo
feitas por IA, clique em **Abrir ajustes de Acesso Total ao Disco** no painel e ative essa permissão
opcional para o Deskway Host. Escolha **Encerrar e Reabrir** quando o macOS oferecer essa opção, ou clique
em **Reiniciar o Deskway** no painel para trazer o Host de volta.

A assinatura ad hoc identifica um build específico, por isso o macOS pode pedir essas permissões de novo
depois de uma atualização. Quando o painel mostrar **Online**, o Mac aparece na lista de computadores do
navegador.

<a name="4-allow-the-devices-you-control-from"></a>

## Conectar pelo navegador

Entre no site do Deskway com a senha da conta e abra o computador na lista. Use **Meus dispositivos** para remover um login. Se o computador mostrar **Entre novamente neste computador**, entre pelo painel do Host com a senha atual.

<a name="starting-at-login-and-staying-awake"></a>

## Abrir ao iniciar sessão e manter ativo

Concluir a configuração ativa **Abrir ao iniciar sessão** e **Manter este computador ativo**.

- **Abrir ao iniciar sessão** abre o Deskway Host depois que você entra no macOS. Se o painel mostrar
  **Item de início aguardando aprovação**, clique em **Aprove o item de início nos Ajustes do Sistema** e
  permita o Deskway em **Geral → Itens de Início e Extensões**.
- **Manter este computador ativo** impede o repouso do sistema por inatividade enquanto o Deskway Host
  estiver em execução. Na bateria, abaixo de 15%, o Deskway libera a solicitação dessa configuração e a
  aplica de novo com alimentação externa ou com a carga em 15% ou mais. As sessões ativas mantêm as próprias solicitações. A
  tela ainda pode se desligar entre as sessões. Uma sessão de área de trabalho reativa a tela.

Com o serviço local parado, você pode ativar ou desativar cada configuração separadamente. Sair no painel também remove o item de início e deixa de manter
o Mac ativo. Se o macOS mantiver o item de início, o Deskway Host o remove na próxima vez que for aberto
sem conta conectada.

Um Mac notebook entra em repouso quando a tampa é fechada, a menos que esteja no modo de tela fechada do
macOS, que exige alimentação externa, um monitor externo e um teclado e um mouse ou trackpad. O Deskway
não pode alterar esse comportamento do macOS.

<a name="using-a-mac-remotely"></a>

## Usar um Mac remotamente

- Use a tecla Command do teclado remoto para os atalhos do Mac, como ⌘C e ⌘V.
- Com vários monitores, o navegador mostra uma pré-visualização de cada um e pode alternar entre eles.
- Os navegadores atuais desenham o ponteiro localmente. Em navegadores mais antigos, o ponteiro é
  desenhado no vídeo. Para deixá-lo fora do vídeo, inicie o Deskway Host com `DESKWAY_CAPTURE_CURSOR=0`
  no ambiente.
- Para bloquear o Mac, envie Control-Command-Q pelo teclado remoto. Enquanto você continuar com a sessão
  iniciada no macOS e as permissões estiverem concedidas, poderá digitar a senha do Mac na tela de
  bloqueio pela visualização remota. Encerrar a sessão do macOS fecha o Deskway Host.
- O compartilhamento da área de transferência fica desativado até você ativá-lo na barra de ferramentas
  da sessão. Depois de ativado, textos, HTML e imagens copiados de um lado podem ser colados do outro.
  Arquivos copiados no Mac podem ser trazidos com **Trazer para cá**.
- **Enviar arquivos ou imagens** envia para o Mac. Os arquivos vão para `Downloads/Deskway` e para a área
  de transferência. O macOS pode pedir acesso à pasta Downloads na primeira vez. Consulte
  [Controle remoto](overview.md#remote-control) para o compartilhamento da área de transferência e a
  obtenção de arquivos do Mac.
- O Mac pode ser controlado sem monitor conectado quando o macOS fornece uma tela para capturar.
- Durante uma sessão, o menu e o painel do Deskway Host aparecem no vídeo. O aviso com o botão de
  desconexão e a borda continuam visíveis no próprio Mac. Passe o mouse sobre o aviso ou clique no ícone
  de aviso e escolha **Desativar acesso remoto** e **Confirmar** para encerrar as sessões remotas, manter
  os shells do Deskway em execução e parar os programas iniciados por clientes de IA.

As configurações e o token de login ficam em `~/Library/Application Support/Deskway/host.json`.

O **Modo de privacidade** no painel do host vem desativado por padrão. Enquanto uma pessoa estiver
conectada a Tela, Terminal ou Arquivos, ele cobre todas as telas locais, e quem controla pode continuar
usando essas visualizações. Sessões só de IA não ativam a cobertura. O painel do host,
as confirmações dele e a faixa de controle continuam visíveis localmente. A janela do terminal fica sob a
cobertura. A entrada de mouse e teclado continua funcionando, inclusive a entrada feita no próprio Mac. A
cobertura não pode aparecer na tela de início de sessão nem na tela de bloqueio do macOS.

Os comandos comuns de IA usam `$SHELL -lc`, ou `/bin/zsh -lc` se `SHELL` não estiver definido. O Deskway
acrescenta ao PATH os diretórios que o seu shell interativo adiciona. Um perfil de login que redefine o
PATH os descarta.

<a name="terminal-and-files"></a>

## Terminal e Arquivos

Escolher **Encerrar** no Dock ou pressionar **Command+Q** fecha o painel e a janela do Deskway Shell. O Deskway Host continua em execução na barra de menus. Para parar o host, escolha **Encerrar** no ícone dele na barra de menus.

**Arquivos** começa na sua pasta pessoal e permite navegar, enviar e baixar
com as permissões da sua conta do macOS. Terminal e Arquivos funcionam sem Gravação de Tela nem
Acessibilidade. Se o macOS bloquear o acesso a uma pasta, Arquivos mostra a recusa nessa pasta.
O painel do host tem um botão opcional **Abrir ajustes de Acesso Total ao Disco**. O shell é executado com
as permissões de privacidade do Deskway Host, que podem ser diferentes das permissões do app Terminal.

Abra **Terminal** na página do computador para escolher um shell em execução ou iniciar um novo.
A [barra lateral](overview.md#workspace) lista os terminais do computador; os ícones das ferramentas, no
topo, alternam para Área de trabalho e Arquivos. Consulte [Terminal](overview.md#terminal) para a escolha do shell
e a pasta inicial.
Com a tela bloqueada, digite em Terminal ou Arquivos a senha da conta local do macOS com
sessão iniciada. A tela continua bloqueada. Este dispositivo pode se reconectar com o mesmo login do
Deskway sem digitar a senha de novo até que o Mac seja desbloqueado. **Acesso com a tela bloqueada**, desativado por padrão, dispensa a senha para os navegadores admitidos do usuário conectado; a área de trabalho continua bloqueada e o acesso da IA não muda. Os terminais mantidos
continuam em execução, e as transferências interrompidas podem ser retomadas na mesma página. Trocar de
usuário encerra o acesso ao espaço de trabalho. Encerrar a sessão encerra o host e os terminais dele.
Um computador configurado como somente visualização oferece apenas a visualização da área de trabalho.

<a name="deskway-shell"></a>

### Deskway Shell

No painel do Host, escolha **Abrir** na linha **Terminal** para usar o Deskway Shell. Use **+** para abrir uma aba e os atalhos de divisão em **Configurações** para
criar painéis. Arraste um divisor para redimensionar os painéis. As configurações também listam as fontes
monoespaçadas instaladas e permitem ajustar o tamanho do texto, mudar os atalhos e restaurar os padrões.

Arraste uma aba ao longo da faixa para mudar a posição salva dela. Segure-a perto de uma borda para rolar
por mais abas, ou pressione **Esc** para devolvê-la à posição original. **Ctrl+Shift+Page Up** e
**Ctrl+Shift+Page Down** movem a aba selecionada uma posição para a esquerda ou para a direita.

**Command+W** fecha o painel em foco, **Option+Command+W** fecha a aba dele e
**Shift+Command+W** fecha a janela do Shell. **Ctrl+Tab** e **Ctrl+Shift+Tab** também alternam para
a próxima aba ou a anterior. Use **Command+J** para ir ao próximo terminal em espera, **Command+Home** e
**Command+End** para rolar até o início ou o fim e **Command+A** para selecionar todo o texto do terminal.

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
Um painel em uso em outro dispositivo oferece **Assumir**. Quando o outro dispositivo libera o shell,
o painel se reconecta com a saída recente. Se a conexão cair, o outro dispositivo tem até
60 segundos para voltar. Fechar a janela ou desativar o acesso remoto mantém os shells em execução.
A confirmação de fechamento de uma aba identifica os shells ocupados que continuarão abertos. Eles
reaparecem como novas abas quando liberados.

O Deskway permanece no Dock enquanto o painel ou a janela do Shell estiver aberta, inclusive minimizada.

<a name="updating"></a>

## Atualização

Encerre o Deskway Host (**Encerrar** no menu dele na barra de menus), baixe o DMG da nova versão e substitua
`Deskway.app` em Aplicativos. O macOS pode pedir as permissões de novo.

<a name="uninstalling"></a>

## Desinstalação

Se este Mac executa o serviço local, use a caixa de diálogo de parada antes de desinstalar. Para apagar
os dados do hub e desconectar o Mac do hub, selecione **Excluir também os dados do serviço local**.
Por padrão, os dados permanecem em `~/Library/Application Support/Deskway/local-server/`.

Clique em **Sair** no painel do Host. Se este Mac executou o próprio hub, aprove a solicitação do macOS
para remover a raiz que o Deskway Host adicionou. Em seguida, no navegador, abra a página do Mac em **Meus dispositivos** e escolha **Remover da conta** no menu,
encerre o Deskway Host e mova `Deskway.app` de Aplicativos para o Lixo. Para remover também as
configurações, apague `~/Library/Application Support/Deskway`.

<a name="building-from-source"></a>

## Compilar a partir do código-fonte

Em um Mac com chip da Apple e macOS 15 ou posterior, instale o [Rust](https://rustup.rs/), o Go, o CMake
e as ferramentas de desenvolvedor de linha de comando da Apple (`xcode-select --install`) e execute:

```sh
./scripts/build-mac-host.sh --install          # compila, instala em /Applications e abre o app
./scripts/build-mac-host.sh --dmg              # bin/DeskwayHost-macos-arm64.dmg (somente chip da Apple)
./scripts/build-mac-host.sh --universal-dmg    # bin/DeskwayHost-macos-universal.dmg (chip da Apple e Intel)
```

`--universal-dmg` precisa do target Rust para Intel: `rustup target add x86_64-apple-darwin`. Execute
`--install` de novo para atualizar no lugar uma cópia já instalada.

<a name="troubleshooting"></a>

## Solução de problemas

| Sintoma | O que verificar |
|---|---|
| O navegador mostra uma tela preta | A Gravação de Tela está permitida para o Deskway Host instalado, e o app foi reaberto depois da permissão |
| O vídeo funciona, mas o mouse e o teclado não | A Acessibilidade está permitida para o Deskway Host |
| As permissões estão ativadas, mas ainda aparecem como ausentes depois de uma atualização | Remova o Deskway Host das duas listas nos Ajustes do Sistema e permita-o de novo |
| **Não é possível acessar o servidor** | O endereço do servidor abre no Safari neste Mac |
| **Entre novamente neste computador** | Entre localmente com a senha atual da conta |
