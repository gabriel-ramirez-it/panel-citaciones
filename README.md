# Panel de Citación

Aplicación web para **armar la citación diaria del personal operativo** (choferes, portavalores y custodios) de una empresa de transporte. Reemplazó una planilla de Excel que se completaba a mano todos los días.

> Proyecto real, publicado con **datos ficticios**. Los nombres, legajos y patentes de la demo son inventados.

## Qué resuelve

Todos los días hay que decidir quién trabaja, en qué unidad, en qué franja horaria y quién queda de retén, teniendo en cuenta:

- ausencias, vacaciones, permisos y licencias
- habilitaciones vencidas (credenciales y accesos a aeropuertos)
- unidades en taller o fuera de servicio
- sábados, feriados y servicios especiales
- la rotación justa entre el personal

El panel arma una **propuesta automática** con un motor de reglas, el supervisor la ajusta y la exporta a Excel con el formato oficial.

## Funcionalidades

- **Motor de armado automático** de la citación con reglas configurables (franjas, retenes, prioridades, ventanas horarias).
- Gestión de **personal, unidades, ausencias, vacaciones, permisos y habilitaciones**, con alertas de vencimientos.
- **Sábados y feriados** con su propia rotación.
- **Indicadores**: ausentismo, cobertura y uso de la flota por período, exportables a Excel.
- **Importar y exportar Excel** (lector y generador de `.xlsx` propios, sin dependencias).
- **Usuarios con roles** (dev, admin, supervisor, consulta) y sesiones seguras: scrypt, cookies `HttpOnly`/`SameSite` y bloqueo por intentos fallidos.
- **Edición simultánea**: control de versiones por documento con **fusión automática** de guardados concurrentes.
- **Historial de cambios** por registro y auditoría de actividad.
- **Respaldos automáticos** de la base (diarios y frecuentes).
- **Canal de actualizaciones firmadas** (RSA) para publicar versiones en el servidor sin acceso remoto.

## Tecnologías

| Capa | Tecnología |
|---|---|
| Frontend | React 19 (SPA), Tailwind CSS 4, empaquetado con esbuild |
| Backend | Node.js 22, servidor HTTP propio **sin dependencias de producción** |
| Base de datos | SQLite (`node:sqlite`) con migraciones |
| Calidad | Tests con `node:test` (47), ESLint y chequeo de tipos con TypeScript (JSDoc) |
| Despliegue | Servicio de Windows con reinicio automático, o Docker |

## Probarlo en 1 minuto

Requisitos: **Node.js 22.13 o superior**. No hace falta `npm install` para ejecutarlo.

```bash
git clone https://github.com/gabriel-ramirez-it/panel-citaciones.git
cd panel-citaciones
npm run demo     # crea la base con datos ficticios y usuarios de prueba
npm start        # http://localhost:8080
```

The demo generator creates random passwords for local testing and prints them in the terminal. Do not deploy seeded demo users to a public server.

Para volver a empezar de cero: `npm run demo -- --forzar`.

## Desarrollo

```bash
npm install          # esbuild, eslint y typescript
npm run build        # compila fuente/ -> public/app.js
npm test             # pruebas del motor, del servidor y de la fusión de datos
npm run verificar    # lint + tipos + build + tests
```

## Estructura

```text
fuente/          código del frontend (React)
  dominio/       reglas de negocio: motor de armado, calendario, indicadores
  pantallas/     solapas del panel
  marco/         sesión, API, almacenamiento y pantallas de administración
  exportacion/   generación y lectura de Excel
servidor/        backend: auth, datos, fusión, auditoría, actualizaciones
tests/           pruebas automáticas y datos anónimos de prueba
herramientas/    anonimización de datos, demo y utilidades
```


## Autor

**Gabriel Ramírez**: [github.com/gabriel-ramirez-it](https://github.com/gabriel-ramirez-it)

Esta versión de portfolio está preparada para ejecución local y usa únicamente datos ficticios. No incluye scripts ni configuración del entorno de trabajo.
