# Segurança

[English](../security.md) · [简体中文](../zh-Hans/security.md) · [繁體中文](../zh-Hant/security.md) · [日本語](../ja/security.md) · [Deutsch](../de/security.md) · [Español](../es/security.md) · Português (Brasil)

Como o Deskway protege contas, computadores, sessões e clientes de IA: derivação de chaves a partir da senha, admissão autenticada de sessões, revogação de acesso e os limites conhecidos do modelo de confiança.

<a name="accounts-and-computer-keys"></a>

## Contas e chaves dos computadores

A senha de uma conta concede acesso a essa conta. Entre no computador para registrá-lo e em um navegador para controlá-lo. Escolha uma senha de pelo menos oito caracteres, com letras e números. Cada conta tem um salt aleatório fixo. O cliente normaliza a senha para NFC, codifica-a em UTF-8 e deriva as chaves com 600.000 iterações de PBKDF2-HMAC-SHA256 e rótulos HKDF distintos. O login envia a prova para a origem autenticada. O endpoint HTTPS de loopback de um hub usa o nome `.local` fixado pela autoridade certificadora TLS desse hub. O Host verifica a impressão digital raiz do hub e a conexão TLS antes de enviar a prova. O servidor armazena o verificador SHA-256 dela.

Cada computador armazena a própria chave, derivada da raiz de host da conta e dos IDs da conta e do computador. Ele também armazena o token de registro e a chave que usa para se identificar perante os clientes MCP. Um navegador guarda as raízes de host e de IA da conta como chaves não extraíveis, vinculadas ao login e à época da senha. Uma página que carregou essas chaves pode encerrar esse login usando o próprio identificador de revogação, inclusive quando detecta que os dados armazenados do site foram apagados.

<a name="session-admission"></a>

## Admissão de sessões

O computador verifica primeiro a opção local de acesso remoto e o status do registro. O MAC
`offer-v4` do navegador abrange a conta, o computador, a época da senha, o login, a sessão, o nonce de uso único do host,
o identificador da página e o digest do SDP da oferta. O `answer-v4` do computador acrescenta o digest da resposta.
Cada lado verifica a prova antes de confiar no outro. O controle da área de trabalho só pode ser concedido
dentro dessa sessão autenticada, depois que o navegador o solicita no canal de controle.
Desativar o acesso remoto, remover um dispositivo ou alterar a senha encerra todo o acesso afetado ao
espaço de trabalho e à área de trabalho. Uma reinicialização ICE mantém a identidade DTLS. O WebRTC criptografa
a mídia e a entrada.

**Meus dispositivos** pode revogar um login específico. Um computador acessível encerra todas as sessões de área de trabalho e de espaço de trabalho desse login e limpa as transferências preparadas. Uma sessão estabelecida pode continuar durante uma interrupção da sinalização. Ao reconectar, o computador verifica o status do registro, aplica as revogações e sincroniza a fila antes de aceitar novas sessões.

No Windows, o acesso remoto também exige um painel conectado que pertença ao usuário conectado no
console. Entre localmente e abra o painel do Deskway para restaurar o acesso. O serviço de rede
identifica o painel pela conta e pela sessão do Windows. Sair da conta ou perder o painel encerra todas as sessões
remotas e retira novos acessos, prévias, status do sistema e leituras remotas de auditoria. Somente LocalSystem pode
consultar a presença do painel no pipe da interface. Somente administradores e SYSTEM podem enviar ao serviço de rede
os controles personalizados dele.

Um computador Windows ou macOS bloqueado ainda pode admitir uma conexão de espaço de trabalho. A verificação da
senha do computador concede Terminal e Arquivos ao login autenticado do navegador para o bloqueio atual
e o usuário do espaço de trabalho conectado, inclusive ao reconectar. O host mantém a verificação somente
na memória. Ela expira ao desbloquear a tela, trocar de usuário ou sair da conta, ao parar o host, ao revogar o login,
ao alterar a senha da conta Deskway ou quando o acesso remoto é desativado. Com **Acesso com a tela
bloqueada** ativado no Deskway Host (a opção vem desativada por padrão), o host dispensa essa verificação para
os navegadores admitidos do usuário do espaço de trabalho conectado. A área de trabalho continua bloqueada, e as sessões de IA
não são afetadas.

<a name="password-change-and-recovery"></a>

## Alteração e recuperação de senha

Alterar a senha revoga os logins de navegador e retira os clientes de IA. Um computador aplica em ordem as alterações de chave criptografadas que estão na fila, grava cada atualização no disco e só então a confirma. Ele consegue se atualizar mesmo após várias alterações feitas enquanto estava offline. Remova um computador perdido antes de alterar a senha. Usar um link de redefinição revoga os mesmos acessos e exige entrar localmente em cada computador.

<a name="ai-clients"></a>

## Clientes de IA

Uma pessoa digita o código de 16 caracteres exibido por um cliente de IA local ou aprova um aplicativo MCP remoto via OAuth em um navegador conectado. O navegador autentica a aprovação e cria autorizações por computador. Uma sessão de IA exige uma autorização ativa, uma assinatura da chave P-256 do cliente e **Permitir controle por IA** ativado no computador. O acesso de administrador é uma permissão separada. Os clientes MCP verificam a chave de transporte do computador com fixação no primeiro contato.

Para um cliente local, o navegador vincula a aprovação à chave que recebeu primeiro e compara o
código digitado com os primeiros 80 bits do hash SHA-256 com separação de domínio dessa chave. Se a chave mudar,
é preciso negar a solicitação e entrar novamente.

Instalar ou reinstalar um cliente de IA local exige confiar no servidor que fornece o
programa. Após a instalação, somente uma reinstalação deliberada pode substituir esse programa.

Um dispositivo de IA admitido pode compartilhar o computador com até sete outros dispositivos de IA. Remover um
cliente ou a perda da autorização dele encerra a sessão desse dispositivo. O painel também pode desconectar uma única
sessão. Desativar a IA ou pressionar Interromper encerra todas as sessões de IA nesse computador. Os IDs de chamador no
link do proxy identificam as janelas para coordenar tela e entrada. A autorização continua
vinculada à sessão do dispositivo.

Quando alguém interrompe o controle por IA no computador, o host cria e salva um novo nonce de retomada.
Toda ativação assinada precisa incluir esse nonce até que a próxima interrupção o substitua. Se não for possível
salvá-lo, o host mantém a IA interrompida na memória, exibe um aviso no painel e tenta novamente quando o status mudar.

<a name="limits"></a>

## Limitações

- Uma cópia do banco de dados do servidor permite tentativas offline de adivinhar senhas. Um servidor que entrega uma página web modificada pode capturar a senha digitada nela.
- Quem tem a senha antiga e uma alteração de chave pendente consegue derivar a nova chave daquele computador. Quando alguém conhece a senha antiga, a rotação automática depende de o servidor gravar e entregar a atualização correta.
- O MCP remoto mantém as chaves privadas da IA no servidor. Um servidor comprometido que tenha uma dessas chaves pode reutilizar um registro de aprovação removido, dentro do escopo dessa autorização.
- No modo de serviço local, o servidor pode ler o estado do computador em que é executado. Um servidor independente mantém esse estado em outro computador.
- Os nomes dos computadores, as prévias de 480 pixels e os registros de auditoria da IA podem ser lidos pelo servidor. As provas de senha e as chaves dos computadores protegem a admissão de sessões, mas o servidor continua controlando o roteamento e pode interromper o acesso.
- No Windows, um administrador autoriza o login do Host. O instalador não é assinado.
- Para enviar notificações, o servidor fica sabendo quais terminais aguardam uma resposta ou têm um resultado não lido, pelo ID, nunca pelo nome ou pela saída. Com **Também com o Deskway fechado** ativado, a notificação passa pelo serviço de push do navegador, que vê o endereço do servidor, o horário e uma mensagem criptografada para aquele navegador. O Web Push usa apenas os serviços push do Google, da Apple, da Mozilla e da Microsoft.
- Se configurar um webhook, o servidor enviará o número e o estado do terminal ao endereço HTTPS público que você escolher. O nome e a saída do terminal ficam de fora. Proteja o arquivo de estado do servidor e os backups, pois contêm a URL do webhook e as chaves de push.
