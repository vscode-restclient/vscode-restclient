# RestClient — lo que añade este REST Client mantenido

> Esta es la versión larga, con capturas. El README de la extensión es [la referencia original de Huachao Mao](../README.md), conservada íntegra.

**Envía peticiones HTTP desde un fichero `.http` y lee la respuesta en el editor.** Sin cuenta, sin nube, sin muro de pago, sin telemetría.

Fork mantenido de [REST Client](https://github.com/Huachao/vscode-restclient), de **Huachao Mao** (MIT): 7,5 millones de instalaciones, 4,9 estrellas y sin una versión nueva desde junio de 2022. El mismo formato `.http`, los mismos ajustes, recogido y puesto al día.

![La petición a la izquierda, la respuesta a la derecha](https://raw.githubusercontent.com/vscode-restclient/vscode-restclient/master/media/shots/01-send.png)

## Por qué existe este fork

El original no está roto: está parado. Su repositorio acumula **529 incidencias y 61 propuestas de cambio** que nadie fusiona, y el motivo es concreto: el proyecto **no tenía ni una prueba**. Fusionar sesenta y un parches de desconocidos sin red es echarlo a cara o cruz, así que nadie lo hizo en cuatro años.

Por eso lo primero que se hizo aquí no fue una función. Fue la red.

|                                  | Original             | RestClient                                                            |
| -------------------------------- | -------------------- | --------------------------------------------------------------------- |
| Pruebas                          | 0                    | **<!-- tests:total -->244<!-- /tests -->** (<!-- tests:unit -->161<!-- /tests --> unitarias, <!-- tests:integration -->83<!-- /tests --> de integración contra un servidor de verdad) |
| Vulnerabilidades en dependencias | 75 (6 críticas)      | **0**                                                                 |
| Paquetes                         | 1.487                | **400**                                                               |
| Telemetría                       | Application Insights | **ninguna**                                                           |

`aws-amplify` —el SDK entero de AWS, con GraphQL, DataStore y predicción automática— entraba para hacer un inicio de sesión de Cognito. Ahora son sesenta líneas que hablan con Cognito por HTTP: **1.088 paquetes menos**.

## Lo que se añade

Tres fallos que sus usuarios llevaban años sufriendo, arreglados: la respuesta que **no aparecía en Cursor**, una petición reenviada que salía con las cabeceras ya manipuladas, y un JSONPath con varios resultados que devolvía solo el primero sin decir nada. Y dos propuestas **rechazadas** después de probarlas: una que decía arreglar IPv6 y lo que hacía era romper `localhost`, y la más votada de todas, que ejecutaba órdenes del sistema tomadas del propio fichero `.http`.

Después, lo que la gente pedía desde 2018, cada cosa con sus votos.

### El formato de JetBrains, completo (+235 votos)

Los entornos viven junto al fichero, en `http-client.env.json` (compartido) y `http-client.private.env.json` (el tuyo, en `.gitignore`, y manda). Los ficheros se importan entre sí y ejecutan las peticiones de los otros. La respuesta de una petición está disponible en todo fichero que importe al suyo.

Con `"rest-client.showEnvironmentInCodeLensTitle": true`, el enlace sobre cada petición dice a qué entorno va a ir (*Enviar la petición en prod*), tanto en los ficheros `.http` como en Markdown.

Un comentario justo encima de una variable de fichero la describe: al pasar el ratón sobre `{{token}}`, o al elegirla en la lista de autocompletado, el texto aparece junto al valor. Una línea vacía, otra variable, un separador `###` o una directiva (`# @name`…) lo terminan, y el valor se lee como antes.

```http
# Token de la consola de administración, válido 24 horas
@token = abc123
```
Una variable de fichero puede escribirse entre comillas dobles o simples, que no forman parte de su valor: `@relleno = "  x  "` conserva sus espacios, `@vacia = ""` está vacía, y `\"` dentro de comillas dobles es una comilla. El editor y el ejecutor la leen igual.
El esquema (*outline*) nombra cada petición con el texto que sigue a su `###` (`### Listar las facturas`), como JetBrains, o con una línea `# @title Listar las facturas`, que manda sobre `@name`. `@name` manda sobre el texto del `###`, así que un fichero que ya nombra sus peticiones conserva su esquema. Un texto sin letras ni cifras (`### ----------`) no es un nombre.

```http
import ./lib/auth.http

run #login

###
GET {{host}}/facturas
Authorization: Bearer {{login.response.body.$.token}}
X-Api-Key: {{$secret API_KEY}}
```

`{{$secret NOMBRE}}` lee el almacén de secretos cifrado del editor: el fichero nunca contiene el valor, así que se puede commitear entero. `{{$uuid}}`, `{{$isoTimestamp}}` y `{{$random.integer(1,10)}}` funcionan como en IntelliJ.

`{{$faker internet.email}}` llama a cualquier método de [Faker](https://fakerjs.dev), con sus argumentos tras la ruta (`{{$faker string.alphanumeric 12}}`). Al escribir `{{$faker ` se completan los métodos que una línea `.http` puede llamar de verdad, cada uno con la descripción y los ejemplos de Faker; se dejan fuera los obsoletos, los que necesitan un objeto y los que devuelven un objeto o un array. Una fecha se envía en formato ISO (`2021-12-03T05:40:44.408Z`).

![El token de una respuesta usado en la petición siguiente](https://raw.githubusercontent.com/vscode-restclient/vscode-restclient/master/media/shots/02-chain.png)

### Ejecutar todas las peticiones de un fichero, en orden (+62), con comprobaciones escritas en el fichero (+59)

```http
# @name login
POST {{host}}/auth
Content-Type: application/json

{"user": "ana"}

# @assert status == 200
# @assert body.$.token exists
# @assert header.content-type contains json
# @assert time < 2000
```

Las comprobaciones son comentarios `@`, de modo que cualquier otra herramienta que lea el formato las ignora.

En el editor, Send Request muestra el veredicto de cada comprobación debajo de la respuesta, y la barra de estado las cuenta. Recorrer el fichero entero en orden es cosa del ejecutor (más abajo): `restclient api.http` lo recorre e informa de cada comprobación.

Un valor de una respuesta se puede guardar para las peticiones siguientes, de este fichero o de cualquier otro, con `# @set token = response.body.$.token` (la sintaxis de rest-client-next). Ocupa el lugar del valor del entorno seleccionado, pertenece a ese entorno y vive solo en memoria; funciona igual en el editor, el ejecutor y el servidor MCP.

En el editor, escribir `# @` completa las directivas que la extensión lee (`@name`, `@set`, `@assert`, `@timeout`, `@no-redirect`…). Tras `# @set`, propone la variable, del entorno y de los `{{nombres}}` que usa el fichero, y luego el origen: una vez enviada la petición con un `# @name`, las cabeceras y las rutas JSON de su última respuesta, nivel a nivel; antes, las cabeceras habituales (`location`, `etag`…).

### Streaming (+72)

`text/event-stream` —como responde toda API de modelos en 2026— se pinta en el panel **según llega**. Cancelar conserva lo recibido. Se puede comprobar `sse.count`, `sse.first` y `sse.last`.

![Una respuesta SSE creciendo evento a evento](https://raw.githubusercontent.com/vscode-restclient/vscode-restclient/master/media/shots/05-stream.png)

`WEBSOCKET wss://host/socket` con la sintaxis de JetBrains: los mensajes en el cuerpo separados por `===`, `# @timeout 3000` para decir cuánto se escucha, y una transcripción (`>>` enviado, `<<` recibido) como respuesta.

### El cliente HTTP que usan tus agentes

En VS Code, `#restclient` lista las peticiones de un fichero y envía una por su nombre desde el chat de Copilot o cualquier otro participante con modelo de lenguaje; enviar te pregunta antes, y un fichero fuera del espacio de trabajo se rechaza. En VS Code 1.101 o posterior la extensión también anuncia su servidor MCP al modo agente, sin configurar nada.

Fuera del editor, `restclient mcp` es un servidor MCP por stdio para Claude Code, Cursor o cualquier otro que hable MCP: `list_requests`, `send_request`, `run_http_file`. Sólo lee ficheros bajo la raíz con la que arranca y nunca escribe en disco.

```json
{
  "mcpServers": {
    "restclient": {
      "command": "npx",
      "args": ["-y", "@vscode-restclient/cli", "mcp", "--root", "."]
    }
  }
}
```

### El ejecutor, en todas partes (+44)

```console
$ npx @vscode-restclient/cli api.http --env dev --secret API_KEY=… --junit informe.xml
  ok   login                200  184 ms
  ok   facturas             200    9 ms

2 requests, all green
```

Devuelve 0 si todas las comprobaciones pasan y 1 si falla alguna; `--json` para las máquinas y `--junit` para los paneles de pruebas de GitHub y GitLab. El cURL pegado y los cuerpos multiparte con `< fichero` también funcionan en la terminal.

Sin `--env`, el ejecutor (y el servidor MCP) usa el entorno seleccionado en el editor cuando el editor guarda sus datos en el proyecto (`"rest-client.dataLocation": "workspace"`), y lo dice por stderr. En los demás casos, y en la integración continua, el entorno es el que diga `--env`. En GitHub Actions:

```yaml
- uses: vscode-restclient/vscode-restclient@v1.2.0
  with:
    file: api/smoke.http
    env: staging
    junit: restclient.xml
  env:
    RESTCLIENT_SECRET_API_KEY: ${{ secrets.API_KEY }}
```

![El mismo fichero, ejecutado en la terminal integrada](https://raw.githubusercontent.com/vscode-restclient/vscode-restclient/master/media/shots/04-runner.png)

## Referencia completa

Todo lo heredado de REST Client —sintaxis de las peticiones, GraphQL, cURL, autenticación (Basic, Digest, certificados de cliente, Azure AD, AWS), variables, entornos, generación de código, ajustes— está documentado íntegro en el [README](../README.md) (en inglés, el texto original). No se quitó nada.

## Venir desde REST Client

No hay que hacer nada. El formato `.http` es idéntico —lo usa hasta JetBrains— y **tus ajustes `rest-client.*` se siguen leyendo**, así que ocho años de configuración siguen funcionando. El historial, las cookies y los entornos se leen de la misma carpeta `~/.rest-client`, así que también te los llevas. El entorno seleccionado va ahora por ventana: cambiar a `prod` en una ventana ya no cambia las demás, y cada workspace empieza con el que tenías.

La interfaz está en castellano y en inglés.

## Lo que no hace

Ni interfaz tipo Postman, ni colecciones en la nube, ni sincronización de equipo, ni cuentas. El producto es un fichero de texto en tu repositorio y así se queda.

Del formato de JetBrains faltan todavía `run #nombre (@var = valor)` con variables en línea y los scripts `> {% … %}`. WebSocket necesita el `WebSocket` que trae Node 22 o posterior (VS Code lo lleva; un `node` más viejo recibe un mensaje claro).

## Reconocimiento

Todo el comportamiento bien resuelto que hay aquí dentro es obra de Huachao Mao, y sigue bajo MIT. Los cambios se le ofrecen de vuelta. Si el original vuelve a la vida, mejor para todos.

---

Argalla · Tecniart Galicia, S.L. — [English](HTTPKEEPER.md)
