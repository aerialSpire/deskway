# Uso de recursos del host

[English](../host-resources.md) · [简体中文](../zh-Hans/host-resources.md) · [繁體中文](../zh-Hant/host-resources.md) · [日本語](../ja/host-resources.md) · [Deutsch](../de/host-resources.md) · Español · [Português (Brasil)](../pt-BR/host-resources.md)

Cuántos recursos consume el host en cada sistema, medido el 2026-11-27 en el commit `c3c6867` (compilaciones
de versión). Solo se mide el host: el servidor y el navegador se ejecutaron junto a él y no se
contabilizan. El escritorio virtual de Linux y los [dispositivos conectados a un equipo](devices.md) aún no existían
y no están incluidos en estas cifras.

<a name="how-it-was-measured"></a>

## Método de medición

Cada host se ejecutó en primer plano con su propio perfil y directorio personal, registrado en un
servidor del mismo equipo, y un Chrome sin interfaz gráfica en un equipo Windows condujo una sesión
a través de fases fijas:

1. en línea e inactivo, 60 s;
2. el escritorio, **Más nítida** (2 fotogramas por segundo solicitados), 60 s, y después **Más fluida** (24), 60 s, en una
   ventana de 1440×900; la pantalla en sí permaneció casi inmóvil;
3. 30 s de inactividad después de salir del escritorio;
4. el terminal imprimiendo 400 000 líneas tan rápido como lo permite el shell, y después 20 s de inactividad;
5. Archivos: subir un archivo de 32 MiB y después descargarlo (con comprobación de SHA-256 al recibirlo);
6. 60 s de inactividad después de salir.

Una vez por segundo, un muestreador leía la memoria y el tiempo total de CPU del host. La CPU se expresa en porcentaje de un
núcleo, promediado durante la fase. En Windows, las cifras son la suma de todos los procesos del host (el
proceso de red, el agente de escritorio y el proceso de archivos); macOS y Linux ejecutan un solo proceso.

| | Windows | macOS | Linux |
|---|---|---|---|
| Equipo | Windows 11, GPU AMD (H.264 por hardware) | Mac mini, Apple M1, 16 GB, macOS 27 | WSL 2 Ubuntu 24.04 en el equipo Windows |
| Cifra de memoria | conjunto de trabajo (bytes privados) | residente (huella física) | residente |

<a name="results"></a>

## Resultados

| Fase | Windows | macOS | Linux (sin escritorio) |
|---|---|---|---|
| Inactivo, en línea | 43 MB (12 MB), 0,8 % | 74 MB (15 MB), 0,4 % | 8 MB, 0,2 % |
| Escritorio, Nítida | 172 MB (140 MB), 18 % | 88 MB (22 MB), 6 % | — |
| Escritorio, Fluida | 177 MB (145 MB), 23 % | 89 MB (22 MB), 6 % | — |
| Después del escritorio | 69 MB (24 MB), 0,3 % | 91 MB (17 MB), 1,6 % | — |
| Terminal, salida intensa | 51 MB (13 MB), 17 % | 92 MB (17 MB), 7 % | 15 MB, 27 % (picos por encima del 100 %) |
| Subida de 32 MiB | 58 MB (11 MB), 22 % | 92 MB (17 MB), 42 % | 14 MB, 48 % |
| Descarga de 32 MiB | 46 MB (10 MB), 20 % | 92 MB (17 MB), 23 % | 14 MB, 40 % |
| Inactivo al final | 55 MB (15 MB), 0,9 % | 92 MB (17 MB), 0,4 % | 14 MB, 0,2 % |

La memoria bajó después de la fase de escritorio. La memoria en inactividad al final de la prueba se mantuvo por encima de la lectura inicial en inactividad en los tres hosts.
La fase de terminal mide la velocidad a la que imprime cada shell. PowerShell tardó 109 s en imprimir las 400 000 líneas, zsh 23 s y bash 30 s.

<a name="known"></a>
<a name="measurement-limits"></a>

## Límites de la medición

- No se incluyen los tiempos de transferencia: dependen de la ruta de red entre el navegador y el
  equipo, no del host.
- Las cifras de escritorio corresponden a una pantalla inmóvil; una imagen cambiante cuesta más codificarla.
- En macOS, un segundo host instalado se ejecutaba en el mismo Mac y no está incluido.
