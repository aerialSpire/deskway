# Instalar Deskway Host en macOS

[English](../install-host-macos.md) · [简体中文](../zh-Hans/install-host-macos.md) · [繁體中文](../zh-Hant/install-host-macos.md) · [日本語](../ja/install-host-macos.md) · [Deutsch](../de/install-host-macos.md) · Español · [Português (Brasil)](../pt-BR/install-host-macos.md)

Deskway Host se ejecuta en el Mac que quieres controlar y reside en la barra de menús. En el navegador,
abre el escritorio del Mac para usar su pantalla, su teclado, su portapapeles y la transferencia de archivos del escritorio.
El control del escritorio requiere los permisos de Grabación de pantalla y Accesibilidad. También puedes usar **Terminal**
o **Archivos** en la página del equipo. Hasta que inicies sesión en macOS, el Mac aparece sin conexión.

Necesitas:

- macOS 15 o posterior, en Apple silicon o Intel. La app publicada es un binario universal, así que la
  misma descarga funciona en ambos.
- La dirección de un servidor de Deskway, como `https://desk.example.net`, y la cuenta a la que pertenece
  el Mac. Para ejecutar tu propio servidor, consulta [Autoalojamiento](self-hosting.md).

<a name="1-download-and-install"></a>

## 1. Descargar e instalar

1. Abre la [página de versiones](https://github.com/aerialSpire/deskway/releases), elige la versión más reciente y descarga
   **`DeskwayHost-macos-universal.dmg`** de su lista **Assets**. (Los archivos `deskway-macos-arm64` y
   `deskway-macos-x64` de esa lista son los programas cliente de IA, no el host).
2. Abre el DMG y arrastra **Deskway.app** a **Aplicaciones**.
3. Abre Deskway desde Aplicaciones. Busca el icono oscuro con el teléfono de cristal y la lupa.

La app publicada tiene una firma ad hoc y no está notarizada por Apple. Si macOS indica que no puede verificar la app,
abre **Ajustes del Sistema → Privacidad y seguridad**, busca el mensaje sobre Deskway cerca del final y
elige **Abrir igualmente**. Esto es necesario una vez por cada versión.

Si prefieres compilarla tú mismo, consulta [Compilar desde el código fuente](#building-from-source).

<a name="3-sign-in-this-mac"></a>

## 2. Iniciar sesión en este Mac

1. En **Iniciar sesión en este equipo**, escribe la **Dirección del servidor**, la **Cuenta** y la
   **Contraseña**, y haz clic en **Iniciar sesión**.
2. Comprueba la cuenta y el servidor que aparecen en la confirmación. Elige **Permitir** solo si se trata de tu propia
   cuenta, o **Ahora no** para iniciar sesión con el acceso remoto desactivado. Para habilitar el acceso más adelante, elige
   **Permitir conexiones remotas** en el panel.

Para un [servidor local](self-hosting.md#local-mode), elígelo en **Encontrados en esta red**
para rellenar **Dirección del servidor**. Si hay un único resultado, se selecciona automáticamente. También puedes pegar la
dirección completa `https://name.local:port#ca=<64 hex digits>` con la huella digital del
registro de inicio del servidor local. Host usa la raíz verificada para sus propias conexiones. Para abrir ese servidor local
en un navegador de este Mac, sigue su [guía del certificado](self-hosting.md#local-mode).

Para dar servicio a tu propia red, elige **Ejecutar un servicio local aquí** en la pantalla de inicio de sesión. Si ya
iniciaste sesión, abre **Opciones avanzadas** y elige **Ejecutar un servicio local aquí…**.
Confirma con **Ejecutar servicio local** y, después, elige **Completar configuración**. Aprueba la solicitud para confiar
en la raíz de este servidor local para SSL en tu llavero de inicio de sesión y establece la contraseña de administrador
en el navegador. Elige **Escribir contraseña del servicio local** para iniciar sesión en este equipo. El servicio local mantiene activadas **Abrir al iniciar sesión** y **Mantener este equipo activo**.
Para quitar los archivos del servidor y cerrar la sesión en el servidor local, marca **Eliminar también los datos del servicio local**
en el cuadro de diálogo de detención y elige **Detener y eliminar**.
Los archivos están en `~/Library/Application Support/Deskway/local-server/`.

<a name="2-grant-permissions"></a>

## 3. Conceder permisos

Haz clic en el icono monocromo de Deskway Host en la barra de menús para abrir su panel. Mientras falte un permiso
necesario, el estado muestra **Se necesitan permisos de macOS**.

1. Haz clic en **Permitir Grabación de pantalla** y activa Deskway Host en la página de Ajustes del Sistema que
   se abre. Cuando macOS ofrezca salir de la app y volver a abrirla, acepta, o haz clic en **Reiniciar Deskway** en el
   panel.
2. Haz clic en **Permitir Accesibilidad** y activa Deskway Host en Ajustes del Sistema. Así, la entrada remota del
   mouse y el teclado llega al Mac.

A medida que concedes los permisos necesarios, el panel muestra **Grabación de pantalla permitida** o
**Accesibilidad permitida** hasta que se conceden ambos. Si descartaste una solicitud, el panel ofrece en su lugar
**Abrir ajustes de Grabación de pantalla** o **Abrir ajustes de Accesibilidad**.

Para evitar las solicitudes carpeta por carpeta durante las transferencias de archivos o las operaciones de archivos de la IA, haz clic en
**Abrir ajustes de Acceso total al disco** en el panel y activa este permiso opcional para Deskway
Host. Elige **Salir y volver a abrir** cuando macOS lo ofrezca, o haz clic en **Reiniciar Deskway** en el panel para
que Host vuelva a abrirse.

La firma ad hoc identifica una compilación concreta, así que macOS puede volver a pedir estos permisos
después de una actualización. Cuando el panel muestra **En línea**, el Mac aparece en la lista de equipos del navegador.

<a name="4-allow-the-devices-you-control-from"></a>

## Conectarse desde un navegador

Inicia sesión en el sitio web de Deskway con la contraseña de la cuenta y abre el equipo desde la lista. Usa **Mis dispositivos** para quitar un inicio de sesión. Si el equipo muestra **Vuelve a iniciar sesión en este equipo**, inicia sesión desde el panel de Host con la contraseña actual.

<a name="starting-at-login-and-staying-awake"></a>

## Inicio al iniciar sesión y equipo siempre activo

Al completar la configuración se activan **Abrir al iniciar sesión** y **Mantener este equipo activo**.

- **Abrir al iniciar sesión** abre Deskway Host después de que inicies sesión en macOS. Si el panel muestra
  **Ítem de inicio de sesión pendiente de aprobación**, haz clic en **Aprueba el ítem de inicio de sesión en Ajustes del Sistema** y permite
  Deskway en **General → Ítems de inicio de sesión y extensiones**.
- **Mantener este equipo activo** evita la suspensión del sistema por inactividad mientras Deskway Host se ejecuta. Con la batería
  por debajo del 15 %, Deskway retira la solicitud de esta opción y la vuelve a aplicar con alimentación externa o cuando la batería
  alcanza el 15 % o más. Las sesiones activas mantienen sus propias solicitudes. La pantalla puede apagarse igualmente entre
  sesiones. Una sesión de escritorio reactiva la pantalla.

Cuando el servicio local está detenido, puedes activar o desactivar cada opción por separado. Cerrar sesión en el panel también quita el ítem de inicio de sesión y deja de mantener
el Mac activo. Si macOS conserva el ítem de inicio de sesión, Deskway Host lo quita la próxima vez que se abra
sin sesión iniciada.

Un portátil Mac entra en reposo al cerrar la tapa, salvo que esté en el modo de pantalla cerrada de macOS, que
requiere alimentación externa, una pantalla externa y un teclado y un mouse o trackpad. Deskway
no puede cambiar este comportamiento de macOS.

<a name="using-a-mac-remotely"></a>

## Usar un Mac de forma remota

- Usa la tecla Comando del teclado remoto para los atajos del Mac, como ⌘C y ⌘V.
- Con varias pantallas, el navegador muestra una vista previa de cada una y permite cambiar entre ellas.
- Los navegadores actuales dibujan el puntero localmente. En navegadores más antiguos, el puntero se dibuja en el
  video. Para excluirlo del video, inicia Deskway Host con `DESKWAY_CAPTURE_CURSOR=0` en su
  entorno.
- Para bloquear el Mac, envía Control-Command-Q con el teclado remoto. Mientras mantengas la sesión iniciada en
  macOS y los permisos estén concedidos, puedes escribir la contraseña del Mac en la pantalla de bloqueo desde la
  vista remota. Cerrar sesión en macOS cierra Deskway Host.
- El uso compartido del portapapeles está desactivado hasta que lo actives en la barra de herramientas de la sesión. Una vez activado, el texto, el HTML
  y las imágenes copiados en un lado se pueden pegar en el otro. Los archivos copiados en el Mac se pueden
  obtener con **Traer aquí**.
- **Enviar archivos o imágenes** envía contenido al Mac. Los archivos se guardan en `Downloads/Deskway` y en el portapapeles.
  Es posible que macOS solicite acceso a Descargas la primera vez. Consulta [Control remoto](overview.md#remote-control)
  para el uso compartido del portapapeles y la obtención de archivos del Mac.
- El Mac se puede controlar sin un monitor conectado siempre que macOS proporcione una pantalla que capturar.
- Durante una sesión, el menú y el panel de Deskway Host aparecen en el video. El aviso con el
  botón de desconexión y el borde siguen visibles en el propio Mac. Pasa el puntero sobre el aviso o
  haz clic en su icono de advertencia y, después, elige **Desactivar acceso remoto** y **Confirmar** para terminar las sesiones
  remotas, mantener en ejecución los shells de Deskway y detener los programas iniciados por clientes de IA.

La configuración y el token de inicio de sesión se guardan en `~/Library/Application Support/Deskway/host.json`.

El **Modo de privacidad** del panel del host está desactivado de forma predeterminada. Mientras una persona está conectada a Pantalla,
Terminal o Archivos, cubre todas las pantallas locales y quien controla el equipo puede seguir usando esas vistas.
Las sesiones solo de IA no activan la cubierta. El panel del host,
sus confirmaciones y la franja de control permanecen visibles localmente. La ventana del terminal queda bajo la
cubierta. La entrada del mouse y el teclado sigue funcionando, incluida la entrada en el propio Mac. La cubierta no puede aparecer
en la pantalla de inicio de sesión ni en la de bloqueo de macOS.

Los comandos de IA normales usan `$SHELL -lc`, o `/bin/zsh -lc` si `SHELL` no está definido. Deskway agrega
los directorios que tu shell interactivo agrega a PATH. Un perfil de inicio de sesión que restablece PATH los
descarta.

<a name="terminal-and-files"></a>

## Terminal y Archivos

Elegir **Salir** en el Dock o pulsar **Command+Q** cierra el panel y la ventana de Deskway Shell. Deskway Host sigue ejecutándose en la barra de menús. Para detener el host, elige **Salir** en el menú de su icono de la barra de menús.

**Archivos** se abre en tu carpeta de inicio y te permite examinar, subir y descargar
con los permisos de tu cuenta de macOS. Terminal y Archivos funcionan sin Grabación de pantalla ni
Accesibilidad. Si macOS bloquea el acceso a una carpeta, Archivos muestra la denegación en esa carpeta.
El panel del host tiene un botón opcional **Abrir ajustes de Acceso total al disco**. El shell se ejecuta con los
permisos de privacidad de Deskway Host, que pueden ser distintos de los de la app Terminal.

Abre **Terminal** en la página del equipo para elegir un shell en ejecución o iniciar uno.
La [barra lateral](overview.md#workspace) muestra los terminales del equipo; los iconos de herramientas de la parte superior
permiten cambiar a Escritorio y Archivos. Consulta [Terminal](overview.md#terminal) para la selección del shell y la carpeta inicial.
Mientras la pantalla está bloqueada, escribe en Terminal o Archivos la contraseña de la cuenta local de macOS
con la sesión iniciada. La pantalla sigue bloqueada. Este dispositivo puede volver a conectarse con el mismo inicio de sesión de Deskway
sin volver a escribir la contraseña hasta que se desbloquee el Mac. **Acceso con el equipo bloqueado**, desactivado de forma predeterminada, omite la contraseña para los navegadores autorizados del usuario con la sesión iniciada; el escritorio sigue bloqueado y el acceso de la IA no cambia. Los terminales conservados
siguen ejecutándose, y las transferencias interrumpidas pueden reanudarse en la misma página. Cambiar de usuario
termina el acceso al espacio de trabajo. Cerrar la sesión termina el host y sus terminales.
Un equipo configurado como solo visualización ofrece únicamente la visualización del escritorio.

<a name="deskway-shell"></a>

### Deskway Shell

En el panel de Host, elige **Abrir** en la fila **Terminal** para usar Deskway Shell. Usa **+** para abrir una pestaña y los atajos de división de **Configuración** para
crear paneles. Arrastra un divisor para cambiar el tamaño de los paneles. Configuración también muestra las fuentes monoespaciadas instaladas
y te permite ajustar el tamaño del texto, cambiar los atajos y restaurar los valores predeterminados.

Arrastra una pestaña a lo largo de la franja para cambiar su posición guardada. Mantenla cerca de un borde para desplazarte por
más pestañas, o presiona **Esc** para devolverla a su posición original. **Ctrl+Shift+Page Up** y
**Ctrl+Shift+Page Down** mueven la pestaña seleccionada una posición a la izquierda o a la derecha.

**Command+W** cierra el panel activo, **Option+Command+W** cierra su pestaña y
**Shift+Command+W** cierra la ventana de Shell. **Ctrl+Tab** y **Ctrl+Shift+Tab** también cambian a
la pestaña siguiente o anterior. Usa **Command+J** para ir al siguiente terminal en espera, **Command+Home** y
**Command+End** para desplazarte al principio o al final, y **Command+A** para seleccionar todo el texto del terminal.

Cuando hay más de un shell disponible, **Shell de los terminales nuevos** en **Configuración** cambia el shell de las nuevas pestañas y paneles.

La barra lateral **Grupos** muestra los terminales agrupados. Arrastra su borde para cambiar el ancho, o
haz doble clic en él para restablecerlo. Selecciona el encabezado de un grupo para contraer o expandir sus filas. El encabezado
muestra cuántos terminales están trabajando y el total. Una fila expandida muestra el número, el nombre y las etiquetas del terminal en la
primera línea, el estado en la segunda y el título en la tercera. Consulta [Grupos de terminales](overview.md#terminal-groups)
para la pertenencia y el orden.

Arrastra el encabezado de un panel o una fila de la barra lateral sobre un panel para dividirlo. Los tercios izquierdo y derecho ocupan
toda la altura del panel. En la columna central, los tercios superior e inferior dividen por encima y por debajo.
La vista previa muestra **Colocar a la izquierda**, **Colocar a la derecha**, **Colocar arriba** o **Colocar abajo**.
Suelta el encabezado de un panel en el centro de otro panel de la misma pestaña para **Intercambiar posiciones**.
Cuando no se admite una operación de soltar, se explica el motivo, por ejemplo al soltar una fila de la barra lateral en el centro o al intentar
un intercambio entre pestañas.

Los errores al abrir o cerrar aparecen en el panel afectado, con **Reintentar** y **Cerrar este panel**.
Un panel que se está usando en otro dispositivo ofrece **Tomar el control**. Cuando el otro dispositivo libera el shell,
el panel se vuelve a conectar y muestra la salida reciente. Si se pierde la conexión, el otro dispositivo dispone de hasta
60 segundos para volver. Cerrar la ventana o desactivar el acceso remoto deja los shells en ejecución.
La confirmación de cierre de una pestaña indica qué shells ocupados permanecerán abiertos. Vuelven a aparecer como pestañas
nuevas cuando se liberan.

Deskway permanece en el Dock mientras su panel o la ventana de Shell están abiertos, aunque estén minimizados.

<a name="updating"></a>

## Actualización

Sal de Deskway Host (**Salir** en su menú de la barra de menús), descarga el DMG de la nueva versión y reemplaza
`Deskway.app` en Aplicaciones. Es posible que macOS vuelva a pedir los permisos.

<a name="uninstalling"></a>

## Desinstalación

Si este Mac ejecuta el servicio local, usa el cuadro de diálogo de detención antes de desinstalar. Para borrar
los datos del servidor local y cerrar la sesión del Mac en él, selecciona **Eliminar también los datos del servicio local**.
De forma predeterminada, los datos se conservan en `~/Library/Application Support/Deskway/local-server/`.

Haz clic en **Cerrar sesión** en el panel de Host. Si este Mac ejecutaba su propio servidor local, aprueba cualquier solicitud de macOS
para quitar la raíz que agregó Deskway Host. Después, en el navegador, abre la página del Mac desde **Mis dispositivos** y elige **Quitar de la cuenta** en su menú,
sal de Deskway Host y mueve `Deskway.app` de Aplicaciones a la Papelera. Para quitar también su
configuración, elimina `~/Library/Application Support/Deskway`.

<a name="building-from-source"></a>

## Compilar desde el código fuente

En un Mac con Apple silicon y macOS 15 o posterior, instala [Rust](https://rustup.rs/), Go, CMake
y las herramientas de desarrollo de línea de comandos de Apple (`xcode-select --install`), y ejecuta:

```sh
./scripts/build-mac-host.sh --install          # compila, instala en /Applications y abre la app
./scripts/build-mac-host.sh --dmg              # bin/DeskwayHost-macos-arm64.dmg (solo Apple silicon)
./scripts/build-mac-host.sh --universal-dmg    # bin/DeskwayHost-macos-universal.dmg (Apple silicon e Intel)
```

`--universal-dmg` necesita el destino de Rust para Intel: `rustup target add x86_64-apple-darwin`. Vuelve a ejecutar
`--install` para actualizar en su lugar una copia ya instalada.

<a name="troubleshooting"></a>

## Solución de problemas

| Síntoma | Qué comprobar |
|---|---|
| El navegador muestra una pantalla negra | Grabación de pantalla está permitida para el Deskway Host instalado, y la app se volvió a abrir después de permitirla |
| El video funciona, pero el mouse y el teclado no | Accesibilidad está permitida para Deskway Host |
| Los permisos están activados, pero tras una actualización se siguen indicando como ausentes | Quita Deskway Host de ambas listas en Ajustes del Sistema y vuelve a permitirlo |
| **No se puede conectar con el servidor** | La dirección del servidor se abre en Safari en este Mac |
| **Vuelve a iniciar sesión en este equipo** | Inicia sesión localmente con la contraseña actual de la cuenta |
