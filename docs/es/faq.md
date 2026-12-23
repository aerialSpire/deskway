# Preguntas frecuentes

[English](../faq.md) · [简体中文](../zh-Hans/faq.md) · [繁體中文](../zh-Hant/faq.md) · [日本語](../ja/faq.md) · [Deutsch](../de/faq.md) · Español · [Português (Brasil)](../pt-BR/faq.md)

Respuestas breves a las preguntas más habituales sobre Deskway.

<a name="is-deskway-free"></a>

## ¿Deskway es gratuito?

Sí. Deskway es de código abierto, con licencia AGPL-3.0, y su uso es gratuito.

<a name="can-claude-code-or-codex-control-a-computer-other-than-the-one-it-runs-on"></a>

## ¿Pueden Claude Code o Codex controlar un equipo distinto del que los ejecuta?

Sí. Una vez conectado a Deskway mediante MCP, cualquiera de los dos puede usar todos los equipos de la cuenta que tengan activado el control por IA, y los [teléfonos, tabletas, emuladores y simuladores](devices.md) conectados a ellos. [Clientes de IA](ai-clients.md)

<a name="which-ai-clients-are-supported"></a>

## ¿Qué clientes de IA son compatibles?

Claude Code, Codex, ChatGPT y otros clientes MCP. Un cliente instalado en un equipo se conecta mediante el programa `deskway`. Las aplicaciones de IA móviles y en la nube se conectan por HTTPS cuando el MCP remoto está habilitado en el servidor.

<a name="what-can-the-ai-do-on-a-computer"></a>

## ¿Qué puede hacer la IA en un equipo?

Puede ver la pantalla, usar el mouse y el teclado, ejecutar comandos, leer y escribir archivos, y abrir o cerrar aplicaciones. En Linux, la pantalla y las aplicaciones requieren el [escritorio virtual](install-host-linux.md#virtual-desktop-optional) opcional. Cuánto de esto se permite depende del nivel de IA del dispositivo. [Acceso](devices.md#access)

<a name="how-is-the-ai-kept-under-control"></a>

## ¿Cómo se mantiene la IA bajo control?

El control por IA está desactivado en todos los dispositivos hasta que lo activas, con el nivel que elijas. Cada cliente de IA necesita aprobación en un navegador con la sesión iniciada. Hasta ocho dispositivos de IA pueden usar un equipo a la vez. En el navegador puedes pausar o finalizar una sesión de IA. Desde el panel del host se puede desconectar una o detener todo el control por IA. Cada equipo registra las herramientas a las que llaman los clientes de IA y sus resultados.

<a name="do-i-need-a-domain-or-a-public-server"></a>

## ¿Necesito un dominio o un servidor público?

Para una red local, elige **Ejecutar un servicio local aquí** en Deskway Host en Windows o macOS. Para el acceso público, consulta [Autoalojamiento](self-hosting.md#quick-install).

Si los dispositivos comparten una [LAN virtual](self-hosting.md#virtual-lan), el equipo que se va a controlar puede ejecutar el servicio local sin un servidor aparte.

<a name="can-i-connect-when-nobody-is-at-the-computer"></a>

## ¿Puedo conectarme cuando no hay nadie frente al equipo?

Se puede acceder de forma desatendida a un equipo registrado mientras está en línea y tiene habilitado el acceso remoto. En Windows, el acceso al escritorio funciona en la pantalla de bloqueo con el panel del usuario conectado. En macOS, el Host se inicia al iniciar sesión, si está habilitado, y se puede acceder a él en la pantalla de bloqueo después de iniciar sesión. Un servicio systemd de Linux ofrece acceso al terminal y a los archivos, y a su propio [escritorio virtual](install-host-linux.md#virtual-desktop-optional) si está instalado.

<a name="do-i-need-to-install-an-app-to-connect"></a>

## ¿Necesito instalar una aplicación para conectarme?

No. Abre la dirección del servidor en un navegador de un teléfono, una tableta o un equipo. Instalarla como aplicación (PWA) es opcional. Solo los equipos que se van a controlar necesitan Deskway Host.

<a name="can-i-control-a-phone-an-emulator-or-a-simulator"></a>

## ¿Puedo controlar un teléfono, un emulador o un simulador?

Sí. Conéctalo a un equipo con Deskway Host y actívalo en **Mis dispositivos**. Un teléfono Android también puede usar la aplicación Deskway y entonces no necesita ningún equipo. [Dispositivos](devices.md)

<a name="where-does-the-data-go"></a>

## ¿Por dónde pasan los datos?

La pantalla, el sonido del escritorio y la entrada están cifrados de extremo a extremo. Viajan directamente entre el navegador y el equipo cuando la red lo permite y, si no, a través del relé autoalojado, que solo reenvía datos cifrados. El modo local no tiene relé y necesita una ruta directa, también a través de una LAN virtual. Mientras una IA tiene el control, las capturas de pantalla y la salida de los comandos se envían al servicio de IA que se esté usando.

<a name="how-does-deskway-differ-from-rustdesk"></a>

## ¿En qué se diferencia Deskway de RustDesk?

Deskway y RustDesk se pueden autoalojar; Escritorio remoto de Chrome funciona en el servicio de Google. Deskway incluye MCP integrado, con control de acceso de la IA y registro de actividad. RustDesk también muestra el escritorio que un equipo Linux ya tiene. En Linux, Deskway ejecuta su propio escritorio virtual. [Comparación completa](comparison.md)

<a name="does-closing-a-tab-stop-a-command"></a>

## ¿Cerrar una pestaña detiene un comando?

No. Al cerrar un panel o una pestaña del navegador, el terminal sigue ejecutándose en el equipo. Vuelve a abrirlo desde la barra lateral para continuar. Para detener el programa, elige **Finalizar terminal** y confírmalo. Consulta [Terminales](overview.md#terminal).

<a name="why-does-a-locked-computer-ask-for-a-password"></a>

## ¿Por qué un equipo bloqueado pide una contraseña?

De forma predeterminada, Terminal y Archivos piden la contraseña del sistema del usuario que tiene la sesión iniciada mientras el equipo está bloqueado. **Acceso con el equipo bloqueado**, en Deskway Host, desactiva esta comprobación en Windows y macOS. Consulta [Admisión de sesiones](security.md#session-admission).
