# Dispositivos

[English](../devices.md) · [简体中文](../zh-Hans/devices.md) · [繁體中文](../zh-Hant/devices.md) · [日本語](../ja/devices.md) · [Deutsch](../de/devices.md) · Español · [Português (Brasil)](../pt-BR/devices.md)

Los dispositivos de una cuenta son los equipos con Deyrion Host y los teléfonos, tabletas, emuladores y simuladores conectados a ellos. Las personas y los clientes de IA ven la misma lista y usan cada dispositivo según sus propios permisos.

| Tipo | Cómo se agrega | Su host |
|---|---|---|
| Equipo (Windows, macOS, Linux) | Deyrion Host inicia sesión en la cuenta | él mismo |
| Teléfono, tableta o emulador Android | un equipo se conecta a él por ADB | ese equipo |
| iPhone, iPad, simulador de iOS | un equipo se conecta a él por WebDriverAgent | ese equipo |
| Teléfono o tableta Android con la aplicación Deyrion | la aplicación inicia sesión en la cuenta | él mismo |

Cada dispositivo tiene un ID que no revela su origen. Los equipos conservan el ID que ya tenían. El ID de un dispositivo conectado lo crea su equipo, que no muestra el número de serie, el UDID ni la dirección. El mismo teléfono conectado a otro equipo es una entrada distinta.

<a name="turn-a-device-on"></a>

## Activar un dispositivo

Un equipo informa de hasta 64 teléfonos, tabletas, emuladores y simuladores a los que puede acceder. Aparecen en **Mis dispositivos**, dentro de **Teléfonos y tabletas**. Nadie puede abrirlos hasta que elijas **Activar**. Activarlos no da acceso por sí solo: configúralo después.

Un equipo también puede activar por su cuenta los dispositivos que encuentre. Abre su página de detalles y elige los tipos en **Activar dispositivos nuevos**: teléfonos, tabletas, emuladores de Android y simuladores de iOS. La opción afecta solo a ese equipo e incluye los dispositivos que ya encontró. Los que hayas desactivado siguen desactivados y el acceso se concede aparte. La opción aparece cuando el equipo ha encontrado algún dispositivo.

**Desactivar**, en el menú de un dispositivo, lo quita del espacio de trabajo. Se borran su acceso, su vínculo y su registro de IA en las páginas de Deyrion. Puedes volver a activarlo mientras el equipo lo encuentre.

De forma predeterminada, el servidor permite 10 equipos por cuenta y 32 dispositivos activados por equipo (`deskway-server -max-hosts`, `-max-proxied`). Bajar un límite no elimina nada de lo que ya existe, solo impide agregar más.

<a name="access"></a>

## Acceso

Cada dispositivo tiene sus propios interruptores. Un navegador de la cuenta los firma y el equipo que ofrece el dispositivo los comprueba. Los dos ajustes están en la página de detalles del dispositivo; el control por IA también está junto a su nombre en **Mis dispositivos**. Dar más permisos a la IA pide confirmación:

| Opción | Qué permite |
|---|---|
| **Permitir acceso desde el navegador** | los navegadores de la cuenta abren la pantalla del dispositivo y, si el propio dispositivo ejecuta Deyrion, también el terminal y los archivos |
| **Permitir control por IA**: **Ver** | capturas de pantalla, esperar cambios en la pantalla, leer los elementos y las listas de ventanas y aplicaciones |
| **Básico** | todo lo de **Ver**, además de tocar, hacer clic, gestos, teclas, escribir, y abrir y cerrar aplicaciones |
| **Completo** | todo lo de **Básico**, además de comandos, archivos, portapapeles, instalar y quitar aplicaciones, registro, notificaciones y herramientas de desarrollo; en equipos Windows y Mac, también comandos como administrador |

Un equipo y un teléfono con la aplicación Deyrion admiten desde el principio los navegadores de la cuenta. Puedes desactivarlo. Un dispositivo conectado a un equipo no admite a nadie hasta que lo permitas.

El acceso desde el navegador se desactiva y se vuelve a activar en la página del dispositivo, y no afecta al control por IA. El acceso remoto es otro interruptor, en el propio equipo o teléfono: cierra el dispositivo tanto a los navegadores como a la IA y solo se puede volver a activar allí. Mientras uno de los dos esté desactivado, los navegadores no reciben del dispositivo imagen, carga, lista de terminales ni notificaciones, y su página indica cuál es.

Si desactivas un permiso o bajas el nivel, el cambio se aplica a las sesiones abiertas desde la siguiente llamada. Los permisos del propio sistema siguen siendo necesarios, como los avisos de Android e iOS o los ajustes de privacidad de macOS. En un equipo, las herramientas de IA actúan con los permisos del usuario que ejecuta Deyrion Host, así que **Completo** alcanza todo lo que ese usuario puede tocar. **Básico** puede usar cualquier cosa que esté en la pantalla, incluida una ventana de terminal.

Los permisos configurados antes de que existieran los dispositivos conservan su alcance: el control por IA que estaba activado es ahora **Completo**.

<a name="two-entries-of-one-phone"></a>

## Dos entradas de un mismo teléfono

Un teléfono con la aplicación Deyrion que además está conectado a un equipo tiene dos entradas. También las tiene un teléfono conectado a dos equipos. Para vincularlas, abre la página de detalles de una y elige la otra en **Mismo dispositivo que**. El menú tendrá entonces dos opciones más:

- **Usar esta entrada primero** la convierte en la preferida.
- **Cambiar si una está sin conexión** hace que la otra la sustituya mientras la preferida no tenga conexión. Sin esta opción, la página de la entrada sin conexión te ofrece la otra y tú decides.

Cada entrada conserva su ID, sus permisos y su actividad de IA. Solo una persona a la vez usa la pantalla del teléfono, sea cual sea la entrada. Mientras alguien lo usa por una, lo que la IA envíe por la otra se rechaza con `in_use`.

Con **Cambiar si una está sin conexión** activado, cualquiera de los dos nombres lleva al cliente de IA a la entrada preferida, o a la otra si la preferida no tiene conexión. Un ID siempre se refiere a su propia entrada. Una llamada ya enviada nunca se repite por la otra.

<a name="what-the-browser-offers"></a>

## Qué ofrece el navegador

| Dispositivo | Pantalla y entrada | Varios dedos | Portapapeles compartido | Enviar archivos e imágenes al escritorio | Terminal y archivos |
|---|---|---|---|---|---|
| Equipo con pantalla | sí | no | sí | sí | sí |
| Android por ADB | sí | sí | solo texto | no | no |
| iPhone, iPad, simulador de iOS | sí | sí | no | no | no |
| Aplicación Deyrion para Android | sí | sí | no | no | sí, si en el teléfono se permite **Archivos** |

Los clientes de IA pueden hacer más. Las herramientas de cada dispositivo están en [Clientes de IA](ai-clients.md#tools).

<a name="look-into-a-device"></a>

## Ver qué hay dentro de un dispositivo

Estas vistas muestran lo que hay en un dispositivo, además de su pantalla. Solo aparecen cuando el dispositivo las admite.

| Vista | Qué muestra | Qué puedes hacer | Dispositivos |
|---|---|---|---|
| **Aplicaciones** | las aplicaciones instaladas y, en un equipo, los programas en ejecución | abrir, cerrar y, en teléfonos, desinstalar | todos los que tienen pantalla |
| **Elementos** | los elementos de una ventana con su tipo, valor y posición. El elegido se enmarca en la imagen | pulsar, enfocar, definir un valor, alternar, seleccionar, expandir y contraer | todos los que tienen pantalla |
| **Registro** | las últimas líneas del registro del sistema | filtrar, pausar | Android por ADB, simuladores |
| **Notificaciones** | lo que el teléfono muestra ahora | responder | aplicación Deyrion para Android |

- **Teléfonos y simuladores:** pulsa **Herramientas del dispositivo** en la barra de la pantalla. El panel se abre junto a la imagen, o debajo si la ventana es estrecha. **Abrir en su propia vista**, en el panel, le da un espacio propio.
- **Cualquier dispositivo:** abre el menú del dispositivo en el espacio de trabajo y elige la vista.

En un equipo, estas vistas necesitan el espacio de trabajo desbloqueado, igual que el terminal y los archivos. Para actuar sobre algo, mantén abierto el escritorio del dispositivo en la misma página.

<a name="while-an-ai-client-works"></a>

## Mientras trabaja un cliente de IA

- Unas marcas en la pantalla muestran dónde hace clic y arrastra el cliente de IA, y qué elemento usa. Solo las dibuja tu navegador. No aparecen en las capturas ni en las grabaciones.
- La barra de la pantalla y la tarjeta de IA de la página de detalles muestran el nombre del cliente. Pulsa el nombre para elegir **Pausar**, **Reanudar** o **Finalizar sesión**. Un cliente en pausa sigue conectado, pero sus llamadas al equipo y a los dispositivos conectados a él se rechazan hasta que lo reanudes. Después de finalizar la sesión, el cliente puede volver a conectarse mientras el control por IA siga activado.

<a name="android-over-adb"></a>

## Android por ADB

Un equipo se conecta a los dispositivos Android mediante un servidor ADB. Si ya hay uno en ejecución, Deyrion lo usa. Si no, consigue `adb` de una de estas formas:

- `deskway-host android setup --install-adb --accept-sdk-license` descarga las Platform-Tools de Google en la carpeta propia de Deyrion. Con esa opción aceptas los [términos de Google](https://developer.android.com/studio/terms). Desde entonces, Deyrion inicia ese `adb` cuando no hay ningún servidor en ejecución. Google no ofrece una versión para Linux ARM64: instala el paquete `adb` de tu distribución.
- Un `adb` que ya tengas: ejecuta `adb start-server` cada vez que inicies el equipo. Deyrion no inicia un `adb` que no haya instalado.

Después conecta un dispositivo:

- **USB:** activa la depuración por USB en el teléfono, conéctalo y permite el equipo en el teléfono.
- **Depuración inalámbrica:** vincula una vez con `deskway-host android pair HOST:PORT CODE` y luego conecta con `deskway-host android connect HOST:PORT`. El teléfono muestra el código y las dos direcciones en la página «Depuración inalámbrica». `deskway-host android disconnect HOST:PORT` termina la conexión.
- **Emuladores:** aparecen cuando están en ejecución.

Un teléfono conectado por USB y por depuración inalámbrica es un solo dispositivo. `deskway-host android status` enumera los que se encontraron. Estos comandos los ejecuta una persona en el equipo. Ninguna herramienta de IA puede hacerlo.

| Se muestra como | Significado | Qué hacer |
|---|---|---|
| Faltan permisos | el teléfono no ha permitido este equipo | desbloquea el teléfono y permite la depuración por USB |
| Sin conexión | ADB perdió el teléfono | vuelve a conectar el cable o ejecuta `adb reconnect` |
| No se puede conectar | el teléfono no respondió al equipo | compruébalo en el equipo con `adb devices -l` |
| No se distingue de otro dispositivo | el teléfono no da un número de serie o da el mismo que otro conectado | conecta solo uno de ellos a la vez |

El texto que no tiene tecla propia, como las letras con acento o la escritura china, pasa por el portapapeles del teléfono y se queda en él.

<a name="ios-over-webdriveragent"></a>

## iOS por WebDriverAgent

A los iPhone, iPad y simuladores de iOS se accede mediante WebDriverAgent. Se inicia cuando alguien abre el dispositivo o la IA lo usa, y termina alrededor de un minuto después del último uso.

- **Los simuladores** necesitan un Mac con Xcode. Los que están en ejecución aparecen solos. En el primer uso se compila WebDriverAgent, lo que tarda unos minutos.
- **Los dispositivos reales en un Mac** necesitan además tu equipo de desarrollo de Apple. Conecta el dispositivo por USB, toca «Confiar», activa el «Modo desarrollador» y ejecuta una vez:

  ```sh
  deskway-host ios setup --team TEAM_ID --bundle-prefix com.example.deskway
  ```

  El comando compila y firma WebDriverAgent con tu equipo de desarrollo y lo inicia una vez en cada dispositivo conectado. Con una cuenta de Apple gratuita, la firma caduca a los 7 días. Al volver a abrir el dispositivo se renueva.
- **Los dispositivos reales en Windows o Linux** necesitan un WebDriverAgent firmado e instalado desde un Mac, y go-ios en este equipo. Indica el prefijo de bundle con el que se firmó:

  ```sh
  deskway-host ios setup --go-ios --bundle-prefix com.example.deskway
  ```

  Windows necesita además la aplicación «Dispositivos Apple» o iTunes, y Linux el paquete `usbmuxd`.

`deskway-host ios status` enumera los dispositivos encontrados y `deskway-host ios diagnose` indica qué hay que corregir. Los dos inician WebDriverAgent una vez en cada dispositivo real conectado que aún no lo haya ejecutado. Un dispositivo real se puede abrir después de ese paso.

| Se muestra como | Significado | Qué hacer |
|---|---|---|
| Faltan permisos | el dispositivo no confía en este equipo | desbloquéalo, conéctalo por USB y toca «Confiar» |
| Falta configurar | falta la firma, el modo desarrollador o la primera comprobación | ejecuta `deskway-host ios diagnose` |
| Sin conexión | el dispositivo no está conectado | vuelve a conectar el cable |
| No se puede conectar | un simulador no tiene pantalla | revísalo en la aplicación Simulator |

Diferencias con un equipo o un teléfono Android:

- Un toque se ejecuta en el dispositivo cuando se levanta el dedo, así que el resultado de un arrastre se ve al terminarlo.
- Las herramientas de IA para archivos, registro y portapapeles solo funcionan en simuladores. Las rutas de archivo empiezan por la aplicación: `/<bundle id>/…` es la carpeta de datos de esa aplicación, por ejemplo `/com.example.app/Documents`.
- En un Mac, la imagen de un dispositivo real llega por USB si macOS permite a Deyrion Host usar la cámara, porque macOS la trata como una cámara. Sin ese permiso la envía WebDriverAgent, con menos fotogramas por segundo.
- WebDriverAgent no pide iniciar sesión. Solo escucha en la interfaz de bucle invertido del equipo, así que la red no puede acceder a él. Pero mientras está en ejecución, cualquier programa de ese equipo puede controlar el dispositivo.

<a name="the-deskway-app-for-android"></a>

## La aplicación Deyrion para Android

Con la aplicación, un teléfono con Android 11 o posterior es un host por sí mismo, sin root, sin ADB y sin un equipo.

1. Descarga `Deskway-android-unsigned.apk` de [Releases](https://github.com/aerialSpire/deyrion/releases) y fírmalo con tu propia clave ([instrucciones](../../android/README.md#sign-a-release)). Android solo instala aplicaciones firmadas. Conserva la clave: las actualizaciones necesitan la misma.
2. Instala el APK firmado en el teléfono y abre la aplicación.
3. Inicia sesión en tu servidor de Deyrion con el nombre y la contraseña de la cuenta.
4. Comprueba la cuenta y el servidor. Elige **Permitir acceso remoto** o **Ahora no** para mantener la sesión sin permitir conexiones. Puedes cambiarlo en **Acceso remoto**. Si la aplicación no puede confirmar el ajuste, el host permanece detenido. Puedes volver a intentarlo o elegir **Ahora no** sin volver a iniciar sesión. Luego permite las funciones que necesites:

| En la aplicación | Permiso de Android | Para qué sirve |
|---|---|---|
| **Control** | Servicio de accesibilidad de Deyrion | entrada desde navegadores y clientes de IA, capturas de pantalla, leer los elementos, abrir aplicaciones |
| **Imagen en directo** | Grabación de pantalla. Android pregunta cada vez que empieza | la imagen en directo en el navegador |
| **Notificaciones** | Acceso a las notificaciones | ver las notificaciones, responderlas y borrarlas |
| **Archivos** | Acceso a todos los archivos | las fotos, descargas, documentos y demás archivos del teléfono, en Archivos y el terminal del navegador y para los clientes de IA |

Un navegador muestra la pantalla mientras **Imagen en directo** esté permitido y puede enviar entrada mientras **Control** esté activado.

Si la aplicación estaba en ejecución con el acceso remoto activado, vuelve a conectarse sola después de actualizarla y, si reinicias el teléfono, en cuanto lo desbloqueas una vez. Solo tienes que volver a permitir **Imagen en directo**.

Al abrir la pantalla del teléfono a distancia, se enciende y sigue encendida mientras esté abierta. Cuando una herramienta de IA la mira o actúa en ella, también se enciende durante un minuto. Los archivos y el terminal no necesitan la pantalla.

Ninguna aplicación puede saltarse un PIN, un patrón o una contraseña: si el teléfono se bloquea, alguien tiene que desbloquearlo a mano. En las versiones recientes de Android (desde una actualización de Android 15), bloquearlo también termina la **Imagen en directo**. Si el teléfono está siempre en el mismo sitio y debe funcionar sin nadie al lado, desactiva el bloqueo de pantalla. Cualquiera que lo coja podrá usarlo. **Sin bloqueo de pantalla**, en la aplicación, muestra cómo está configurado y abre ese ajuste.

Los teléfonos Xiaomi, Redmi y POCO impiden además, sin avisar, que una aplicación abra otra. Para que funcione `app_open`, permita que Deyrion abra ventanas nuevas mientras se ejecuta en segundo plano, entre los permisos de la aplicación en los ajustes del teléfono.

Android no permite a una aplicación hacer lo siguiente, así que la aplicación Deyrion tampoco puede:

- Leer el portapapeles, cerrar otras aplicaciones, instalar o quitar aplicaciones ni leer el registro del sistema. Para eso, conecta el teléfono a un equipo por ADB.
- Mostrar la pantalla de bloqueo ni las pantallas que una aplicación protege. En el navegador se ven negras y la captura de pantalla de la IA se rechaza.
- Pulsar cualquier tecla en otra aplicación. Funcionan el texto, las teclas de edición y las del propio teléfono. Con las demás, la herramienta de IA devuelve un error. Android 13 y posteriores admiten más teclas.

Con **Archivos** permitido, la herramienta de archivos abre el almacenamiento compartido del teléfono (`/storage/emulated/0`, también `/sdcard`), y `device_info` indica esa carpeta a los clientes de IA. El terminal y los comandos se ejecutan con los permisos de la aplicación y también llegan a ella. Sin ese permiso solo se puede acceder a las carpetas de la aplicación. Android nunca abre los datos privados de otras aplicaciones, como el historial de chats, ni `Android/data` y `Android/obb`.

<a name="a-linux-computers-virtual-desktop"></a>

## El escritorio virtual de un equipo Linux

Un equipo Linux ofrece terminal y archivos. Con el [escritorio virtual opcional](install-host-linux.md#virtual-desktop-optional), que instala `install-linux-desktop.sh`, también tiene una pantalla que se usa como la de cualquier otro equipo y con los mismos permisos.

- **Cuándo se inicia:** cuando alguien abre su pantalla o un cliente de IA abre una aplicación o envía entrada. La vista previa de **Mis dispositivos**, una captura de pantalla y las demás herramientas de IA de solo lectura no inician un escritorio detenido. El escritorio y sus aplicaciones siguen en ejecución cuando nadie está conectado.
- **Qué contiene:** un Dock con terminal, administrador de archivos, Firefox y editor de texto, una búsqueda de aplicaciones y ventanas (**Super+Espacio**) y entrada Pinyin (**Ctrl+Espacio**).
- **Dónde se ve:** solo en Deyrion. Sus programas nunca aparecen en un escritorio que muestre el propio equipo.
- **Herramientas de IA:** las de pantalla, el portapapeles, `windows`, `window_act`, `app_list`, `app_open`, `app_quit`, `ui_tree` y `ui_act`. Los programas describen sus controles mediante AT-SPI. GTK, Qt y Firefox lo hacen. Con un programa que no lo hace, `ui_tree` lo indica y el cliente de IA trabaja a partir de capturas de pantalla.
- **Varias personas mirando:** con `desktop adaptive on`, el tamaño de la pantalla sigue al navegador que la controla. Quienes solo miran no lo cambian.

<a name="optional-components"></a>

## Componentes opcionales

Deyrion Host no incluye estos componentes. Los descarga de su editor cuando se necesitan por primera vez o cuando ejecutas el comando, y los compara con la suma SHA-256 guardada en Deyrion. Una descarga que no coincide se borra y no se usa. Las descargas siguen la configuración de proxy del equipo (`HTTPS_PROXY`).

| Componente | Para qué sirve | Comprobar | Instalar o reparar |
|---|---|---|---|
| scrcpy-server 5.2 | la pantalla de los dispositivos Android por ADB | `deskway-host android status` | `deskway-host android setup` |
| Platform-Tools (`adb`) 37.0.3 | Android en un equipo sin servidor ADB | `deskway-host android status` | `deskway-host android setup --install-adb --accept-sdk-license` |
| WebDriverAgent 16.15.3 (código fuente) | iPhone, iPad y simuladores en un Mac | `deskway-host ios diagnose` | `deskway-host ios setup` con tu equipo de desarrollo, o el primer uso de un simulador |
| go-ios 1.3.2 | iPhone y iPad en Windows y Linux | `deskway-host ios status` | `deskway-host ios setup --go-ios` con tu prefijo de bundle |
| Paquetes de escritorio de Linux | el escritorio virtual | `deskway-host desktop diagnose` | `sudo sh install-linux-desktop.sh` y después reinicia el servicio |
| OpenH264 2.7.0 de Cisco | la imagen del escritorio virtual | `deskway-host desktop diagnose` | inicia el escritorio |

scrcpy-server y OpenH264 se comprueban de nuevo antes de cada uso y se vuelven a descargar si no coinciden. Platform-Tools, go-ios y WebDriverAgent se comprueban antes de descomprimirlos. Para repararlos, borra la carpeta descomprimida dentro de la carpeta de Deyrion Host (Platform-Tools en `android`, los otros dos en `ios`) y ejecuta el comando otra vez.

<a name="records"></a>

## Registros

Cada equipo guarda un registro de lo que los clientes de IA hicieron en él y en los dispositivos conectados a él. Cada entrada indica el dispositivo y cómo se accedió a él. La **Actividad de IA** de la página de detalles de un dispositivo muestra solo sus entradas.

<a name="from-the-command-line"></a>

## Desde la línea de comandos

`deskway` es el [programa para clientes de IA](ai-clients.md). Este ejemplo compila una aplicación en un equipo y la prueba en el teléfono `Pixel`, conectado a otro equipo llamado `Mac mini`. `deskway devices` indica en `host` el host de cada dispositivo.

```sh
# En el equipo donde se ejecuta deskway: aquí se compila el APK.
./gradlew assembleDebug

deskway devices                                     # los dispositivos de la cuenta, en JSON

# De este equipo al equipo que tiene conectado el teléfono.
deskway copy-to "Mac mini" "$PWD/app/build/outputs/apk/debug/app-debug.apk" /Users/me/app-debug.apk

deskway install Pixel /Users/me/app-debug.apk       # una ruta del Mac mini, no del teléfono
deskway open Pixel com.example.app                  # el nombre del paquete que muestra app_list
deskway call Pixel logs '{"lines":200,"filter":"example"}'
deskway screenshot Pixel screen.jpg                 # se guarda en este equipo
```

| Ruta en | De qué máquina es |
|---|---|
| `copy-to DEVICE FROM TO` | `FROM` es del equipo donde se ejecuta `deskway` y `TO` del dispositivo indicado |
| `copy-from DEVICE FROM TO` | `FROM` es del dispositivo indicado y `TO` del equipo donde se ejecuta `deskway` |
| `install DEVICE PATH` | del equipo que ofrece el dispositivo, en una de sus propias unidades |
| `screenshot DEVICE FILE`, `call … --save FILE` | del equipo donde se ejecuta `deskway` |
| `run` y las herramientas `fs_*` | del dispositivo indicado |

Para instalar hace falta el nivel **Completo** en el teléfono y en el equipo cuyo archivo se lee.

Indica un dispositivo por su ID, o por su nombre si ningún otro lo comparte. Cuando una llamada falla, el comando termina con el estado 1 y el JSON indica el motivo. Los demás comandos están en [Clientes de IA](ai-clients.md#commands).
