# Clientes de IA

[English](../ai-clients.md) · [简体中文](../zh-Hans/ai-clients.md) · [繁體中文](../zh-Hant/ai-clients.md) · [日本語](../ja/ai-clients.md) · [Deutsch](../de/ai-clients.md) · Español · [Português (Brasil)](../pt-BR/ai-clients.md)

Deskway permite que los clientes de IA compatibles con el [Model Context Protocol](https://modelcontextprotocol.io)
usen tus [dispositivos](devices.md) como herramientas: equipos, teléfonos, tabletas, emuladores y simuladores.
Pueden ver la pantalla, usar el mouse, el teclado y la pantalla táctil,
ejecutar comandos, leer y escribir archivos, y abrir y cerrar aplicaciones. Funciona con Claude Code, Codex,
ChatGPT y otros clientes MCP.

Abre **Mis dispositivos → Agregar un cliente de IA** y elige cómo se conecta la aplicación de IA.

| Opción | Dónde se ejecuta Deskway | Qué copiar |
|---|---|---|
| **Instalación local** · MCP por stdio | Instala `deskway` en el equipo donde se ejecuta tu cliente de IA. Inicia sesión como uno de los dispositivos de tu cuenta. | **Copiar prompt de instalación** |
| **Conexión remota** · MCP por HTTPS | Tu servidor Deskway ejecuta el perfil del cliente. Una aplicación de IA compatible con MCP remoto se conecta directamente por HTTPS. | **Copiar dirección MCP** |

Codex admite ambas opciones.

<a name="safeguards"></a>

## Medidas de protección

Al cambiar la contraseña se revoca el acceso de los clientes de IA locales y remotos. Después de iniciar sesión con la nueva contraseña, vuelve a aprobar los clientes. Cada equipo comprueba la autorización del cliente y el acceso del dispositivo al que va dirigida la llamada.

Un cliente de IA local inicia sesión con su propia clave de dispositivo. Lo apruebas desde un navegador con la sesión iniciada
escribiendo el código de 16 caracteres que muestra. El servidor solo acepta nuevos inicios de sesión de IA locales
durante los 10 minutos posteriores a hacer clic en **Copiar prompt de instalación**. Las aplicaciones remotas usan la aprobación
en el navegador que se describe más abajo.

La aprobación por sí sola no da acceso a ningún dispositivo. El control por IA está desactivado en todos los dispositivos hasta que
eliges un nivel para cada uno en **Permitir control por IA**, junto a su nombre en **Mis dispositivos** o en la tarjeta de IA
de la página de detalles del dispositivo. El nivel define qué pueden hacer los clientes
de IA: **Ver**, **Básico** o **Completo** ([qué permite cada nivel](devices.md#access)). Cada llamada se comprueba con él,
también en las sesiones que ya están abiertas. Hasta ocho dispositivos de IA
pueden usar un equipo a la vez, junto a una persona. El navegador y el host muestran quién está conectado.
En el panel del host, **Desconectar** finaliza una sesión de IA y **Detener el control por IA** las finaliza todas.
Para volver a habilitar el control, vuelve a elegir un nivel en el mismo lugar.
Cada equipo guarda su propio registro de la actividad de IA, con las llamadas a los teléfonos y simuladores que
ofrece. Consúltalo en la página de detalles del dispositivo o
con la herramienta `audit_read`.

En un equipo, **Completo** incluye derechos de administrador y pide confirmación al elegirlo. Un equipo que ya estaba en
**Completo** sin ellos los obtiene al elegir **Completo** de nuevo. En Windows,
el usuario con la sesión iniciada debe ser administrador. En un Mac, cada uso debe confirmarse en el propio
Mac. Los hosts Linux ejecutan los comandos y las operaciones de archivos como el usuario del host y rechazan la elevación de privilegios.
En Linux, `run` y `proc_start` con un comando usan `$SHELL -lc`. Un `proc_start` interactivo
usa `$SHELL -l`. El shell predeterminado es `/bin/sh` cuando `SHELL` no está definido. Para los comandos, Deskway
agrega a PATH los directorios que agrega el shell interactivo del usuario del host. Un perfil de inicio de sesión que
restablece PATH, como el de Debian, los descarta.

<a name="requirements"></a>

## Requisitos

- Para una conexión local, la máquina de la IA debe ejecutar Windows (x64 o ARM64), macOS (Apple silicon o
  Intel) o Linux (x64 o ARM64). En Linux, los binarios publicados requieren glibc 2.35 o posterior, OpenSSL
  3.0 y certificados de CA. Debian 12 y Ubuntu 22.04 o posterior los incluyen. Ejecuta `deskway` con
  tu propio usuario.
- Las versiones del servidor para Linux incluyen los programas de cliente de IA para Windows x64, macOS y Linux. Se puede compilar por separado un programa nativo para Windows ARM64. Un administrador puede
  proporcionar sus propios archivos como se describe en [Autoalojamiento, paso 5](self-hosting.md#5-ai-client-programs).
- Los equipos que se van a controlar ejecutan una versión actual de Deskway Host. Un equipo con una versión
  anterior muestra “Esta versión de Deskway Host es demasiado antigua para el control por IA. Actualízala para usarlo.”

<a name="connect-an-ai-client-with-a-local-install"></a>

## Conectar un cliente de IA con una instalación local

1. En el navegador, abre **Mis dispositivos** y elige **Agregar un cliente de IA**.
2. Haz clic en **Copiar prompt de instalación** y pega el prompt en tu cliente de IA. Al copiarlo se abre el plazo de 10 minutos
   para nuevos inicios de sesión de IA.
3. El cliente de IA sigue el prompt por su cuenta. Descarga de tu servidor el programa `deskway` para su
   sistema, comprueba su hash SHA-256 y ejecuta `deskway login`, que muestra un código de
   aprobación. Después agrega `deskway mcp` como servidor MCP.
4. Cuando aparezca la solicitud en el navegador, pega o escribe el código en **Código que muestra el cliente
   de IA** para habilitar **Aprobar**.
5. En **Mis dispositivos**, elige un nivel junto al nombre de cada dispositivo que pueda usar la IA.

El cliente conectado aparece en **Mis dispositivos** como **Cliente de IA local**. Para configurarlo manualmente, elige
**Instalación local** y abre **Conectar manualmente, sin el prompt**. Ahí encontrarás la descarga para cada
sistema y los comandos que se describen más abajo.

<a name="connect-a-remote-application"></a>

## Conectar una aplicación remota

1. Abre **Mis dispositivos → Agregar un cliente de IA → Conexión remota** y haz clic en **Copiar dirección MCP**.
   La dirección HTTPS que termina en `/mcp` es la que debes conservar para futuras conexiones.
2. Introduce esa dirección en tu aplicación de IA e inicia la conexión desde allí. La aplicación abre en tu navegador una página
   de aprobación de Deskway válida solo para este inicio de sesión.
3. En el equipo donde iniciaste la conexión, usa un navegador con la sesión de Deskway iniciada. Comprueba el nombre de la aplicación y la dirección de devolución de llamada antes de hacer clic en **Aprobar**.
   Si la página se abre en un navegador sin sesión iniciada, usa **Copiar enlace de la página** para abrirla en un navegador
   de confianza del mismo equipo. Usa **Cancelar** para denegar el acceso.

Cuando la dirección de devolución de llamada es una dirección de bucle invertido, como `127.0.0.1:3123` o `[::1]:3123`,
el navegador envía la aprobación a un programa del mismo equipo que
el navegador. Apruébala ahí solo si iniciaste la conexión desde ese equipo.

Una aplicación aprobada tiene una sola entrada **App remota · HTTPS** en **Mis dispositivos**, aunque inicies
sesión en ella desde varios dispositivos. Abre su menú y elige **Quitar** para cerrar todas sus sesiones. Una cuenta
puede conectar hasta 32 aplicaciones remotas. Para configurar el servidor, consulta
[Autoalojamiento](self-hosting.md#remote-mcp).

<a name="connection-progress-and-diagnostics"></a>

### Progreso de la conexión y diagnóstico

Abre **Mis dispositivos → Agregar un cliente de IA → Conexión remota** para ver el último intento que Deskway
registró para tu cuenta. El registro comienza cuando un navegador con la sesión iniciada visita una página de aprobación activa.

| Progreso | Qué registró Deskway |
|---|---|
| Esperando aprobación | Un navegador con la sesión iniciada abrió la página de aprobación. |
| Aprobado | Deskway emitió un código de inicio de sesión válido durante dos minutos. |
| Código caducado | Deskway emitió el código y la aplicación no lo canjeó a tiempo. |
| Sesión iniciada | La aplicación canjeó el código por un token. |
| Conectado | Deskway recibió la primera solicitud autenticada de la aplicación a `/mcp`. |
| Cancelado, con error o solicitud caducada | La aprobación se canceló, devolvió un error o la solicitud de aprobación caducó. |

Deskway no puede saber qué equipo abrió el navegador, si había un agente de escucha para la devolución de llamada en ejecución
ni si la aplicación descubrió alguna herramienta. El progreso se guarda en la memoria del servidor y empieza vacío
tras reiniciar el servidor.

**Copiar diagnóstico** incluye el origen de Deskway y la dirección MCP, la etapa, el nombre de la aplicación,
los agentes de usuario del cliente y del navegador, el código de error y su explicación cuando están disponibles, el host y el
puerto de devolución de llamada, si es de bucle invertido, y las marcas de tiempo en UTC. Excluye el enlace de aprobación, la clave de la solicitud,
la ruta y la consulta de la devolución de llamada, el código de autorización, el estado de OAuth, los tokens, las cookies, las claves de dispositivo y la
contraseña de la cuenta.

Los errores de OAuth pueden incluir un `error_description` con la causa y lo que hay que revisar. Por ejemplo,
un `invalid_request` puede indicar que `resource` se envió más de una vez.

<a name="client-setup-notes"></a>

### Notas de configuración por cliente

- **Codex, local.** Después de instalar Deskway e iniciar sesión, ejecuta
  `codex mcp add deskway -- /full/path/to/deskway mcp`.
- **Codex, remoto.** Ejecuta `codex mcp add deskway --url https://desk.example.net/mcp`.
  Para volver a iniciar sesión, ejecuta `codex mcp login deskway`.
- **Claude Code, remoto.** Ejecuta
  `claude mcp add --transport http deskway https://desk.example.net/mcp`.
- **ChatGPT en la web.** Agrega un conector o una aplicación personalizados con la dirección MCP y OAuth. Si
  se te pregunta cómo registrar el cliente, elige el registro dinámico de clientes (DCR). Deskway todavía
  no funciona con el documento de metadatos de cliente (CIMD) de ChatGPT.

<a name="manual-setup"></a>

## Configuración manual

En **Agregar un cliente de IA → Instalación local**, abre **Conectar manualmente, sin el prompt**.
Descarga del servidor el archivo para tu sistema y verifica su SHA-256. Guárdalo en tu carpeta
de usuario como `deskway` (`deskway.exe` en Windows). En macOS y Linux, hazlo ejecutable con
`chmod +x /full/path/to/deskway`. Haz clic en **Copiar prompt de instalación** y usa la ruta completa para iniciar sesión
en un plazo de 10 minutos:

```sh
/full/path/to/deskway login --server https://desk.example.net --user me --name "Local AI client"
```

El comando muestra un código de aprobación y termina. Escribe el código y aprueba la solicitud en el
navegador; después ejecuta `/full/path/to/deskway login --wait`, que termina en cuanto se aprueba la solicitud.
A continuación, agrega
`deskway mcp` a la configuración MCP de la aplicación con su ruta completa:

```json
{ "command": "/full/path/to/deskway", "args": ["mcp"] }
```

Para confirmar la configuración, ejecuta `deskway devices`. Enumera los dispositivos de la cuenta e indica, para cada uno,
si el control por IA está activado y en qué nivel.

<a name="commands"></a>

## Comandos

| Comando | Qué hace |
|---|---|
| `deskway login URL --user NAME [--name NAME]` | Inicia sesión en esta máquina. Para un [servidor local](self-hosting.md#local-mode), usa la dirección fijada completa. Un navegador aprueba el inicio de sesión. |
| `deskway logout [--forget]` | Cierra la sesión. `--forget` también elimina la clave del dispositivo |
| `deskway mcp` | El servidor MCP que inicia un cliente de IA (stdio) |
| `deskway gateway --listen IP:PORT` | Sirve MCP por HTTP en la interfaz de bucle invertido para clientes de IA remotos |
| `deskway gateway --listen unix:PATH` | Sirve MCP por HTTP en un socket Unix privado en Linux y macOS |
| `deskway devices` | Enumera en JSON los dispositivos de la cuenta: tipo, host, acceso, nivel de IA y las herramientas que le faltan a cada uno |
| `deskway call DEVICE TOOL [JSON] [--save FILE]` | Realiza una llamada a una herramienta, como lo haría un cliente de IA. `--save` guarda la imagen de una captura de pantalla en un archivo |
| `deskway screenshot DEVICE FILE` | Guarda una captura de pantalla |
| `deskway run DEVICE COMMAND` | Ejecuta un comando |
| `deskway open DEVICE APP` | Abre una aplicación |
| `deskway install DEVICE PATH` | Instala una aplicación en un teléfono, emulador o simulador |
| `deskway type DEVICE TEXT`, `deskway key DEVICE KEYS` | Escribe texto o pulsa teclas |
| `deskway copy-to DEVICE FROM TO`, `deskway copy-from DEVICE FROM TO` | Copia un archivo a un dispositivo o desde él |

Los comandos de dispositivo son formas cortas de `deskway call` y terminan con el estado 1 cuando la llamada falla.
En [Dispositivos](devices.md#from-the-command-line) hay un ejemplo con un teléfono, que explica de qué máquina es
cada ruta.

De forma predeterminada, los clientes de IA que usan el mismo perfil de Deskway comparten un proxy y un vínculo con cada
equipo en uso. Una pasarela iniciada con `--own-proxy` tiene su propio proxy y sus propios vínculos.

`deskway` guarda su inicio de sesión en `%LOCALAPPDATA%\Deskway\cli` en Windows y en
`~/Library/Application Support/Deskway/cli` en macOS. En Linux usa
`$XDG_STATE_HOME/deskway/cli` cuando `XDG_STATE_HOME` es una ruta absoluta y, si no, `~/.local/state/deskway/cli`.
Define `DESKWAY_CLI_HOME` para usar otra carpeta. En Linux, la carpeta de estado tiene el modo
`0700` y `device.json` contiene la clave del dispositivo sin sellar con el modo `0600`.

<a name="serve-mcp-over-http"></a>

## Servir MCP por HTTP

Ejecuta la pasarela para un cliente MCP remoto que se conecta por HTTPS. Primero inicia sesión con
`deskway` y apruébalo; después inicia la pasarela con el mismo usuario y el mismo perfil:

```sh
deskway gateway --listen 127.0.0.1:8765
```

La pasarela sirve Streamable HTTP en `http://127.0.0.1:8765/mcp`. También puede escuchar en
`[::1]`. Cualquier proceso local puede llegar a este agente de escucha. Antes de ofrecer acceso remoto, coloca delante un servidor HTTPS
con autenticación y limita el cuerpo de las solicitudes a 2 MiB antes de reenviarlas.
Cualquiera que pueda llegar a la pasarela puede actuar como ese cliente de IA de Deskway aprobado. Si el servidor
de delante conserva el encabezado Host público, define `--public-host mcp.example.net` (incluye el puerto HTTPS
si no es el predeterminado). Si un llamador envía un encabezado Origin, su origen debe coincidir con la
autoridad HTTP local de la solicitud o con la autoridad HTTPS pública configurada.

En Linux y macOS, un supervisor que se ejecute con el mismo usuario puede conectarse mediante un socket Unix:

```sh
mkdir -m 700 "$HOME/deskway-gateway"
deskway gateway --listen "unix:$HOME/deskway-gateway/mcp.sock" --own-proxy
```

Usa una ruta de socket absoluta en un directorio existente que pertenezca al usuario de la pasarela y no tenga
permisos para el grupo ni para otros. La pasarela crea el socket con el modo `0600`. En macOS, además, el
directorio no debe tener listas de control de acceso extendidas. Envía las solicitudes HTTP a `/mcp` a través del
socket. Los permisos de Unix controlan el acceso, y la pasarela no comprueba `Host` ni `Origin`
en este agente de escucha. Windows no ofrece la forma `unix:`.

Con `--own-proxy`, la pasarela ejecuta su propio proxy en el mismo proceso. Un supervisor debe
iniciarla con una canalización en stdin y mantener abierto el único extremo de escritura mientras quiera que la
pasarela siga en ejecución. Cerrar la canalización o salir detiene la pasarela. En Unix, `SIGTERM` y `SIGINT`
también la detienen. La pasarela elimina su socket al salir de forma ordenada. El inicio falla si la ruta del socket
ya existe. Tras una salida forzada, como `SIGKILL`, el supervisor debe confirmar que el
proceso de la pasarela ha terminado y eliminar el archivo de socket antes de reiniciarla.
Usa un perfil distinto si otros clientes de Deskway necesitan su proxy compartido al mismo tiempo.

La pasarela escribe una línea de disponibilidad en stderr cuando empieza a servir HTTP. Su forma es
`Gateway listening at http://IP:PORT/mcp` para TCP, con la dirección y el puerto reales, o
`Gateway listening at unix:PATH` para un socket Unix. Un error de inicio termina con un código distinto de cero y
un mensaje de error en stderr. Si `deskway logout` borra el inicio de sesión del perfil o el proxy propio no puede renovarlo,
la pasarela libera sus vínculos e informa del error en stderr. Termina con el estado 3
cuando el inicio de sesión ya no existe. Tras una salida
forzada, su sesión de IA termina cuando el equipo detecta la pérdida del vínculo.

La pasarela sirve MCP `2025-06-18` y `2025-11-25` con el protocolo de enlace de inicialización, y
`2026-07-28` con metadatos por solicitud y `server/discover`. Las solicitudes son independientes de
la conexión HTTP y las respuestas usan JSON. La pasarela ofrece `2025-11-25` a los clientes que
solicitan durante la inicialización la revisión `2025-03-26`, que no es compatible. Los clientes pueden usar la
revisión ofrecida si la admiten. La pasarela admite una identidad aprobada por proceso.
Usa directorios `DESKWAY_CLI_HOME` y procesos distintos para identidades distintas.

La pasarela HTTP usa solicitudes sin estado. Las solicitudes que pasan por un mismo perfil comparten un llamador.
Cada conexión `deskway mcp` tiene su propio llamador, aunque comparta un dispositivo de IA y un proxy
con otras ventanas.

El equipo mantiene una sesión de IA mientras una llamada a una herramienta espera respuesta. Esa sesión termina
tras 10 minutos sin llamadas a herramientas, respuestas de herramientas ni tráfico de túnel. El proxy compartido también
la finaliza cuando se desconecta su último cliente o cuando llamas a `release`. La pasarela ofrece
las mismas anotaciones de herramientas que `deskway mcp`. Usa stdio para `copy_to`, `copy_from`, `tunnel`,
`tunnel_list` y `tunnel_close`, que usan rutas o puertos de la máquina donde se ejecuta Deskway.

El uso y los diagnósticos de la CLI, así como los mensajes de error JSON-RPC y los errores de herramientas de la pasarela,
están en inglés.

<a name="remote-call-limits"></a>

### Límites de las llamadas remotas

- `--call-timeout-seconds` es de 240 segundos de forma predeterminada, incluido el tiempo de conexión con el
  equipo. El proxy descarta las llamadas que siguen en cola al llegar el plazo. Una llamada ya enviada puede
  surtir efecto después del tiempo de espera. Comprueba el resultado antes de volver a intentarlo. La pasarela nunca
  repite una llamada cuando se cierra la conexión.
- `--max-result-chars` es de 150 000 caracteres de JSON serializado del resultado de la herramienta de forma predeterminada. El
  mínimo es de 512 caracteres, para dejar espacio a un error de límite. Un resultado mayor se rechaza
  por completo. Pide menos datos cuando la herramienta lo permita, o pide al operador de la pasarela que aumente el
  límite. El vínculo con el equipo mantiene su propio límite de 1 MiB por mensaje.

Un HTTP POST puede transportar hasta 2 MiB de JSON, incluidos los metadatos de la solicitud MCP. La pasarela
atiende hasta 32 solicitudes a la vez y devuelve HTTP `503` cuando todos los espacios están ocupados.

Todas las llamadas reenviadas pueden tardar en establecer o recuperar un vínculo. Esta tabla describe las
esperas y salidas propias de las herramientas una vez lista la conexión.

| Herramientas | Tiempo y tamaño del resultado |
|---|---|
| `devices`, `device_info` | La información del directorio y del dispositivo se devuelve sin espera solicitada. El resultado crece con el número de dispositivos o pantallas. |
| `release` | El proxy libera el vínculo y devuelve una confirmación breve. |
| `audit_read` | Lee el registro de auditoría, de tamaño acotado. Una página puede superar el límite de resultado. Reduce `limit` y usa `offset` para seguir leyendo. |
| `screenshot` | La captura puede esperar hasta 15 segundos. Base64 aumenta en torno a un tercio el tamaño del JPEG, antes de sus campos JSON. Una captura de pantalla detallada puede superar el límite. Pide un `max_width` menor. |
| `wait_for` | Puede esperar hasta 60 segundos más un sondeo y una captura adicionales. Devuelve un resultado breve con el estado y los tiempos. |
| `click`, `move`, `drag`, `scroll`, `key`, `type` | Envían entrada y devuelven confirmaciones breves. |
| `gesture` | Hasta 10 dedos con 1 a 100 puntos cada uno. Se reproduce durante `duration_ms`, 400 ms de forma predeterminada y 10 segundos como máximo. |
| `run`, `proc_read`, `proc_start` | `run` puede esperar hasta 600 segundos y `proc_read` hasta 30 segundos. Usa un `wait_ms` más corto. `proc_start` espera brevemente la salida inicial. Cualquiera de ellas puede devolver una salida grande. Redirige la salida grande a un archivo y léela por partes con `fs_read`. En un dispositivo Android por ADB no existe `proc_read`, así que `run` detiene el comando cuando termina `wait_ms`. |
| `proc_write`, `proc_kill` | Envían entrada a un programa o lo detienen. La escritura puede esperar a que el programa acepte entrada. La detención espera hasta cinco segundos a que el programa termine. Ambas devuelven resultados breves. |
| `proc_list`, `fs_list` | Los registros de programas y las entradas de directorio pueden superar el límite de resultado. Si es posible, enumera una carpeta más pequeña. |
| `fs_read` | Lee hasta 256 KiB por llamada. El texto o el Base64 pueden superar el límite de resultado. Usa un `length` menor y continúa desde `next`. |
| `fs_stat`, `fs_write`, `fs_hash`, `fs_move`, `fs_delete` | Devuelven resultados breves en el uso normal. El tiempo del sistema de archivos depende del archivo, el directorio y el almacenamiento. El cálculo del hash lee todo el archivo y la eliminación recursiva recorre el árbol. |
| `clipboard_get`, `clipboard_set` | La lectura devuelve el texto del portapapeles, que puede superar el límite de resultado. La escritura devuelve una confirmación breve. |
| `windows`, `app_list`, `ui_tree` | Las listas de ventanas, aplicaciones y accesibilidad pueden superar el límite. Para `ui_tree`, pide menos niveles o nodos. |
| `window_act`, `app_open`, `app_quit`, `ui_act` | Realizan una acción y devuelven un resultado breve en el uso normal. `app_quit` puede esperar hasta cinco segundos, igual que `app_open` en un teléfono con la aplicación Deskway, hasta que la otra aplicación esté en primer plano. |
| `app_install`, `app_uninstall` | Devuelven un resultado breve cuando el dispositivo termina. Una aplicación grande tarda lo que necesite el dispositivo. |
| `logs` | Las últimas 200 líneas de forma predeterminada, 5.000 como máximo. Usa `filter` y menos `lines` si el resultado supera el límite. |
| `notifications` | La lista crece con las notificaciones que se muestran. Responder a una o borrarla devuelve un resultado breve. |
| `virtual_devices` | Crear, iniciar y borrar el contenido de un simulador puede tardar un minuto o más. |
| `copy_to`, `copy_from`, `tunnel`, `tunnel_list`, `tunnel_close` | Disponibles a través de stdio. |

<a name="updates"></a>

## Reinstalación

Reinstala el cliente de IA local solo cuando una actualización del servidor cambie la versión del protocolo. En un
navegador con la sesión iniciada, abre **Mis dispositivos → Agregar un cliente de IA**, copia el prompt de instalación y
vuelve a dárselo a tu IA. Conserva tu inicio de sesión y la clave del dispositivo, y reemplaza Deskway en su
ruta actual. Si el programa en ejecución bloquea el archivo, cambia el nombre del archivo antiguo en la misma carpeta (por ejemplo, a
`deskway.old.exe`) y guarda el nuevo con el nombre original. La entrada MCP existente
ya apunta a esa ruta. Instala o reinstala solo desde un servidor de confianza.

<a name="tools"></a>

## Herramientas

Por ejemplo, puedes pedirle a tu cliente de IA que:

- Copie Design.pdf del equipo de oficina a la carpeta Descargas de mi MacBook.
- Abra la aplicación de imágenes en el equipo de oficina y genere un paisaje de montañas azules.
- Si tu cliente de IA admite tareas programadas, ordene cada mañana a las 9 las notas de trabajo del día anterior en tu MacBook.

Las herramientas se definen en [`proto/tools.json`](../../proto/tools.json). `devices` enumera los
dispositivos de la cuenta y, en `missing_tools`, las herramientas que un dispositivo de ese tipo puede tener y a este le faltan.
`copy_to` y `copy_from` funcionan con todos los dispositivos que tienen las herramientas de archivos.

| Grupo | Herramientas | Nivel | Dispositivos |
|---|---|---|---|
| Dispositivo | `device_info` | Ver | todos |
| Registro de actividad | `audit_read` | Ver | hosts |
| Pantalla | `screenshot`, `wait_for` | Ver | todos los que tienen pantalla |
| Mouse y teclado | `click`, `move`, `drag`, `scroll`, `key`, `type` | Básico | todos los que tienen pantalla |
| Táctil | `gesture` (hasta 10 dedos) | Básico | teléfonos |
| Ventanas y aplicaciones | `windows`, `app_list` | Ver | todos los que tienen pantalla |
| | `app_open`, `app_quit` | Básico | todos los que tienen pantalla |
| | `window_act` | Básico | equipos |
| Árbol de accesibilidad | `ui_tree` | Ver | todos los que tienen pantalla |
| | `ui_act` | Básico | todos los que tienen pantalla |
| Comandos | `run` | Completo | todos menos iOS |
| Programas | `proc_start`, `proc_write`, `proc_read`, `proc_kill`, `proc_list` | Completo | hosts |
| Terminales de Deskway | `terminal_list`, `terminal_read`, `terminal_write`, `terminal_open`, `terminal_rename`, `terminal_close` | Completo | hosts |
| Archivos | `fs_list`, `fs_stat`, `fs_read`, `fs_write`, `fs_hash`, `fs_move`, `fs_delete` | Completo | todos |
| Portapapeles | `clipboard_get`, `clipboard_set` | Completo | todos los que tienen pantalla |
| Instalar aplicaciones | `app_install`, `app_uninstall` | Completo | teléfonos |
| Registro del sistema | `logs` | Completo | teléfonos |
| Notificaciones | `notifications` (enumerar, responder, borrar) | Completo | teléfonos con la aplicación Deskway |
| Simuladores | `virtual_devices` (enumerar, crear, iniciar, detener, borrar el contenido, eliminar) | Completo | un Mac con Xcode |
| Red | `tunnel` (accede desde la máquina de la IA a un puerto de la interfaz de bucle invertido del dispositivo), `tunnel_list`, `tunnel_close` | Completo | hosts |

Los hosts son los equipos y teléfonos que ejecutan Deskway por sí mismos. «Teléfonos» incluye aquí tabletas, emuladores
y simuladores. A algunos dispositivos les falta alguna herramienta de su grupo:

- **Un equipo Linux** tiene las herramientas de pantalla cuando se instala su
  [escritorio virtual](install-host-linux.md#virtual-desktop-optional). Hasta entonces, `device_info` informa una lista de
  pantallas vacía. `signed_in` es `true` para el usuario que ejecuta el host.
- **La aplicación Deskway para Android** no puede leer el portapapeles, cerrar aplicaciones, instalarlas ni leer el
  registro. Sus comandos y archivos llegan al almacenamiento del teléfono cuando se permite **Archivos** en
  la aplicación (`device_info` indica entonces la carpeta como `files`); antes, solo a las carpetas de la aplicación.
- **Un iPhone o iPad real** no tiene `run` ni herramientas de archivos, portapapeles o registro. A los simuladores solo
  les falta `run`.

Con el nivel **Básico**, `app_open` acepta el nombre de una aplicación o una dirección `http` o `https`. Las rutas y los
argumentos necesitan **Completo**. `app_install` lee un archivo del equipo que ofrece el dispositivo, así que también
necesita **Completo** en ese equipo: copia antes el archivo allí con `copy_to`. Cuando una llamada se rechaza, el error y el registro
dicen por qué: `ai_off`, `not_allowed` (el nivel no alcanza), `paused` (alguien pausó la sesión) o `in_use` (alguien usa el
teléfono por su [otra entrada](devices.md#two-entries-of-one-phone)).

`devices` indica en `in_use_by` los dispositivos de IA que usan cada dispositivo. Los archivos y el portapapeles
son compartidos. Cada llamador tiene su propia captura de pantalla más reciente. Si otro llamador actúa después de que haya empezado tu última
llamada a `screenshot`, `ui_tree` o `windows`, las herramientas de puntero, táctiles y de teclado devuelven
`screen_changed`. Toma una nueva captura de pantalla y vuelve a decidir. Las herramientas de puntero siempre necesitan un
`screenshot` más reciente, porque sus posiciones son los píxeles de esa captura. `window_act`, `ui_act`, `app_open`
y `app_quit` pueden seguir actuando sobre sus destinos con nombre.

`proc_list` muestra solo los programas conservados que iniciaron clientes de IA. Cada registro tiene `started_by`
(el nombre de quien lo inició) y `mine` (si estás usando el mismo dispositivo de cliente de IA que lo inició).
Los programas en ejecución también muestran `running_for` en segundos. Cualquier cliente de IA puede leer o detener cualquiera de
estos programas.

Los programas siguen ejecutándose cuando termina una sesión de IA. Una desconexión antes de recibir la respuesta puede dejar
desconocido el resultado de una llamada enviada. Después de reconectarte, revisa en `proc_list` los programas que iniciaste
antes de repetir el trabajo. Usa `proc_read` para obtener la salida y el código de salida. Un desplazamiento más allá del final
devuelve texto vacío y el desplazamiento final actual.

Los terminales de Deskway son los que las personas abren en la ventana Shell o en el navegador. Los programas
iniciados con `run` y `proc_start` no forman parte de ellos. `terminal_list` muestra cada terminal con el número
y el nombre que ven las personas. `terminal_read` devuelve la pantalla actual o la salida desde un desplazamiento,
sin tomar el terminal. `terminal_write` escribe en él, y el cliente de IA lo mantiene como lo haría el dispositivo
de una persona. Si otra persona lo tiene abierto, la llamada devuelve `held` hasta que se pase `take`. Esa persona
verá entonces que el cliente de IA tomó el terminal y podrá recuperarlo de la misma forma. Si quien lo tiene
escribió en los últimos 10 segundos, también hace falta `force`. La descripción de la herramienta pide a los
clientes de IA que no recuperen un terminal durante 20 segundos después de que alguien se lo quite. El terminal
vuelve a quedar libre cuando termina la sesión de IA.

`terminal_open` abre un terminal nuevo, en la carpeta que indique `cwd` si se pasa. Aparece en la lista de
terminales de las personas, que pueden tomarlo, así que sirve para trabajos que alguien quiera seguir o
continuar, como otra sesión de IA. Sigue abierto cuando termina la sesión de IA. `terminal_rename` le pone
nombre a un terminal sin tomarlo. `terminal_close` termina su shell y todo lo que se ejecuta en él; `take` y
`force` siguen las mismas reglas que en `terminal_write`. Con el equipo bloqueado, estas herramientas no están
disponibles, aunque **Acceso con el equipo bloqueado** esté activado.

<a name="troubleshooting"></a>

## Solución de problemas

| Síntoma | Qué comprobar |
|---|---|
| El inicio de sesión local se rechaza de inmediato | Vuelve a hacer clic en **Copiar prompt de instalación** en **Agregar un cliente de IA**. Los nuevos inicios de sesión locales se aceptan durante diez minutos después de copiarlo. |
| `timed out waiting for OAuth callback` | Revisa **Conexión remota**. Si la aprobación se completó y el código caducó, vuelve a empezar desde la aplicación y aprueba en ese equipo con un navegador con la sesión iniciada. |
| `invalid_client` que menciona el documento de metadatos de cliente | La aplicación se identifica con un documento de metadatos de cliente (CIMD). Deskway no pudo obtenerlo, o no incluye ninguna dirección de devolución de llamada que Deskway acepte: `https`, `http://127.0.0.1` o `http://[::1]`. Las direcciones de devolución de llamada en `localhost` no se admiten. Si la aplicación ofrece el registro dinámico de clientes (DCR), úsalo en su lugar. |
| `invalid_request` con un `resource` repetido | Revisa `error_description`. La solicitud de autorización debe enviar `resource` una sola vez, con la dirección MCP exacta que termina en `/mcp`. Quita la configuración de recurso duplicada si la aplicación la agregó automáticamente. |
| El SHA-256 no coincide | No ejecutes el archivo. Vuelve a descargarlo del servidor; si sigue sin coincidir, avisa al administrador del servidor |
| `devices` muestra un dispositivo, pero las llamadas se rechazan con `ai_off` | Elige un nivel junto al nombre del dispositivo en **Mis dispositivos**. Si alguien detuvo el control por IA en el equipo, vuelve a elegirlo allí |
| `not_allowed` | La herramienta necesita un nivel más alto que el del dispositivo. Elígelo en el mismo lugar. |
| `offline` | No se puede acceder al dispositivo o a su equipo. Si hay una entrada vinculada del mismo teléfono, el error indica cuál es. |
| `full` | El equipo tiene ocho sesiones de IA. Espera a que termine una o pide a alguien que esté frente al equipo que desconecte una. |
| Se informa que una herramienta no es compatible | Ese dispositivo no ofrece la herramienta. Llama a `devices` para ver qué herramientas le faltan. |
| Se deniega una operación de archivos | Revisa los permisos del usuario del espacio de trabajo sobre la ruta. |
