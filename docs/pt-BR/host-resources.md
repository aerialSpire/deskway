# Uso de recursos do host

[English](../host-resources.md) · [简体中文](../zh-Hans/host-resources.md) · [繁體中文](../zh-Hant/host-resources.md) · [日本語](../ja/host-resources.md) · [Deutsch](../de/host-resources.md) · [Español](../es/host-resources.md) · Português (Brasil)

Quanto o host consome em cada sistema, medido em 27/11/2026 no commit `c3c6867` (builds de
versão). Apenas o host foi medido: o servidor e o navegador rodaram ao lado dele e não entram
na conta. A área de trabalho virtual do Linux e os [dispositivos conectados a um computador](devices.md) ainda não existiam
e não estão nesses números.

<a name="how-it-was-measured"></a>

## Como a medição foi feita

Cada host rodou em primeiro plano, com perfil e diretório pessoal próprios, registrado em um
servidor no mesmo computador, e um Chrome headless em um computador Windows conduziu uma sessão
por fases fixas:

1. online e ocioso, 60 s;
2. a área de trabalho, **Mais nítida** (2 quadros por segundo solicitados), 60 s, e depois **Mais fluida** (24), 60 s, em uma
   janela de 1440×900; a tela em si ficou praticamente parada;
3. 30 s ocioso após sair da área de trabalho;
4. o terminal imprimindo 400.000 linhas o mais rápido que o shell consegue, seguido de 20 s ocioso;
5. Arquivos: envio de um arquivo de 32 MiB, seguido do download dele (SHA-256 conferido na chegada);
6. 60 s ocioso após sair.

Uma vez por segundo, um amostrador leu a memória e o tempo total de CPU do host. A CPU é expressa em porcentagem de um
núcleo, como média da fase. No Windows, os valores são a soma de todos os processos do host (o
processo de rede, o agente da área de trabalho e o processo de arquivos); o macOS e o Linux executam um único processo.

| | Windows | macOS | Linux |
|---|---|---|---|
| Computador | Windows 11, GPU AMD (H.264 por hardware) | Mac mini, Apple M1, 16 GB, macOS 27 | Ubuntu 24.04 no WSL 2, no computador Windows |
| Métrica de memória | conjunto de trabalho (bytes privados) | residente (consumo físico) | residente |

<a name="results"></a>

## Resultados

| Fase | Windows | macOS | Linux (sem área de trabalho) |
|---|---|---|---|
| Ocioso, online | 43 MB (12 MB), 0,8% | 74 MB (15 MB), 0,4% | 8 MB, 0,2% |
| Área de trabalho, Mais nítida | 172 MB (140 MB), 18% | 88 MB (22 MB), 6% | — |
| Área de trabalho, Mais fluida | 177 MB (145 MB), 23% | 89 MB (22 MB), 6% | — |
| Após a área de trabalho | 69 MB (24 MB), 0,3% | 91 MB (17 MB), 1,6% | — |
| Terminal, saída intensa | 51 MB (13 MB), 17% | 92 MB (17 MB), 7% | 15 MB, 27% (picos acima de 100%) |
| Envio de 32 MiB | 58 MB (11 MB), 22% | 92 MB (17 MB), 42% | 14 MB, 48% |
| Download de 32 MiB | 46 MB (10 MB), 20% | 92 MB (17 MB), 23% | 14 MB, 40% |
| Ocioso, ao final | 55 MB (15 MB), 0,9% | 92 MB (17 MB), 0,4% | 14 MB, 0,2% |

A memória caiu após a fase da área de trabalho. Nos três hosts, a memória ociosa ao final da execução ficou acima da leitura ociosa inicial.
A fase do terminal mede a velocidade com que cada shell imprime. O PowerShell levou 109 s para as 400.000 linhas; o zsh, 23 s; e o bash, 30 s.

<a name="known"></a>
<a name="measurement-limits"></a>

## Limitações da medição

- Os tempos de transferência ficaram de fora: eles dependem da rota de rede entre o navegador e o
  computador, não do host.
- Os valores da área de trabalho valem para uma tela parada; uma imagem em movimento custa mais para codificar.
- No macOS, um segundo host, instalado, rodava no mesmo Mac e não foi incluído.
