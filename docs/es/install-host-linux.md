# Instalar Deskway Host en Linux

[English](../install-host-linux.md) · [简体中文](../zh-Hans/install-host-linux.md) · [繁體中文](../zh-Hant/install-host-linux.md) · [日本語](../ja/install-host-linux.md) · [Deutsch](../de/install-host-linux.md) · Español · [Português (Brasil)](../pt-BR/install-host-linux.md)

En Linux, Deskway Host se ejecuta como servicio sin interfaz gráfica. Usa el navegador para acceder al terminal y a los archivos, o un cliente de IA aprobado para ejecutar comandos, trabajar con archivos y abrir túneles.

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
