# REST Client CE

[English](README.md) · **Español**

**Envía peticiones HTTP desde un fichero `.http` y lee la respuesta en Visual Studio Code.** Sin cuenta, sin nube, sin muro de pago, sin telemetría.

REST Client lo creó [Huachao Mao](https://github.com/Huachao) y llegó a 7,5 millones de instalaciones, con 4,9 estrellas. Su última versión fue la 0.25.1, en junio de 2022. Desde agosto de 2026 se mantiene aquí, en la [organización vscode-restclient](https://github.com/vscode-restclient), sobre el mismo código y el mismo formato `.http`, con la misma licencia MIT.

![La petición a la izquierda, la respuesta a la derecha](https://raw.githubusercontent.com/vscode-restclient/vscode-restclient/master/media/shots/01-send.png)

## Para empezar

Instala la extensión (`F1`, `ext install` y busca `rest-client`). Las peticiones viven en un fichero de texto con la extensión `.http` (o `.rest`), junto a tu código. Crea `api.http` y escribe una petición:

```http
GET https://httpbin.org/get
```

Pulsa **Enviar la petición** (**Send Request** con VS Code en inglés) encima de la línea (o `Ctrl+Alt+R`, `Cmd+Alt+R` en macOS): la respuesta se abre al lado del fichero, con su estado, sus cabeceras y su cuerpo.

Un fichero admite tantas peticiones como quieras, separadas por `###`, y comparten valores con variables:

```http
@host = https://httpbin.org

### Leer
GET {{host}}/get

### Crear
POST {{host}}/post
Content-Type: application/json

{"name": "sample"}
```

Cada petición se envía por separado, desde su propio enlace **Enviar la petición**. La [guía de uso](https://vscode-restclient.github.io/vscode-restclient/guide/) describe cada parte del fichero (en inglés hasta su traducción): [escribir peticiones](https://vscode-restclient.github.io/vscode-restclient/guide/requests.html), [variables](https://vscode-restclient.github.io/vscode-restclient/guide/variables.html), [entornos](https://vscode-restclient.github.io/vscode-restclient/guide/environments.html), [directivas](https://vscode-restclient.github.io/vscode-restclient/guide/directives.html).

## Lo nuevo desde la 0.25.1

Todos los detalles en el [CHANGELOG](https://github.com/vscode-restclient/vscode-restclient/blob/master/CHANGELOG.md); por qué existe el fork, sus cifras y los votos detrás de cada función, en la [página About](https://vscode-restclient.github.io/vscode-restclient/about.html).

- **Datos de prueba**: `{{$faker internet.email}}`, cualquier módulo de [Faker](https://fakerjs.dev), cargado solo cuando se usa, con la misma sintaxis que rest-client-next.
- **Una batería de pruebas** (<!-- tests:total -->300<!-- /tests --> pruebas: <!-- tests:unit -->200<!-- /tests --> unitarias y <!-- tests:integration -->100<!-- /tests --> de integración, dentro de un VS Code de verdad), **0 vulnerabilidades** en las dependencias de producción (de 75), **400 paquetes** (de 1.487), **telemetría eliminada**.
- **Fallos arreglados**: la respuesta que no aparecía en Cursor, una petición reenviada con las cabeceras manipuladas, un JSONPath con varios resultados que devolvía solo el primero, las variables de petición con XPath.
- **Un ejecutor de terminal** para la CI (`npx @vscode-restclient/cli api.http`, `--junit`, GitHub Action) que **ejecuta un fichero entero en orden**, con las peticiones posteriores usando las respuestas anteriores, y comprueba **aserciones escritas en el fichero** (`# @assert status == 200`). En el editor, Enviar la petición muestra el veredicto de las aserciones bajo la respuesta.
- **`# @set token = response.body.$.token`**: un valor tomado de una respuesta y guardado para las peticiones siguientes, en este fichero o en cualquier otro, igual en el editor, el ejecutor de terminal y el servidor MCP. Misma sintaxis que rest-client-next; pertenece al entorno seleccionado cuando se envió y vive solo en memoria.
- **El formato de JetBrains, completo**: `http-client.env.json` / `http-client.private.env.json`, `import ./otro.http`, `run #nombre`, variables de petición entre ficheros, `{{$secret NOMBRE}}`, `{{$uuid}}`, `{{$isoTimestamp}}`, `{{$random.integer(min,max)}}`.
- **Streaming**: `text/event-stream` pintado a medida que llega; peticiones `WEBSOCKET`.
- **El método `QUERY`** ([draft-ietf-httpbis-safe-method-w-body](https://www.ietf.org/archive/id/draft-ietf-httpbis-safe-method-w-body-05.html)): seguro e idempotente como `GET`, pero con cuerpo; con resaltado, completado, snippet y ejecutor de terminal.
- **Herramientas para agentes**: herramientas de modelo de lenguaje en VS Code y un servidor MCP (`restclient mcp`).
- **Tus datos donde quieras**: el entorno seleccionado se guarda por ventana, y `rest-client.dataLocation` guarda el historial, las cookies y las respuestas guardadas en `~/.rest-client` (por defecto), en una carpeta `.rest-client/` de cada proyecto o en el almacenamiento del propio VS Code.
- La interfaz está en castellano y en inglés.

Tus ajustes `rest-client.*`, el historial, las cookies y los entornos siguen funcionando sin cambios: el entorno seleccionado pasa a cada workspace la primera vez que se abre.

## Dos ejemplos más

**Encadenar peticiones.** `# @set` guarda un valor de la respuesta para las peticiones siguientes, en este fichero o en cualquier otro:

```http
# @name login
# @set token = response.body.$.access_token
POST https://api.example.com/login
Content-Type: application/json

{"user": "foo", "password": "bar"}

###
GET https://api.example.com/invoices
Authorization: Bearer {{token}}
```

**Probar una API en la CI.** Las líneas `# @assert` las comprueba Enviar la petición en el editor y el [ejecutor de terminal](https://vscode-restclient.github.io/vscode-restclient/tools/runner.html), que ejecuta un fichero entero en orden y sale con 1 cuando falla una aserción:

```http
GET https://api.example.com/health

# @assert status == 200
# @assert header.content-type contains json
```

```console
$ npx @vscode-restclient/cli api.http --junit report.xml
```

## Instalación

Pulsa `F1`, escribe `ext install` y busca `rest-client`.

## Documentación

La referencia es el [sitio de la documentación](https://vscode-restclient.github.io/vscode-restclient/), en inglés hasta su traducción: la [guía de uso](https://vscode-restclient.github.io/vscode-restclient/guide/), los [ajustes](https://vscode-restclient.github.io/vscode-restclient/guide/settings.html), los [comandos](https://vscode-restclient.github.io/vscode-restclient/guide/commands.html) y las [herramientas](https://vscode-restclient.github.io/vscode-restclient/tools/) (ejecutor de terminal, servidor MCP, GitHub Action).

El [README original de Huachao Mao](https://github.com/Huachao/vscode-restclient/blob/master/README.md) describe la 0.25.1, y las respuestas que enlazan a sus secciones las siguen encontrando allí. Donde los dos difieren, el sitio es la referencia de lo que se publica aquí: `$aadToken` y los ajustes que ya no existen, por ejemplo, solo están en el suyo.

## Venir desde REST Client

No hay que hacer nada. El formato `.http` es idéntico —lo usa hasta JetBrains— y **tus ajustes `rest-client.*` se siguen leyendo**, así que ocho años de configuración siguen funcionando. El historial, las cookies y los entornos se leen de la misma carpeta `~/.rest-client`, así que también te los llevas. El entorno seleccionado va ahora por ventana: cambiar a `prod` en una ventana ya no cambia las demás, y cada workspace empieza con el que tenías.

La interfaz está en castellano y en inglés.

## Lo que no hace

Ni interfaz tipo Postman, ni colecciones en la nube, ni sincronización de equipo, ni cuentas. El producto es un fichero de texto en tu repositorio y así se queda.

Del formato de JetBrains faltan todavía `run #nombre (@var = valor)` con variables en línea y los scripts `> {% … %}`. WebSocket necesita el `WebSocket` que trae Node 22 o posterior (VS Code lo lleva; un `node` más viejo recibe un mensaje claro).

## Reconocimiento

Todo el comportamiento bien resuelto que hay aquí dentro es obra de Huachao Mao, y sigue bajo MIT. Los cambios se le ofrecen de vuelta. Si el original vuelve a la vida, mejor para todos.

## Licencia

[Licencia MIT](https://github.com/vscode-restclient/vscode-restclient/blob/master/LICENSE)

## Registro de cambios

El [CHANGELOG](https://github.com/vscode-restclient/vscode-restclient/blob/master/CHANGELOG.md), en inglés.

## Agradecimientos

A todas las personas que [han contribuido](https://github.com/Huachao/vscode-restclient/graphs/contributors) ❤️

## Opiniones

Puedes opinar abriendo una [incidencia en GitHub](https://github.com/vscode-restclient/vscode-restclient/issues), o hacer un fork del repositorio y enviar una propuesta de cambio.
