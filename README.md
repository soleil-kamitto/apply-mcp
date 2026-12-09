# apply-mcp

Servidor MCP que conecta **Google Calendar** y **Google Tasks** con Claude para que no se te pase ninguna oportunidad.

[![Licencia MIT](https://img.shields.io/badge/licencia-MIT-green.svg)](LICENSE)
![Cloudflare Workers](https://img.shields.io/badge/corre%20en-Cloudflare%20Workers-orange)
![MCP](https://img.shields.io/badge/protocolo-MCP-blue)

Le escribes a Claude "guarda esta oportunidad" con el enlace de una beca, una convocatoria o un hackathon. Claude lee la fecha límite y el servidor deja listo el evento en tu calendario y una tarea marcable en Google Tasks para cada persona. Cada semana, lo que sigue pendiente se mueve solo al próximo domingo. Todo funciona desde la app del celular y con tu computadora apagada.

![Demostración de apply-mcp](docs/demo.gif)

*Ejemplo ilustrativo con datos inventados.*

Sirve para becas, convocatorias, hackathones, grants, residencias, postulaciones en equipo y entregas compartidas. También funciona con una sola persona.

## Por qué existe

El conector oficial de Google Calendar solo maneja eventos, y las tareas de Google Tasks son privadas de cada cuenta. Si dos personas postulan juntas, ninguna ve las tareas de la otra. Este proyecto hace que cada persona autorice su propia cuenta de Google y crea la tarea correcta en la cuenta correcta, mientras el calendario compartido muestra las fechas a todos.

## Cómo funciona

1. Le pasas a Claude el enlace de una oportunidad.
2. Claude saca el nombre, la fecha límite, los requisitos y qué hay que presentar, y llama a `save_opportunity`.
3. El servidor crea un evento de todo el día en el calendario compartido, con una descripción corta.
4. También crea una tarea de todo el día en la lista de Google Tasks de cada persona, con el título `Nombre: ya postuló a Oportunidad`.
5. Cada persona marca su tarea como completada desde su celular.
6. Una vez por semana, `rollover_pending` mueve las tareas que siguen pendientes al domingo siguiente, junto con el evento, hasta que se cumpla la fecha límite real.

```
Claude (celular o computadora)
        |  MCP sobre HTTPS
        v
Cloudflare Worker  ----->  Google Calendar (calendario compartido)
        |
        +--------------->  Google Tasks de Alice
        +--------------->  Google Tasks de Bob
```

## Qué fecha le pone a cada tarea

La fecha se calcula con la zona horaria que configures, y por defecto es la de Lima. Sea D la fecha límite real y S el domingo más próximo, que es hoy si hoy es domingo. El evento y las tareas van en el menor entre S y el día anterior a D. Si el resultado queda antes de hoy, por ejemplo porque el cierre es hoy o mañana, se usa hoy. Nunca se usa una fecha pasada.

Para no saturar el domingo, cada domingo recibe como máximo 4 oportunidades. Cuando el domingo S ya tiene 4 eventos en el calendario APPLY, la siguiente se reparte hacia atrás por los días de esa misma semana: sábado, viernes, jueves, miércoles, martes y lunes. Se elige el día con menos eventos, y si empatan, el más cercano al domingo. Así, en una semana vacía las extras entran de a una por día desde el sábado hacia el lunes, y luego se vuelve a empezar por el sábado. Esta regla respeta siempre el cierre, porque nunca pasa del día anterior a D, y tampoco usa días que ya pasaron. Lo mismo vale para `rollover_pending` cuando mueve lo pendiente al domingo siguiente.

| Hoy | Cierre real | Fecha que se usa |
| --- | --- | --- |
| sábado 5 dic 2026 | 20 ene 2027 | domingo 6 dic |
| sábado 5 dic 2026 | 5 dic 2026 (hoy) | sábado 5 dic |
| sábado 5 dic 2026 | 6 dic 2026 (mañana) | sábado 5 dic |
| lunes 7 dic 2026 | jueves 10 dic | miércoles 9 dic |
| lunes 7 dic 2026 | 1 feb 2027, con 4 oportunidades ya en el domingo 13 | sábado 12 dic |
| lunes 7 dic 2026 | 1 feb 2027, con 4 en el domingo 13 y 1 en el sábado 12 | viernes 11 dic |

Cada tarea y cada evento guardan una línea `Fecha límite real: AAAA-MM-DD` junto con el enlace de la oportunidad. Con esa línea, `rollover_pending` sabe cuándo dejar de mover las tareas.

## Ejemplo de uso

Tú le escribes a Claude.

```
Guarda esta oportunidad https://ejemplo.org/beca-2027
```

Claude lee la página y llama a `save_opportunity`. La respuesta del servidor se ve así.

```json
{
  "today": "2026-12-05",
  "scheduledDate": "2026-12-06",
  "realDeadline": "2027-01-20",
  "event": { "title": "Deadline: Beca Ejemplo 2027", "date": "2026-12-06", "status": "creado" },
  "tasks": [
    { "account": "Alice", "title": "Alice: ya postuló a Beca Ejemplo 2027", "due": "2026-12-06", "status": "creada" },
    { "account": "Bob", "status": "pendiente", "message": "Falta autorizar la cuenta." }
  ]
}
```

Si vuelves a guardar la misma oportunidad, el servidor responde `ya existía` y no duplica nada. Si una cuenta aún no está autorizada, queda como `pendiente` y las demás siguen su camino.

Cada domingo, `rollover_pending` mueve lo que sigue sin completar.

```json
{
  "today": "2026-12-06",
  "dryRun": false,
  "moved": [{ "name": "Beca Ejemplo 2027", "account": "Alice", "from": "2026-12-06", "to": "2026-12-13" }],
  "events": [{ "name": "Beca Ejemplo 2027", "from": "2026-12-06", "to": "2026-12-13", "status": "movido" }],
  "vencidas": [],
  "completadas": [],
  "sinCambios": [],
  "errores": []
}
```

Con `dry_run` en `true` devuelve lo mismo pero sin cambiar nada, para que lo pruebes primero.

## Herramientas

| Herramienta | Qué hace |
| --- | --- |
| `save_opportunity` | Crea el evento y una tarea por persona, con un máximo de 4 por domingo y el resto repartido hacia atrás por la semana. No duplica si la llamas dos veces. |
| `rollover_pending` | Mueve al próximo domingo (o al día de esa semana que toque si el domingo ya tiene 4) las tareas pendientes que ya llegaron a su fecha. Reporta las vencidas y las completadas. Con `dry_run` solo muestra lo que movería. |
| `list_tasks` | Lista las tareas de una cuenta. |
| `create_task` | Crea una tarea de todo el día. |
| `complete_task` | Marca una tarea como completada. |
| `delete_task` | Borra una tarea. |
| `create_calendar_event` | Crea un evento de todo el día en el calendario compartido. |

Los parámetros de `save_opportunity` son `name`, `deadline` (AAAA-MM-DD), `url`, `requirements`, `deliverables` y `details`. Los requisitos y lo que hay que presentar van en pocas líneas dentro de la descripción del evento, y `details` se guarda completo en las notas de las tareas.

## Requisitos

- Una cuenta de Google por cada persona.
- Una cuenta gratuita de Cloudflare.
- Node.js 20 o superior.
- Un plan de Claude que permita conectores personalizados.

Todo lo demás es gratis y no necesitas tarjeta de crédito.

## Instalación

### Probarlo solo con tu cuenta

Si quieres probarlo antes de sumar a otra persona, deja una sola cuenta en `accounts`, por ejemplo `["Alice"]`, y salta lo del modo manual y la clave `REFRESH_TOKEN_BOB`. Todo lo demás es igual. Después puedes agregar más personas cuando quieras.

### 1. Crea la app en Google Cloud

Entra a Google Cloud Console y crea un proyecto nuevo. Activa las APIs de Google Tasks y de Google Calendar. En Google Auth Platform configura la pantalla de consentimiento como usuarios externos, agrega los correos de cada persona como usuarios de prueba y crea un cliente OAuth de tipo aplicación de escritorio. Descarga el JSON y guárdalo como `credentials.json` dentro de `~/.config/apply-mcp/`.

### 2. Autoriza cada cuenta

Dentro de la carpeta `local` instala, compila y autoriza a cada persona con su propio inicio de sesión de Google.

```bash
cd local
npm install
npm run build
node dist/index.js auth --account Alice
```

Si la otra persona está lejos, usa el modo manual. Te imprime un enlace para que ella lo abra en su dispositivo, y después te devuelve la dirección a la que Google la manda al final.

```bash
node dist/index.js auth --account Bob --manual
```

Cada permiso queda guardado en `~/.config/apply-mcp/tokens/`. Mientras tu app de Google esté en modo prueba, esos permisos vencen a los siete días, así que conviene publicarla en producción cuando todo funcione.

### 3. Publica el servidor en Cloudflare

Entra a la carpeta `worker` y edita `wrangler.toml` con el id de tu calendario compartido y los nombres de las personas. Luego publica.

```bash
cd worker
npm install
npx wrangler login
npx wrangler deploy
```

Después sube las claves con `npx wrangler secret put NOMBRE`. En Windows también puedes correr `scripts/subir-secretos.ps1`, que lee tus archivos de `~/.config/apply-mcp` y los manda a Cloudflare sin mostrarlos.

```
GOOGLE_CLIENT_ID
GOOGLE_CLIENT_SECRET
REFRESH_TOKEN_ALICE
REFRESH_TOKEN_BOB
URL_SECRET
```

`URL_SECRET` es un texto al azar de al menos veinticuatro caracteres. Protege tu conector, así que hazlo largo y no lo compartas.

### 4. Agrégalo a Claude

En Claude, abre Configuración, luego Conectores, y agrega un conector personalizado con esta dirección.

```
https://apply-mcp.TU-SUBDOMINIO.workers.dev/mcp/TU_URL_SECRET
```

Listo. Escríbele algo como "guarda esta oportunidad" y pega el enlace.

### 5. Programa el movimiento semanal (opcional)

Para que lo pendiente se mueva solo, programa una tarea en Claude que llame a `rollover_pending` cada domingo a las 11 p. m. en tu zona horaria. Puedes probarla antes con `dry_run`.

## Configuración

La configuración vive en la variable `CONFIG` de `wrangler.toml`.

| Campo | Para qué sirve |
| --- | --- |
| `applyCalendarId` | Id del calendario compartido donde van los eventos. |
| `accounts` | Nombres de las personas, igual que en `--account`. La primera es la dueña de los eventos. |
| `taskListId` | Lista de Google Tasks a usar. Por defecto `@default`. |
| `timezone` | Zona horaria para calcular "hoy" y el domingo, por ejemplo `America/Lima` o `Europe/Madrid`. Por defecto `America/Lima`. |

## Seguridad

### Permisos de Google

La app pide solo tres permisos.

| Permiso | Para qué se usa |
| --- | --- |
| `auth/tasks` | Crear, leer, mover, completar y borrar tareas en Google Tasks. |
| `auth/calendar.events` | Crear y mover los eventos del calendario compartido. |
| `auth/calendar.readonly` | Buscar el evento de una oportunidad para no duplicarlo. |

No pide acceso a tu correo, a tus archivos ni a tus contactos.

### La dirección secreta y los permisos guardados

La protección del conector es la ruta secreta de la dirección. Cualquiera que la tenga puede crear y borrar tareas y eventos en las cuentas autorizadas, así que trátala como una contraseña. Si se filtra, cambia `URL_SECRET` y actualiza la dirección en Claude.

El servidor no guarda tus datos en ningún otro lugar. Los permisos de Google viven como secretos de tu propio Worker, y puedes retirarlos cuando quieras desde la seguridad de tu cuenta de Google, en conexiones de terceros.

## Pruebas

Las pruebas corren sin tocar tus cuentas reales.

```bash
cd worker && npm test
cd local && npm test
```

## Notas

La carpeta `local` es una versión que corre en tu computadora por stdio. Sirve para autorizar las cuentas de Google y para usar el servidor con Claude Desktop. La regla de fechas por domingo y `rollover_pending` solo existen en la versión `worker`, que es la recomendada.

## Contribuir

Los issues y los pull requests son bienvenidos. Si vas a cambiar algo de las fechas, agrega una prueba en `worker/test/fechas.test.js`.

## Licencia

[MIT](LICENSE)
