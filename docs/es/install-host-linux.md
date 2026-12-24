# Instalar Deskway Host en Linux

[English](../install-host-linux.md) · [简体中文](../zh-Hans/install-host-linux.md) · [繁體中文](../zh-Hant/install-host-linux.md) · [日本語](../ja/install-host-linux.md) · [Deutsch](../de/install-host-linux.md) · Español · [Português (Brasil)](../pt-BR/install-host-linux.md)

En Linux, Deskway Host se ejecuta como servicio sin interfaz gráfica. Usa el navegador para acceder al terminal y a los archivos, o un cliente de IA aprobado para ejecutar comandos, trabajar con archivos y abrir túneles. También puede ejecutar un [escritorio virtual](#virtual-desktop-optional) propio, que es opcional.

<a name="what-you-need"></a>

## Requisitos

- Debian 12 o Ubuntu 22.04 o posterior, en x86-64 (`amd64`) o ARM64 (`arm64`), con systemd.
  Las compilaciones publicadas usan glibc 2.35 y enlazan dinámicamente con OpenSSL 3.0
  (`libssl.so.3` y `libcrypto.so.3`). Instala el entorno de ejecución de OpenSSL y los certificados de CA
  de tu distribución.
- La dirección de un servidor de Deskway, el nombre y la contraseña de la cuenta, y un navegador con la sesión iniciada
  en esa cuenta. Para ejecutar tu propio servidor, consulta [Autoalojamiento](self-hosting.md).
- Acceso de administrador para instalar el servicio y un usuario normal dedicado, con directorio de inicio, para
  ejecutarlo. Un navegador con la sesión iniciada o un cliente de IA aprobado pueden hacer todo lo que puede hacer este usuario. Usa
  una cuenta sin privilegios y concédele permisos de sudo solo si quieres permitir ese nivel de acceso.

<a name="1-download-and-verify"></a>

## 1. Descargar y verificar

Usa la etiqueta de una versión que incluya los archivos del host para Linux en la
[página de versiones](https://github.com/aerialSpire/deskway/releases). Ejecuta estos comandos en un
directorio de descarga nuevo.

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

La verificación de la suma de comprobación debe mostrar `OK` para el archivo antes de que se extraiga.

<a name="2-install-and-enroll"></a>

## 2. Instalar y registrar

Este ejemplo usa el usuario de Linux `deskway-host`. Sustituye la dirección del servidor y el nombre de la cuenta
de Deskway por los tuyos. Escribe la contraseña de la cuenta cuando se te pida.

```sh
sudo useradd --create-home --shell /bin/bash deskway-host
sudo install -m 755 deskway-host /usr/local/bin/deskway-host
sudo -H -u deskway-host /usr/local/bin/deskway-host enroll \
  --server https://desk.example.net --user me --name "Build server"
```

Para un [servidor local](self-hosting.md#local-mode), pasa a `--server` la dirección completa
`https://name.local:port#ca=<64 hex digits>`. Usa la huella digital
del registro de inicio del servidor local. El registro guarda la raíz verificada en el directorio de estado de Host
para sus propias conexiones. Para abrir el servidor local en un navegador de este equipo, sigue su
[guía del certificado](self-hosting.md#local-mode).

El registro guarda el inicio de sesión del equipo y termina. El host y el registro usan el mismo directorio
de estado, `$XDG_STATE_HOME/deskway` o `~/.local/state/deskway` del usuario del host. Los comandos
de esta guía usan el valor predeterminado del directorio de inicio. Si defines `XDG_STATE_HOME`, usa el mismo valor absoluto
para el registro, el servicio y los comandos locales.

Después de escribir la contraseña, comprueba la cuenta y el servidor y responde `y` para permitir las conexiones
remotas. Para un registro desatendido, pasa `--allow-remote` para habilitar el acceso. Sin un terminal
ni esa opción, el registro deja el acceso desactivado. Para habilitarlo más adelante, ejecuta
`sudo -H -u deskway-host /usr/local/bin/deskway-host remote-access on` en el equipo host.

<a name="3-start-the-host"></a>

## 3. Iniciar el servicio

```sh
sed 's/@USER@/deskway-host/' deskway-host.service | sudo tee /etc/systemd/system/deskway-host.service >/dev/null
sudo systemctl daemon-reload
sudo systemctl enable --now deskway-host.service
sudo journalctl -u deskway-host.service -f
```

El equipo aparece después de que inicies sesión. Para volver a iniciar sesión localmente, detén el servicio, ejecuta el comando de registro como usuario del servicio con el mismo directorio de estado y reinicia el servicio.

Para que un [cliente de IA](ai-clients.md) aprobado pueda usar el equipo, activa **Permitir control por IA** para él
en el navegador, en **Mis dispositivos**, dentro de **Permisos**.

<a name="terminal-and-files"></a>

## Terminal y Archivos

Cuando el equipo Linux está en línea, elige **Terminal** o **Archivos** debajo del
aviso de escritorio en su página. **Archivos** puede abrir el directorio de inicio del usuario del host sin iniciar un shell. Usa la ruta situada encima de los elementos para ir a una carpeta superior o a la
raíz. Desplázate para ver más elementos y usa **Actualizar** para ver los cambios. El menú de la carpeta crea
carpetas. El menú de cada elemento permite cambiarle el nombre o eliminarlo.
Al abrir un enlace simbólico a una carpeta, se muestra la ruta resuelta y las operaciones se aplican a los elementos
de esa carpeta. Al eliminar un enlace simbólico, se quita el propio enlace. Archivos usa los permisos del usuario del host
y puede mostrar elementos ocultos. El host escribe en su salida el dispositivo, la ruta y el resultado de cada operación,
y systemd los envía al journal.

Usa **Subir** en la barra de Archivos o suelta archivos en la carpeta. Para descargar un archivo normal,
elige **Descargar** en el menú de su elemento. Las transferencias se realizan de una en una. La franja inferior
abre, en ambas vistas, una lista de transferencias en espera, interrumpidas, activas, completadas y con error.
Las transferencias se reanudan automáticamente cuando la sesión se vuelve a conectar, siempre que la misma página siga abierta.
La lista marca los archivos que superaron la verificación SHA-256. Usa **Reintentar** en una transferencia
con error o cancelada mientras su origen siga disponible.

Deskway no impone un límite de tamaño a las subidas. Si el nombre pertenece a un archivo normal, elige **Omitir** o
**Reemplazar** después de comparar el tamaño y la fecha de ambos archivos. Una elección puede aplicarse al resto de
conflictos de nombre de ese lote. Al reemplazar un archivo, el original se conserva intacto hasta que la subida
se completa y se verifica. Si el original cambia, Archivos vuelve a preguntar. Usa **Elegir** en la
fila de la transferencia para volver a abrir la pregunta. Las carpetas y los enlaces simbólicos se rechazan.

Si el navegador ofrece un selector para guardar con acceso de escritura al archivo, la descarga se transmite directamente al
archivo elegido sin límite de tamaño de Deskway. Puedes cancelar hasta que el navegador empiece a cerrar el
archivo. Un archivo recién creado por el selector puede quedar vacío si se cancela la transferencia.
Si la página está controlada por el service worker de transmisión de archivos de Deskway, Archivos puede transmitir directamente
al administrador de descargas del navegador sin límite de tamaño de Deskway. Si ninguno de los dos métodos está disponible,
Archivos mantiene en memoria hasta 64 MiB por descarga. Después de la verificación, selecciona **Guardar** en la
fila de la transferencia para pasar el archivo al navegador. Al descartar la fila o salir de la sesión, la descarga
se libera de la memoria.

Consulta [Archivos](overview.md#files) para la búsqueda, las sugerencias de carpetas y otras operaciones con archivos.

El host prepara las subidas junto al destino, con nombres reservados
`.deskway-upload-<32 lowercase hex digits>.partial`. Archivos muestra los archivos parciales activos y no permite
cambiarles el nombre ni eliminarlos. El host los quita al cancelarse la subida o cuando la sesión propietaria ya no
puede reanudarse. Los archivos parciales que deja un host detenido de forma inesperada se eliminan al cabo de una hora:
al iniciarse, en el directorio de inicio del usuario del host, y al mostrar el contenido de cualquier carpeta.
El journal registra una vez por transferencia el dispositivo, la dirección, la ruta, el tamaño del archivo, el resultado y cualquier reemplazo.

Elige **Terminal** en la página del equipo para abrir un shell existente o iniciar uno. La
[barra lateral](overview.md#workspace) muestra sus terminales, ubicaciones y unidades. Consulta [Terminal](overview.md#terminal)
para la selección del shell, la carpeta inicial y los controles del terminal.

**Desconectar** deja el terminal y sus programas en ejecución. Si otro dispositivo u otra pestaña tiene el
equipo, Deskway pregunta antes de tomar el control. Al volver, la reproducción restaura modos privados
como el pegado entre corchetes (bracketed paste) y la pantalla alternativa. Los colores, la posición del cursor en
programas que no son de pantalla completa, las regiones de desplazamiento y los juegos de caracteres pueden perderse cuando se descarta
la salida más antigua. Los programas de pantalla completa se redibujan cuando se les notifica el tamaño del terminal, y los shells
vuelven a dibujar su símbolo del sistema.

En el cuadro de diálogo Desconectar del terminal, elige **Cerrar el terminal y desconectar** para terminar el
shell y sus trabajos. Si no se puede cerrar, Deskway muestra un error en el terminal conectado.
También puedes escribir `exit`. Los shells siguen ejecutándose cuando se desconectan o cuando se desactiva el acceso remoto.
Detener, actualizar o reiniciar el host termina todos sus terminales y sus trabajos.
El host escribe en su salida las aperturas, salidas, regresos y cierres de terminales, y systemd
los envía al journal.
Para usar otro navegador, inicia sesión en él con la contraseña de la cuenta.

Los clientes de IA aprobados también pueden ejecutar comandos, trabajar con archivos y abrir túneles. Tú apruebas
el equipo y administras su acceso de IA en el navegador.

Los comandos de IA usan `$SHELL -lc`, o `/bin/sh -lc` si `SHELL` no está definido. Deskway agrega los
directorios que el shell interactivo del usuario del host agrega a PATH. Un perfil de inicio de sesión que restablece PATH,
como el de Debian, los descarta.

<a name="virtual-desktop-optional"></a>

## Escritorio virtual (opcional)

El host puede ejecutar un escritorio gráfico propio para los programas que necesitan una pantalla. No muestra ni toma el
control de un escritorio que el equipo ya tenga. Una vez instalados sus paquetes, la página del equipo muestra una pantalla
como la de cualquier equipo de escritorio, y los clientes de IA aprobados obtienen las herramientas para la pantalla, las
ventanas, las aplicaciones y sus elementos. El escritorio se inicia cuando un dispositivo abre su pantalla o un cliente de IA
abre una aplicación o envía entrada. Sigue en ejecución cuando nadie está conectado, así que los programas permanecen
abiertos. Una vista previa o una captura de pantalla de la IA nunca lo inicia. Mientras nadie mira, no se captura ni se
codifica nada.

El host no necesita paquetes gráficos. El escritorio necesita un servidor de pantalla, un administrador de ventanas y algunos
programas. El archivo de la versión incluye un script que los instala con apt. Ejecútalo una vez como administrador:

```sh
sudo sh install-linux-desktop.sh
```

El script enumera los paquetes que instala y omite los que ya están. Instala Xvfb, Openbox, un terminal (LXTerminal), un
administrador de archivos (PCManFM), un editor de texto (Mousepad), Firefox ESR, fuentes que incluyen chino, japonés y
coreano, fcitx5 con entrada Pinyin y AT-SPI, con el que los programas describen sus controles a las herramientas de IA. En
Debian, Firefox ESR viene de Debian. Ubuntu solo distribuye Firefox como snap, que no funciona dentro de un servicio del
sistema, así que ahí el script agrega el repositorio de paquetes de Mozilla
(`/etc/apt/sources.list.d/deskway-mozilla.sources`) con su clave de firma. Después reinicia el servicio para que el host
ofrezca el escritorio:

```sh
sudo systemctl restart deskway-host.service
```

Sin estos paquetes, el host solo ofrece terminal y archivos.

La imagen del escritorio se codifica con la biblioteca OpenH264 de Cisco. Deskway no la incluye: la primera vez que se inicia
el escritorio, el host descarga de `ciscobinary.openh264.org` la compilación de Cisco para el procesador del equipo (unos
0,7 MB), la compara con la suma de verificación guardada en Deskway y la conserva en la carpeta del escritorio. En los inicios
siguientes se vuelve a comprobar la copia guardada. Si no se puede descargar, por ejemplo sin acceso a Internet, el escritorio
no se inicia y el host informa el motivo. La descarga sigue la configuración de proxy del host (`HTTPS_PROXY`). El binario de
Cisco solo se usa mientras el escritorio virtual está en ejecución. Detén el escritorio para dejar de usarlo y borra la carpeta
`openh264` para eliminarlo. Su licencia está en `third_party/openh264/BINARY_LICENSE.txt`, en el código fuente.

OpenH264 Video Codec provided by Cisco Systems, Inc.

En el escritorio:

- El Dock, abajo en el centro, contiene el terminal, el administrador de archivos, el navegador y el editor, y después las
  demás aplicaciones con ventanas abiertas. Haz clic en un icono para iniciar la aplicación, ir a su ventana o minimizarla.
  Si hay varias ventanas, el clic las enumera. Haz clic con el botón derecho para abrir una ventana nueva, o para minimizar o
  cerrar las ventanas de la aplicación.
- **Super+Espacio**, o el primer botón del Dock, busca entre las ventanas abiertas y las aplicaciones instaladas. Escribe
  parte de un nombre en cualquiera de los idiomas que tenga la aplicación y pulsa **Enter**.
- **Alt+Tab** cambia de ventana. Arrastra la barra de título para mover una ventana y los bordes para cambiar su tamaño.
- **Ctrl+Espacio** alterna entre la distribución del teclado y Pinyin cuando fcitx5 está instalado.

La pantalla mide 1920×1080 si no se define otro tamaño, hasta 3840×2160 en pasos de 8 píxeles. También puede seguir el tamaño
de la ventana del navegador que controla el escritorio, cuando ese tamaño se estabiliza. Las ventanas abiertas se conservan al
cambiar de tamaño.

El portapapeles del escritorio se comparte como texto con el navegador que lo controla. Los archivos enviados al escritorio van
a la carpeta de descargas del usuario del host (`XDG_DOWNLOAD_DIR` si está definida en el entorno o en `~/.config/user-dirs.dirs`). El escritorio no tiene sonido ni pantalla
de bloqueo.

<a name="the-desktop-command"></a>

### El comando desktop

Ejecútalo como el usuario del host, con el mismo directorio de estado que el servicio:

```sh
sudo -H -u deskway-host /usr/local/bin/deskway-host desktop status
```

| Comando | Qué hace |
|---|---|
| `desktop status` | Indica si el escritorio está detenido, iniciándose o en ejecución, y con qué tamaño. |
| `desktop start` | Inicia el escritorio de inmediato, sin esperar a un dispositivo ni a un cliente de IA. |
| `desktop stop` | Detiene el escritorio y cierra sus programas. Vuelve a iniciarse cuando se abre su pantalla o un cliente de IA abre una aplicación o envía entrada. |
| `desktop restart` | Detiene el escritorio y lo vuelve a iniciar. |
| `desktop resolution 1600x900` | Define el tamaño de la pantalla, ahora y para los próximos inicios. |
| `desktop adaptive on` u `off` | Activa o desactiva que la pantalla siga el tamaño de la ventana del navegador que la controla. |
| `desktop diagnose` | Enumera los paquetes que faltan y muestra la entrada en chino, la descarga del codificador y el final del registro del escritorio. Funciona con el servicio detenido. |

`start`, `stop` y `restart` necesitan que el servicio esté en ejecución. `resolution` y `adaptive` se guardan aunque esté
detenido y se aplican al iniciarlo.

Si el servidor de pantalla se detiene de forma inesperada, el host vuelve a iniciar el escritorio tras una pausa que crece de
un segundo a un minuto, y los programas que estaban abiertos se cierran. Si se detiene el administrador de ventanas, el Dock o
el método de entrada, solo se reinicia ese programa y las ventanas siguen abiertas. Al detener o reiniciar el servicio del
host terminan el escritorio y sus programas.

El servidor de pantalla escucha solo en un socket local, nunca en la red, y solo acepta programas que presentan la clave del
escritorio. El host crea una clave nueva en cada inicio, que solo puede leer el usuario del host. La configuración, la clave y
el registro del escritorio se guardan en la carpeta `desktop` del directorio de estado del host, por ejemplo
`~/.local/state/deskway/desktop`. Los programas del escritorio escriben ahí en `desktop.log`, y la biblioteca de Cisco está en
la carpeta `openh264`. Los programas del escritorio se ejecutan como el usuario del host, igual que los terminales y los
comandos de IA.

<a name="stop-ai-control-locally"></a>

## Detener el control por IA localmente

Ejecuta esto como el usuario del host, que puede leer el directorio de estado y enviar señales al host en ejecución.

```sh
sudo -H -u deskway-host /usr/local/bin/deskway-host stop-ai
```

El comando termina la sesión de IA activa y mantiene detenido el control por IA hasta que un navegador con la sesión iniciada
vuelva a activar **Permitir control por IA** en **Mis dispositivos**. También funciona con el servicio detenido, usando la
configuración de IA guardada del equipo. Indica si el control por IA se detuvo o si ya estaba inactivo.
Si no puede confirmar el resultado, devuelve un código de salida distinto de cero.

Un cliente de IA que puede ejecutar comandos trabaja como el mismo usuario que el host, así que este comando es una
comodidad, no una barrera frente a un cliente que ya se está comportando de forma indebida. Para cortar el acceso con
total seguridad, detén el servicio, lo que también termina todo lo que hayan iniciado los clientes de IA:
`sudo systemctl stop deskway-host.service`.

<a name="updating"></a>

## Actualización

Descarga y verifica el nuevo archivo como se indicó arriba. Desde el directorio extraído, ejecuta:

```sh
sudo systemctl stop deskway-host.service
sudo install -m 755 deskway-host /usr/local/bin/deskway-host
sed 's/@USER@/deskway-host/' deskway-host.service | sudo tee /etc/systemd/system/deskway-host.service >/dev/null
sudo systemctl daemon-reload
sudo systemctl start deskway-host.service
```

El servicio se inicia con el registro y la configuración de IA existentes. Al detener el servicio,
terminan los comandos y programas que los clientes de IA iniciaron en este equipo.

<a name="uninstalling"></a>

## Desinstalación

En **Mis dispositivos**, abre la página del equipo Linux y elige **Quitar de la cuenta** en su menú; después, deshabilita y quita el servicio.

```sh
sudo systemctl disable --now deskway-host.service
sudo rm /etc/systemd/system/deskway-host.service /usr/local/bin/deskway-host
sudo systemctl daemon-reload
```

Para borrar también el inicio de sesión local y la configuración, elimina el directorio de estado de Deskway del usuario del host.
