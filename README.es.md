<p align="center"><img src="docs/images/logo.png" width="96" alt="Logotipo de Deyrion"></p>

<h1 align="center">Deyrion</h1>

<p align="center"><b>Usa todos tus dispositivos desde cualquier lugar, sin complicaciones.</b></p>

<p align="center"><a href="README.md">English</a> · <a href="README.zh-Hans.md">简体中文</a> · <a href="README.zh-Hant.md">繁體中文</a> · <a href="README.ja.md">日本語</a> · <a href="README.de.md">Deutsch</a> · <b>Español</b> · <a href="README.pt-BR.md">Português (Brasil)</a></p>

<p align="center">
  <a href="https://github.com/aerialSpire/deyrion/releases/latest"><img src="https://img.shields.io/github/v/release/aerialSpire/deyrion" alt="Última versión"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-blue" alt="AGPL-3.0"></a>
  <img src="https://img.shields.io/badge/platforms-Windows%20%7C%20macOS%20%7C%20Linux-lightgrey" alt="Windows | macOS | Linux">
</p>

Deyrion es una solución de control remoto de código abierto y autoalojada, con MCP integrado. Desde un navegador compatible puedes abrir un escritorio remoto en Windows o macOS y acceder al terminal y a los archivos en Windows, macOS y Linux. Los teléfonos, tabletas, emuladores y simuladores conectados a un equipo se abren igual. Los clientes de IA como Claude Code, Codex y ChatGPT se conectan mediante MCP.

Deskway ahora se llama Deyrion. El comando `deskway`, los nombres de los archivos de descarga y los directorios de datos se mantienen.

<p align="center"><img src="docs/images/workspace-es.png" width="860" alt="Escritorio remoto a la izquierda; terminal y archivos del proyecto apilados a la derecha"></p>

## Casos de uso

**Compilación y pruebas multiplataforma**

> Termina el código en el equipo de desarrollo de la oficina, ejecuta todas las pruebas en Windows y Mac con capturas de pantalla y publica la versión en el servidor de pruebas Linux.

<p align="center"><img src="docs/images/use-case-build-en.png" width="760" alt="Compilación y pruebas multiplataforma"></p>

Compilado en el equipo de desarrollo, probado con capturas en Windows y Mac, y publicado en el servidor de pruebas Linux.

**Archivos entre equipos**

> Reúne en este equipo los archivos de investigación de este mes que hay en el escritorio de todos mis equipos.

<p align="center"><img src="docs/images/use-case-files-en.png" width="760" alt="Archivos entre equipos"></p>

Los archivos de este mes se localizan en cada escritorio, se copian aquí y se verifican.

**Traspaso entre la IA y las personas**

> Instala la nueva versión en Windows y envíame una captura de pantalla cuando termines.

<p align="center"><img src="docs/images/use-case-handoff-en.png" width="760" alt="Traspaso entre la IA y las personas"></p>

La IA la instala y devuelve una captura; después, el escritorio remoto se abre en un teléfono para revisarlo a mano.

**Diagnóstico y operaciones remotas**

> Cada mañana, revisa los registros de errores y el estado de los servicios del clúster de pruebas y redacta un informe de inspección.

<p align="center"><img src="docs/images/use-case-operations-en.png" width="760" alt="Diagnóstico y operaciones remotas"></p>

El estado de los servicios, el uso de recursos y los registros de errores se revisan en cada servidor y se resumen en un informe. La planificación de las tareas corre a cargo del cliente de IA.

Compatible con Claude Code, Codex, ChatGPT y otros clientes MCP.

## Características destacadas

- **Control remoto para IA.** Conecta clientes de IA mediante MCP. Hasta ocho dispositivos de IA pueden trabajar en un equipo a la vez que tú.
- **Trabajo remoto.** Abre un escritorio, un terminal o los archivos en el navegador de un teléfono, una tableta o un equipo.
- **Hosts multiplataforma.** Windows y macOS ofrecen control completo del escritorio. Linux ofrece terminal, archivos y herramientas de IA, con un escritorio virtual opcional. Los navegadores con la sesión iniciada pueden conectarse a los hosts en línea que tengan activado el acceso remoto.
- **Teléfonos y simuladores.** Un equipo incorpora los dispositivos Android, iPhone, iPad, emuladores y simuladores a los que puede acceder. Un teléfono Android también puede usar la aplicación Deyrion. [Dispositivos](docs/es/devices.md)
- **Autoalojamiento y control de acceso.** Las cuentas, la aplicación web y la retransmisión se ejecutan en un servidor autoalojado. Los equipos y navegadores inician sesión con la contraseña de la cuenta. El acceso de la IA se concede por dispositivo, en uno de tres niveles, y su actividad queda registrada.

## Inicio rápido

1. **Configura el servidor.** Para el acceso público, apunta el dominio a la dirección IPv4 pública de un servidor Debian o Ubuntu con systemd, abre los puertos necesarios, sustituye el dominio de ejemplo en el siguiente comando y ejecútalo. [Instalación pública](docs/es/self-hosting.md#quick-install)

   ```sh
   releases=https://github.com/aerialSpire/deyrion/releases &&
     page=$(curl -q -fsSL --proto '=https' -o /dev/null -w '%{url_effective}' "$releases/latest") &&
     tag=${page##*/} &&
     installer=$(curl -q -fsSL --proto '=https' "$releases/download/$tag/install-server.sh") &&
     printf '%s\n' "$installer" | sudo sh -s -- --domain desk.example.net --version "$tag"
   ```

   Para el acceso en la red local, elige **Ejecutar un servicio local aquí** en Deyrion Host, en Windows o macOS. [Modo local](docs/es/self-hosting.md#local-mode)

   Si los equipos ya comparten una LAN virtual, ejecuta el servicio local en el equipo que quieres controlar. [LAN virtual](docs/es/self-hosting.md#virtual-lan)

2. **Instala Deyrion Host** en cada equipo que quieras usar. Descarga el paquete desde [Releases](https://github.com/aerialSpire/deyrion/releases) e inicia sesión en el equipo. [Windows](docs/es/install-host-windows.md) · [macOS](docs/es/install-host-macos.md) · [Linux](docs/es/install-host-linux.md)

   Si alguien te proporciona una cuenta y te pide que instales Deyrion, sobre todo para recibir un reembolso o descongelar una cuenta, no lo instales. Probablemente sea una estafa. [Cómo denunciarlo](SECURITY.md#reporting-abuse)
3. **Conéctate.** Abre la dirección del servidor en un navegador e inicia sesión, o conecta un cliente de IA mediante MCP. [Acceso desde el navegador](docs/es/overview.md#remote-control) · [Cliente de IA local](docs/es/ai-clients.md#connect-an-ai-client-with-a-local-install) · [Aplicación de IA remota](docs/es/ai-clients.md#connect-a-remote-application)

## Documentación

| Guía | Contenido |
|---|---|
| [Descripción general](docs/es/overview.md) | Componentes, funciones y plataformas compatibles. |
| [Autoalojamiento](docs/es/self-hosting.md) | Instalación pública y local, Docker, nodos de relé y actualizaciones. |
| [Host en Windows](docs/es/install-host-windows.md) | Instala el servicio del sistema e inicia sesión en el equipo. |
| [Host en macOS](docs/es/install-host-macos.md) | Instala la aplicación y concede los permisos de macOS. |
| [Host en Linux](docs/es/install-host-linux.md) | Registra un host sin interfaz gráfica y ejecútalo con systemd. |
| [Clientes de IA](docs/es/ai-clients.md) | Conecta un cliente MCP local o una aplicación remota. |
| [Dispositivos](docs/es/devices.md) | Activa teléfonos, tabletas, emuladores y simuladores, configura su acceso y vincula dos entradas. |
| [Reglas de estado del terminal](docs/es/terminal-status-rules.md) | Cómo se detecta el estado del terminal y se configuran los avisos por Web Push y webhook. |
| [Cuentas](docs/es/accounts.md) | Invita a miembros, gestiona los inicios de sesión y recupera el acceso. |
| [Uso de recursos del host](docs/es/host-resources.md) | Consumo medido de memoria y CPU en Windows, macOS y Linux. |
| [Preguntas frecuentes](docs/es/faq.md) | Costes, clientes de IA, control de acceso y flujo de datos. |
| [Seguridad](docs/es/security.md) | Claves de los equipos, cifrado de sesiones y controles de acceso. |
| [Comparativa](docs/es/comparison.md) | Deyrion frente a RustDesk y Escritorio remoto de Chrome. |

[Índice de la documentación](docs/es/README.md)

## Comparación con otras soluciones

Deyrion integra MCP, y el servidor autoalojado proporciona la aplicación web. RustDesk ofrece servidores de señalización y retransmisión autoalojados, y Escritorio remoto de Chrome usa el servicio de Google. [Comparativa completa](docs/es/comparison.md)

## Contribuciones y seguridad

Consulta [Cómo contribuir](CONTRIBUTING.md) y [Desarrollo](docs/development.md) para la compilación, las pruebas y la publicación de versiones. Informa de vulnerabilidades de forma privada según [SECURITY.md](SECURITY.md).

Los debates sobre el proyecto se llevan a cabo en [GitHub Discussions](https://github.com/aerialSpire/deyrion/discussions).

## Licencia

Deyrion se distribuye bajo la [GNU Affero General Public License v3.0](LICENSE) (AGPL-3.0). Si ejecutas una versión modificada para otras personas a través de una red, debes ofrecerles su código fuente.

Consulta [Código fuente y licencias de las versiones](docs/release-licenses.md) para cada canal de descarga.

Ambos terminales incluyen la fuente Maple Mono NL, bajo la SIL Open Font License 1.1. [Detalles de la fuente incluida](web/static/vendor/README.md#maple-mono)

### Permiso adicional para WebView2 Loader

Como permiso adicional conforme a la sección 7 de la GNU Affero General Public License, versión 3,
Deyrion puede enlazarse con el Microsoft WebView2 Loader sin modificar del SDK oficial de Microsoft
WebView2. La obra resultante puede distribuirse sin incluir el código fuente del Loader en el Código
Fuente Correspondiente. Los requisitos de la AGPL sobre el código fuente siguen aplicándose al resto
de la obra cubierta. El Loader sigue sujeto a su propia licencia.
