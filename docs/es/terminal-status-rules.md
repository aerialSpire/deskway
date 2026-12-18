# Reglas de estado del terminal

[English](../terminal-status-rules.md) · [简体中文](../zh-Hans/terminal-status-rules.md) · [繁體中文](../zh-Hant/terminal-status-rules.md) · [日本語](../ja/terminal-status-rules.md) · [Deutsch](../de/terminal-status-rules.md) · Español · [Português (Brasil)](../pt-BR/terminal-status-rules.md)

Deskway sigue la salida reciente, los avisos acústicos del terminal y las notificaciones de cada shell. Acepta
notificaciones de texto OSC 9 y OSC 777 `notify;title;body`. Los avisos acústicos y las notificaciones se borran cuando un
controlador se conecta o cuando el panel del terminal local recibe el foco.

Un aviso acústico o una notificación es un recordatorio. El filtro En espera y el atajo del siguiente terminal en espera incluyen los terminales que necesitan entrada.
Codex puede seguir en ejecución mientras hay una pregunta pendiente. Deskway incluye ese terminal en
**Requiere atención** hasta que se responde la pregunta. Ver un terminal confirma las alertas y los resultados sin leer,
pero no responde a ninguna pregunta ni concede permisos. **Requiere atención** combina las esperas activas
y los errores y finalizaciones sin leer, en ese orden. El contador abre la lista de todos los equipos.
Los filtros de la barra lateral y del diseño vertical aplican la misma regla dentro de los equipos seleccionados.

<a name="program-reports"></a>

## Informes de los programas

El host responde a las consultas [OSC 7501](https://www.superlogical.com/rex/docs/build/program-status)
y lee los informes directamente de la salida del PTY en vivo, incluso sin coincidencia de proceso.
Usa la aplicación, el estado y el motivo del bloqueo. El contenido de los mensajes y títulos de los informes
no se publica. Los nombres de aplicación informados no pueden cambiar el manejo del teclado.

- Los registros de bloqueo tienen prioridad sobre el trabajo. Que termine un hijo nunca completa a su padre.
- Los informes raíz, incluido el de inactividad, determinan el estado de la tarea hasta que se borran. Un título de Codex puede seguir
  señalando una pregunta pendiente mientras la tarea está en ejecución. Un borrado con ID
  elimina su subárbol. Un restablecimiento completo del terminal borra todos los registros.
- El estado Completado indica que el turno terminó; Error, que falló. Un nuevo prompt del shell (OSC 133 A) o
  la salida del último proceso coincidente borran el trabajo activo. Los resultados sin leer permanecen hasta que se
  confirman o se reemplazan. Un informe de inactividad por sí solo no descarta un resultado raíz sin leer.

Claude Code 2.1.295 y posterior requiere que la consulta se complete correctamente. Algunos multiplexores y algunas versiones de
ConPTY de Windows pueden impedir que las respuestas lleguen al programa.

<a name="fallback-rules"></a>

## Reglas alternativas

Una regla de estado agrega un estado `working`, `waiting` o `done` cuando un programa de terminal emite suficiente
información para identificar su progreso. Los archivos de reglas contienen JSON y no pueden ejecutar comandos. Los terminales del navegador y Deskway Shell
muestran, a partir de estos estados, un anillo de actividad, una marca de finalización o una marca de atención. Consulta
[Grupos de terminales](overview.md#terminal-groups) para ver los indicadores de grupo y de fila.

<a name="rule-files"></a>

## Archivos de reglas

Coloca archivos `*.json` en `status-rules`, dentro de la carpeta de configuración del host. El host carga los archivos al iniciarse.

| Host | Carpeta predeterminada |
| --- | --- |
| Servicio de Windows | `%ProgramData%\Deskway\status-rules` |
| Host independiente de Windows | `%APPDATA%\Deskway\status-rules` |
| macOS | `~/Library/Application Support/Deskway/status-rules` |
| Linux | `$XDG_STATE_HOME/deskway/status-rules` o `~/.local/state/deskway/status-rules` |

Cuando `DESKWAY_HOME` está definido, la carpeta es `$DESKWAY_HOME/status-rules`.

La compilación del host incrusta todos los archivos JSON de `host/status-rules/`. Para agregar una regla integrada, basta
con agregar su archivo JSON a ese directorio. Un archivo de usuario con el mismo `id` reemplaza la regla integrada correspondiente. Los archivos de usuario se leen
por orden de nombre de archivo. Cada archivo no válido se omite y se registra al iniciar.

Los ID de regla integrados `claude-code` y `codex` se pueden reemplazar por patrones verificados
localmente. En Claude Code, establece `preferredNotifChannel` en `iterm2` para recibir notificaciones OSC 9.
En Codex, habilita `tui.notifications` para recibir notificaciones del terminal. La entrega de notificaciones depende
del programa y del foco del terminal. Deskway lee las señales que emite la CLI.

El preajuste de Claude Code reconoce los títulos rotativos, la vuelta a un título de reposo conocido después del
trabajo y los avisos explícitos de permiso y de entrada. Codex usa el indicador giratorio de actividad, el aviso explícito Agent turn complete después del trabajo, los dos
fotogramas del título Action Required y notificaciones específicas de aprobación y de pregunta. Un indicador giratorio
de Codex detenido, por sí solo, borra el indicador de ejecución sin confirmar la finalización.

<a name="version-1"></a>

## Versión 1

Este ejemplo describe un programa que escribe un título y envía un aviso cuando necesita entrada.

```json
{
  "version": 1,
  "id": "build-runner",
  "name": "Build Runner",
  "detect": { "process": ["build-runner"] },
  "states": [
    { "when": { "notice": { "contains_any": ["Approval required"] } }, "state": "waiting" },
    { "when": { "title": { "prefix_any": ["Build Runner compiling"] } }, "state": "working" },
    { "when": { "title": { "prefix_none": ["Build Runner compiling"] } }, "after": "working", "state": "done" }
  ]
}
```

- `id` usa de 1 a 64 letras ASCII minúsculas, dígitos o guiones. `name` es el nombre visible, de hasta
  64 caracteres.
- `detect.process` admite hasta 32 nombres de proceso, de hasta 64 caracteres cada uno. Un nombre coincide con el
  nombre de archivo del ejecutable sin extensión, sin distinguir mayúsculas de minúsculas. En Windows, el host comprueba los
  procesos activos del trabajo del terminal, excepto el propio shell, y resuelve los nombres con una instantánea de procesos por ciclo.
  La pertenencia se mantiene aunque termine un iniciador intermedio. En macOS y Linux, el host comprueba
  el grupo de procesos en primer plano del PTY. El muestreo se realiza como máximo una vez por segundo mientras un terminal ha tenido
  salida en los últimos diez segundos o tiene una regla activa. La regla se desvincula cuando sale su último
  proceso coincidente. Un resultado sin leer puede seguir visible.
- En macOS y Linux, el campo opcional `version_dir` dentro de `detect` compara el sufijo del directorio padre
  del ejecutable cuando este tiene un nombre de versión (por ejemplo, `builder/versions/2.3.1`).
  Especifica `builder/versions` con componentes separados por barras. El nombre muestreado y el nombre de archivo
  resuelto deben coincidir. Un reemplazo que conserva un nombre de proceso existente hereda su directorio de versión,
  salvo que defina uno propio. Una lista de procesos vacía sigue deshabilitando la regla.
- Cada condición `when` puede usar `title` (OSC 0/2), `notice` (OSC 9/777) y `bell`
  (`true` o `false`). Todos los campos de una condición deben coincidir. La regla activa considera cada aviso una sola
  vez. Su texto permanece visible hasta que se borra la alerta.
- `title` y `notice` aceptan cada uno `prefix_any`, `contains_any` o `equals_any`. La coincidencia es
  literal y distingue mayúsculas de minúsculas. Usa hasta 32 cadenas por comparador y hasta 64 caracteres por cadena.
- Un comparador de título también puede usar `prefix_none`, que requiere un título que no empiece por ninguna de las
  cadenas indicadas. El campo opcional `after` restringe una transición al estado anterior indicado. Una regla
  puede usar `after: "working"` para marcar como terminado un indicador giratorio detenido, sin asignar estado al título
  inicial de inactividad.
- Usa hasta 32 entradas `states` por archivo. La primera transición coincidente establece `working`, `waiting`,
  `done`, `error` (resultado fallido) o `idle`. Una transición de espera puede indicar un
  `reason` opcional: `permission`, `question` o `auth`. `idle`
  borra el estado del complemento que se muestra y omite `status` en la fila del terminal. Un
  `detect.process` vacío deshabilita la regla. Los archivos pueden ocupar hasta 256 KiB.
