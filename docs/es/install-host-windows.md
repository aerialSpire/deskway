# Instalar Deskway Host en Windows

[English](../install-host-windows.md) · [简体中文](../zh-Hans/install-host-windows.md) · [繁體中文](../zh-Hant/install-host-windows.md) · [日本語](../ja/install-host-windows.md) · [Deutsch](../de/install-host-windows.md) · Español · [Português (Brasil)](../pt-BR/install-host-windows.md)

Deskway Host se ejecuta en el equipo que quieres controlar. Después de que Windows se inicie, alguien debe iniciar sesión
en el equipo para que se pueda acceder a él de forma remota. Sigue siendo accesible cuando esa sesión de Windows está bloqueada,
siempre que su panel de Deskway Host esté conectado.

Necesitas:

- Windows 10 o Windows 11 de 64 bits en un procesador x64.
- Una cuenta de administrador en ese equipo, para la instalación.
- La dirección de un servidor de Deskway, como `https://desk.example.net`, y la cuenta a la que pertenece
  el equipo. Para ejecutar tu propio servidor, consulta [Autoalojamiento](self-hosting.md).

<a name="1-download"></a>

## 1. Descargar

Abre la [página de versiones](https://github.com/aerialSpire/deskway/releases), elige la versión más reciente y descarga
**`DeskwayHost-Setup-windows-x64.exe`** de su lista **Assets**. (El otro `.exe` de esa lista,
`deskway-windows-x64.exe`, es el programa cliente de IA, no el host).

Las compilaciones publicadas no tienen firma de código. Al abrir el archivo, Windows SmartScreen puede mostrar
“Windows protegió su PC”. Elige **Más información**, comprueba que el archivo sea `DeskwayHost-Setup-windows-x64.exe`
y elige **Ejecutar de todas formas**.

Si prefieres compilarlo tú mismo, consulta [Compilar desde el código fuente](#building-from-source).

<a name="2-install"></a>

## 2. Instalar

1. Ejecuta `DeskwayHost-Setup-windows-x64.exe`. Se abre la ventana **Instalar Deskway Host**.
2. Haz clic en **Instalar**. Cuando Windows solicite permisos de administrador, haz clic en **Sí**.
3. El instalador instala e inicia el servicio del sistema y, a continuación, muestra **Instalación completada**.
   Haz clic en **Listo**.

Deskway Host se inicia con Windows. Busca el icono oscuro con el teléfono de cristal y la lupa en el
área de notificación (bandeja del sistema).

Si el panel se desconecta, terminan todas las sesiones remotas. El agente de Deskway intenta hasta tres veces
volver a abrir el panel. Si sigue sin poder conectarse, ambos servicios de Deskway se detienen y el equipo queda
sin conexión. Los servicios pueden volver a iniciarse con Windows o cuando alguien abre Deskway Host.

Al elegir **Salir** en el icono de la bandeja, se te pregunta si quieres detener Deskway. Confirma y aprueba la solicitud de
administrador de Windows para detener ambos servicios, cerrar el panel y dejar el equipo sin conexión.

<a name="3-sign-in-this-computer"></a>

## 3. Iniciar sesión en este equipo

El panel de Deskway Host se abre cuando termina la instalación. Para abrirlo más tarde, elige
**Abrir Deskway Host** en el icono de la bandeja.

1. En **Iniciar sesión en este equipo**, escribe la **Dirección del servidor**, la **Cuenta** y la
   **Contraseña**, y haz clic en **Iniciar sesión**.
2. Comprueba la cuenta y el servidor que aparecen en la confirmación. Elige **Permitir** solo si se trata de tu propia
   cuenta, o **Ahora no** para iniciar sesión con el acceso remoto desactivado. Después, Windows solicita la aprobación
   de un administrador. Para habilitar el acceso más adelante, elige **Permitir conexiones remotas** en el panel.
3. El panel muestra **En línea**. El equipo aparece ahora en la lista de equipos del navegador.

Cuando la franja en pantalla indique control remoto, pasa el puntero sobre ella o haz clic en su icono de advertencia. Elige
**Desactivar acceso remoto** y, después, **Confirmar** para terminar las sesiones remotas, mantener en ejecución los shells de Deskway y
detener los programas iniciados por clientes de IA.

Para un [servidor local](self-hosting.md#local-mode), elígelo en **Encontrados en esta red**
para rellenar **Dirección del servidor**. Si hay un único resultado, se selecciona automáticamente. También puedes pegar la
dirección completa `https://name.local:port#ca=<64 hex digits>` con la huella digital del
registro de inicio del servidor local. Host usa la raíz verificada para sus propias conexiones. Para abrir ese servidor local
en un navegador de este equipo, sigue su [guía del certificado](self-hosting.md#local-mode).

Para dar servicio a tu propia red, elige **Ejecutar un servicio local aquí** en la pantalla de inicio de sesión. Si ya
iniciaste sesión, abre **Opciones avanzadas** y elige **Ejecutar un servicio local aquí…**.
Confirma con **Ejecutar servicio local** y, después, elige **Completar configuración**.
Windows solicita la aprobación de un administrador para iniciar el servicio local. Solo la cuenta de Windows
cuyo panel solicitó el inicio y los miembros del grupo Administradores pueden abrir **Completar configuración**.
Windows solicita permiso para agregar la raíz de este servidor local a la confianza del navegador en todo el equipo.
Al cerrar sesión o desinstalar, se quita la raíz que haya agregado Host. Después de establecer la contraseña de administrador
en el navegador, elige **Escribir contraseña del servicio local** para registrar este equipo. Usa **Abrir** para ir a la
página de inicio de sesión del servidor local. El instalador permite conexiones entrantes
al servidor incluido en redes privadas. Mientras se ejecuta el servicio local, **Iniciar con Windows**
y **Mantener este equipo activo** permanecen activados.

Cerrar sesión en Host con permisos elevados también desactiva el servicio local y restaura la configuración de inicio
automático y de prevención de la suspensión, igual que al detener el servicio local.

El cuadro de diálogo de detención conserva de forma predeterminada los datos del servidor local. Marca **Eliminar también los datos del servicio local**,
elige **Detener y eliminar** y aprueba la solicitud de administrador para borrarlos y cerrar la sesión de
Host en el servidor local.

<a name="4-allow-the-devices-you-control-from"></a>

## Conectarse desde un navegador

Inicia sesión en el sitio web de Deskway con la contraseña de la cuenta y abre el equipo desde la lista. Usa **Mis dispositivos** para quitar un inicio de sesión. Si el equipo muestra **Vuelve a iniciar sesión en este equipo**, inicia sesión desde el panel de Host con la contraseña actual.

<a name="terminal-and-files"></a>

## Terminal y Archivos

Después de iniciar sesión en Windows, abre la página del equipo y elige **Terminal** o **Archivos**.
Los comandos de IA normales usan el primer `pwsh.exe` del `PATH`, después
`%ProgramFiles%\PowerShell\7\pwsh.exe` y, por último, Windows PowerShell de la carpeta del sistema de Windows.
Archivos se abre en tu carpeta de perfil. La raíz muestra las unidades, y puedes examinar, subir, reemplazar
y descargar archivos con los permisos de tu cuenta de Windows.

Abre **Terminal** en la página del equipo para elegir un shell en ejecución o iniciar uno.
La [barra lateral](overview.md#workspace) muestra los terminales del equipo; los iconos de herramientas de la parte superior
permiten cambiar a Escritorio y Archivos. Consulta [Terminal](overview.md#terminal) para la selección del shell y la carpeta inicial.
Mientras Windows está bloqueado, abre Terminal o Archivos y escribe la contraseña de la cuenta
de Windows con la sesión iniciada. La pantalla sigue bloqueada. Este dispositivo puede volver a conectarse con el mismo inicio de sesión de Deskway
sin volver a escribir la contraseña hasta que se desbloquee Windows. Usa
el escritorio para descartar un aviso seguro o desbloquear el propio Windows. **Acceso con el equipo bloqueado**, desactivado de forma predeterminada, omite la contraseña para los navegadores autorizados del usuario con la sesión iniciada; el escritorio sigue bloqueado y el acceso de la IA no cambia.
Los terminales conservados siguen ejecutándose mientras la pantalla está bloqueada. Cerrar la sesión o cambiar de usuario
de Windows termina sus terminales. Las subidas interrumpidas pueden reanudarse en la misma página del navegador.
Un equipo configurado como solo visualización ofrece únicamente la visualización del escritorio.

<a name="deskway-shell"></a>

### Deskway Shell

En el panel de Host, elige **Abrir** en la fila **Terminal** para usar Deskway Shell. Usa **+** para abrir una pestaña y los atajos de división de **Configuración** para
crear paneles. Arrastra un divisor para cambiar el tamaño de los paneles. Configuración también muestra las fuentes monoespaciadas instaladas
y te permite ajustar el tamaño del texto, cambiar los atajos y restaurar los valores predeterminados.

Arrastra una pestaña a lo largo de la franja para cambiar su posición guardada. Mantenla cerca de un borde para desplazarte por
más pestañas, o presiona **Esc** para devolverla a su posición original. **Ctrl+Shift+Page Up** y
**Ctrl+Shift+Page Down** mueven la pestaña seleccionada una posición a la izquierda o a la derecha.

Usa **Alt+Shift+J** para ir al siguiente terminal en espera, **Ctrl+Shift+Home** y **Ctrl+Shift+End**
para desplazarte al principio o al final, y **Ctrl+Shift+A** para seleccionar todo el texto del terminal.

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
Si la conexión de un terminal está ocupada, espera un momento y selecciona **Reintentar**. Mientras tanto, puedes cambiar el shell predeterminado en **Configuración**.
Un panel que se está usando en otro dispositivo ofrece **Tomar el control**. Cuando el otro dispositivo libera el shell,
el panel se vuelve a conectar y muestra la salida reciente. Si se pierde la conexión, el otro dispositivo dispone de hasta
60 segundos para volver. Cerrar la ventana o desactivar el acceso remoto deja los shells en ejecución.
La confirmación de cierre de una pestaña indica qué shells ocupados permanecerán abiertos. Vuelven a aparecer como pestañas
nuevas cuando se liberan.

<a name="settings-in-the-panel"></a>

## Configuración del panel

| Opción | Qué hace |
|---|---|
| **Iniciar con Windows** | Activada de forma predeterminada. Si se desactiva, el host no se ejecuta después de reiniciar y aparece sin conexión |
| **Mantener este equipo activo** | Pide a Windows que evite la suspensión por inactividad mientras Deskway Host se ejecuta. La pantalla puede apagarse igualmente |
| **Bloquear al desconectar** | Bloquea Windows cuando termina una sesión de escritorio remoto |
| **Modo de privacidad** | Desactivado de forma predeterminada. Cubre todas las pantallas locales mientras una persona está conectada a Pantalla, Terminal o Archivos. Quien controla el equipo puede seguir usándolos. Las sesiones solo de IA no activan la cubierta |
| **Cerrar sesión** | Deja de usar la cuenta en este equipo. Al volver a iniciar sesión con la misma cuenta, el equipo vuelve tal como estaba. Para quitarlo de la cuenta, abre su página desde **Mis dispositivos** y elige **Quitar de la cuenta** en su menú |

Con la batería por debajo del 15 %, Deskway retira la solicitud de mantener el equipo activo de esta opción. La vuelve a
solicitar con alimentación externa o cuando la batería alcanza el 15 % o más. Las sesiones activas mantienen sus propias solicitudes. En dispositivos
con Modern Standby que funcionan con batería, Windows puede terminar por sí mismo una solicitud de mantener el equipo activo. Deskway
vuelve a emitirla cuando se restablece la alimentación externa.

La persona que está frente al equipo siempre puede ver cuándo se está controlando y puede terminar cualquier sesión
desde el aviso en pantalla o desde el panel.

El modo de privacidad requiere Windows 10, versión 2004 o posterior, para la exclusión de captura. La entrada del mouse y el teclado
sigue habilitada, incluida la entrada en el propio equipo. El panel del host,
sus confirmaciones y la franja de control permanecen visibles localmente. La ventana del terminal queda
bajo la cubierta. La cubierta no puede aparecer en el escritorio seguro de Windows, incluidos la pantalla de bloqueo,
Ctrl+Alt+Del y las solicitudes seguras de UAC.

<a name="keeping-a-laptop-reachable-with-its-lid-closed"></a>

### Mantener accesible un portátil con la tapa cerrada

En Windows, abre **Panel de control → Hardware y sonido → Opciones de energía → Elegir el comportamiento del cierre
de la tapa**. En la columna **Con corriente alterna**, establece **Al cerrar la tapa** en **No hacer nada**
y guarda los cambios.

<a name="updating"></a>

## Actualización

Descarga el `DeskwayHost-Setup-windows-x64.exe` de la nueva versión y ejecútalo. Detecta la versión instalada y
ofrece **Actualizar**. Se conservan los datos de inicio de sesión y los dispositivos permitidos.

<a name="uninstalling"></a>

## Desinstalación

Vuelve a ejecutar `DeskwayHost-Setup-windows-x64.exe`, o usa **Configuración → Aplicaciones → Deskway Host → Desinstalar**, y elige
**Desinstalar**. El instalador conserva los datos de inicio de sesión de este equipo y los dispositivos permitidos para una
reinstalación posterior, a menos que marques la opción para eliminarlos.
El cuadro de diálogo de desinstalación tiene su propia casilla **Eliminar también los datos del servicio local** para
`%ProgramData%\Deskway\local-server\`.
Al desinstalar se cierran todos los terminales de Deskway y los programas que se ejecutan en ellos. Si hay terminales abiertos, el
cuadro de diálogo de desinstalación indica cuántos.

<a name="building-from-source"></a>

## Compilar desde el código fuente

En Windows, instala [Rust](https://rustup.rs/) (estable, con la cadena de herramientas MSVC), las herramientas de compilación de
C++ de Visual Studio y CMake, y ejecuta:

```powershell
cargo build --locked --release -p deskway-host
```

El resultado es `target\release\deskway-host.exe`. Cópialo o cámbiale el nombre a `DeskwayHost-Setup-windows-x64.exe` y
ejecútalo. Cuando el nombre de archivo del programa contiene “setup”, se abre el instalador.
Para incluir el servidor local, compila `./cmd/deskway-server` con Go y establece `DESKWAY_SERVER_EXE`
en la ruta absoluta del `deskway-server.exe` resultante antes de compilar Host.

Para probar Deskway sin instalar el servicio, ejecuta `scripts\try-local.ps1`. El script compila e inicia
un servidor y el host en un mismo equipo con Windows. En la primera ejecución, abre el enlace que muestra y
configura la cuenta de administrador; después, usa esa cuenta para registrar el host de prueba.
En la misma sesión de PowerShell, ejecuta `.\target\release\deskway-host.exe remote-access on` para
permitir conexiones al host de prueba.

<a name="troubleshooting"></a>

## Solución de problemas

| Síntoma | Qué comprobar |
|---|---|
| “Se canceló en el aviso de Windows. No se ha cambiado nada.” | Vuelve a ejecutar el instalador y haz clic en **Sí** cuando Windows lo solicite |
| **No se puede conectar con el servidor** | La dirección del servidor es correcta y se abre en un navegador de este equipo |
| El inicio de sesión falla por contraseña incorrecta | Usa la contraseña elegida al configurar o recuperar la cuenta |
| **Vuelve a iniciar sesión en este equipo** | Inicia sesión localmente con la contraseña actual de la cuenta |
| La cuenta no puede agregar más equipos | Cada cuenta puede tener hasta 10 equipos. En **Mis dispositivos**, abre la página de un equipo que no uses y quítalo desde su menú |
| El navegador muestra “Este equipo necesita una actualización” | Actualiza Deskway Host a la versión del servidor |
