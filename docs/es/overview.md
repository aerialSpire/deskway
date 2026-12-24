# Introducción a Deskway

[English](../overview.md) · [简体中文](../zh-Hans/overview.md) · [繁體中文](../zh-Hant/overview.md) · [日本語](../ja/overview.md) · [Deutsch](../de/overview.md) · Español · [Português (Brasil)](../pt-BR/overview.md)

Deskway es una solución de control remoto de código abierto y autoalojada, con MCP integrado: puedes trabajar en los mismos equipos que tus agentes de IA, y en los [teléfonos, tabletas, emuladores y simuladores](devices.md) conectados a ellos. Ejecuta el servidor en una máquina Linux pública o en tu propia red en modo local, e instala Deskway Host en cada equipo al que quieras acceder.

<a name="parts"></a>

## Componentes

| Componente | Dónde se ejecuta | Función |
|---|---|---|
| Servidor (`deskway-server`) | Un servidor Linux que administras tú o un equipo de tu red local | Cuentas, registro de equipos, señalización, el relé TURN y el cliente web, en un único binario de Go |
| Cliente web | Un navegador compatible | Donde inicias sesión, administras dispositivos y controlas equipos. Se puede instalar como aplicación (PWA) |
| Deskway Host | Equipos Windows, macOS y Linux | Acceso al escritorio en Windows y macOS. Terminal, archivos y herramientas de IA en los tres. Un escritorio virtual opcional en Linux |
| Deskway para Android | Un teléfono con Android 11 o posterior | Convierte el teléfono en un dispositivo de la cuenta sin necesidad de un equipo. Consulta [la aplicación](devices.md#the-deskway-app-for-android) |
| `deskway` | La máquina donde se ejecuta un cliente de IA | Conecta clientes MCP, como Claude Code, a tus equipos. Windows, macOS y Linux |

El video y la entrada viajan directamente entre el navegador y el equipo mediante WebRTC cuando la red
lo permite. Si no, pasan por un relé TURN administrado por ti, que solo reenvía tráfico cifrado. El servidor incluye un relé y, en modo público, admite [nodos de relé adicionales](self-hosting.md#relay-nodes).
Al conectarse o reconectarse, el navegador conserva las rutas que informa el equipo mientras se
verifica su respuesta, de modo que puede probarlas en cuanto esa respuesta se aplica.

<a name="features"></a>

## Funciones

<a name="remote-control"></a>

### Control remoto

- Los escritorios de Windows y macOS se abren en el navegador. En pantallas táctiles, la sesión ofrece
  modos de puntero y un panel táctil. Escritorio, Terminal y Archivos comparten la conexión con el equipo.
  Otro navegador con la sesión iniciada puede tomar el control del escritorio mientras el navegador anterior conserva sus
  terminales y archivos. Al salir de Escritorio, la imagen se pausa y el control se reserva durante 30 segundos.
- Activa o desactiva **Mantener conectado** en el menú del equipo. De forma predeterminada, los cinco equipos usados más recientemente
  permanecen conectados. Las demás conexiones se cierran tras dos minutos sin uso. Un equipo que se mantiene
  conectado muestra un icono de enlace junto a su indicador de señal.
- Los navegadores con la sesión iniciada pueden conectarse de forma desatendida cuando el host está en línea y su configuración permite el
  acceso remoto. Deskway Host se ejecuta en el área de notificación de Windows o en la barra de menús de macOS.
- En Windows, primero alguien debe iniciar sesión localmente. Con el panel de Deskway Host de ese usuario conectado,
  el acceso al escritorio funciona en la pantalla de bloqueo y en los avisos de UAC. Si el panel se desconecta, las sesiones
  remotas terminan. Para ver el escritorio en macOS se necesita el permiso de Grabación de pantalla. Un Mac sin monitor
  se puede seguir controlando si macOS ofrece una pantalla que capturar. Consulta las guías de [Windows](install-host-windows.md)
  y [macOS](install-host-macos.md).
- Un equipo Linux puede ejecutar su propio [escritorio virtual](install-host-linux.md#virtual-desktop-optional), que se abre
  en el navegador como los demás.
- Un equipo incorpora los dispositivos Android, iPhone, iPad, emuladores y simuladores a los que puede acceder. Activa cada
  uno en **Mis dispositivos** y abre su pantalla como la de un equipo. Consulta [Dispositivos](devices.md).
- **Configuración** (el engranaje de la barra superior o el menú de la cuenta) es una página como las demás: **General**
  (idioma, apariencia, diseño), **Escritorio** (imagen, sonido, pantalla completa al tomar el control, ventanas de escritorio independientes
  en horizontal), el shell, el texto y la barra lateral del terminal, y los atajos de teclado. Atrás te devuelve a donde la abriste.
- En **Configuración**, en **Imagen**, **Más nítida** mantiene el texto definido y **Más fluida** funciona a un máximo
  de 24 fps. El icono de imagen de la barra del escritorio alterna entre esos mismos modos.
- Abre **Apariencia**, junto al botón de idioma, para elegir **Según el sistema**, **Claro** u
  **Oscuro**. La elección se guarda en este navegador y se aplica a todas sus ventanas de Deskway.
- La aplicación web se puede instalar en el escritorio o en la pantalla de inicio en los navegadores compatibles. Búscala por
  el teléfono de cristal y la lupa sobre el colorido icono Aurora. Deskway Host usa el icono oscuro Night.
  En los sistemas compatibles, el acceso directo Terminal de la aplicación instalada abre los terminales en una ventana propia.
- Para oír el sonido del equipo en el navegador, activa **Enviar el sonido durante el control remoto** en Deskway Host en Windows o macOS y usa **Sonido** en la barra del escritorio. El mismo botón silencia la reproducción. Elige **Reproducir** si el navegador pausa el sonido. El control requiere una pista de audio negociada. El sonido se detiene al salir de la vista de escritorio. Los hosts Linux ofrecen acceso al terminal y a los archivos, sin sonido de escritorio.
- Abre **Detalles de la conexión** desde el estado de la conexión en la barra. **Ruta** muestra el recorrido de la conexión y **Envío** indica si la imagen está esperando a la red. **Método de conexión** cambia cómo se conecta este equipo o ajusta su velocidad de envío, y muestra la mejor velocidad recibida con cada método probado. El navegador recuerda la elección para este equipo. **Volver a medir la velocidad** reinicia la estimación del ancho de banda del host, cuando está disponible en la vista de escritorio.
- **Portapapeles** ofrece **Compartir el portapapeles con este equipo**. Con el uso compartido activado, el texto y el HTML pueden pasar de un dispositivo a otro. Las imágenes, los archivos y el texto que requiere un gesto en el navegador se pueden traer con **Traer aquí**. El texto se sincroniza automáticamente cuando el navegador lo permite. Usa **Pegar en remoto** en el panel, o **Pegar** en una tarjeta de imagen o de permiso, para pegar en la posición del cursor remoto. **Enviar archivos o imágenes** coloca una sola imagen en el portapapeles remoto. Los demás archivos se guardan también en `Downloads/Deskway`.

  Cuando controlas el mismo equipo que estás usando, el navegador y el escritorio comparten el portapapeles. Pega con el atajo de teclado habitual. El panel lo explica y sigue ofreciendo **Enviar archivos o imágenes**.

  ![El panel Portapapeles, con un archivo para recuperar y un botón para enviar archivos](../images/clipboard-en.png)

<a name="workspace"></a>

### El espacio de trabajo

**Mis equipos** muestra cada equipo como una tarjeta. Pulsa su imagen o su nombre para abrir la página del equipo.
Pulsa la alerta de una imagen para abrir el terminal que más atención requiere. Los tres iconos junto al logotipo de Deskway abren
**Terminal**, **Escritorio** y **Archivos**. En vertical, un solo botón abre el menú.
En horizontal, vuelve al último terminal abierto, al mosaico de pantallas o a la lista de unidades.
Arrastra un recurso al borde de un panel para dividir la pestaña y arrastra un divisor para cambiar el tamaño de los paneles. Haz doble clic en una pestaña para ponerle nombre.
Al volver a cargar la página se restauran el diseño y las carpetas. Si ha terminado un terminal de una vista dividida, elige
un terminal en ejecución o crea uno en el hueco vacío.

La barra lateral enumera todos los equipos en el orden de **Mis equipos**, cada uno con un único estado: su latencia,
**Conectando**, **En línea**, la última vez que estuvo en línea o lo que necesita (**Bloqueado**, **Volver a iniciar sesión**,
**Actualización necesaria**, **Reintentar**). Debajo de cada equipo, la herramienta muestra lo que tiene en él: terminales y sus grupos,
pantallas, ubicaciones y unidades. **Todos los equipos** filtra la barra lateral sin cerrar pestañas.
Señala una fila, o toca ⋯ en una pantalla táctil, para ver sus acciones: abrirla
con otra herramienta, **Mantener conectado**, detalles, cambiar el nombre. Pulsa **Command+P** en macOS
o **Ctrl+Shift+P** en Windows y Linux para buscar un equipo, un terminal o una carpeta reciente. Contrae la barra lateral a
iconos con el botón de su parte inferior; las tres herramientas comparten su ancho y su estado contraído.

- **Escritorio** muestra las pantallas de todos los equipos, o la imagen de un equipo con sus pantallas como pestañas.
  La barra de herramientas se desplaza lateralmente. Pulsa el indicador de señal junto a la calidad de imagen para ver los detalles de la conexión en tiempo real. Abre **Mouse**
  para bloquear el puntero. En pantalla completa, usa la pestaña superior para volver a mostrar la barra de herramientas. Deskway pide confirmación antes de
  mostrar el equipo que estás usando. En horizontal, usa **Abrir en una ventana aparte** en un panel para sacarlo del diseño.
  También puedes configurar los escritorios para que se abran directamente en ventanas independientes. En ese caso, al seleccionar un equipo el espacio de trabajo
  no cambia. Si el navegador bloquea la ventana nueva, el escritorio se abre en el espacio de trabajo.
- **Archivos** enumera las unidades de todos los equipos con su tipo, sistema de archivos y espacio libre, o las carpetas
  de un equipo. Las unidades de red que no responden de inmediato se omiten. Dentro de una carpeta, pulsa el encabezado de una
  columna para ordenar, arrastra su borde para cambiar el ancho y elige las columnas en ⋯. Suelta archivos o carpetas en una ubicación de la
  barra lateral para subirlos allí; la carpeta abierta no cambia. **Abrir un terminal aquí** inicia un terminal en una carpeta y
  **Copiar ruta** copia la ruta completa al portapapeles.

Abre **Mis dispositivos** para agregar un cliente de IA o configurar permisos. Abre los detalles de un equipo para
revisar su registro de actividad.

![Escritorio remoto a la izquierda; un terminal y los archivos del proyecto apilados a la derecha](../images/workspace-es.png)

<a name="on-screen-keyboard"></a>

### Teclado en pantalla

**Teclado** abre el mismo teclado en pantalla en Escritorio y en Terminal. La fila rápida incluye teclas modificadoras, **Esc**, **Tab**, **Shift+Tab**, **Ctrl+C**, un joystick direccional y **Enter**. **Ocultar teclado** lo reduce a la barra. **Expandir teclado** vuelve a mostrar las teclas. **Método de entrada** usa el método de entrada propio del dispositivo.

- **Redactar** permite editar el texto antes de enviarlo. En Terminal, **Solo pegar** pega el borrador y **Enviar** lo pega y pulsa Enter. En Escritorio, **Insertar** envía el texto sin pulsar Enter.
- **Imágenes**, en Terminal, sube las imágenes que eliges, pegas o sueltas, y pega sus rutas. En Escritorio, **Imágenes** usa **Enviar archivos o imágenes** y pega automáticamente al terminar la transferencia, incluso con el portapapeles compartido desactivado. Los archivos que sueltas en un escritorio se guardan en la carpeta Descargas del equipo mediante la subida de Archivos, sin límite de tamaño.
  Si **Redactar** está abierto en Terminal, las rutas se insertan en el borrador.
- Mientras el equipo no confirma la recepción de la entrada del terminal, se muestra **Enviando…**. El borrador de Redactar permanece en el cuadro hasta que se confirma el pegado.

<a name="terminal"></a>

### Terminales

Los terminales se conectan a los equipos en línea para mostrar sus listas de terminales y su actividad. Un terminal
se abre cuando muestras su pestaña o su página.

Los terminales se abren en la misma página que **Mis equipos**. Desde la página de inicio en vertical, toca
**Mis equipos** o usa Atrás para volver a la lista. El acceso directo Terminal de la aplicación instalada
los abre en una ventana propia.

El estado del equipo explica por qué se rechaza el acceso. Cuando un equipo está bloqueado y la cuenta
está disponible, escribe su contraseña de inicio de sesión para usar Terminal y Archivos mientras el escritorio sigue bloqueado.
La verificación de la contraseña se aplica a todas las páginas y reconexiones con el mismo inicio de sesión de Deskway en este
dispositivo hasta que se desbloquea el equipo. En Windows y macOS, **Acceso con el equipo bloqueado** en Deskway
Host omite esta verificación para los navegadores autorizados del usuario que tiene la sesión iniciada. Está desactivado de
forma predeterminada, mantiene el escritorio bloqueado y no cambia el acceso de la IA.
En macOS, el protector de pantalla restringe el acceso cuando el sistema empieza a pedir la contraseña.

Deskway elige un diseño horizontal o vertical cuando se abre la ventana. La elección se mantiene en
esa ventana aunque cambies su tamaño, la gires o vuelvas a cargarla. Usa el botón de diseño de la barra superior o
el menú de la cuenta para cambiarlo sin cerrar los terminales abiertos.

En horizontal, la barra lateral delimita y localiza los terminales; con la barra lateral contraída, el selector
junto a los iconos de herramientas hace lo mismo. Las pestañas abiertas siguen visibles al cambiar de equipo. En vertical,
explora los equipos y sus grupos en la página de inicio, busca por título, carpeta o equipo, o filtra
por equipo o estado. Abre el contador **Requiere atención** para ir a los terminales en espera y a los errores y finalizaciones sin leer de todos los equipos. Ambos diseños ofrecen también este filtro.
Pulsa **Command+P** en macOS o **Ctrl+Shift+P** en Windows y Linux para abrir la búsqueda.
Pulsa **Command+J** o **Alt+Shift+J**, respectivamente, para ir al siguiente terminal en espera de cualquier equipo.
Configuración enumera los atajos de teclado para desplazarse al principio o al final y para seleccionar el texto del terminal.
Al escribir en la búsqueda, después de los terminales encontrados aparecen también las acciones coincidentes, con sus atajos de teclado.

En **Notificaciones**, activa Web Push y **Notificaciones del terminal** para recibir una notificación del sistema cuando un terminal empiece
a esperar una respuesta, o cuando termine sin que nadie haya visto su resultado. Una espera cuenta a partir de los cinco
segundos. El navegador no muestra notificaciones del sistema mientras una página de Deskway de este navegador está en primer plano, ni mientras el
terminal tiene el foco en Deskway Shell en el equipo. **También con Deskway cerrado** entrega la notificación por web push a
través del servicio push de tu navegador (Google, Apple, Mozilla o Microsoft), que solo transporta un mensaje cifrado. Está
desactivado de forma predeterminada. En iPhone y iPad, primero agrega Deskway a la pantalla de inicio.
Al seleccionar una notificación se abre el terminal, y el icono de la aplicación muestra cuántos terminales requieren atención.

Configura un [webhook](terminal-status-rules.md) en tu cuenta para recibir avisos incluso con el navegador en primer plano. La campana pausa ambos canales. Puedes elegir por separado los avisos de espera, finalización y error.

Con **Todos los equipos** seleccionado, si hay varios equipos listos, al abrir un terminal nuevo, dividir un panel o crear un grupo
desde el pie de la barra lateral se te pide que elijas uno. El cuadro de diálogo se abre
con el equipo del panel activo, o con el del panel que se va a dividir, ya seleccionado. Si hay un equipo seleccionado o
solo uno está listo, se usa directamente. El botón **+** de un grupo y el **+** del diseño vertical usan el equipo al que
pertenecen. Cada equipo usa su shell predeterminado definido en Configuración. Los programas reconocidos, como
Claude Code y Codex, muestran su icono mientras se ejecutan, incluso cuando están inactivos.

Elige un terminal para abrirlo en este dispositivo. Si otro dispositivo envió entrada en los últimos diez
segundos, elige **Usar aquí** o **Cancelar**. El dispositivo que tenía el terminal conserva
su última pantalla atenuada y ofrece **Continuar aquí**. Toca el título del terminal para ver los terminales del equipo por grupo, con una vista previa
de cada uno de los abiertos en esta ventana. Si el título se oculta, toca la pestaña gris para volver a mostrarlo. Atrás
cierra el menú, el teclado o la vista de Archivos actual antes de volver a la lista. En vertical, los cuatro
terminales más recientes permanecen abiertos. Al abrir un quinto, el usado hace más tiempo vuelve al equipo.
Al volver a abrir un terminal, su última pantalla sigue visible hasta que se dibuja la salida. En horizontal, tocar un panel lleva
el control del teclado y los gestos táctiles a ese panel.

Cerrar un panel o una pestaña devuelve el terminal al equipo y deja sus programas en ejecución. Cerrar o volver a cargar
la herramienta también los deja en ejecución. Este navegador recuerda tus pestañas y paneles para la cuenta. Para detener los
programas, elige **Finalizar terminal** en el menú del panel o de la barra lateral y confírmalo.

Con **Reabrir terminales tras reiniciar** activado en Deskway Host, cuando se reinicia el equipo o Deskway Host se inicia un
shell nuevo en la carpeta de cada terminal, con su grupo y su nombre. No se recupera nada de lo que se ejecutaba en el terminal
anterior ni se ejecuta ningún comando: un terminal que ejecutaba Codex se vuelve a abrir como un shell en esa carpeta. Si la
carpeta ya no existe, el shell se inicia donde suelen iniciarse los terminales nuevos. La opción está desactivada de forma predeterminada.

**Ver archivos** abre la carpeta actual del terminal en una capa sobre los terminales, a pantalla completa en vertical.
La capa se mueve arrastrando su barra, cambia de tamaño desde los bordes y las esquinas, y ocupa todo el espacio de trabajo al hacer doble clic en
su barra; conserva el tamaño que le diste. Su flecha abre Archivos en esa carpeta. Esc, Atrás o un toque fuera de la capa
la cierran, y los terminales quedan como estaban. **Ver escritorio** cambia al escritorio del equipo en la misma página.

### Terminal

Usa **Shift+Enter** para insertar un salto de línea en Claude Code y Codex. Con la búsqueda del terminal abierta, usa
**Shift+Enter** en el campo de búsqueda para ir a la coincidencia anterior. **Command+G** y
**Shift+Command+G** en macOS, o **F3** y **Shift+F3** en Windows y Linux, van a la coincidencia siguiente
o anterior incluso con el foco en el terminal.

- En la **Configuración** de los terminales, **Shell de los terminales nuevos** permite elegir el shell de cada equipo cuando hay más de uno disponible. Los terminales nuevos suelen iniciarse en el último directorio de trabajo que registró el host y, si no está disponible, en la carpeta personal. Al iniciar un terminal en un grupo se puede usar la carpeta de ese grupo.
- **Buscar**, en la sección **Terminal**, está disponible para el búfer normal. Se oculta mientras un programa a pantalla completa usa la pantalla alternativa. En pantallas táctiles, desliza un dedo para desplazarte o pellizca para cambiar el tamaño del texto. Mantén pulsada la salida normal para entrar en el modo de copia, selecciona el texto y elige **Copiar** o **Listo**.
- Define **Líneas de historial** en **Configuración**. Al principio del búfer normal, **Cargar salida anterior** está disponible cuando el host tiene salida anterior y el búfer aún tiene espacio.
- En la barra del teclado, abre **Gestionar comandos** para guardar o editar comandos de una línea. Arrastra el tirador para ordenarlos. Al elegir uno en **cmd**, se ejecuta de inmediato. El navegador guarda listas separadas por cuenta y programa. Evita guardar contraseñas o claves.
- Cuando el shell marca sus comandos (OSC 133: fish lo hace por sí mismo; los demás shells, una vez configurada su integración de shell), cada comando terminado muestra una barra a su lado, verde si se completó correctamente y roja si falló. Selecciona la barra para copiar el comando o su salida, o para devolver el comando al prompt, donde pulsas Enter para ejecutarlo. Mientras lees la salida extensa de un comando, su prompt permanece fijo en la parte superior; selecciónalo para volver a él. **Ctrl+Flecha arriba** y **Ctrl+Flecha abajo** (**Command+Flecha arriba** y **Command+Flecha abajo** en macOS) recorren los comandos. Deskway nunca modifica tu shell para añadir las marcas; sin ellas, estas teclas llegan al programa.
- Pegar varias líneas en un programa que no ha activado el pegado entre corchetes (bracketed paste) ejecutaría cada línea. Deskway muestra las líneas y pide confirmación antes de pegarlas.
- Al abrir un terminal se muestra el progreso mientras se conecta el canal, llega el historial y se dibuja la salida. Si se agota el tiempo al abrir un terminal existente, se reintenta una vez automáticamente. **No se pudo abrir #{id}** ofrece **Reintentar** y **Elegir otro terminal**. Si se agota el tiempo de una solicitud de terminal nuevo, se abre el selector para que puedas revisar la lista antes de iniciar otro shell.

<a name="terminal-groups"></a>

#### Grupos de terminales

De forma predeterminada, cada terminal empieza en el grupo de su carpeta inicial y sigue la carpeta de trabajo del shell local a medida que cambia. Los terminales que mueves a un grupo personalizado permanecen en él. Los grupos personalizados aparecen primero, seguidos de los grupos de carpetas por orden alfabético. Usa **Nuevo grupo…** para crear un grupo personalizado. Desde su menú puedes cambiarle el nombre o el color y definir una **Carpeta inicial…**. El orden manual se guarda en el equipo y lo comparten los terminales del navegador y Deskway Shell.

En la herramienta de terminales y en Deskway Shell, arrastra un terminal sobre un grupo o entre sus filas para colocarlo. Los grupos de carpetas solo aceptan terminales que estén en ese momento en esa carpeta. **Mover la carpeta al grupo** dirige los terminales de esa carpeta a un grupo personalizado. **Quitar del grupo personalizado** devuelve un terminal al grupo de su carpeta actual hasta que cambie de carpeta. Los encabezados de grupo muestran el número de terminales en actividad y el total. Las filas de terminal marcan **Trabajando** con un anillo y pueden mostrar **Completado**, **En espera** de atención o **Salida sin ver**. Un turno fallido muestra **Error**. Ver un resultado borra su marca de no leído. Las notificaciones normales no cuentan como solicitudes de entrada. Consulta [Reglas de estado del terminal](terminal-status-rules.md) para crear reglas personalizadas.

<a name="files-and-clipboard-from-a-terminal"></a>

#### Archivos y portapapeles desde un terminal

- Haz clic o toca una ruta en la salida del terminal, aunque ocupe varias líneas. Deskway comprueba la ruta en el equipo que ejecuta el terminal. En los archivos locales que admiten ambas acciones, elige **Abrir** para usar la aplicación predeterminada o **Mostrar en el administrador de archivos** para seleccionar el archivo en el Explorador de archivos o en Finder. También puedes copiar la ruta o previsualizar los archivos compatibles.
- Selecciona una ruta en la salida y abre su menú contextual, o mantén pulsada la ruta. Elige **Abrir**, **Vista previa**, **Descargar**, **Mostrar en Archivos** o **Copiar ruta**. Las acciones de archivo dependen del elemento resuelto. Vista previa y Mostrar en Archivos se abren en la capa.
- En un terminal remoto, pulsa un enlace web para elegir qué dispositivo lo abre o para copiar el enlace. En localhost y en las
  direcciones privadas, el equipo remoto aparece primero cuando está disponible. Después de abrirlo en el equipo remoto, selecciona **Ver escritorio**
  en la confirmación para verlo. Los enlaces web locales se abren directamente. Para ver las opciones, haz clic con el botón secundario, mantén pulsada una tecla modificadora o mantén pulsado el enlace.
- `deskway-send` está disponible en los terminales administrados por Deskway en Windows, macOS y Linux. Pásale una o varias rutas de archivo. El navegador muestra los nombres de archivo y **Guardar**, con **Vista previa** si se trata de un único archivo compatible.
- Un programa en ejecución en un terminal puede usar OSC 52 para reemplazar automáticamente el texto de tu portapapeles, incluso si se ejecuta en otro equipo. Si el navegador rechaza la escritura, una vista previa te permite elegir **Copiar** para volver a intentarlo. Reproducir la salida anterior no modifica tu portapapeles.

<a name="files"></a>

### Archivos

- Usa **Ubicaciones** para abrir carpetas y unidades habituales. En el menú de ubicación de Archivos, selecciona **Introduce una ruta…** y escribe la ruta absoluta de una carpeta. A medida que escribes aparecen sugerencias de carpetas. Selecciona una sugerencia para completar el campo y elige **Abrir**. Ordena por nombre, tamaño o fecha de modificación. Usa el menú de carpeta para mostrar los elementos ocultos. **Buscar** encuentra coincidencias de nombre en la carpeta actual y sus subcarpetas.
- **Subir carpeta** crea la estructura de carpetas. Al soltar una carpeta también se conservan las carpetas vacías
  si el navegador las proporciona. Al seleccionar una carpeta en un selector de archivos se pueden omitir las subcarpetas vacías.
- Previsualiza imágenes compatibles, texto UTF-8, y audio o video con búsqueda de posición. Los PDF de hasta 32 MiB
  se abren en el visor de PDF del navegador, si está disponible. Usa **Descargar** si tu navegador no puede mostrar
  un archivo. En Windows y macOS, los archivos admitidos pueden abrirse en la aplicación predeterminada del equipo.
- En vertical, la vista previa ocupa toda la superficie de Archivos. Pellizca una imagen para ampliarla y arrástrala para desplazarla.
  Las vistas previas de texto e imagen muestran los bytes recibidos. Al cerrar la vista previa se cancela la lectura.
- En Transferencias, una descarga ofrece **Mostrar el original en Archivos** para encontrar su origen en el
  equipo conectado; el navegador administra la copia guardada. Una subida ofrece **Abrir** y
  **Mostrar en Archivos** para el archivo en el equipo. Arrastra el botón flotante de Transferencias para
  apartarlo.
- Las descargas más grandes pueden guardarse mediante el administrador de descargas del navegador cuando la página tiene un
  service worker que la controla. El límite de 64 MiB se aplica a la alternativa en memoria.
- Selecciona archivos o carpetas con las casillas. La barra de selección ofrece **Descargar**, **Mover a…**, **Copiar a…**, la eliminación y **Borrar selección**. Usa el menú de carpeta para comprimir o enviar la selección.
- Mover y copiar usan un selector de carpetas que muestra el espacio disponible e incluye la acción **Nueva carpeta**. Deskway pregunta qué hacer con los nombres coincidentes a medida que los encuentra. Al mover entre unidades, se verifica la copia antes de eliminar el origen.
- Eliminar mueve los elementos a la Papelera de reciclaje de Windows o a la Papelera de macOS cuando están disponibles. **Eliminar permanentemente** elimina los elementos seleccionados y su contenido. En Linux sin entorno gráfico se ofrece la eliminación permanente.
- Descarga una carpeta o varios elementos como un único ZIP. **Comprimir** guarda un ZIP con nombre en la carpeta actual. **Extraer…** puede crear una carpeta o usar la actual. Deskway rechaza los archivos comprimidos no seguros o no compatibles.
- **Editar texto** abre archivos UTF-8 de hasta 1 MiB. El editor conserva la marca de orden de bytes y los finales de línea coherentes. Si el archivo cambia en el disco, elige **Volver a cargar** o **Guardar de todos modos**. Si vuelve a cambiar, se pregunta de nuevo.
- **Enviar a otro equipo…** abre una conexión recién autorizada en el modo compatible del destino. Mantén este navegador abierto mientras retransmite los archivos. Copiar, mover, ZIP, extraer y retransmitir muestran el progreso y la opción de cancelar en la franja de transferencias.

<a name="accounts-and-devices"></a>

### Cuentas y dispositivos

- **Mis equipos** muestra la versión de Host instalada, la CPU, la memoria y el uso del disco del sistema, y
  la latencia desde este dispositivo cuando está conectado. La página de un equipo muestra además el modelo de CPU y la capacidad de
  cada disco. Un Host anterior incompatible muestra **Este equipo necesita una actualización** en la vista previa. Un equipo sin conexión muestra **Sin conexión** con el tiempo transcurrido desde la última vez que se vio, si se conoce.
- Varias personas pueden compartir un servidor. El administrador crea sus cuentas en **Miembros**, y
  cada persona ve y controla solo sus propios equipos.
- Inicia sesión con la contraseña de tu cuenta en cada navegador y en cada equipo que agregues.
- Para cerrar el inicio de sesión de un navegador en un dispositivo perdido, quita ese inicio de sesión en **Mis dispositivos**.
- Tu instancia administra las cuentas sin inicio de sesión de terceros. Los enlaces de un solo uso permiten configurar una cuenta y recuperar el acceso. Consulta [Cuentas](accounts.md).

<a name="ai-control"></a>

### Control por IA

- Los clientes de IA locales se conectan mediante `deskway mcp` sin la contraseña de la cuenta. Escribe en el navegador el código de 16 caracteres que muestra el cliente de IA para aprobarlo. Las aplicaciones remotas usan el endpoint HTTPS del servidor cuando el [MCP remoto](self-hosting.md#remote-mcp) está habilitado.
- El control por IA está desactivado hasta que lo activas en un dispositivo, con el nivel **Ver**, **Básico** o
  **Completo** ([Acceso](devices.md#access)). Hasta ocho dispositivos de IA pueden usar un equipo al mismo tiempo que tú.
  El navegador y el host de escritorio muestran sus nombres. En el navegador puedes pausar o finalizar una sesión. En el panel del host
  puedes desconectar un cliente o detener todo el control por IA. Cada host registra las llamadas a herramientas de IA y sus
  resultados.
- Las herramientas abarcan la pantalla, el mouse y el teclado, los comandos y programas, los archivos, el portapapeles,
  las ventanas y aplicaciones, el árbol de accesibilidad y los túneles de puertos. En los teléfonos, también los gestos,
  la instalación de aplicaciones, el registro y las notificaciones. Consulta [Clientes de IA](ai-clients.md).

<a name="operation"></a>

### Funcionamiento

- El servidor es un único binario con un único archivo de estado principal. En modo público puede obtener un certificado HTTPS de Let's Encrypt y ejecutar TURN con un límite de ancho de banda por cuenta. El modo local usa conexiones directas y su propia entidad de certificación.
- La interfaz está disponible en inglés, chino simplificado, chino tradicional, japonés, alemán, español y portugués de Brasil, y de forma
  predeterminada usa el idioma del dispositivo.

<a name="security"></a>

## Seguridad

- El navegador y el equipo demuestran que poseen una clave derivada de la contraseña de la cuenta para ese equipo. Esas pruebas vinculan las descripciones de WebRTC y las huellas digitales DTLS. Un cliente de IA firma su oferta con su propia clave aprobada.
- WebRTC cifra de extremo a extremo el video y la entrada. El relé no puede leerlos.
- El servidor entrega el código del cliente web, por lo que quien controle el servidor puede cambiar lo que
  ejecuta el navegador. Ejecuta el servidor en una máquina de confianza.

El modelo completo se describe en [Seguridad](security.md).

<a name="supported-platforms"></a>

## Plataformas compatibles

| Componente | Plataformas |
|---|---|
| Servidor | Linux con systemd (x86-64 o ARM64). Se compila en cualquier sistema donde se ejecute Go 1.26 o posterior |
| Cliente web | Versiones actuales de Chrome, Edge y Safari, en escritorio y móvil. Otros navegadores con WebRTC y H.264 pueden funcionar. Las pruebas automatizadas usan Chrome |
| Deskway Host | Windows 10 y 11 (x64), macOS 15 o posterior (Apple silicon e Intel), Debian 12 o Ubuntu 22.04 y posteriores (x86-64 y ARM64; terminal, archivos y herramientas de IA, con un escritorio virtual opcional) |
| Deskway para Android | Android 11 y posteriores |
| Dispositivos conectados a un equipo | Android por ADB, iPhone y iPad por USB, emuladores de Android. Los simuladores de iOS necesitan un Mac con Xcode |
| `deskway` (clientes de IA) | Windows (x64, ARM64); macOS (Apple silicon, Intel); Linux (x86-64, ARM64) |

Deskway no muestra el escritorio que un equipo Linux ya tiene: su escritorio virtual es otro distinto. Deskway está diseñado para el acceso desatendido a tus propios dispositivos. Usa otra herramienta para dar soporte puntual en el equipo de otra persona. El alojamiento público requiere un servidor Linux y un dominio. El modo local funciona en tu propia red.

<a name="where-to-go-next"></a>

## Siguientes pasos

- Para ejecutar tu propio servidor, consulta [Autoalojamiento](self-hosting.md).
- Para instalar el host, consulta las guías de [Windows](install-host-windows.md), [macOS](install-host-macos.md)
  o [Linux](install-host-linux.md).
- Para agregar teléfonos, emuladores y simuladores, consulta [Dispositivos](devices.md).
- Para conectar un cliente de IA, consulta [Clientes de IA](ai-clients.md).
- [Cuentas](accounts.md) explica el inicio de sesión en la cuenta y la administración de dispositivos.
- [Arquitectura](../architecture.md), [Protocolo](../protocol.md) y
  [Ciclo de vida de la sesión](../session-lifecycle.md) describen cómo está construido Deskway.
