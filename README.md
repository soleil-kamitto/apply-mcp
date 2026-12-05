# apply-mcp

Un servidor MCP para conectar Google Calendar y Google Tasks con Claude.

Le pasas el enlace de una oportunidad, por ejemplo una beca, una convocatoria o un hackathon, y Claude la guarda por ti. Crea un evento de todo el día en un calendario compartido un día antes de la fecha límite real, y crea una tarea marcable para cada persona en su propia lista de Google Tasks. Así cada quien puede completar su parte desde su celular, sin instalar otra aplicación.

## Por qué existe

El conector oficial de Google Calendar solo maneja eventos, y las tareas de Google Tasks son privadas de cada cuenta. Si dos personas postulan juntas, nadie ve las tareas del otro. Este proyecto resuelve eso haciendo que cada persona autorice su propia cuenta de Google, y que el servidor cree la tarea correcta en la cuenta correcta.

## Qué hace

Cuando llamas a `save_opportunity` con un nombre y una fecha límite, el servidor crea el evento "Deadline: nombre" un día antes de la fecha real, y luego crea una tarea de todo el día para cada cuenta con el título "Nombre: ya postuló a oportunidad". Si lo vuelves a llamar con la misma oportunidad no duplica nada, y si una cuenta falla o aún no está autorizada, sigue con las demás y te avisa cuál faltó.

También incluye herramientas sueltas para listar, crear, completar y borrar tareas, y para crear eventos de todo el día.

## Dos formas de usarlo

La carpeta `worker` es la versión recomendada. Corre gratis en Cloudflare Workers, queda prendida todo el tiempo y se agrega a Claude como conector personalizado, así que funciona también desde la app del celular con tu computadora apagada.

La carpeta `local` es la versión que corre en tu computadora por stdio. Sirve para Claude Code y Claude Desktop, y también es la que usas una sola vez para autorizar las cuentas de Google.

## Cómo ponerlo a funcionar

### Paso uno, crea la app en Google Cloud

Entra a Google Cloud Console y crea un proyecto nuevo. Activa las APIs de Google Tasks y de Google Calendar. En Google Auth Platform configura la pantalla de consentimiento como usuarios externos, agrega los correos de cada persona como usuarios de prueba, y crea un cliente OAuth de tipo aplicación de escritorio. Descarga el JSON y guárdalo como `credentials.json` dentro de `~/.config/apply-mcp/`.

Todo esto es gratis y no necesitas tarjeta de crédito.

### Paso dos, autoriza cada cuenta

Dentro de la carpeta `local` instala y compila, y luego autoriza a cada persona con su propio inicio de sesión de Google.

```
npm install
npm run build
node dist/index.js auth --account Alice
```

Si la otra persona está en otro lugar, usa el modo manual. Te imprime un enlace para que ella lo abra en su dispositivo, y después te devuelve la dirección a la que Google la manda al final.

```
node dist/index.js auth --account Bob --manual
```

Cada permiso queda guardado en `~/.config/apply-mcp/tokens/`. Mientras tu app de Google esté en modo prueba, esos permisos vencen a los siete días, así que conviene publicarla en producción cuando todo funcione.

### Paso tres, publica el servidor en Cloudflare

Crea una cuenta gratuita en Cloudflare y entra a la carpeta `worker`. Edita `wrangler.toml` con el id de tu calendario compartido y los nombres de las personas. Luego publica.

```
npm install
npx wrangler login
npx wrangler deploy
```

Después sube las claves. En Windows puedes correr `scripts/subir-secretos.ps1`, que lee tus archivos de `~/.config/apply-mcp` y los manda a Cloudflare sin mostrarlos. En otros sistemas puedes usar `npx wrangler secret put` con estos nombres.

```
GOOGLE_CLIENT_ID
GOOGLE_CLIENT_SECRET
REFRESH_TOKEN_ALICE
REFRESH_TOKEN_BOB
URL_SECRET
```

`URL_SECRET` es un texto al azar de al menos veinticuatro caracteres. Es lo que protege tu conector, así que hazlo largo y no lo compartas.

### Paso cuatro, agrégalo a Claude

En Claude, abre Configuración y luego Conectores, y agrega un conector personalizado con esta dirección.

```
https://apply-mcp.TU-SUBDOMINIO.workers.dev/mcp/TU_URL_SECRET
```

Desde ese momento puedes escribirle a Claude algo como "guarda esta oportunidad" junto con el enlace, y se encarga del resto.

## Seguridad

La protección del conector es la ruta secreta de la dirección. Cualquier persona que la tenga puede crear y borrar tareas y eventos en las cuentas autorizadas, así que trátala como una contraseña. Si se filtra, cambia `URL_SECRET` y actualiza la dirección en Claude.

El servidor no guarda tus datos en ningún otro lugar. Los permisos de Google viven como secretos de tu propio Worker, y puedes retirarlos cuando quieras desde la seguridad de tu cuenta de Google, en conexiones de terceros.

## Pruebas

Cada carpeta tiene sus pruebas automáticas, y todas corren sin tocar tus cuentas reales.

```
cd worker && npm test
cd local && npm test
```

## Licencia

MIT. Puedes usarlo, cambiarlo y compartirlo libremente.
