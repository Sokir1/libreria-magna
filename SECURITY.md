# Política de seguridad

## Versiones soportadas

| Versión | Soporte de seguridad |
| --- | --- |
| 1.0.x | Sí, recibe correcciones |
| Anterior a 1.0.0 | No |

Las versiones publicadas se identifican con etiquetas `v*` en la sección de releases del repositorio.

## Cómo reportar una vulnerabilidad

No abras un issue público: los issues son visibles para todas las personas y podrían exponer el problema antes de que exista una corrección.

1. Ingresa a la pestaña **Security** del repositorio y elige **Report a vulnerability** para abrir un aviso privado de GitHub: <https://github.com/Sokir1/libreria-magna/security/advisories/new>.
2. Incluye una descripción del impacto, los pasos para reproducirlo, la versión o el commit afectado, el entorno utilizado y una prueba de concepto mínima. Usa datos ficticios: no adjuntes credenciales, secretos ni información de personas reales.
3. Si es posible, indica una mitigación o corrección sugerida.

Los reportes pueden escribirse en español o en inglés. El canal privado de GitHub es el único medio oficial de reporte.

## Alcance

Se consideran dentro del alcance, entre otros:

- Autenticación local y acceso con Google OAuth 2.0.
- Autorización de rutas, control de acceso por rol y acceso a recursos de otros usuarios.
- Manejo de sesiones y cookies.
- Inyección SQL y validación de entradas.
- Cross-site scripting (XSS) y cross-site request forgery (CSRF).
- Exposición de secretos, credenciales o información personal.
- Configuración de CORS y de archivos estáticos.
- Dependencias del proyecto con vulnerabilidades explotables a través de la aplicación.
- Configuración de los flujos de CI/CD que pueda comprometer el repositorio.

Quedan fuera del alcance los servicios de terceros, la ingeniería social, los ataques físicos, el spam y la denegación de servicio volumétrica contra infraestructura que no forma parte de este repositorio.

## Qué no se considera una vulnerabilidad

- El uso de `MemoryStore` de `express-session` en el entorno local de desarrollo. Es una limitación conocida y documentada para demostraciones; un despliegue público requiere un almacén de sesiones persistente.
- La ausencia de HTTPS en `localhost`. El proyecto se ejecuta localmente y no incluye un despliegue de producción.
- Los datos de ejemplo del script `database/seed.js` y los valores de `.env.example`, que son ficticios y no otorgan acceso a ningún sistema real.
- La configuración incompleta de Google OAuth cuando no se definen `GOOGLE_CLIENT_ID` ni `GOOGLE_CLIENT_SECRET`; el acceso local sigue funcionando sin esas variables.
- Reportes de escáneres automáticos que no incluyan una prueba de concepto ni un impacto demostrable sobre este código.
- La ausencia de controles propios de un despliegue público (TLS, cabeceras de endurecimiento, límites de intentos) en una instalación local documentada y no expuesta a Internet; si el proyecto se publica, esas carencias deben resolverse en la capa de despliegue.

## Expectativas de respuesta

- Acuse de recibo: dentro de los 3 días hábiles posteriores al reporte.
- Evaluación inicial y clasificación de severidad: dentro de los 7 días hábiles.
- Corrección coordinada: se priorizan los problemas críticos y altos; el objetivo es publicar una corrección en un plazo de 30 días para esos casos y de 90 días para el resto.
- Divulgación: se acuerda con la persona que reporta y se publica cuando existe una versión corregida. Si se solicita, se reconoce su contribución en las notas de la versión.

Este es un proyecto de portafolio: no ofrece recompensas económicas por reportes de seguridad. Se agradece la divulgación responsable y el respeto por la privacidad de las personas usuarias.
