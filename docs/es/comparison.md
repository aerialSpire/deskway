# Deskway frente a otras herramientas

[English](../comparison.md) · [简体中文](../zh-Hans/comparison.md) · [繁體中文](../zh-Hant/comparison.md) · [日本語](../ja/comparison.md) · [Deutsch](../de/comparison.md) · Español · [Português (Brasil)](../pt-BR/comparison.md)

Esta página compara Deskway, RustDesk y Escritorio remoto de Chrome a partir de la documentación pública y los repositorios de cada proyecto, en su estado de
noviembre de 2026. Consulta la [introducción a Deskway](overview.md) para conocer sus funciones, y las fuentes indicadas más abajo para RustDesk y Escritorio remoto de Chrome. Si algo de lo que aparece aquí está
desactualizado o es incorrecto, abre una incidencia con un enlace a la fuente.

| | Deskway | RustDesk | Escritorio remoto de Chrome |
|---|---|---|---|
| Control por IA mediante MCP | Integrado | Proyectos de la comunidad; la compatibilidad integrada se propuso en una solicitud de incorporación de cambios al proyecto original que no se ha fusionado [1](#source-1) [2](#source-2) | No [6](#source-6) |
| Control de acceso de la IA | Aprobación de cada cliente de IA y, después, permiso por dispositivo en uno de tres niveles | Propuesto en la misma solicitud de incorporación de cambios sin fusionar; los proyectos de la comunidad ofrecen, como mucho, inicio de sesión con token o confirmación por herramienta [2](#source-2) [3](#source-3) | No [6](#source-6) |
| Persona e IA en un mismo equipo | Sesiones independientes simultáneas | Propuesto en la solicitud de incorporación de cambios sin fusionar: una persona observa y puede tomar el control [2](#source-2) | No [6](#source-6) |
| Registro de las acciones de la IA | Cada llamada a una herramienta queda registrada en el equipo | No; los registros de auditoría de Server Pro cubren las conexiones [4](#source-4) | No [6](#source-6) |
| Señalización y retransmisión | Tu servidor: conexión directa o su relé TURN integrado | Servidores públicos de forma predeterminada, o servidores de ID y de retransmisión autoalojados [5](#source-5) | Servicio de Google [7](#source-7) |
| Cliente web | Lo sirve tu servidor | Cliente web autoalojado en los planes de Server Pro a partir de cierto tamaño [4](#source-4) | Lo proporciona Google en remotedesktop.google.com [6](#source-6) |
| Cuentas | Administradas en tu servidor | ID de dispositivo y contraseña; cuentas de usuario, inicio de sesión único OIDC y LDAP en Server Pro [4](#source-4) | Cuenta de Google [7](#source-7) |
| Dispositivo de control | Navegadores de escritorio y móviles | Clientes de escritorio, móviles y web [5](#source-5) | Navegador web en un equipo, aplicaciones móviles [6](#source-6) |
| Dispositivos controlados | Windows, macOS, Linux (terminal, archivos y herramientas de IA, con un escritorio virtual opcional); Android, iPhone, iPad y sus emuladores y simuladores a través de un equipo; Android con la aplicación Deskway | Windows, macOS, Linux, Android [5](#source-5) | Windows, macOS, Linux [6](#source-6) |

En las filas de IA, “No” para Escritorio remoto de Chrome significa que su documentación no describe ninguna función de ese tipo.

<a name="sources"></a>

## Fuentes

1. <a name="source-1"></a>Proyectos MCP de la comunidad para RustDesk, por ejemplo
   [YaoxinCS/RustdeskMCP](https://github.com/YaoxinCS/RustdeskMCP),
   [sandraschi/rustdesk-mcp](https://github.com/sandraschi/rustdesk-mcp) y
   [Cocos666a/rustdesk-mcp](https://github.com/Cocos666a/rustdesk-mcp).
2. <a name="source-2"></a>Solicitud de incorporación de cambios de RustDesk [#16470](https://github.com/rustdesk/rustdesk/pull/16470), “built-in MCP
   server so AI agents can control remote sessions” (abierta), a raíz de la discusión
   [#16246](https://github.com/rustdesk/rustdesk/discussions/16246).
3. <a name="source-3"></a>Los README de los proyectos de la comunidad citados en [1](#source-1).
4. <a name="source-4"></a>[Precios de RustDesk y preguntas frecuentes de Server Pro](https://rustdesk.com/pricing/).
5. <a name="source-5"></a>Documentación de RustDesk: [cliente](https://rustdesk.com/docs/en/client/) y
   [autoalojamiento](https://rustdesk.com/docs/en/self-host/).
6. <a name="source-6"></a>Ayuda de Escritorio remoto de Chrome:
   [Acceder a otro ordenador con Escritorio remoto de Chrome](https://support.google.com/chrome/answer/1649523).
7. <a name="source-7"></a>Ayuda de Chrome Enterprise:
   [Escritorio remoto de Chrome para administradores](https://support.google.com/chrome/a/answer/2799701).
