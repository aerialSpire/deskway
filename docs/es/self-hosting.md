# Autoalojamiento del servidor de Deyrion

[English](../self-hosting.md) · [简体中文](../zh-Hans/self-hosting.md) · [繁體中文](../zh-Hant/self-hosting.md) · [日本語](../ja/self-hosting.md) · [Deutsch](../de/self-hosting.md) · Español · [Português (Brasil)](../pt-BR/self-hosting.md)

Ejecuta Deyrion en tu propia infraestructura: en un servidor público con dominio, como servicio local en tu red doméstica o de oficina, o a través de una LAN virtual que une equipos situados en lugares distintos.

| Implementación | Cuándo usarla | Dónde se ejecuta Deyrion |
|---|---|---|
| [Servidor público](#quick-install) | Dispositivos en redes distintas, sin una LAN virtual | Servidor público con dominio, mediante el instalador o Docker |
| [Red local](#local-mode) | Dispositivos en la misma LAN doméstica o de oficina | Servicio local en un equipo con Windows o macOS |
| [LAN virtual](#virtual-lan) | Dispositivos en lugares distintos unidos a una misma red privada | El mismo servicio local, sin un servidor aparte |

Las dos opciones de LAN usan el modo local y necesitan una ruta WebRTC directa entre el navegador y el equipo. Deyrion sigue encargándose del inicio de sesión y los permisos.

<a name="local-mode"></a>

## Modo local

Ejecuta el servidor en un equipo de tu red doméstica o de oficina. El modo local usa conexiones
directas dentro de esa red, sin dominio, servidor público, STUN ni TURN.

En Windows y macOS, abre Deyrion Host y elige **Ejecutar servicio local**. Selecciona
**Completar configuración** y establece la contraseña de administrador en el navegador. En Deyrion Host, selecciona
**Escribir contraseña del servicio local** para iniciar sesión en este equipo. **Abrir** abre el servidor local en tu navegador predeterminado. Acepta
el aviso de certificado del sistema cuando aparezca. Al iniciarse, el servicio también activa el inicio automático y
evita la suspensión. **Detener** y el interruptor de Configuración abren la misma confirmación.
La casilla está desactivada de forma predeterminada, así que la cuenta, los equipos y la dirección local siguen disponibles
la próxima vez que inicies el servicio. Elige **Eliminar también los datos del servicio local** y
**Detener y eliminar** para borrar las cuentas, los equipos y los inicios de sesión, y cerrar la sesión de este
Host en el servidor local. Para volver a iniciarlo será necesario configurarlo de nuevo.
Antes de aplicar estos cambios, Host aparta la carpeta de datos. Si no puede moverla, los
datos y la configuración se conservan intactos. Host vuelve a intentar limpiar los archivos restantes al iniciarse.

En un equipo sin escritorio, ejecuta el servidor directamente:

```sh
deskway-server -local -listen :18499 -guide-listen :18498 -local-name "Office computer"
```

`-listen` define la dirección HTTPS. `-guide-listen` es obligatorio y define la dirección HTTP sin
cifrar de la página de configuración del certificado. Usa puertos distintos. Asigna a ambos agentes de escucha la misma
dirección privada de LAN que no sea de bucle invertido, o deja vacía la dirección delante de ambos puertos para escuchar en
todas las interfaces de la LAN. En modo local se rechaza el valor predeterminado `-listen 127.0.0.1:8080`.
`-local-name` usa de forma predeterminada el nombre de host del equipo y admite hasta 40 caracteres UTF-8.
En modo local, omite `-domain`, `-tls-cert`, `-tls-key`, `-public-ip` y `-stun`.

En el cliente web con la sesión iniciada, usa **Escanear para abrir** para compartir como código QR la dirección HTTP
sin cifrar de la guía del certificado, siempre que el servidor local tenga una dirección IPv4 privada.

También puedes abrir el nombre de host `.local` normalizado, por ejemplo `http://sean-asus.local:18498/`
para un equipo llamado `SEAN_ASUS`. La normalización convierte a minúsculas las letras ASCII y sustituye cada serie de
caracteres no admitidos por un guion. También puedes usar la IP de LAN del servidor con el mismo puerto.
Las respuestas mDNS usan las direcciones actuales de las interfaces a las que se unió al iniciarse. Reinicia el servidor
para anunciarlo en una interfaz nueva.

Compara la huella digital de la CA que muestra la guía con la del registro de inicio en el propio equipo
del servidor local. Comprueba que el certificado raíz descargado tenga la misma huella SHA-256
antes de instalarlo. Para el certificado DER, puedes usar
`openssl x509 -inform DER -in deskway-ca.crt -noout -fingerprint -sha256`. Sigue la guía
para instalar el certificado y elige **Continuar**. Si abriste la guía por la IP de LAN,
el navegador continúa a esa IP en el puerto HTTPS, aunque mDNS no esté disponible. El
navegador verifica la dirección HTTPS con la CA del servidor local. La IP de LAN, el nombre `.local` y
`localhost` por HTTPS usan la misma identidad del servidor para iniciar sesión. Al hacer copias de seguridad del servidor, conserva
`local-ca/` junto al archivo de estado para que los dispositivos sigan confiando en él.

En el panel de Deyrion Host del servidor local, usa **Completar configuración** para crear el administrador y, después, elige **Escribir contraseña del servicio local** para registrar el equipo. **Abrir** abre la página de inicio de sesión normal en el navegador.

Para unirte desde el panel de Deyrion Host, elige el servidor local en **Encontrados en esta red**.
El panel rellena **Dirección del servidor** con la dirección completa y, si hay un único resultado, lo selecciona automáticamente.
Para escribir la dirección tú mismo, usa `https://sean-asus.local:18499#ca=<64 hex digits>` con la
huella digital del registro de inicio del servidor local. Pega la dirección en **Dirección del servidor** o pásala a
`deskway-host enroll --server` y, después, escribe la contraseña de la cuenta en el equipo. Para iniciar sesión en un
cliente de IA, ejecuta `deskway login '<address>' --user me` e introduce su código en la solicitud de aprobación de
un navegador con la sesión iniciada.

Host y la CLI verifican y conservan la raíz fijada para sus propias conexiones. Cuando Host ejecuta
él mismo el servicio local en Windows o macOS, también puede agregar la raíz de ese servicio al almacén de confianza
del navegador. Aprueba el aviso del sistema al abrir su enlace de configuración o de cuenta. Host quita la
raíz que agregó cuando cierras sesión. Para abrir otro servidor local en el navegador, sigue
la guía de certificado de ese servidor.

<a name="virtual-lan"></a>

## LAN virtual

Para acceder a un equipo desde un teléfono cuando estás fuera, ejecuta el servicio local en el equipo con Windows o macOS que quieres controlar y une ambos dispositivos a la misma red virtual. No necesitas un servidor de Deyrion aparte ni un dominio público. Mantén en línea ese equipo y su cliente de red virtual.

El modo local solo acepta una conexión cuando sus dos direcciones son privadas: 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, direcciones de vínculo local o direcciones IPv6 locales únicas. Elige entre ellas un intervalo para la red virtual que no se solape con las redes existentes.

Las [direcciones IPv4 predeterminadas de Tailscale](https://tailscale.com/docs/concepts/tailscale-ip-addresses) pertenecen al [espacio de direcciones compartido](https://www.rfc-editor.org/rfc/rfc6598) 100.64.0.0/10. Ni el agente de escucha local ni el certificado intermedio local admiten este intervalo.

1. Une ambos dispositivos a una red privada, como [ZeroTier](https://docs.zerotier.com/start/).
2. Inicia el servicio local, establece la contraseña de administrador e inicia sesión en Host como se describe en [Modo local](#local-mode). Limita el acceso a la guía del certificado y al servicio HTTPS a dispositivos de confianza. Permite el tráfico UDP entre ambos extremos a través de la red virtual. No hace falta reenviar puertos públicos.
3. Abre la guía del certificado en la IP virtual del equipo y el puerto de la guía. Es posible que la detección, los nombres `.local` y los códigos QR apunten a otra dirección.
4. Antes de instalar el certificado, compara la huella digital de la CA con la que aparece en el equipo. Continúa a HTTPS, inicia sesión y ejecuta un comando en un terminal. Para verificar el acceso remoto, desactiva la Wi-Fi del teléfono y conéctate por datos móviles.

**¿Has iniciado sesión, pero no puedes conectarte?** Acceder al sitio web solo demuestra que el servicio es accesible. El modo local no tiene relé TURN, así que el navegador y Host necesitan una ruta WebRTC directa a través de la red virtual. Revisa las rutas, las reglas de acceso entre pares y los firewalls. Si no es posible una ruta directa, usa un [servidor público](#quick-install).

<a name="quick-install"></a>

## Instalación rápida

En Debian o Ubuntu con systemd, haz que el registro DNS A de tu dominio apunte a la dirección IPv4 pública
del servidor y [abre los puertos del firewall](#open-the-firewall). Con `curl` y
`ca-certificates` instalados, ejecuta esto en el servidor con tu propio dominio.

```sh
releases=https://github.com/aerialSpire/deyrion/releases &&
  page=$(curl -q -fsSL --proto '=https' -o /dev/null -w '%{url_effective}' "$releases/latest") &&
  tag=${page##*/} &&
  installer=$(curl -q -fsSL --proto '=https' "$releases/download/$tag/install-server.sh") &&
  printf '%s\n' "$installer" | sudo sh -s -- --domain desk.example.net --version "$tag"
```

El instalador consulta en DNS la dirección IPv4 pública del dominio para TURN, verifica el archivo
de la versión publicada y comprueba que el servicio instalado esté en ejecución. Si la configuración aún está pendiente, muestra un
enlace de administrador de un solo uso. Ábrelo antes de que pase una hora y sigue [Primer inicio de sesión](#7-first-sign-in-and-adding-people).
Sustituye `"$tag"` después de `--version` por la etiqueta de la versión deseada. Usa la [instalación manual](#install-by-hand) para compilar
desde el código fuente o personalizar la instalación. Para permitir que las aplicaciones se conecten directamente a la
dirección MCP de tu servidor, consulta [MCP remoto](#remote-mcp).

Los ejemplos usan los siguientes valores. Sustitúyelos por los tuyos:

| Ejemplo | Significado |
|---|---|
| `desk.example.net` | Tu dominio |
| `203.0.113.10` | La dirección IPv4 pública del servidor |
| `me` | El nombre de inicio de sesión de la primera cuenta (la de administrador) |

<a name="1-what-you-need"></a>

## 1. Requisitos

- Un servidor Linux con systemd y una dirección IPv4 pública. Los comandos siguientes son para Debian 12
  o Ubuntu 22.04 y versiones posteriores, en x86-64 (`amd64`) o ARM64 (`arm64`). Con 1 vCPU y 512 MB de RAM
  basta para unas pocas personas. El ancho de banda disponible para el relé TURN importa más que la CPU.
- Un nombre de dominio con un registro DNS `A` que apunte a esa dirección.
- El puerto TCP 443 accesible directamente en el servidor (no a través de un equilibrador de carga ni de otro
  proxy), para que el servidor pueda obtener por sí mismo su certificado de Let's Encrypt. Si ya tienes un servidor
  web en el puerto 443, consulta [Detrás de un proxy inverso](#behind-a-reverse-proxy).
- Acceso con `sudo`.

<a name="open-the-firewall"></a>

### Abrir el firewall

Permite estos puertos de entrada en el firewall de tu proveedor (grupo de seguridad) y en el
firewall del propio servidor, si hay uno activado:

| Puertos | Uso |
|---|---|
| TCP 443 | HTTPS, señalización, emisión de certificados |
| TCP y UDP 3478 | STUN y TURN |
| UDP 49160–49359 | Tráfico del relé TURN |

Con `ufw`:

```sh
sudo ufw allow 443/tcp
sudo ufw allow 3478
sudo ufw allow 49160:49359/udp
```

Después de iniciar sesión como administrador, abre **Relés** y elige **Comprobar**. Para el relé principal y cada
nodo en línea, la comprobación indica si cada agente de escucha es accesible y, si no lo es, qué puerto debes abrir.
Si al menos un agente de escucha responde, la comprobación también indica si este navegador pudo enviar
tráfico a través del relé. Si el tráfico no pasó, abre el puerto UDP de escucha del relé y el intervalo de puertos UDP
del relé. Una red que bloquea UDP para este navegador da el mismo resultado.

`getent -s dns ahostsv4 desk.example.net.` debería mostrar la dirección IPv4 pública del servidor.

<a name="install-by-hand"></a>

## Instalación manual

<a name="2-download-the-server"></a>

### 2. Descargar el servidor

Descarga el archivo para tu arquitectura y verifícalo antes de extraerlo.

```sh
sudo apt-get update && sudo apt-get install -y curl ca-certificates

tag=v0.3.0   # the release to run; see https://github.com/aerialSpire/deyrion/releases
arch=$(dpkg --print-architecture)   # amd64 or arm64
base="https://github.com/aerialSpire/deyrion/releases/download/$tag"
curl -fLO "$base/deskway-server-linux-$arch.tar.gz"
curl -fLO "$base/SHA256SUMS"
sha256sum --check --ignore-missing SHA256SUMS &&
  tar -xzf "deskway-server-linux-$arch.tar.gz" &&
  cd "deskway-server-linux-$arch"
```

Comprueba que aparezca `OK` junto al nombre del archivo antes de extraerlo. Continúa con el paso 4.

Para ejecutar el servidor en un contenedor, consulta [Ejecución en Docker](#running-in-docker).

<a name="3-or-build-the-server-from-source"></a>

### 3. O compilar el servidor desde el código fuente

Si ya descargaste una versión publicada, continúa con el paso 4. Para compilar desde el código fuente, instala Git
y [Go 1.26 o posterior](https://go.dev/dl/).

`go version` debería mostrar `go1.26` o posterior. Después, compila el servidor y reúne los mismos archivos que
contiene una versión publicada:

```sh
git clone https://github.com/aerialSpire/deyrion.git deskway
cd deskway
git checkout v0.3.0   # the release you want to run; omit to build the latest main
go build -o bin/deskway-server ./cmd/deskway-server

mkdir -p ~/deskway-server
cp bin/deskway-server deploy/systemd/deskway.service LICENSE ~/deskway-server/
cd ~/deskway-server
```

El cliente web está integrado en el binario, así que no hay nada más que implementar. También puedes compilar
en otro equipo y copiar el binario. Go realiza compilación cruzada sin herramientas adicionales, por lo que esto
también funciona desde Windows o macOS:

```sh
GOOS=linux GOARCH=amd64 go build -o bin/deskway-server ./cmd/deskway-server
```

<a name="4-install-the-server-and-prepare-its-state-directory"></a>

### 4. Instalar el servidor y preparar su directorio de estado

Desde la carpeta que contiene `deskway-server`, instala el binario y crea el usuario del sistema y el directorio de estado.

```sh
sudo install -m 755 deskway-server /usr/local/bin/deskway-server
sudo useradd --system --user-group --home-dir /var/lib/deskway --shell /usr/sbin/nologin deskway
sudo install -d -m 700 -o deskway -g deskway /var/lib/deskway
```

Después de iniciar el servicio, crea el administrador en el [paso 7](#7-first-sign-in-and-adding-people).

<a name="5-ai-client-programs"></a>

### 5. Programas cliente de IA

El archivo de la versión para Linux incluye los programas de IA para Windows x64, macOS y Linux.
El instalador y la imagen de Docker los colocan en
`/usr/local/share/deskway/clients/`. En una instalación manual, copia ahí la carpeta `clients/` del
archivo. El servidor la localiza en `../share/deskway/clients`, relativa al ejecutable real, y
la sirve desde el disco.

Puedes colocar archivos personalizados o compilados desde el código fuente directamente en `/var/lib/deskway/clients`, la carpeta `clients`
situada junto al archivo de estado. La opción `-clients` cambia esta ubicación. Los archivos con estos nombres
exactos tienen prioridad sobre los incluidos:

| Nombre de archivo | Para |
|---|---|
| `deskway-windows-x64.exe` | Windows en x64 |
| `deskway-windows-arm64.exe` | Windows en ARM (debes compilarlo tú; consulta más abajo) |
| `deskway-macos-arm64` | macOS en Apple silicon |
| `deskway-macos-x64` | macOS en Intel |
| `deskway-linux-x64` | Linux en x64 |
| `deskway-linux-arm64` | Linux en ARM64 |

Para una instalación sin conexión, usa los recursos correspondientes de la versión publicada. Para compilar los programas tú mismo,
ejecuta `scripts\build-ai-clients.ps1 <folder>` en Windows. El script
compila el programa x64 y, si está instalado el destino de Rust `aarch64-pc-windows-msvc`, también el de ARM64.
`scripts/build-ai-clients.sh <folder>` compila ambos programas de macOS en un Mac y, en Linux,
compila para la arquitectura del equipo. En Debian o Ubuntu, instala `libssl-dev` y
`pkg-config` para compilar en Linux. Copia los resultados en `/var/lib/deskway/clients` con los nombres
indicados arriba.

El servidor lee las carpetas en cada solicitud.

En **Agregar un cliente de IA**, **Instalación local** muestra los programas que el servidor puede leer. Si falta algún programa,
revisa los nombres de archivo y los permisos.

<a name="6-start-the-service"></a>

### 6. Iniciar el servicio

La carpeta del paso 2 o 3 contiene una plantilla de unidad systemd reforzada, `deskway.service`. Desde esa
carpeta, completa tu dominio y tu dirección IP, e instálala:

```sh
deskway_domain=desk.example.net
deskway_public_ip=203.0.113.10

sed -e "s/@DOMAIN@/$deskway_domain/g" -e "s/@IP@/$deskway_public_ip/g" deskway.service \
  | sudo tee /etc/systemd/system/deskway.service >/dev/null
sudo systemctl daemon-reload
sudo systemctl enable --now deskway
```

La unidad ejecuta el servidor como el usuario `deskway` en el puerto 443. `-domain` obtiene automáticamente un certificado
de Let's Encrypt y lo almacena en caché en `/var/lib/deskway/certs`, y `-public-ip` activa el
relé TURN integrado.
Con ambas opciones activadas, el puerto TCP 443 también transporta TURN sobre TLS para las redes que bloquean el puerto
TURN habitual. Mantén abiertos los mismos puertos del firewall.

`sudo systemctl status deskway` debería mostrar `active (running)`, y
`sudo journalctl -u deskway -n 20 --no-pager` debería incluir `TURN relay on port 3478` y
`listening on :443`. `https://desk.example.net` debería mostrar ya la página de inicio de sesión. La primera carga
puede tardar unos segundos mientras se emite el certificado.

<a name="7-first-sign-in-and-adding-people"></a>

## 7. Primer inicio de sesión y alta de usuarios

Abre el enlace de un solo uso que generó el instalador. Si instalaste manualmente o necesitas un enlace nuevo, ejecuta
este comando como usuario del servicio mientras Deyrion está en ejecución. Así, el servicio tiene acceso a
los archivos de enlace y de bloqueo que crea el comando.

```sh
sudo -u deskway /usr/local/bin/deskway-server admin-link -data /var/lib/deskway/state.json -url https://desk.example.net
```

Pasa en `-url` el origen HTTPS público, incluido cualquier puerto no predeterminado. Usa la misma ruta `-data`
que el servicio. El enlace funciona una sola vez y caduca al cabo de una hora. Si no hay administrador,
la página te pide elegir su nombre de inicio de sesión (por ejemplo, `me`) y su contraseña. Si ya
hay un administrador, restablece la contraseña de esa cuenta. En ambos casos, el navegador inicia sesión.

Para crear una cuenta para otra persona, abre el menú que aparece bajo tu nombre, elige **Miembros** y, después, **Crear
usuario**. Copia el mensaje con el enlace de invitación y el nombre de la cuenta, y envíalo por un canal privado. El
miembro tiene siete días para elegir una contraseña e iniciar sesión mediante el enlace. Para iniciar sesión en un navegador nuevo, se usa la
contraseña de la cuenta. Consulta [Cuentas](accounts.md).

<a name="8-add-your-first-computer"></a>

## 8. Agregar tu primer equipo

Instala Deyrion Host en el equipo que quieres controlar e inicia sesión en
`https://desk.example.net` con la cuenta a la que pertenece:

- Windows: [Instalar Deyrion Host en Windows](install-host-windows.md)
- macOS: [Instalar Deyrion Host en macOS](install-host-macos.md)
- Linux: [Instalar Deyrion Host en Linux](install-host-linux.md)

Una cuenta puede tener como máximo 10 equipos.

<a name="9-verify-from-another-network"></a>

## 9. Verificar desde otra red

En un teléfono, desactiva la Wi-Fi y abre `https://desk.example.net` con datos móviles. Inicia sesión con la contraseña de tu cuenta. Abre el equipo y prueba su escritorio, su terminal o sus archivos. La barra de herramientas de la sesión muestra **Directa** o **Retransmisión**. Una sesión que funciona marcada como **Retransmisión** confirma que usa TURN. Para probar por separado la accesibilidad del relé, abre **Relés** como administrador y elige **Comprobar**.

<a name="relay-nodes"></a>

## Nodos de relé

Ejecuta nodos de relé en regiones cercanas a tus equipos para acortar la ruta cuando las sesiones necesiten TURN.
Las cuentas, la señalización y el sitio web permanecen en el servidor principal. Un nodo de relé reenvía
el tráfico cifrado de las sesiones y necesita una dirección IPv4 pública accesible. Solo el servidor principal
necesita un dominio y un certificado HTTPS. La alternativa por TCP 443 permanece en el servidor principal.

Abre los siguientes puertos de entrada en cada nodo y permite el tráfico HTTPS saliente hacia el servidor principal.

| Puertos | Uso |
|---|---|
| TCP y UDP 3478 | STUN y TURN |
| UDP 49160–49359 | Tráfico del relé TURN |

Coloca el mismo binario `deskway-server` en el nodo. Inicia sesión como administrador por HTTPS, abre
**Relés** desde el menú de tu cuenta y elige **Agregar un relé**. Ejecuta el comando generado en el
nodo en un plazo de 10 minutos. Cada token funciona una sola vez.

```sh
deskway-server relay -join https://desk.example.net -token TOKEN
```

El servidor principal puede deducir la dirección del relé cuando ve una dirección IPv4 pública en la solicitud
de unión. Si el servidor principal está detrás de un proxy inverso o el relé usa otra dirección para el
tráfico entrante, pasa `-public-ip` con la dirección IPv4 pública del relé. Usa `-turn-port`,
`-turn-min-port` y `-turn-max-port` para cambiar los puertos, y abre los puertos correspondientes en el nodo.

El nodo guarda su identidad, su secreto y el límite por cuenta que recibió al registrarse en un
archivo privado `relay.json` dentro de `-data` (de forma predeterminada, `deskway-relay`). Reinícialo con el mismo directorio y
la misma configuración de puertos. Después de la primera ejecución, puedes omitir `-token`. Para cambiar la dirección anunciada o el
puerto TURN, vuelve a registrarlo con un token y un directorio de datos nuevos, y quita la entrada anterior.

Para systemd, usa en el nodo la plantilla de unidad principal. Regístralo una vez como usuario `deskway` con
`-data /var/lib/deskway`, detén el proceso en primer plano y, después, sustituye la línea `ExecStart` de la unidad.

```ini
ExecStart=/usr/local/bin/deskway-server relay -join https://desk.example.net -data /var/lib/deskway
```

Conserva en la unidad las opciones personalizadas de puerto e intervalo TURN. En **Relés**, usa **Actualizar** para ver
el estado más reciente: en línea o última conexión. Cada conexión recibe el relé principal, si hay uno
configurado, y el nodo en línea con menor tiempo de ida y vuelta desde el equipo; el navegador o la
CLI y el equipo reciben los mismos dos relés y obtienen candidatos de ambos. La conexión
decide si usar un relé y prefiere una ruta directa, y una reconexión vuelve a obtener los relés
desde cero. Al quitar un nodo, el servidor principal deja de ofrecerlo y de renovar sus credenciales.
Detén el proceso en el nodo para terminar cualquier tráfico restante.

<a name="running-in-docker"></a>

## Ejecución en Docker

El servidor también se publica como imagen de contenedor, `ghcr.io/aerialspire/deskway-server`, para
`linux/amd64` y `linux/arm64`. Solo contiene el binario del servidor, se ejecuta como usuario sin privilegios
(uid 65532) y guarda sus datos en `/data`. Úsala en lugar de los pasos 2 a 6; el firewall (paso 1)
y todo lo que viene a partir del paso 7 no cambian.

Usa la red del host. El relé TURN necesita UDP 3478 y todo el intervalo 49160–49359, y
debe ver la dirección pública real del servidor; asignar doscientos puertos a través del proxy de Docker es
lento y frágil.

```sh
tag=0.3.0   # the release version, without the leading "v"
image=ghcr.io/aerialspire/deskway-server:$tag

sudo install -d -m 700 -o 65532 -g 65532 /var/lib/deskway
sudo docker run -d --name deskway --restart unless-stopped --network host \
  -v /var/lib/deskway:/data "$image" \
  -data /data/state.json -listen :443 -domain desk.example.net -public-ip 203.0.113.10
```

El contenedor puede enlazar el puerto 443 como usuario sin privilegios. `sudo docker logs deskway` muestra el
registro del servidor. Ejecuta el comando del enlace dentro del contenedor en ejecución y abre el enlace como en el paso 7.

```sh
sudo docker exec deskway /usr/local/bin/deskway-server admin-link -data /data/state.json -url https://desk.example.net
```

La imagen contiene los clientes de IA publicados. Para reemplazar un archivo incluido, colócalo en
`/var/lib/deskway/clients` en el host, de modo que esté disponible como `/data/clients` en el contenedor.
El uid 65532 debe poder leer los archivos.

Para actualizar, descarga la nueva versión y, después, detén el contenedor y haz una copia de seguridad de sus datos:

```sh
sudo docker stop deskway && sudo docker rm deskway
sudo cp -a /var/lib/deskway /var/lib/deskway.bak-$(date +%F)
```

Para volver a usar la versión incluida de un programa, saca su archivo de reemplazo de la carpeta `clients`
del host. Inicia el nuevo contenedor con el mismo comando `docker run` y la nueva etiqueta.

<a name="server-options"></a>

## Opciones del servidor

Define estas opciones en la línea `ExecStart` de la unidad.

| Opción | Predeterminado | Significado |
|---|---|---|
| `-listen` | `127.0.0.1:8080` | Dirección de escucha. Usa `:443` con `-domain` o `-tls-cert` |
| `-data` | `deskway-data/state.json` | Archivo de estado. Las carpetas `certs`, `local-ca` y `clients` se sitúan junto a él cuando se usan |
| `-local` | desactivado | Ejecuta el [modo local](#local-mode) con una CA local y detección mDNS |
| `-guide-listen` | | Dirección HTTP sin cifrar de la guía del certificado en modo local |
| `-local-name` | nombre de host | Nombre anunciado en modo local, hasta 40 caracteres UTF-8 |
| `-domain` | | Obtiene automáticamente un certificado de Let's Encrypt para este dominio a través del puerto 443 (el puerto 80 puede permanecer cerrado) |
| `-tls-cert`, `-tls-key` | | Usa tus propios archivos de certificado y clave en lugar de `-domain` |
| `-public-host` | | Nombre de host público para TURN sobre TLS con tu propio certificado, cuando este no tiene un único nombre DNS concreto |
| `-public-ip` | | La dirección IPv4 pública del servidor principal. Activa su relé TURN integrado |
| `-turn-port` | `3478` | Puerto TURN, UDP y TCP |
| `-turn-min-port`, `-turn-max-port` | `49160`, `49359` | Intervalo de puertos del relé. Abre el mismo intervalo en el firewall |
| `-relay-account-mbps` | `30` | Ancho de banda asignado a cada cuenta por relé, sumando ambos sentidos. Los nodos nuevos reciben este valor al unirse |
| `-stun` | | URL de STUN separadas por comas que se entregan cuando TURN está desactivado |
| `-clients` | `clients` junto al archivo de estado | Carpeta de programas cliente de IA |
| `-remote-mcp` | desactivado | Permite que las aplicaciones remotas aprobadas se conecten por HTTPS en `/mcp` |
| `-mcp-public-url` | se deduce de la configuración HTTPS cuando es posible | Origen HTTPS público para MCP remoto, por ejemplo `https://desk.example.net` |

<a name="remote-mcp"></a>

### MCP remoto

MCP remoto está desactivado de forma predeterminada. Requiere un servidor Linux x64 o ARM64 y una dirección
HTTPS pública. El contenedor del servidor publicado no puede ejecutar el programa cliente de IA necesario porque
le faltan las bibliotecas compartidas del programa. Usa una instalación nativa en Linux.

Cuando está desactivado, **Mis dispositivos → Agregar un cliente de IA** sigue mostrando **Conexión remota**.
Los administradores ven la opción de inicio `-remote-mcp`, y los miembros ven una nota que les indica que consulten
al administrador de su servidor. En modo LAN, todos ven que MCP remoto necesita un servidor HTTPS público
y no está disponible en ese modo.

MCP remoto usa el cliente de IA incluido. El programa necesita glibc 2.35 o posterior, OpenSSL 3
(`libssl3` en Debian 12 y Ubuntu 22.04) y los certificados de CA del sistema. Un archivo con el nombre correspondiente
colocado en el directorio de clientes reemplaza al incluido. El operador debe mantener ese archivo actualizado.

- **Con el instalador**, ejecuta el [comando de instalación rápida](#quick-install) con `--remote-mcp`.
  Usa la misma opción y el mismo dominio para activarlo en un servidor existente gestionado por el instalador, o
  usa `--no-remote-mcp` para desactivarlo. Si vuelves a ejecutarlo sin ninguna de las dos opciones, o ejecutas
  `deskway-server upgrade`, se conserva la configuración. El instalador solo puede alternar el comando
  `ExecStart` original, con su espaciado original y la opción `-remote-mcp` opcional.
  Para un comando personalizado o un archivo complementario (drop-in) de `ExecStart`, sigue los pasos manuales que se indican abajo.
  El nuevo ejecutable del servidor comprueba el programa cliente de IA antes de que el instalador active MCP.
  Si el servicio no se inicia tras el cambio, el instalador muestra las entradas recientes del registro (journal),
  restaura la unidad de servicio anterior y la reinicia.
- **Manualmente**, agrega `-remote-mcp` a la línea `ExecStart` de la unidad y ejecuta
  `sudo systemctl daemon-reload` y `sudo systemctl restart deskway`. Para desactivarlo, quita la opción y repite
  esos dos comandos. Para comprobar antes el programa cliente de IA, ejecuta
  `deskway-server remote-mcp-check -data /var/lib/deskway/state.json` como usuario del servicio.
  Pasa el directorio `-clients` del servicio si este define uno. La comprobación usa los programas que ya están en
  el disco y puede ejecutarse con el servicio activo.

Si un proxy inverso termina HTTPS, o el servidor no puede deducir su origen público a partir de su
dominio o certificado, define `-mcp-public-url https://desk.example.net` en el comando del servidor.
Reenvía a Deyrion `/mcp`, `/.well-known/oauth-*`, `/oauth/` y las rutas habituales del cliente web, incluidas
`/api/mcp/approval` y `/api/ai/remote`. Conserva los encabezados `Authorization` y MCP, y
establece `X-Forwarded-Proto: https`. El cliente de IA del servidor debe poder acceder a ese origen HTTPS público
y verificarlo para el inicio de sesión y la señalización.

El servidor (en la carpeta `mcp/`, junto al archivo de estado) y sus copias de seguridad contienen las claves de dispositivo de IA
de las aplicaciones remotas aprobadas, por lo que quien controle el servidor puede usar esas claves en los equipos
que tengan activado el control por IA ([Seguridad](security.md#limits)).
Al desactivar MCP remoto, sus rutas dejan de estar disponibles, pero se conservan los registros y perfiles
de las aplicaciones aprobadas. En **Mis dispositivos**, elige **Quitar** en el menú de la entrada **App remota · HTTPS**
para cerrar todas sus sesiones.

En el cliente web, abre **Agregar un cliente de IA → Conexión remota** y haz clic en **Copiar dirección MCP**.
Desde una copia local del repositorio de Deyrion, ejecuta esto en el mismo equipo que el navegador, con Node.js 20 o posterior,
sustituyendo la dirección copiada.

```sh
node scripts/check-mcp.mjs https://desk.example.net/mcp
```

Abre la URL de autorización que muestra en un navegador con la sesión iniciada y aprueba **Deyrion MCP check**.
La comprobación informa sobre la detección, la autorización, la inicialización, las herramientas y los equipos
visibles para la aplicación. Agrega `--refresh` para comprobar la rotación del token de actualización y el rechazo del
anterior. Reutilizar el token anterior invalida esa sesión. Cuando termines, quita **Deyrion MCP check**
en **Mis dispositivos**. Proporciona la misma dirección HTTPS a tu aplicación como se describe en
[Clientes de IA](ai-clients.md#connect-a-remote-application).

El servidor admite 16 autorizaciones pendientes por dirección y 256 en total, 32 registros de cliente sin usar
por dirección y 1.024 registros en total, y 32 concesiones por cuenta.
Un registro sin ninguna concesión vigente caduca tras 24 horas sin uso. El endpoint MCP admite
240 solicitudes por minuto por cada concesión autenticada y, para las llamadas no autenticadas, por dirección.

<a name="your-own-certificate"></a>

### Tu propio certificado

Sustituye `-domain @DOMAIN@` en la unidad por `-tls-cert /etc/deskway/fullchain.pem -tls-key
/etc/deskway/privkey.pem`. El usuario `deskway` debe poder leer ambos archivos (por ejemplo, propietario
`root`, grupo `deskway`, modo `640`). `ProtectSystem=strict` mantiene `/etc` legible. Cuando
`-public-ip` activa el relé, Deyrion deduce el nombre de host TURN si el certificado incluye
un solo nombre DNS sin comodín. Para un certificado con varios nombres DNS o con comodín, define
`-public-host` con un nombre de host público concreto que el certificado cubra, como
`desk.example.net` para `*.example.net`. El servidor lee el certificado al iniciarse, así que ejecuta
`sudo systemctl restart deskway` después de renovarlo.

<a name="behind-a-reverse-proxy"></a>

### Detrás de un proxy inverso

Se recomienda ejecutar Deyrion directamente en el puerto 443. Si otro servidor web ya usa el puerto 443,
Deyrion puede ejecutarse detrás de él, con las siguientes limitaciones:

- El proxy debe reenviar las actualizaciones a WebSocket y establecer `X-Forwarded-Proto: https`.
- Conserva los encabezados `Cache-Control`, `ETag` y `Vary: Accept-Encoding` del origen en los recursos web.
  Los archivos de `/v/<version>/` son inmutables. La página de entrada, el manifiesto, el service worker y
  `/client-build.json` pueden cambiar con cada implementación y deben revalidarse.
- Deyrion ve todas las solicitudes como si vinieran del proxy. Las solicitudes de aprobación de clientes de IA muestran la dirección del proxy
  en lugar de la del dispositivo, y el límite de intentos fallidos de contraseña se aplica a todos
  en conjunto, de modo que una persona que se equivoque de contraseña repetidamente puede bloquear a las demás durante un tiempo.
- Los límites de MCP basados en la dirección de quien llama usan la dirección de socket del proxy, porque Deyrion
  no usa los encabezados de dirección de cliente reenviados.
- Con el agente de escucha HTTP sin cifrar detrás del proxy, el relé sigue usando directamente los puertos 3478 y 49160–49359.
  TURN sobre TLS en el puerto HTTPS requiere que Deyrion termine TLS.

Caddy cumple de forma predeterminada ambos requisitos del proxy. Un Caddyfile mínimo tiene este aspecto:

```
desk.example.net {
    reverse_proxy 127.0.0.1:8080
}
```

En la unidad de Deyrion, sustituye `-listen :443 -domain @DOMAIN@` por `-listen 127.0.0.1:8080` y
quita las líneas `AmbientCapabilities=` y `CapabilityBoundingSet=`. Solo existen para que el
servidor pueda enlazar el puerto 443.

<a name="upgrading"></a>

## Actualización

<a name="fresh-state-cutover"></a>

### Migración a un estado nuevo

Si el nuevo binario rechaza el formato de estado existente, detén el servidor, conserva una copia de seguridad y empieza con un directorio de estado nuevo. Emite nuevos enlaces de cuenta, actualiza cada Host e inicia sesión localmente en cada equipo. Borra los datos antiguos del sitio, incluidos el service worker y la caché, y abre la nueva compilación con conexión antes de escribir la nueva contraseña.

Primero, lee las notas de la versión y [haz una copia de seguridad de los datos del servidor](#backup-and-restore). Si el
binario instalado actualmente incluye `upgrade-check`, ejecútalo para comprobar la compatibilidad del protocolo. Lee
el último estado guardado mientras el servicio está en ejecución.

```sh
sudo -u deskway /usr/local/bin/deskway-server upgrade-check -data /var/lib/deskway/state.json
```

El código de salida 0 significa que todos los equipos registrados informan la versión de protocolo de este binario. El código 1
significa que al menos un equipo está marcado como `older`, `newer` o `unknown`. El código 2 significa que la comprobación falló.
Conecta los equipos cuya versión se desconoce para que informen su versión. Host y los clientes de IA
deben coincidir con la versión de protocolo del servidor instalado.

<a name="automated-upgrade"></a>

### Actualización automatizada

Vuelve a ejecutar el instalador en una instalación con systemd. El instalador verifica la descarga y ejecuta el nuevo
binario contra el archivo de estado configurado antes de reemplazar el binario instalado y reiniciar.
Si la comprobación detecta un estado incompatible, sigue la [migración a un estado nuevo](#fresh-state-cutover).
Para las unidades cuya ruta de estado el instalador no puede resolver, [actualiza manualmente](#upgrade-by-hand).
Sustituye `"$tag"` después de `--version` por la etiqueta de la versión deseada.

```sh
releases=https://github.com/aerialSpire/deyrion/releases &&
  page=$(curl -q -fsSL --proto '=https' -o /dev/null -w '%{url_effective}' "$releases/latest") &&
  tag=${page##*/} &&
  installer=$(curl -q -fsSL --proto '=https' "$releases/download/$tag/install-server.sh") &&
  printf '%s\n' "$installer" | sudo sh -s -- --domain desk.example.net --version "$tag"
```

<a name="upgrade-by-hand"></a>

### Actualización manual

Usa el paso 2 para obtener la nueva versión o el paso 3 para seguir compilando desde el código fuente. Detén el
servicio y ejecuta `upgrade-check -state-only -data FILE` del binario candidato con la ruta de estado
configurada. Si la comprobación es correcta, instala el binario como en el paso 4 e inicia el servicio.
Si el estado es incompatible, sigue la [migración a un estado nuevo](#fresh-state-cutover).

<a name="after-upgrading"></a>

### Después de actualizar

Actualiza Deyrion Host en cada equipo. En Windows, ejecuta el nuevo
`DeskwayHost-Setup-windows-x64.exe` y elige **Actualizar**. En macOS, sal de Deyrion Host y
reemplaza `Deskway.app` en Aplicaciones. En Linux, sigue [Actualización](install-host-linux.md#updating).
Consulta [Versiones del protocolo](../protocol.md#versions-and-capabilities).

Si actualizas manualmente, reemplaza la carpeta `clients/` incluida por la del nuevo archivo verificado.
El instalador y `deskway-server upgrade` lo hacen por ti. Los archivos colocados directamente en el
[directorio de clientes](#5-ai-client-programs) siguen teniendo prioridad, así que reemplaza los archivos personalizados que
quieras seguir sirviendo.

Vuelve a instalar los clientes de IA locales solo cuando cambie la versión del protocolo. En un navegador con la sesión iniciada,
abre **Mis dispositivos → Agregar un cliente de IA** y vuelve a darle a la IA la instrucción de instalación. El inicio de sesión
y la aprobación locales se conservan. Los navegadores cargan el nuevo cliente web y muestran
“Hay una nueva versión de Deyrion lista”.

<a name="backup-and-restore"></a>

## Copia de seguridad y restauración

Al restaurar, todos los datos del servidor vuelven al momento de la copia de seguridad. Los equipos que usaron un cambio de contraseña posterior deberán iniciar sesión localmente.

Todo lo que conserva el servicio está en `/var/lib/deskway`: `state.json` (cuentas, inicios de sesión de navegadores, equipos y aprobaciones de clientes de IA),
`state.json.links` (enlaces de cuenta), `certs/`, `clients/` y, con MCP remoto, `mcp/`
(perfiles de IA y claves de dispositivo de las aplicaciones aprobadas). Para obtener una copia coherente, detén el servicio y emite enlaces solo cuando vuelva a estar en ejecución.

```sh
sudo systemctl stop deskway
sudo tar -C /var/lib -czf deskway-backup.tar.gz deskway
sudo systemctl start deskway
```

Para restaurar, detén el servicio, vuelve a colocar la carpeta con propietario `deskway` y modo `700`, e inicia
el servicio de nuevo.

<a name="troubleshooting"></a>

## Solución de problemas

Si el archivo de enlaces de cuenta no se puede leer, detén el servidor, aparta `state.json.links` y reinícialo. Emite enlaces nuevos. Para recuperarte de un restablecimiento no autorizado, recupera el control del servidor, usa un enlace de restablecimiento nuevo e inicia sesión en cada equipo con la nueva contraseña.

Consulta el registro con `sudo journalctl -u deskway -n 100 --no-pager`.

| Síntoma | Qué comprobar |
|---|---|
| La página HTTPS no carga | El registro DNS apunta a este servidor; TCP 443 está abierto en ambos firewalls; ningún otro proceso escucha en el 443 (`sudo ss -ltnp 'sport = :443'`); el registro no muestra errores de certificado |
| Errores de certificado en el registro | El puerto 443 debe llegar directamente a este servidor. Let's Encrypt limita los intentos fallidos repetidos; corrige la causa y espera antes de volver a intentarlo |
| El enlace de administrador caducó o ya se usó | Emite un enlace nuevo como se describe en el paso 7 |
| Las sesiones funcionan en la misma red, pero no con datos móviles | `-public-ip` es la dirección pública del servidor; TCP/UDP 3478 y UDP 49160–49359 están abiertos en ambos firewalls |
| Puedes iniciar sesión, pero no conectarte, en una red que solo permite TCP 443 | Activa `-public-ip` y haz que Deyrion termine TLS en el puerto 443. Comprueba que el registro muestre `TURN over TLS at` con el nombre de host público y que el navegador y el host confíen en su certificado |
| El equipo muestra “Vuelve a iniciar sesión en este equipo” | Escribe la contraseña de la cuenta en su panel de Host o vuelve a registrarlo desde el terminal sin escritorio |
| **Agregar un cliente de IA → Instalación local** indica que el servidor no tiene programas | Revisa el motivo en la página y en el registro del servidor. Si proporcionaste los programas manualmente, comprueba los nombres exactos del paso 5 |
| El navegador muestra “Este equipo necesita una actualización” | Actualiza Deyrion Host en ese equipo a la versión del servidor |
