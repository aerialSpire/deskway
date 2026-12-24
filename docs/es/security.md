# Seguridad

[English](../security.md) · [简体中文](../zh-Hans/security.md) · [繁體中文](../zh-Hant/security.md) · [日本語](../ja/security.md) · [Deutsch](../de/security.md) · Español · [Português (Brasil)](../pt-BR/security.md)

<a name="accounts-and-computer-keys"></a>

## Cuentas y claves de los equipos

La contraseña de una cuenta da acceso a esa cuenta. Inicia sesión en el equipo para registrarlo y en un navegador para controlarlo. Elige una contraseña de al menos ocho caracteres con letras y dígitos. Cada cuenta tiene una sal aleatoria fija. El cliente normaliza la contraseña a NFC, la codifica como UTF-8 y deriva las claves con 600 000 iteraciones de PBKDF2-HMAC-SHA256 y etiquetas HKDF distintas. El inicio de sesión envía la prueba para el origen autenticado. El endpoint HTTPS de bucle invertido de un servicio local usa el nombre `.local` fijado por la entidad de certificación TLS de ese servicio. El Host verifica la huella digital raíz del servicio local y la conexión TLS antes de enviar la prueba. El servidor almacena su verificador SHA-256.

Cada equipo almacena su propia clave, derivada de la raíz de host de la cuenta y de los ID de la cuenta y del equipo. También almacena su token de registro y la clave con la que se identifica ante los clientes MCP. Los teléfonos y simuladores que ofrece un equipo no tienen clave propia: los protegen la clave del equipo y sus interruptores firmados. Un navegador conserva las raíces de host y de IA de la cuenta como claves no extraíbles, vinculadas a su inicio de sesión y a la época de la contraseña. Una página que ha cargado esas claves puede cerrar ese inicio de sesión con su propio identificador de revocación, incluso cuando detecta que se borró el almacenamiento del sitio.

<a name="session-admission"></a>

## Admisión de sesiones

El equipo comprueba primero su interruptor local de acceso remoto y su estado de registro. El MAC
`offer-v5` del navegador abarca la cuenta, el equipo, la época de la contraseña, el inicio de sesión, la sesión, el nonce de un solo uso
del host, el identificador de la página, el dispositivo y el resumen del SDP de la oferta. El `answer-v5` del equipo agrega el resumen de su respuesta.
El equipo solo admite un navegador en un dispositivo mientras el interruptor de ese dispositivo permita navegadores.
Cada parte verifica la prueba antes de confiar en la otra. El control del escritorio solo se puede conceder
dentro de esta sesión autenticada, después de que el navegador lo solicite en el canal de control.
Desactivar el acceso remoto, quitar un dispositivo o cambiar la contraseña pone fin a todo el acceso afectado
al espacio de trabajo y al escritorio. Un reinicio de ICE conserva la identidad DTLS. WebRTC cifra
el contenido multimedia y la entrada.

**Mis dispositivos** permite revocar un inicio de sesión concreto. Un equipo accesible cierra todas las sesiones de escritorio y de espacio de trabajo de ese inicio de sesión y borra sus transferencias preparadas. Una sesión establecida puede continuar durante una interrupción de la señalización. Al reconectarse, el equipo comprueba su estado de registro, aplica las revocaciones y sincroniza su cola antes de aceptar sesiones nuevas.

En Windows, el acceso remoto también requiere un panel conectado que pertenezca al usuario que tiene la sesión iniciada en la
consola. Inicia sesión localmente y abre el panel de Deskway para restablecer el acceso. El servicio de red
identifica el panel por su cuenta y su sesión de Windows. Cerrar la sesión o perder el panel pone fin a todas las sesiones
remotas y retira el acceso nuevo, las vistas previas, el estado del sistema y la lectura remota de la auditoría. Solo LocalSystem puede
consultar la presencia del panel en la canalización de la interfaz de usuario. Solo los administradores y SYSTEM pueden enviar al servicio de red
sus controles personalizados.

Un equipo Windows o macOS bloqueado puede seguir admitiendo una conexión al espacio de trabajo. La verificación de la
contraseña del equipo concede Terminal y Archivos al inicio de sesión del navegador autenticado para el bloqueo actual
y el usuario del espacio de trabajo con la sesión iniciada, también al reconectarse. El host conserva la verificación solo
en memoria. Caduca al desbloquear la pantalla, al cambiar de usuario o cerrar la sesión, al detenerse el host, al revocarse el inicio de sesión,
al cambiar la contraseña de la cuenta de Deskway o al desactivar el acceso remoto. Con **Acceso con el equipo
bloqueado** activado en Deskway Host (desactivado de forma predeterminada), el host omite esta verificación para los
navegadores autorizados del usuario del espacio de trabajo con la sesión iniciada. El escritorio sigue bloqueado y las sesiones de IA
no se ven afectadas.

<a name="password-change-and-recovery"></a>

## Cambio y recuperación de la contraseña

Un cambio de contraseña revoca los inicios de sesión en navegadores y retira los clientes de IA. Un equipo aplica en orden los cambios de clave cifrados que tiene en cola, guarda cada actualización en el disco y después la confirma. Puede ponerse al día tras varios cambios realizados mientras estaba sin conexión. Quita un equipo perdido antes de cambiar la contraseña. Canjear un enlace de restablecimiento revoca el mismo acceso y exige iniciar sesión localmente en cada equipo.

<a name="ai-clients"></a>

## Clientes de IA

Una persona escribe el código de 16 caracteres que muestra un cliente de IA local, o aprueba una aplicación MCP remota mediante OAuth, en un navegador con la sesión iniciada. El navegador autentica la aprobación y crea autorizaciones por equipo. Una sesión de IA necesita una autorización activa, una firma de la clave P-256 del cliente y **Permitir control por IA** activado en al menos un dispositivo del equipo. Después, cada llamada se comprueba con el interruptor y el nivel del dispositivo al que se dirige: Ver, Básico o Completo. El acceso de administrador es un permiso independiente y solo existe en los equipos. Los clientes MCP verifican la clave de transporte del equipo mediante fijación en el primer contacto.

En un cliente local, el navegador vincula la aprobación a la clave que recibió en primer lugar y compara el
código escrito con los primeros 80 bits del hash SHA-256 con separación de dominio de esa clave. Si la clave cambia,
hay que denegar la solicitud y volver a iniciar sesión.

Instalar o reinstalar un cliente de IA local requiere confiar en el servidor que proporciona el
programa. Después de la instalación, solo una reinstalación deliberada puede reemplazar ese programa.

Un dispositivo de IA autorizado puede compartir el equipo con hasta otros siete dispositivos de IA. Quitar un
cliente o que pierda su autorización pone fin a la sesión de ese dispositivo. El panel también puede desconectar una sola
sesión. Deshabilitar la IA o pulsar Detener pone fin a todas las sesiones de IA en ese equipo. Los ID de llamador del
vínculo del proxy identifican las ventanas para coordinar la pantalla y la entrada. La autorización sigue
vinculada a la sesión del dispositivo.

Cuando alguien detiene el control por IA en el equipo, el host crea y guarda un nuevo nonce de reanudación.
Toda habilitación firmada debe incluir ese nonce hasta que la siguiente detención lo reemplace. Si no se puede
guardar, el host mantiene la IA detenida en memoria, muestra una advertencia en el panel y vuelve a intentarlo cuando cambia el estado.

Cada dispositivo tiene sus propios interruptores: el acceso desde el navegador, el nivel de IA y, en un equipo, los derechos de
administrador. Un navegador los firma con la clave del equipo y el equipo los comprueba, así que el servidor no puede
activar nada. Un dispositivo que ofrece un equipo no admite a nadie hasta que llega ese permiso. Encontrar y activar un
dispositivo no concede nada. El equipo da a estos dispositivos ID de apariencia aleatoria y nunca envía al servidor un
número de serie, un UDID ni una dirección.

**Completo** en un equipo equivale a los permisos del usuario que ejecuta Deskway Host. Eso incluye cualquier servidor ADB y
WebDriverAgent de ese equipo, así que puede llegar a los teléfonos conectados a él, digan lo que digan sus propios
interruptores. **Básico** puede usar cualquier cosa que esté en la pantalla, incluida una ventana de terminal.

<a name="limits"></a>

## Límites

- Una copia de la base de datos del servidor permite adivinar contraseñas sin conexión. Un servidor que sirva una página web modificada puede capturar una contraseña escrita en la página.
- Alguien que conozca la contraseña anterior y tenga un cambio de clave pendiente puede derivar la nueva clave de ese equipo. Si alguien conoce la contraseña anterior, la rotación automática depende de que el servidor confirme y entregue la actualización correcta.
- El MCP remoto guarda las claves privadas de IA en el servidor. Un servidor comprometido que tenga una de esas claves puede reproducir un registro de aprobación eliminado, dentro de las atribuciones de esa autorización.
- En el modo de servicio local, el servidor puede leer el estado del equipo en el que se ejecuta. Un servidor independiente guarda ese estado en otro equipo.
- El servidor puede leer el nombre, el tipo y el estado de los dispositivos, las vistas previas de 480 píxeles y los registros de auditoría de IA. Las pruebas de contraseña y las claves de los equipos protegen la admisión de sesiones, pero el servidor sigue controlando el enrutamiento y puede interrumpir el acceso.
- Mientras WebDriverAgent está en ejecución, cualquier programa de ese equipo puede controlar con él el iPhone, el iPad o el simulador. Solo escucha en la interfaz de bucle invertido. Lo mismo ocurre con un servidor ADB y los dispositivos Android conectados a él.
- En Windows, un administrador autoriza el inicio de sesión del Host. El instalador no está firmado.
- Para enviar notificaciones, el servidor sabe qué terminales esperan una respuesta o tienen un resultado sin leer, por su ID, nunca por su nombre ni por su salida. Con **También con Deskway cerrado** activado, la notificación pasa por el servicio push del navegador, que ve la dirección del servidor, la hora y un mensaje cifrado para ese navegador. Web Push solo usa los servicios push de Google, Apple, Mozilla y Microsoft.
- Si configuras un webhook, el servidor envía el número y el estado del terminal a la dirección HTTPS pública que elijas. Omite el nombre y la salida del terminal. Protege el archivo de estado del servidor y sus copias de seguridad porque contienen la URL del webhook y las claves push.
