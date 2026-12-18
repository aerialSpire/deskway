# Cuentas

[English](../accounts.md) · [简体中文](../zh-Hans/accounts.md) · [繁體中文](../zh-Hant/accounts.md) · [日本語](../ja/accounts.md) · [Deutsch](../de/accounts.md) · Español · [Português (Brasil)](../pt-BR/accounts.md)

Cada cuenta tiene sus propios equipos, inicios de sesión en navegadores y clientes de IA. El operador del servidor configura la cuenta de administrador con `admin-link`. El administrador puede agregar miembros y emitir enlaces de invitación y de restablecimiento desde **Miembros**. Envía cada enlace de forma privada a su destinatario. Los enlaces para miembros caducan a los siete días.

<a name="sign-in"></a>

## Iniciar sesión

Abre la invitación y define una contraseña de al menos ocho caracteres que contenga letras y dígitos. Usa esa contraseña para iniciar sesión en un navegador. Para registrar un equipo, escribe en Deskway Host la dirección del servidor, el nombre de la cuenta y la contraseña. Para quitar de un navegador sus claves locales de inicio de sesión, borra el almacenamiento del sitio.

Las contraseñas solo pueden contener caracteres definidos en Unicode 15.0.

<a name="my-devices"></a>

## Mis dispositivos

**Mis dispositivos** enumera los inicios de sesión en navegadores, los clientes de IA y los equipos. Al quitar un navegador se cierra ese inicio de sesión; los demás pueden seguir con la sesión iniciada. Al quitar un equipo, se anula su registro. Si pierdes un equipo, anula su registro antes de cambiar la contraseña.

<a name="password-change-and-recovery"></a>

## Cambio y recuperación de la contraseña

Abre **Cuenta** para cambiar tu contraseña; necesitarás la actual. Se cierra la sesión en todos los navegadores, incluida la página actual. Vuelve a aprobar los clientes de IA. Los equipos conservan su inicio de sesión y aplican las actualizaciones de claves cuando se reconectan.

Si olvidas tu contraseña, pide al administrador un enlace de restablecimiento. El operador del servidor puede emitir un enlace de restablecimiento para el administrador con `admin-link`. Emitir un enlace no cambia el acceso actual hasta que se usa el enlace. Después de un restablecimiento, inicia sesión en cada equipo con la nueva contraseña.

Consulta [Seguridad](security.md) y [Autoalojamiento](self-hosting.md) para conocer los detalles de implementación y recuperación.
