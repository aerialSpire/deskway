# Regras de status do terminal

[English](../terminal-status-rules.md) · [简体中文](../zh-Hans/terminal-status-rules.md) · [繁體中文](../zh-Hant/terminal-status-rules.md) · [日本語](../ja/terminal-status-rules.md) · [Deutsch](../de/terminal-status-rules.md) · [Español](../es/terminal-status-rules.md) · Português (Brasil)

O Deskway acompanha a saída recente, os sinais sonoros (bell) e as notificações de cada shell. Ele aceita
notificações de texto OSC 9 e OSC 777 `notify;title;body`. Sinais sonoros e notificações são limpos quando um
controlador se conecta ao terminal ou quando o painel do terminal local recebe o foco.

Um sinal sonoro ou uma notificação é um lembrete. O filtro Aguardando e o atalho para o próximo terminal aguardando incluem os terminais que precisam de entrada.
O Codex pode continuar em execução enquanto uma pergunta está pendente. O Deskway mantém esse terminal em
**Requer atenção** até que a pergunta seja respondida. Visualizar um terminal reconhece os alertas e os resultados não lidos.
Isso não responde a perguntas nem concede permissões. **Requer atenção** reúne as esperas ativas
e as falhas e conclusões não lidas, nessa ordem. A contagem abre a lista de todos os computadores.
A barra lateral e os filtros do modo retrato aplicam a mesma regra aos computadores selecionados.

<a name="program-reports"></a>

## Relatórios dos programas

O host responde a consultas [OSC 7501](https://www.superlogical.com/rex/docs/build/program-status)
e lê os relatórios diretamente da saída ativa do PTY, mesmo sem correspondência de processo.
Ele usa o aplicativo, o estado e o motivo do bloqueio. As mensagens e os títulos contidos nos relatórios
não são publicados. Os nomes de aplicativo informados não podem alterar o tratamento do teclado.

- Registros de bloqueio têm prioridade sobre o trabalho em andamento. A conclusão de um filho nunca conclui o pai.
- Os relatórios raiz, inclusive o de ociosidade, determinam o estado da tarefa até serem limpos. Um título do Codex ainda pode
  sinalizar uma pergunta pendente enquanto a tarefa está em execução. Uma limpeza com ID
  remove a subárvore correspondente. Uma redefinição completa do terminal limpa todos os registros.
- Concluído significa que a rodada terminou. Erro significa que ela falhou. Um novo prompt do shell (OSC 133 A) ou
  o encerramento do último processo correspondente limpa o trabalho ativo. Os resultados não lidos permanecem até serem
  reconhecidos ou substituídos. Um relatório de ociosidade, por si só, não descarta um resultado raiz não lido.

O Claude Code 2.1.295 e posteriores exigem uma consulta bem-sucedida. Alguns multiplexadores e versões do
ConPTY do Windows podem impedir que as respostas cheguem ao programa.

<a name="fallback-rules"></a>

## Regras alternativas

Uma regra de status acrescenta um estado `working`, `waiting` ou `done` quando um programa de terminal emite informações
suficientes para identificar o andamento dele. Os arquivos de regras contêm JSON e não podem executar comandos. Os terminais do navegador e o Deskway Shell
mostram um anel de execução, uma marca de conclusão ou uma marca de atenção a partir desses estados. Consulte
[Grupos de terminais](overview.md#terminal-groups) para ver os indicadores dos grupos e das linhas.

<a name="rule-files"></a>

## Arquivos de regras

Coloque arquivos `*.json` em `status-rules`, na pasta de configuração do host. O host carrega os arquivos na inicialização.

| Host | Pasta padrão |
| --- | --- |
| Serviço do Windows | `%ProgramData%\Deskway\status-rules` |
| Host independente do Windows | `%APPDATA%\Deskway\status-rules` |
| macOS | `~/Library/Application Support/Deskway/status-rules` |
| Linux | `$XDG_STATE_HOME/deskway/status-rules` ou `~/.local/state/deskway/status-rules` |

Quando `DESKWAY_HOME` está definido, a pasta é `$DESKWAY_HOME/status-rules`.

O build do host incorpora todos os arquivos JSON de `host/status-rules/`. Para adicionar uma regra integrada, basta
adicionar o arquivo JSON dela a esse diretório. Um arquivo do usuário com o mesmo `id` substitui a regra integrada correspondente. Os arquivos do usuário são lidos em
ordem de nome. Cada arquivo inválido é ignorado e registrado no log durante a inicialização.

Os IDs das regras incorporadas `claude-code` e `codex` podem ser substituídos por padrões verificados
localmente. No Claude Code, defina `preferredNotifChannel` como `iterm2` para receber notificações OSC 9.
No Codex, ative `tui.notifications` para receber notificações no terminal. A entrega das notificações depende
do programa e do foco do terminal. O Deskway lê os sinais que a CLI emite.

A predefinição do Claude Code reconhece títulos rotativos, o retorno a um título de repouso conhecido após o
trabalho e avisos explícitos de permissão e de entrada. A do Codex usa o indicador giratório de atividade, o aviso explícito Agent turn complete após o trabalho, os dois
quadros de título Action Required e notificações específicas de aprovação e de pergunta. A parada do indicador giratório
do Codex, por si só, limpa o indicador de execução sem confirmar a conclusão.

<a name="version-1"></a>

## Versão 1

Este exemplo descreve um programa que escreve um título e envia um aviso quando precisa de entrada.

```json
{
  "version": 1,
  "id": "build-runner",
  "name": "Build Runner",
  "detect": { "process": ["build-runner"] },
  "states": [
    { "when": { "notice": { "contains_any": ["Approval required"] } }, "state": "waiting" },
    { "when": { "title": { "prefix_any": ["Build Runner compiling"] } }, "state": "working" },
    { "when": { "title": { "prefix_none": ["Build Runner compiling"] } }, "after": "working", "state": "done" }
  ]
}
```

- `id` usa de 1 a 64 letras ASCII minúsculas, dígitos ou hífens. `name` é o nome de exibição, com até
  64 caracteres.
- `detect.process` aceita até 32 nomes de processo, cada um com até 64 caracteres. Um nome corresponde ao
  nome base do arquivo executável, sem diferenciar maiúsculas de minúsculas. No Windows, o host verifica os processos
  ativos do job do terminal, exceto o próprio shell, e resolve os nomes com um único snapshot de processos por ciclo.
  A associação se mantém mesmo após o encerramento de um iniciador intermediário. No macOS e no Linux, o host verifica
  o grupo de processos em primeiro plano do PTY. A amostragem ocorre no máximo uma vez por segundo enquanto um terminal tiver
  produzido saída nos últimos dez segundos ou tiver uma regra ativa. A regra se desvincula quando o último
  processo correspondente sai. Um resultado não lido pode continuar visível.
- No macOS e no Linux, o campo opcional `version_dir` em `detect` corresponde ao sufixo do diretório pai do
  executável quando o executável tem um nome de versão (por exemplo, `builder/versions/2.3.1`).
  Especifique `builder/versions` com componentes separados por barra. O nome amostrado e o nome de arquivo
  resolvido precisam corresponder. Uma substituição que mantém um nome de processo existente herda o diretório de versão dele,
  a menos que defina o próprio. Uma lista de processos vazia continua desativando a regra.
- Cada condição `when` pode usar `title` (OSC 0/2), `notice` (OSC 9/777) e `bell`
  (`true` ou `false`). Todos os campos de uma condição precisam corresponder. Cada aviso é considerado uma única vez pela
  regra ativa. O texto dele permanece visível até o alerta ser limpo.
- `title` e `notice` aceitam, cada um, um entre `prefix_any`, `contains_any` e `equals_any`. A correspondência é
  literal e diferencia maiúsculas de minúsculas. Use até 32 strings por matcher e até 64 caracteres por string.
- Um matcher de título também pode usar `prefix_none`, que exige um título que não comece com nenhuma das
  strings listadas. O campo opcional `after` restringe uma transição ao estado anterior indicado. Uma regra
  pode usar `after: "working"` para marcar como concluído um indicador giratório parado, deixando o título ocioso
  inicial sem estado.
- Use até 32 entradas em `states` por arquivo. A primeira transição correspondente define `working`, `waiting`,
  `done`, `error` (resultado com falha) ou `idle`. Uma transição de espera pode especificar um `reason`
  opcional: `permission`, `question` ou `auth`. `idle`
  limpa o estado exibido pelo plugin e omite `status` da linha do terminal. Um
  `detect.process` vazio desativa a regra. Os arquivos podem ter até 256 KiB.
