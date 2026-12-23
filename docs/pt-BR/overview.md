# Visão geral do Deskway

[English](../overview.md) · [简体中文](../zh-Hans/overview.md) · [繁體中文](../zh-Hant/overview.md) · [日本語](../ja/overview.md) · [Deutsch](../de/overview.md) · [Español](../es/overview.md) · Português (Brasil)

O Deskway é uma solução de controle remoto de código aberto e auto-hospedada, com MCP integrado: você e seus agentes de IA trabalham nos mesmos computadores e nos [celulares, tablets, emuladores e simuladores](devices.md) conectados a eles. Execute o servidor em uma máquina Linux pública ou na sua própria rede, no modo local, e instale o Deskway Host em cada computador que quiser acessar.

<a name="parts"></a>

## Componentes

| Componente | Onde roda | Função |
|---|---|---|
| Servidor (`deskway-server`) | Um servidor Linux gerenciado por você ou um computador da sua rede local | Contas, registro de computadores, sinalização, o relay TURN e o cliente web, em um único binário Go |
| Cliente web | Um navegador compatível | Onde você entra, gerencia dispositivos e controla computadores. Pode ser instalado como aplicativo (PWA) |
| Deskway Host | Computadores Windows, macOS e Linux | Acesso à área de trabalho no Windows e no macOS. Terminal, arquivos e ferramentas de IA nos três sistemas. Uma área de trabalho virtual opcional no Linux |
| Deskway para Android | Um celular com Android 11 ou posterior | Torna o celular um dispositivo da conta, sem precisar de um computador. Consulte [o app](devices.md#the-deskway-app-for-android) |
| `deskway` | A máquina que executa um cliente de IA | Conecta clientes MCP, como o Claude Code, aos seus computadores. Windows, macOS e Linux |

Quando a rede permite, vídeo e entrada trafegam diretamente entre o navegador e o computador via WebRTC. Caso contrário, passam por um relay TURN gerenciado por você, que apenas encaminha tráfego criptografado. O servidor inclui um relay e, no modo público, aceita [nós de relay adicionais](self-hosting.md#relay-nodes).
Ao conectar ou reconectar, o navegador guarda as rotas informadas pelo computador enquanto a resposta dele é verificada, para poder testá-las assim que essa resposta for aplicada.

<a name="features"></a>

## Recursos

<a name="remote-control"></a>

### Controle remoto

- As áreas de trabalho do Windows e do macOS abrem no navegador. Em telas sensíveis ao toque, a sessão oferece modos de ponteiro e um touchpad. Área de trabalho, Terminal e Arquivos compartilham uma única conexão com o computador.
  Outro navegador conectado pode assumir o controle da área de trabalho, enquanto o navegador anterior mantém seus
  terminais e arquivos. Ao sair da Área de trabalho, a imagem é pausada e o controle fica reservado por 30 segundos.
- Ative ou desative **Manter conectado** no menu do computador. Por padrão, os cinco computadores usados mais recentemente
  ficam conectados. As demais conexões são encerradas após dois minutos sem uso. Um computador mantido
  conectado exibe um ícone de link ao lado do indicador de sinal.
- Navegadores conectados podem acessar o computador sem ninguém presente quando o host está online e suas configurações permitem acesso
  remoto. O Deskway Host fica na área de notificação do Windows ou na barra de menus do macOS.
- No Windows, alguém precisa entrar localmente primeiro. Com o painel do Deskway Host desse usuário conectado,
  o acesso à área de trabalho funciona na tela de bloqueio e nos avisos do Controle de Conta de Usuário (UAC). Se o painel se desconectar, as
  sessões remotas são encerradas. No macOS, a visualização da área de trabalho exige a permissão Gravação de Tela. Um Mac sem monitor
  ainda pode ser controlado se o macOS disponibilizar uma tela para captura. Consulte os guias do [Windows](install-host-windows.md)
  e do [macOS](install-host-macos.md).
- Um computador Linux pode executar uma [área de trabalho virtual](install-host-linux.md#virtual-desktop-optional) própria,
  que abre no navegador como as outras.
- Um computador traz os dispositivos Android, iPhones, iPads, emuladores e simuladores que consegue acessar. Ative cada um
  em **Meus dispositivos** e abra a tela dele como a de um computador. Consulte [Dispositivos](devices.md).
- **Configurações** (a engrenagem na barra superior ou o menu da conta) é uma página como as outras: **Geral**
  (idioma, aparência, layout), **Área de trabalho** (imagem, som, tela cheia ao assumir o controle, janelas separadas
  para a área de trabalho no modo paisagem), o shell, o texto e a barra lateral do terminal, e os atalhos. Voltar retorna ao ponto de onde você a abriu.
- Em **Configurações**, na seção **Imagem**, **Mais nítida** mantém o texto bem definido e **Mais fluida** chega
  a 24 fps. O ícone de imagem na barra da área de trabalho alterna entre os mesmos modos.
- Abra **Aparência**, ao lado do botão de idioma, para escolher **Seguir o sistema**, **Claro** ou
  **Escuro**. A escolha fica salva neste navegador e vale para todas as janelas do Deskway abertas nele.
- Nos navegadores compatíveis, o aplicativo web pode ser instalado na área de trabalho ou na tela inicial. O ícone é
  um celular de vidro com uma lente sobre o bloco colorido Aurora. O Deskway Host usa o bloco escuro Night.
  Nos sistemas compatíveis, o atalho Terminal do aplicativo instalado abre os terminais em uma janela própria.
- Para ouvir o computador no navegador, ative **Transmitir som durante o controle** no Deskway Host, no Windows ou no macOS, e use **Som** na barra da área de trabalho. O mesmo botão silencia a reprodução. Escolha **Reproduzir** se o navegador pausar o som. O controle só aparece quando uma faixa de áudio é negociada. O som para ao sair da visualização da área de trabalho. Hosts Linux oferecem acesso ao terminal e a arquivos, sem som da área de trabalho.
- Abra **Detalhes da conexão** pelo status da conexão na barra. **Rota** mostra o caminho usado, e **Envio** informa se a imagem está aguardando a rede. **Método de conexão** muda a forma como este computador se conecta ou ajusta sua taxa de envio, e mostra a melhor taxa de recepção alcançada com cada método testado. O navegador lembra a escolha para este computador. **Medir a velocidade novamente** reinicia a estimativa de largura de banda do host, quando disponível na visualização da área de trabalho.
- **Área de transferência** oferece **Compartilhar a área de transferência com este computador**. Com o compartilhamento ativado, texto e HTML circulam entre os dispositivos. Imagens, arquivos e textos que exigem um gesto no navegador podem ser obtidos com **Trazer para cá**. O texto é sincronizado silenciosamente quando o navegador permite. Use **Colar no remoto** no painel ou **Colar** em um cartão de imagem ou de permissão para colar na posição do cursor remoto. **Enviar arquivos ou imagens** coloca uma única imagem na área de transferência remota. Os demais arquivos também vão para `Downloads/Deskway`.

  Quando você controla o próprio computador que está usando, o navegador e a área de trabalho compartilham a mesma área de transferência. Cole com o atalho de teclado de sempre. O painel explica isso e continua oferecendo **Enviar arquivos ou imagens**.

  ![O painel Área de transferência, com um arquivo para receber e um botão para enviar arquivos](../images/clipboard-en.png)

<a name="workspace"></a>

### O espaço de trabalho

**Meus computadores** mostra cada computador como um cartão. Clique na imagem ou no nome para abrir a página do computador.
Clique no alerta sobre uma imagem para abrir o terminal de maior prioridade que precisa de atenção. Os três ícones ao lado do logotipo do Deskway abrem
**Terminal**, **Área de trabalho** e **Arquivos**. No modo retrato, um único botão abre o menu.
No modo paisagem, volte ao último terminal aberto, ao mural de telas ou à lista de unidades.
Arraste um recurso até a borda de um painel para dividir a aba e arraste um divisor para redimensionar os painéis. Clique duas vezes em uma aba para dar um nome a ela.
Ao recarregar a página, o layout e as pastas são restaurados. Se um terminal de uma divisão tiver sido encerrado, escolha um
terminal em execução ou crie um novo no espaço vazio.

A barra lateral lista todos os computadores na ordem de **Meus computadores**, cada um com um único status: a latência,
**Conectando**, **Online**, quando esteve online pela última vez ou o que ele precisa (**Bloqueado**, **Entre novamente neste computador**,
**Atualização necessária**, **Tentar novamente**). Sob cada computador, a ferramenta lista o que ele tem: terminais e seus grupos,
telas, locais e unidades. **Todos os computadores** filtra a barra lateral sem fechar as abas.
Passe o ponteiro sobre uma linha, ou toque em ⋯ em uma tela sensível ao toque, para ver as ações: abrir
com outra ferramenta, **Manter conectado**, detalhes, renomear. Pressione **Command+P** no macOS
ou **Ctrl+Shift+P** no Windows e no Linux para encontrar um computador, um terminal ou uma pasta recente. Recolha a barra lateral
a uma coluna de ícones com o botão no rodapé; as três ferramentas compartilham a largura e o estado recolhido dela.

- **Área de trabalho** mostra as telas de todos os computadores ou a imagem de um único computador, com suas telas como abas.
  A barra de ferramentas rola na horizontal. Clique no indicador de sinal ao lado da qualidade da imagem para ver os detalhes da conexão em tempo real. Abra **Mouse**
  para travar o ponteiro. Em tela cheia, use a aba no topo para trazer de volta a barra de ferramentas. O Deskway pede confirmação antes de
  mostrar o computador que você está usando. No modo paisagem, use **Abrir em uma janela separada** em um painel para tirá-lo do layout.
  Você também pode configurar as áreas de trabalho para abrirem diretamente em janelas separadas. Nesse caso, selecionar um computador não
  altera o espaço de trabalho. Se o navegador bloquear a nova janela, a área de trabalho abre no espaço de trabalho.
- **Arquivos** lista as unidades de todos os computadores, com tipo, sistema de arquivos e espaço livre, ou as pastas de um único
  computador. Uma unidade de rede que não responde de imediato fica de fora. Dentro de uma pasta, clique no título de uma
  coluna para ordenar, arraste a borda para redimensionar e escolha as colunas em ⋯. Solte arquivos ou pastas em um local da
  barra lateral para enviá-los para lá; a pasta aberta permanece. **Abrir um terminal aqui** inicia um terminal em uma pasta, e
  **Copiar caminho** copia o caminho completo para a área de transferência.

Abra **Meus dispositivos** para adicionar um cliente de IA ou definir permissões. Abra os detalhes de um computador para
consultar o registro de atividades dele.

![Área de trabalho remota à esquerda; terminal e arquivos do projeto empilhados à direita](../images/workspace-pt-br.png)

<a name="on-screen-keyboard"></a>

### Teclado virtual

**Teclado** abre o mesmo teclado virtual na Área de trabalho e no Terminal. A linha rápida traz as teclas modificadoras, **Esc**, **Tab**, **Shift+Tab**, **Ctrl+C**, um joystick direcional e **Enter**. **Ocultar teclado** recolhe o teclado à barra. **Expandir teclado** mostra as teclas de novo. **Método de entrada** usa o método de entrada do próprio dispositivo.

- **Redigir** permite editar o texto antes de enviá-lo. No Terminal, **Só colar** cola o rascunho e **Enviar** cola e pressiona Enter. Na Área de trabalho, **Inserir** envia o texto sem pressionar Enter.
- No Terminal, **Imagens** envia imagens escolhidas, coladas ou soltas e cola os caminhos delas. Na Área de trabalho, **Imagens** usa **Enviar arquivos ou imagens** e cola automaticamente após a transferência, mesmo com o compartilhamento da área de transferência desativado. Arquivos soltos em uma área de trabalho vão para a pasta Downloads do computador pelo envio de Arquivos, sem limite de tamanho.
  Se **Redigir** estiver aberto no Terminal, os caminhos são inseridos no rascunho.
- A entrada do terminal que aguarda confirmação do computador exibe **Enviando…**. O rascunho de Redigir permanece na caixa até a colagem ser confirmada.

<a name="terminal"></a>

### Terminais

Os terminais se conectam aos computadores online para mostrar suas listas de terminais e a atividade. Um terminal
só é aberto quando você exibe a aba ou a página dele.

Os terminais abrem na mesma página de **Meus computadores**. Na página inicial do modo retrato, toque em
**Meus computadores** ou use Voltar para retornar à lista. O atalho Terminal do aplicativo instalado os abre
em uma janela própria.

O status do computador explica uma recusa. Quando um computador está bloqueado e a conta está
disponível, digite a senha de login dessa conta para usar o Terminal e os Arquivos enquanto a área de trabalho continua bloqueada.
A verificação da senha vale para todas as páginas e reconexões com o mesmo login do Deskway neste
dispositivo até que o computador seja desbloqueado. No Windows e no macOS, **Acesso com a tela bloqueada** no Deskway
Host dispensa essa verificação para os navegadores admitidos do usuário conectado. A opção vem desativada por padrão, mantém a
área de trabalho bloqueada e não altera o acesso da IA.
No macOS, o protetor de tela restringe o acesso quando o sistema passa a exigir senha.

O Deskway escolhe o layout paisagem ou retrato quando a janela é aberta. A escolha permanece com
essa janela ao redimensioná-la, girá-la ou recarregá-la. Use o botão de layout na barra superior ou
o menu da conta para alternar sem fechar os terminais abertos.

No modo paisagem, a barra lateral delimita e localiza os terminais; com a barra lateral recolhida, o seletor ao lado
dos ícones das ferramentas faz o mesmo. As abas abertas continuam visíveis quando você troca de computador. No modo retrato,
navegue pelos computadores e seus grupos na página inicial, pesquise por título, pasta ou computador, ou filtre
por computador ou status. Abra a contagem de **Requer atenção** para ir aos terminais aguardando, às falhas não lidas e às conclusões não lidas em todos os computadores. Os dois layouts também oferecem esse filtro.
Pressione **Command+P** no macOS ou **Ctrl+Shift+P** no Windows e no Linux para abrir a pesquisa.
Pressione **Command+J** ou **Alt+Shift+J**, respectivamente, para ir ao próximo terminal aguardando, em qualquer computador.
As Configurações listam os atalhos para rolar até o início ou o fim e para selecionar o texto do terminal.
Ao digitar na pesquisa, as ações correspondentes também aparecem, com seus atalhos, depois dos terminais encontrados.

Em **Notificações**, ative o Web Push e **Notificações do terminal** para receber uma notificação do sistema quando um terminal começar
a aguardar uma resposta ou terminar sem que ninguém tenha visto o resultado. Uma espera só conta após cinco
segundos. O navegador não exibe notificações do sistema enquanto uma página do Deskway deste navegador estiver em primeiro plano ou enquanto o terminal
estiver em foco no Deskway Shell do computador. **Também com o Deskway fechado** entrega a notificação por
web push, pelo serviço de push do seu navegador (Google, Apple, Mozilla ou Microsoft), que transporta apenas
uma mensagem criptografada. Essa opção vem desativada por padrão. No iPhone e no iPad, adicione primeiro o Deskway à Tela de Início.
Selecionar uma notificação abre o terminal, e o ícone do app mostra quantos terminais requerem atenção.

Configure um [webhook](terminal-status-rules.md) na conta para receber avisos mesmo com o navegador em primeiro plano. O sino pausa os dois canais. Você pode escolher separadamente os avisos de espera, conclusão e falha.

Com **Todos os computadores** selecionado, abrir um novo terminal, dividir um painel ou criar um grupo
pelo rodapé da barra lateral pede que você escolha o computador quando há vários prontos. A caixa de diálogo começa
no computador do painel em foco ou no computador do painel que está sendo dividido. Um computador selecionado ou o
único computador pronto é usado diretamente. O **+** de um grupo e o **+** do modo retrato usam o computador ao qual
pertencem. Cada computador usa o shell padrão definido nas Configurações. Programas reconhecidos, como o
Claude Code e o Codex, exibem seus ícones enquanto estão em execução, inclusive quando ociosos.

Escolha um terminal para abri-lo neste dispositivo. Se outro dispositivo tiver enviado entrada nos últimos dez
segundos, escolha **Usar aqui** ou **Cancelar**. O dispositivo que estava com o terminal mantém
a última tela esmaecida e oferece **Continuar aqui**. Toque no título do terminal para ver os terminais do computador por grupo, com uma prévia
de cada um aberto nesta janela. Se o título se ocultar, toque na aba cinza para trazê-lo de volta. Voltar
fecha o menu, o teclado ou a visualização de Arquivos atual antes de retornar à lista. No modo retrato, os quatro terminais
mais recentes continuam abertos. Ao abrir um quinto, o usado há mais tempo é devolvido ao computador.
Ao reabrir um terminal, a última tela continua visível até a saída ser desenhada. No modo paisagem, tocar em um painel leva
o controle do teclado e os gestos de toque para esse painel.

Fechar um painel ou uma aba devolve o terminal ao computador e mantém os programas em execução. Fechar ou recarregar
a ferramenta também os mantém em execução. Este navegador memoriza suas abas e painéis para a conta. Para encerrar os
programas, escolha **Encerrar terminal** no menu do painel ou da barra lateral e confirme.

Com **Reabrir terminais após reiniciar** ativado no Deskway Host, um novo shell é iniciado na pasta de cada terminal,
com o grupo e o nome dele, depois que o computador ou o Deskway Host reinicia. Nada do que era executado no
terminal antigo é restaurado e nenhum comando é executado: um terminal que executava o Codex reabre como um shell
naquela pasta. Se a pasta não existir mais, o shell começa onde os novos terminais normalmente começam. A opção vem desativada por padrão.

**Ver arquivos** abre a pasta atual do terminal em uma camada sobre os terminais, em tela cheia no modo retrato.
A camada é movida pela barra, redimensionada pelas bordas e cantos e ocupa todo o espaço de trabalho com um clique duplo
na barra; ela mantém o tamanho que você definiu. A seta leva a Arquivos, nessa mesma pasta. Esc, Voltar ou um toque fora
dela a fecham, e os terminais ficam como estavam. **Ver área de trabalho** alterna para a área de trabalho do computador na mesma página.

### Terminal

Use **Shift+Enter** para inserir uma quebra de linha no Claude Code e no Codex. Com a pesquisa do terminal aberta, use
**Shift+Enter** no campo de pesquisa para ir à ocorrência anterior. **Command+G** e
**Shift+Command+G** no macOS, ou **F3** e **Shift+F3** no Windows e no Linux, vão para a ocorrência seguinte
ou anterior mesmo com o foco no terminal.

- Nas **Configurações** dos terminais, **Novos terminais usam** escolhe o shell de cada computador quando há mais de um disponível. Novos terminais normalmente começam no último diretório de trabalho registrado pelo host, com a pasta pessoal como alternativa. Iniciar um terminal em um grupo pode usar a pasta desse grupo.
- **Pesquisar**, na seção **Terminal**, está disponível para o buffer normal. A opção fica oculta enquanto um programa de tela cheia usa a tela alternativa. Em telas sensíveis ao toque, deslize um dedo para rolar ou faça o gesto de pinça para redimensionar o texto. Toque e mantenha pressionada a saída comum para entrar no modo de cópia, selecione o texto e escolha **Copiar** ou **Concluído**.
- Defina **Linhas do histórico de rolagem** em **Configurações**. No início do buffer normal, **Carregar saída anterior** fica disponível quando o host tem saída anterior e o buffer ainda tem espaço.
- Na barra do teclado, abra **Gerenciar comandos** para salvar ou editar comandos de uma linha. Arraste a alça para reordená-los. Ao escolher um comando em **cmd**, ele é executado imediatamente. O navegador salva listas separadas por conta e programa. Evite salvar senhas ou chaves.
- Quando o shell marca seus comandos (OSC 133: o fish faz isso por conta própria; outros shells, depois que a integração de shell é configurada), cada comando concluído ganha uma barra ao lado, verde quando foi bem-sucedido e vermelha quando falhou. Selecione a barra para copiar o comando ou a saída dele, ou para devolver o comando ao prompt, onde você pressiona Enter para executá-lo. Enquanto você lê a saída longa de um comando, o prompt dele fica fixo no topo; selecione-o para voltar. **Ctrl+Up** e **Ctrl+Down** (**Command+Up** e **Command+Down** no macOS) navegam entre os comandos. O Deskway nunca altera o seu shell para adicionar as marcas; sem elas, essas teclas vão para o programa.
- Colar várias linhas em um programa que não ativou o bracketed paste executaria cada linha. Por isso, o Deskway mostra as linhas e pede confirmação antes.
- Ao abrir um terminal, o progresso é exibido enquanto o canal se conecta, o histórico chega e a saída é renderizada. Se a abertura de um terminal existente exceder o tempo limite, ela é repetida automaticamente uma vez. **Não foi possível abrir #{id}** oferece **Tentar novamente** e **Escolher outro terminal**. Se a solicitação de um novo terminal exceder o tempo limite, o seletor é aberto para que a lista possa ser conferida antes de iniciar outro shell.

<a name="terminal-groups"></a>

#### Grupos de terminais

Por padrão, cada terminal começa no grupo da pasta inicial e acompanha a pasta de trabalho do shell local conforme ela muda. Os terminais que você move para um grupo personalizado permanecem nele. Os grupos personalizados aparecem primeiro, seguidos dos grupos de pastas em ordem alfabética. Use **Novo grupo…** para criar um grupo personalizado. O menu dele permite renomeá-lo, mudar a cor e definir uma **Pasta inicial…**. A ordem manual fica armazenada no computador e é compartilhada pelos terminais do navegador e pelo Deskway Shell.

Na ferramenta de terminais e no Deskway Shell, arraste um terminal para um grupo ou entre as linhas dele para posicioná-lo. Grupos de pastas aceitam apenas terminais que estão naquela pasta no momento. **Mover pasta para o grupo** direciona os terminais dessa pasta para um grupo personalizado. **Remover do grupo personalizado** coloca o terminal no grupo da pasta atual até que ele mude de pasta. Os cabeçalhos dos grupos mostram a quantidade de terminais em execução e o total. As linhas de terminal marcam **Trabalhando** com um anel e podem mostrar **Concluído**, **Aguardando** atenção ou **Saída não vista**. Uma rodada com falha mostra **Falhou**. Visualizar um resultado remove a marca de não lido. Notificações comuns não contam como pedidos de entrada. Consulte [Regras de status do terminal](terminal-status-rules.md) para regras personalizadas.

<a name="files-and-clipboard-from-a-terminal"></a>

#### Arquivos e área de transferência a partir do terminal

- Clique ou toque em um caminho na saída do terminal, mesmo que ele ocupe mais de uma linha. O Deskway verifica o caminho no computador que executa o terminal. Para arquivos locais que aceitam as duas ações, escolha **Abrir** para usar o aplicativo padrão ou **Mostrar no gerenciador de arquivos do sistema** para selecionar o arquivo no Explorador de Arquivos ou no Finder. Também é possível copiar o caminho ou visualizar arquivos compatíveis.
- Selecione um caminho na saída e abra o menu de contexto, ou toque e mantenha pressionado um caminho. Escolha **Abrir**, **Visualizar**, **Baixar**, **Mostrar em Arquivos** ou **Copiar caminho**. As ações de arquivo dependem do item resolvido. Visualizar e Mostrar em Arquivos abrem na camada.
- Em um terminal remoto, clique em um link da web para escolher qual dispositivo o abre ou para copiar o link. Para localhost e
  endereços privados, o computador remoto aparece primeiro quando disponível. Depois de abrir o link no computador remoto, selecione **Ver área de trabalho**
  na confirmação para acompanhá-lo. Links da web locais abrem diretamente. Clique com o botão direito, mantenha uma tecla modificadora pressionada ou toque e mantenha pressionado para ver as opções.
- `deskway-send` está disponível nos terminais gerenciados pelo Deskway no Windows, no macOS e no Linux. Passe a ele um ou mais caminhos de arquivo. O navegador mostra os nomes dos arquivos e **Salvar**, com **Visualizar** para um único arquivo compatível.
- Um programa ativo no terminal pode usar OSC 52 para substituir automaticamente o texto da sua área de transferência, inclusive quando é executado em outro computador. Se o navegador recusar a gravação, uma prévia permite escolher **Copiar** para tentar novamente. Reproduzir a saída anterior não altera a sua área de transferência.

<a name="files"></a>

### Arquivos

- Use **Locais** para abrir pastas e unidades comuns. No menu de local de Arquivos, selecione **Digite o caminho…** e digite o caminho absoluto de uma pasta. Sugestões de pastas aparecem enquanto você digita. Selecione uma sugestão para completar o campo e escolha **Abrir**. Ordene por nome, tamanho ou data de modificação. Use o menu da pasta para mostrar itens ocultos. **Pesquisar** procura nomes na pasta atual e nas subpastas.
- **Enviar pasta** recria a estrutura de pastas. Soltar uma pasta também preserva as pastas vazias
  quando o navegador as fornece. Selecionar uma pasta em um seletor de arquivos pode omitir subpastas vazias.
- Visualize imagens compatíveis, texto UTF-8 e áudio ou vídeo com navegação pela linha do tempo. PDFs de até 32 MiB
  abrem no visualizador de PDF do navegador, quando disponível. Use **Baixar** se o navegador não conseguir exibir
  um arquivo. No Windows e no macOS, arquivos qualificados podem abrir no aplicativo padrão do computador.
- No modo retrato, a prévia ocupa toda a área de Arquivos. Faça o gesto de pinça em uma imagem para ampliar e arraste para movê-la.
  As prévias de texto e imagem mostram os bytes recebidos. Fechar a prévia cancela a leitura.
- Em Transferências, um download oferece **Mostrar original em Arquivos** para localizar a origem no
  computador conectado; a cópia salva é gerenciada pelo navegador. Um envio oferece **Abrir** e
  **Mostrar em Arquivos** para o arquivo no computador. Arraste o botão flutuante de Transferências para
  tirá-lo do caminho.
- Downloads maiores podem ser salvos pelo gerenciador de downloads do navegador quando a página tem um
  service worker no controle. O limite de 64 MiB se aplica ao método alternativo em memória.
- Selecione arquivos ou pastas com as caixas de seleção. A barra de seleção oferece **Baixar**, **Mover para…**, **Copiar para…**, exclusão e **Limpar seleção**. Use o menu da pasta para compactar ou enviar a seleção.
- Mover e copiar usam um seletor de pastas que mostra o espaço disponível e oferece a ação **Nova pasta**. O Deskway pergunta sobre nomes iguais à medida que os encontra. Uma movimentação entre unidades verifica a cópia antes de remover a origem.
- Excluir move os itens para a Lixeira do Windows ou o Lixo do macOS, quando disponíveis. **Excluir permanentemente** remove os itens selecionados e todo o conteúdo deles. No Linux sem interface gráfica, a exclusão é permanente.
- Baixe uma pasta ou vários itens como um único ZIP. **Compactar** salva um ZIP com nome na pasta atual. **Extrair…** pode criar uma pasta ou usar a atual. O Deskway recusa arquivos compactados inseguros ou incompatíveis.
- **Editar texto** abre arquivos UTF-8 de até 1 MiB. O editor preserva a marca de ordem de bytes (BOM) e quebras de linha consistentes. Se o arquivo mudar no disco, escolha **Recarregar** ou **Salvar mesmo assim**. Uma nova alteração faz a pergunta outra vez.
- **Enviar para outro computador…** abre uma conexão recém-autorizada no modo compatível do destino. Mantenha este navegador aberto enquanto ele retransmite os arquivos. Cópia, movimentação, ZIP, extração e retransmissão mostram o progresso e a opção de cancelar na faixa de transferências.

<a name="accounts-and-devices"></a>

### Contas e dispositivos

- **Meus computadores** mostra a versão instalada do Host, o uso de CPU, memória e disco do sistema e a
  latência a partir deste dispositivo quando conectado. A página de um computador também mostra o modelo da CPU e a capacidade
  de cada disco. Um Host mais antigo e incompatível exibe **Este computador precisa de uma atualização** na prévia. Um computador offline exibe **Offline** e há quanto tempo foi visto pela última vez, quando essa informação existe.
- Um servidor pode ser compartilhado por várias pessoas. O administrador cria as contas delas em **Membros**, e
  cada pessoa vê e controla apenas os próprios computadores.
- Entre com a senha da sua conta em cada navegador e em cada computador que você adicionar.
- Para encerrar o login de um navegador em um dispositivo perdido, remova esse login em **Meus dispositivos**.
- Sua instância gerencia as contas sem login de terceiros. Links de uso único configuram uma conta e recuperam o acesso. Consulte [Contas](accounts.md).

<a name="ai-control"></a>

### Controle por IA

- Clientes de IA locais se conectam por meio do `deskway mcp`, sem a senha da conta. Digite o código de 16 caracteres exibido pelo cliente de IA para aprová-lo no navegador. Aplicativos remotos usam o endpoint HTTPS do servidor quando o [MCP remoto](self-hosting.md#remote-mcp) está ativado.
- O controle por IA fica desativado até você ativá-lo para um dispositivo, no nível **Ver**, **Básico** ou **Completo**
  ([Acesso](devices.md#access)). Até oito dispositivos de IA podem usar um computador junto com você. O navegador e o host
  da área de trabalho exibem os nomes deles. No navegador, você pode pausar ou encerrar uma sessão. No painel do host,
  é possível desconectar um cliente ou interromper todo o controle por IA. Cada host registra as chamadas de ferramentas da IA e os
  resultados.
- As ferramentas abrangem tela, mouse e teclado, comandos e programas, arquivos, área de transferência,
  janelas e aplicativos, a árvore de acessibilidade e túneis de porta. Nos celulares, também gestos, instalação de
  apps, log e notificações. Consulte [Clientes de IA](ai-clients.md).

<a name="operation"></a>

### Operação

- O servidor é um único binário com um arquivo de estado principal. No modo público, ele pode obter um certificado HTTPS da Let's Encrypt e executar o TURN com limite de largura de banda por conta. O modo local usa conexões diretas e uma autoridade certificadora própria.
- A interface está disponível em inglês, chinês simplificado, chinês tradicional, japonês, alemão, espanhol e português do Brasil e, por padrão, segue
  o idioma do dispositivo.

<a name="security"></a>

## Segurança

- O navegador e o computador comprovam a posse de uma chave derivada da senha da conta para aquele computador. Essas provas vinculam as descrições WebRTC e as impressões digitais DTLS. Um cliente de IA assina a oferta com a própria chave aprovada.
- Vídeo e entrada são criptografados de ponta a ponta pelo WebRTC. O relay não consegue lê-los.
- O servidor fornece o código do cliente web; portanto, quem controla o servidor pode alterar o que o
  navegador executa. Execute o servidor em uma máquina de sua confiança.

O modelo completo está em [Segurança](security.md).

<a name="supported-platforms"></a>

## Plataformas compatíveis

| Componente | Plataformas |
|---|---|
| Servidor | Linux com systemd (x86-64 ou ARM64). Compila em qualquer plataforma que rode Go 1.26+ |
| Cliente web | Versões atuais do Chrome, Edge e Safari, em desktop e em dispositivos móveis. Outros navegadores com WebRTC e H.264 podem funcionar. Os testes automatizados usam o Chrome |
| Deskway Host | Windows 10 e 11 (x64), macOS 15 ou posterior (Apple silicon e Intel), Debian 12 ou Ubuntu 22.04 e posteriores (x86-64 e ARM64; terminal, arquivos e ferramentas de IA, com uma área de trabalho virtual opcional) |
| Deskway para Android | Android 11 e posteriores |
| Dispositivos conectados a um computador | Android por ADB, iPhones e iPads por USB, emuladores Android. Os simuladores iOS precisam de um Mac com Xcode |
| `deskway` (clientes de IA) | Windows (x64, ARM64); macOS (Apple silicon, Intel); Linux (x86-64, ARM64) |

O Deskway não mostra a área de trabalho que um computador Linux já tem: a área de trabalho virtual é outra, separada. O Deskway foi projetado para o acesso não assistido aos seus próprios dispositivos. Para prestar suporte pontual no computador de outra pessoa, use outra ferramenta. A hospedagem pública exige um servidor Linux e um domínio. O modo local roda na sua própria rede.

<a name="where-to-go-next"></a>

## Próximos passos

- Para executar seu próprio servidor, consulte [Auto-hospedagem](self-hosting.md).
- Para instalar o host, consulte os guias do [Windows](install-host-windows.md), do [macOS](install-host-macos.md)
  ou do [Linux](install-host-linux.md).
- Para adicionar celulares, emuladores e simuladores, consulte [Dispositivos](devices.md).
- Para conectar um cliente de IA, consulte [Clientes de IA](ai-clients.md).
- [Contas](accounts.md) explica o login e o gerenciamento de dispositivos.
- [Arquitetura](../architecture.md), [Protocolo](../protocol.md) e
  [Ciclo de vida da sessão](../session-lifecycle.md) descrevem como o Deskway foi construído (em inglês).
