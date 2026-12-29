# Propuesta técnica: extracción de DWG para visualización en three.js (.NET + Angular)

> Documento de traspaso para continuar el proyecto en otra conversación.
> Fecha de las pruebas: 2026-11-03. Archivo de prueba: `GENERAL BATERIA 2.dwg`.
> El código de las pruebas está en [`prototipos/`](prototipos/) (ver §11).

---

## 1. Objetivo

Leer archivos **.DWG** en un backend **.NET**, extraer los objetos (tipo, posición, orientación, capa, atributos) y sus **uniones** (líneas/tuberías con su punto de inicio y fin), y entregarlos como un **JSON neutral** a un frontend **Angular + three.js** que reconstruya la escena.

Requisitos:

- **No depender de AutoCAD ni de AutoCAD Plant 3D**: el usuario no los tiene.
- Ser **genérico**: no solo este archivo. Debe funcionar con dibujos de AutoCAD normales, P&ID de Plant 3D y, en lo posible, otros productos verticales (MEP, Civil 3D…), degradando con elegancia cuando algo no se pueda interpretar.

---

## 2. Conclusión de viabilidad

| Pregunta | Respuesta |
|---|---|
| ¿Se puede leer un DWG desde .NET sin AutoCAD? | **Sí**, con la librería open source **ACadSharp** (MIT). |
| ¿Se obtienen posiciones, capas, bloques, atributos y textos? | **Sí**, para todas las entidades estándar de AutoCAD. |
| ¿Y los objetos "inteligentes" de Plant 3D (líneas de proceso, válvulas)? | **Sí, a través de sus *gráficos proxy*.** Hay que activarlo explícitamente (§5.2). |
| ¿Se obtiene el inicio y el fin de cada línea de proceso? | **Sí**: 266 de 267 líneas en el archivo de prueba (§6). |
| ¿Se puede saber qué tipo de válvula/elemento es cada objeto inteligente? | **Sí, por comparación de forma** contra los símbolos del propio DWG: 318 de 337 con coincidencia exacta (§7). |
| ¿Se obtiene la conectividad "oficial" (qué línea va a qué equipo)? | **No directamente.** Se **infiere** por proximidad geométrica (§6.4). La conectividad oficial vive en la base de datos del proyecto Plant (`.dcf`), que no tenemos. |
| ¿El dibujo es 3D? | **No.** Este archivo es un P&ID 2D (Z = 0 en todo). La altura en three.js la decide la aplicación. |

---

## 3. Conceptos de DWG necesarios para entender la propuesta

- **Model space / Paper space**: el dibujo real está en *model space* (`doc.Entities`); el *paper space* (layouts) contiene el cajetín y las ventanas de impresión. Se procesa solo model space salvo que se pida otra cosa.
- **Entidades estándar**: `LINE`, `LWPOLYLINE`, `POLYLINE`, `ARC`, `CIRCLE`, `ELLIPSE`, `SPLINE`, `TEXT`, `MTEXT`, `HATCH`, `LEADER`, `DIMENSION`, `INSERT`… ACadSharp las entrega como clases tipadas.
- **Bloques e INSERT**: un *bloque* (`BlockRecord`) es una definición reutilizable (un símbolo); un `INSERT` es una instancia del bloque en una posición, con rotación, escala y **atributos** (pares tag/valor, p. ej. `TAG=HA-597`). Los bloques pueden anidarse. Los bloques anónimos empiezan por `*` (`*U37`, dinámicos, etc.).
- **Capas (layers)**: muy útiles para clasificar (`GasLine`, `Process`, `Equipment`…). Sus nombres dependen de cada empresa/plantilla, así que **la clasificación por capa debe ser configurable**.
- **Entidades personalizadas (custom objects)**: productos como Plant 3D, MEP o Civil 3D definen clases propias (`ACPPASSET`, `SLINE`, `AEC_*`, …). Sin el *object enabler* de Autodesk, ninguna librería conoce sus datos internos.
- **Gráficos proxy**: al guardar, AutoCAD puede incrustar en cada objeto personalizado un "dibujo de respaldo" (polilíneas, arcos, círculos, rellenos, textos) para que se vea en programas que no conocen la clase. Lo controla la variable `PROXYGRAPHICS` (en el archivo de prueba = 1). **Esta es la llave para extraer los objetos de Plant 3D sin Plant 3D.**
- **Unidades**: `doc.Header.InsUnits` (en el archivo de prueba: metros). **Ojo**: un P&ID es un esquema, no está a escala real; las distancias no son físicas.

---

## 4. Librería .NET propuesta

### 4.1 Elección: ACadSharp

| Dato | Valor |
|---|---|
| Paquete NuGet | [`ACadSharp`](https://www.nuget.org/packages/ACadSharp) |
| Versión probada | **3.8.35** |
| Licencia | **MIT** (uso comercial libre) |
| Repositorio | https://github.com/DomCR/ACadSharp |
| Targets | `netstandard2.0`, `netstandard2.1`, `net48`, `net8.0`, `net9.0`, `net10.0` |
| Dependencias | `CSMath` (geometría: `XYZ`, `Transform`, `BoundingBox`), `System.Memory`, `System.Text.Encoding.CodePages` |
| Formatos | Lee y escribe **DWG y DXF** (mismo modelo de objetos para ambos) |
| Versiones DWG | Enum `ACadVersion` hasta `AC1032` (AutoCAD 2018+). El archivo de prueba es `AC1027` (2013–2017) y se leyó sin problemas. Confirmar en el README qué versiones antiguas soporta para DWG. |

```bash
dotnet add package ACadSharp --version 3.8.35
```

**Recomendación: fijar la versión** (sin rangos flotantes), por lo dicho en §10 sobre la opción `IgnoreProxyGraphics`.

### 4.2 Alternativas evaluadas (no recomendadas para v1)

| Opción | Por qué no (por ahora) |
|---|---|
| **ODA Drawings SDK** (Open Design Alliance) | El más completo, con wrapper .NET, pero es comercial y requiere membresía anual. Tampoco interpreta los objetos de Plant 3D sin enablers. Es plan B si ACadSharp se queda corto en algún formato. |
| **Aspose.CAD for .NET** | Comercial. Útil para convertir y renderizar; no se probó acceso a gráficos proxy. |
| **LibreDWG** | En C, con licencia GPLv3 (contamina la licencia de la app) y sin binding .NET mantenido. |
| **netDxf** | Solo DXF. Obligaría a convertir DWG→DXF con una herramienta externa. |
| **Autodesk Platform Services (Model Derivative)** | Servicio en la nube, de pago por uso; los archivos salen de la infraestructura propia. Útil si en el futuro se necesitan datos que solo Autodesk interpreta. |
| **Pedir a quien genera el DWG un `EXPORTTOAUTOCAD` o el `.dcf`** | La opción más exacta, pero depende de terceros con Plant 3D. Si alguna vez está disponible, el mismo pipeline la aprovecha (los objetos llegarían como INSERT/LINE normales). |

**Diseño defensivo:** encapsular ACadSharp detrás de una interfaz propia (`IDwgReader → DrawingModel`) para poder cambiar de motor sin tocar el resto.

---

## 5. Lectura del archivo

### 5.1 Configuración básica

```csharp
using ACadSharp;
using ACadSharp.Entities;
using ACadSharp.IO;

#pragma warning disable CS0618 // IgnoreProxyGraphics está marcado [Obsolete], ver §10
var config = new DwgReaderConfiguration
{
    Failsafe = true,                       // no abortar por objetos corruptos o desconocidos
    KeepUnknownEntities = true,            // conservar entidades de clases no soportadas (Plant, MEP…)
    KeepUnknownNonGraphicalObjects = true, // diccionarios/estilos de productos verticales (opcional)
    IgnoreProxyGraphics = false,           // ¡CLAVE! por defecto es true y descarta los gráficos proxy
};
#pragma warning restore CS0618

var notifications = new List<string>();
CadDocument doc = DwgReader.Read(path, config, (s, e) =>
{
    if (e.NotificationType != NotificationType.None)
        notifications.Add($"{e.NotificationType}: {e.Message}");
});
```

- Para DXF se usa `DxfReader.Read(...)`; el resto del pipeline es idéntico.
- Las **notificaciones** (avisos de clases no reconocidas, etc.) se registran y se resumen en el resultado: son el mejor indicador de "qué producto generó este archivo". En la prueba hubo 3.440 avisos, todos de clases de Plant 3D (`ACPPASSET`, `SLINE`, `ACPPANNOTATIONDATA`…) y ninguno fatal.
- `DwgReader.ReadHeader()` y `ReadPreview()` permiten obtener metadatos y una miniatura sin leer el archivo entero (útil para listados).

### 5.2 Qué expone cada tipo de objeto

| Tipo ACadSharp | Datos útiles |
|---|---|
| `Line` | `StartPoint`, `EndPoint` |
| `LwPolyline` | `Vertices[i].Location` (2D), `Vertices[i].Bulge` (arco entre vértices), `Elevation`, `IsClosed` |
| `Polyline2D` / `Polyline3D` | `Vertices` |
| `Arc` / `Circle` | `Center`, `Radius`, `StartAngle`, `EndAngle` (rad) |
| `TextEntity` / `MText` | `Value` (MText trae códigos de formato `{\L…\P…}`; usar **`MText.PlainText`**), `InsertPoint`, `Height`, `Rotation` |
| `Insert` | `Block` (→ `BlockRecord`), `InsertPoint`, `Rotation` (rad), `XScale/YScale/ZScale`, `Normal`, `Attributes` (tag/valor), **`GetTransform()`**, **`Explode()`** |
| `BlockRecord` | `Name`, `Entities`, `IsAnonymous`, `IsDynamic`, `Source` (bloque original de un dinámico), `AttributeDefinitions` |
| `Entity` (común) | `Handle` (ID único y estable dentro del archivo), `Layer`, `Color`, `GetActiveColor()`, `LineType`, `GetBoundingBox()`, `ExtendedData` (XData), `XDictionary` |
| `UnknownEntity` | `ObjectName` (p. ej. `SLINE`), `DxfClass.CppClassName` (p. ej. `AcPpLineSegment`), `DxfClass.ApplicationName`, **`ProxyGeometries`** |
| `Color` | `GetRgb()`, `Color.GetIndexRGB(aci)` para convertir el color indexado (ACI) a RGB |

### 5.3 Gráficos proxy (`ProxyGeometries`)

Lista ordenada de primitivas de dibujo (espacio mundo) en `ACadSharp.Entities.ProxyGraphics`:

| Primitiva | Equivale a |
|---|---|
| `ProxyPolyline` / `ProxyPolylineWithNormal` | polilínea (`Points: List<XYZ>`) |
| `ProxyCircle`, `ProxyCircularArc` (`Center`, `Radius`) | círculo / arco |
| `ProxyShell`, `ProxyMesh` | relleno / malla (hatch, sólidos) |
| `ProxyText`, `ProxyUnicodeText` | textos |
| `ProxySubent*` (Layer, Color, LineType, Marker…) | cambios de estado (capa, color…) para las primitivas siguientes |

Las coordenadas **ya vienen en espacio mundo**: no hay que aplicar transformación.

---

## 6. Extracción de líneas y conexiones

### 6.1 Entidades estándar

- `Line` → un segmento.
- `LwPolyline`/`Polyline` → lista de vértices. Los *bulges* se discretizan en arcos.
- Si las tuberías de un archivo son líneas normales, se tratan como "conductos" con las mismas reglas de unión del §6.3, agrupadas por capa.

### 6.2 Líneas de proceso de Plant 3D P&ID (`SLINE` = `AcPpLineSegment`)

Lo observado en sus gráficos proxy:

1. Cada SLINE llega **partida en varios `ProxyPolyline` de 2 puntos** (de 1 a 30 tramos por línea).
2. Entre tramos hay **huecos**: donde se dibuja una válvula u otro accesorio, donde la línea salta un cruce con otra línea, o por el tipo de línea discontinua (los "guiones" también vienen como tramos).
3. Hay **tramos de longitud cero** (puntos aislados) que marcan el **extremo real** de la línea, unas 4,6 unidades más allá del último tramo visible.

### 6.3 Algoritmo de unión (implementado en `prototipos/02-ExtraccionLineas`)

```
para cada SLINE:
  tramos      = ProxyPolyline con longitud > ε
  puntos      = ProxyPolyline de longitud 0          (marcadores de extremo)
  extremos    = inicio y fin de cada tramo
  libres      = extremos sin otro extremo a ≤ GapTol  (candidatos a inicio/fin)
  recorrido   = empezar en un extremo libre; añadir el tramo; saltar al extremo
                no usado más cercano si está a ≤ GapTol; repetir
  simplificar = quitar vértices colineales (los huecos quedan "puenteados")
  extender    = si hay un punto marcador alineado y a ≤ GapTol de un extremo,
                ese pasa a ser el extremo
  salida      = start, end, vertices[] (esquinas), capa, handle
```

- **`GapTol`**: en la prueba se fijó en **12 unidades de dibujo** (huecos observados: 4,6 en cruces, unos 5 en válvulas, 10 en guiones). **No debe ir fijo en el código**: depende de la escala de cada dibujo. Propuesta genérica: `GapTol = k × tamaño mediano de los símbolos` (k ≈ 2–2,5) o usar el percentil 95 de las distancias entre tramos consecutivos de una misma línea, y dejarlo configurable.
- Las líneas cuyo recorrido no queda simple (más de 2 extremos libres) se marcan como `branched` para revisarlas. En la prueba fueron 58 de 266.
- **Para three.js no bastan inicio y fin**: una línea en "L" necesita sus **vértices de esquina**. El extractor ya los entrega.

### 6.4 Conectividad inferida

Para cada extremo de línea se busca, en este orden:

1. **Asset** (equipo/válvula): el punto cae dentro de la caja (bbox) de un objeto inteligente, con un margen de 1 unidad.
2. **Te**: el punto está sobre un segmento de otra línea (distancia ≤ medio hueco).
3. **INSERT** (boquilla, conector fuera de plano…) a ≤ 6 unidades.
4. **Abierto**: no toca nada.

Resultado en la prueba (532 extremos): **316 asset · 93 te · 38 insert · 85 abiertos**. Muchos de los abiertos están en el borde izquierdo del plano (x ≈ -15): parecen llegadas desde fuera del plano.

> Es conectividad **geométrica**, no la de la base de datos de Plant. Es suficiente para unir tuberías visualmente, pero conviene mostrar en la UI los extremos "abiertos" para revisión.

---

## 7. Identificación de válvulas y elementos (objetos inteligentes)

### 7.1 El problema

**No se puede asumir "hueco en la línea = válvula".** En la prueba, los huecos contenían:

| Contenido del hueco | Cantidad |
|---|---|
| Válvulas (compuerta 151, retención 23, pinch 22, bola 22, ángulo 20, globo 12) | 250 |
| **Cruce con otra línea** (sin objeto) | 148 |
| Placa de orificio 5, filtro 1, colador en Y 1 | 7 |
| Hueco vacío (muy probablemente guiones de líneas discontinuas; no verificado uno a uno) | 393 |

Además, reductores, bridas ciegas y boquillas **no** están en huecos: van en los extremos, entre dos líneas.

### 7.2 La solución: comparación de forma con los símbolos del propio DWG

Plant 3D guarda en el DWG los **bloques de símbolos** que usan sus estilos (`PIP GATE VALVE`, `PIP BALL VALVE`, `PIP CHECK VALVE`, `PIP CONCENTRIC REDUCER`…), aunque ningún INSERT normal los use. Cada objeto inteligente (`ACPPASSET`) trae como gráfico proxy el dibujo de su símbolo, ya transformado (movido, rotado y escalado). Por eso:

1. Se calcula una **firma invariante a posición, rotación y escala**:
   - número de segmentos, de arcos y de círculos;
   - longitudes de los segmentos ordenadas y **divididas por el tamaño del símbolo** (lado mayor de su bbox);
   - radios de arcos y círculos, normalizados igual;
   - si tiene relleno (`Hatch` en el bloque ↔ `ProxyShell` en el proxy), para distinguir, por ejemplo, "válvula cerrada" de "abierta".
2. Se calcula la misma firma para **cada bloque** del dibujo: `Line` → segmento, `LwPolyline` → segmentos (más el de cierre si `IsClosed`), `Arc`, `Circle`, `Hatch` → relleno.
3. Distancia = suma de las diferencias absolutas entre las listas ordenadas; si los conteos no coinciden, se considera que no hay coincidencia (≥ 100).
4. Se asigna el bloque con menor distancia. Si d < 0,05 es **exacta**; entre 0,05 y 100 es **dudosa**; si d ≥ 100 queda **sin identificar**.

Se excluyen de la comparación los objetos inteligentes de la capa de anotación (etiquetas que genera Plant; en la prueba, 429 en la capa `Annotation`) y los bloques de etiquetas o estilos (`*_block`, `*Style*`).

### 7.3 Resultado en la prueba (337 objetos, sin contar anotaciones)

| Capa | Símbolo identificado | Cantidad | Distancia |
|---|---|---|---|
| Mechanical | PIP GATE VALVE | 145 | 0,000–0,002 |
| Mechanical | PIP CONCENTRIC REDUCER | 43 | 0 (cuadra con las 43 etiquetas de reductor del plano) |
| Instrument | PIP PINCH VALVE | 22 | 0 |
| Mechanical | PIP CHECK VALVE | 21 | 0 |
| Mechanical | PIP BLIND FLANGE | 20 | 0 |
| Mechanical | PIP BALL VALVE | 20 | 0 |
| Mechanical | PIP ANGLE VALVE | 16 | 0 |
| Mechanical | PIP GLOBE VALVE | 12 | 0 |
| Equipment | PIP FLANGED NOZZLE | 6 | 0 |
| Instrument | PIP CYLINDER - PISTON | 5 | 0 |
| GasLine | PIP ORIFICE | 5 | 0 |
| Mechanical | PIP Y-TYPE STRAINER / PIP FILTER | 1 / 1 | 0 |
| Equipment | sc | 1 | 0 |
| Instrument | *(sin coincidencia; firma de 16 arcos)* | 17 | ≥ 100 |
| Equipment | *(dudosa)* `A$C3B932E65` | 2 | 1,48 |

**318 de 337 exactos (94 %).** Los 17 sin coincidencia comparten una firma de 16 arcos, igual que el bloque `A CONTROL VALVE`. Muy probablemente son **válvulas de control** cuyo proxy combina cuerpo y actuador. Se pueden resolver con una regla adicional o con una firma compuesta (pendiente).

### 7.4 Posición y orientación para three.js

- **Posición**: centro de la bbox del gráfico proxy.
- **Orientación** (pendiente de implementar), dos opciones:
  - a) dirección del segmento de línea más cercano al centro (una válvula en línea queda alineada con la tubería);
  - b) eje principal del símbolo (por ejemplo, el eje del "moño" de la válvula de compuerta), o el ángulo que alinea los segmentos del proxy con los del bloque identificado.
- **Tamaño**: lado mayor de la bbox, útil para escalar el modelo 3D.

### 7.5 Tag y diámetro de cada válvula (pendiente)

El dibujo trae INSERT de etiqueta con atributos que ya resolvió Plant:

- `Valve Label_block` (199): `#(TargetObject.Tag)=HA-597`, `#(TargetObject.Size)=2"`.
- `AdjacentPipeReducerStyle_block` (43), `Equipment Tag_block`, instrumentos (`#(TargetObject.Type)`, `#(TargetObject.LoopNumber)`), conectores fuera de plano.

Propuesta: asociar cada etiqueta al objeto identificado más cercano, o a la línea si es una etiqueta de línea. **No está probado.**

### 7.6 Generalización

- La firma se calcula contra **los bloques de cada archivo**, así que no depende de una biblioteca fija: si otro P&ID usa otros símbolos, también vendrán en su DWG.
- Lo que sí hay que mantener es una **tabla de correspondencia configurable** (JSON o base de datos) de nombre de símbolo → categoría → modelo 3D, por ejemplo:

  ```json
  { "PIP GATE VALVE":         { "category": "valve",   "subtype": "gate",    "model": "valves/gate.glb" },
    "PIP CONCENTRIC REDUCER": { "category": "fitting", "subtype": "reducer", "model": "fittings/reducer.glb" },
    "PIP ORIFICE":            { "category": "instrument", "subtype": "orifice", "model": "instruments/orifice.glb" } }
  ```

  Los nombres no mapeados se muestran como "sin identificar", con su silueta 2D (el propio proxy).
- El mismo enfoque sirve para **INSERT normales**: el nombre del bloque ya identifica el símbolo y no hace falta comparar formas.

---

## 8. Arquitectura propuesta

```
┌────────────────────────── Backend .NET (Web API) ─────────────────────────┐
│ Upload DWG/DXF ─► Reader (ACadSharp) ─► Normalizer ─► Classifiers ─► Topology ─► JSON │
│                     │                     │              │             │          │
│               notificaciones        explode INSERT   handlers por   unión de    caché por │
│               + metadatos           + transform      ObjectName /   líneas +    hash SHA- │
│                                     + PlainText      capa / firma   conexiones  256 del   │
│                                                                                 archivo   │
└───────────────────────────────────────────────────────────────────────────┘
                                         │  GET /api/drawings/{id}/scene
                                         ▼
┌──────────────────────── Frontend Angular + three.js ──────────────────────┐
│ Servicio de escena ─► constructor de geometría (tuberías, InstancedMesh)   │
│ ─► capas como THREE.Group (encender/apagar) ─► selección (raycast → handle)│
└───────────────────────────────────────────────────────────────────────────┘
```

### 8.1 Proyectos .NET sugeridos

| Proyecto | Responsabilidad |
|---|---|
| `Dwg.Core` | Modelo neutral (`Scene`, `Node`, `Pipe`, `Component`, `Text`…), interfaces (`IDrawingReader`, `IEntityHandler`), configuración |
| `Dwg.Reader.ACadSharp` | Implementación con ACadSharp: lectura, recorrido de model space, aplanado de bloques |
| `Dwg.Handlers.Standard` | Handlers para LINE, LWPOLYLINE, ARC, CIRCLE, TEXT/MTEXT, INSERT, HATCH… |
| `Dwg.Handlers.PlantPid` | Handlers para `SLINE` y `ACPPASSET` (§6–7) |
| `Dwg.Handlers.Proxy` | Handler **genérico** para cualquier `UnknownEntity` con gráficos proxy: lo entrega como "objeto caja negra" con su silueta y bbox |
| `Dwg.Topology` | Unión de tramos, conectividad, asociación de etiquetas |
| `Dwg.Api` | ASP.NET Core: subida, caché, endpoints |
| `Dwg.Tests` | xUnit con DWG de muestra y resultados esperados (snapshot) |

### 8.2 Patrón de handlers (lo que lo hace genérico)

```csharp
public interface IEntityHandler
{
    int Priority { get; }
    bool CanHandle(Entity e);                     // por tipo, ObjectName, capa, DxfClass…
    IEnumerable<SceneItem> Handle(Entity e, HandlerContext ctx);
}
```

- Se registran por inyección de dependencias y se evalúan por prioridad.
- **Fallback garantizado**: toda `UnknownEntity` con proxy cae en el handler genérico, así que nada desaparece silenciosamente.
- Un archivo de un producto nuevo (MEP, Civil 3D…) se soporta añadiendo handlers, sin tocar el núcleo.
- El reporte de lectura lista los `ObjectName` encontrados sin handler específico.

### 8.3 Bloques e INSERT anidados

- Transformación mundo = `insert.GetTransform()` compuesta recursivamente con la del padre. Alternativa: `insert.Explode()`, que devuelve las entidades ya transformadas.
- Para three.js es mejor **no explotar** los bloques repetidos: enviar la definición del bloque una vez y las instancias con su matriz (→ `InstancedMesh`).
- Tener en cuenta `Normal` (extrusión/OCS) en dibujos 3D, los arrays (`RowCount`/`ColumnCount`) y los bloques dinámicos (`BlockRecord.Source`).

---

## 9. Modelo JSON propuesto (contrato backend → frontend)

```jsonc
{
  "source": { "fileName": "GENERAL BATERIA 2.dwg", "sha256": "…", "version": "AC1027",
              "units": "Meters", "extents": { "min": [-57.6, -573.9], "max": [1907.1, 573.3] },
              "producer": "AutoCAD P&ID", "warnings": { "unknownClasses": { "ACPPASSET": 766, "SLINE": 267 } } },
  "layers": [ { "name": "GasLine", "color": "#FF7F00", "visible": true, "category": "gas" } ],
  "blocks": [ { "name": "PIP GATE VALVE", "geometry": { "segments": [[x1,y1,x2,y2], …], "arcs": [], "circles": [] } } ],
  "pipes": [
    { "id": "698C", "layer": "GasLine", "service": "gas",
      "vertices": [[545,197.492],[494.509,197.492],[494.509,551.285],[547.612,551.285]],
      "start": { "point": [545,197.492],   "connectsTo": null,   "kind": "open"  },
      "end":   { "point": [547.612,551.285], "connectsTo": "751E", "kind": "asset" },
      "quality": "simple" }                        // simple | branched
  ],
  "components": [
    { "id": "6997", "source": "ACPPASSET", "layer": "Mechanical",
      "symbol": "PIP GATE VALVE", "category": "valve", "subtype": "gate",
      "match": { "status": "exact", "distance": 0.0 },   // exact | doubtful | unmatched
      "position": [545.0, 181.82], "rotation": 1.5708, "size": 10.0,
      "tag": "HA-597", "nominalSize": "2\"",              // si se asocia la etiqueta (§7.5)
      "outline": { "segments": [...] } },                 // silueta 2D por si no hay modelo 3D
    { "id": "5658", "source": "INSERT", "symbol": "PIP SINGLE LINE NOZZLE", "category": "nozzle",
      "position": [170, 432.5], "rotation": 3.1416, "scale": [40, 40], "attributes": {} }
  ],
  "lines": [ { "id": "5665", "layer": "Process", "points": [[162.5,415],[160,415]] } ],
  "texts": [ { "id": "…", "layer": "Text", "text": "TK-3000-21 5063234", "position": [x,y], "height": 2.5, "rotation": 0 } ]
}
```

Reglas:

- **`id` = `Handle` en hexadecimal**: es único dentro del archivo, sirve para la selección en three.js y para enlazar con datos externos.
- Coordenadas en **unidades del dibujo**, con las unidades declaradas en `source.units`. La conversión se hace en el frontend.
- Las categorías (`service`, `category`) salen de la configuración (capa → servicio, símbolo → categoría), no del código.

---

## 10. Consideraciones para three.js (frontend)

- **Ejes**: DWG usa Z hacia arriba; three.js usa Y hacia arriba. Para un plano 2D en el "suelo": `three.x = X`, `three.y = elevación`, `three.z = -Y`. Alternativa: rotar un `Group` raíz -90° en X.
- **Precisión**: recentrar restando el centro de `extents`. En dibujos con coordenadas grandes (UTM, Civil 3D) es obligatorio para evitar temblores por precisión de float32.
- **Tuberías**: `TubeGeometry` sobre un `CurvePath` de `LineCurve3`, o un `CylinderGeometry` por segmento más esferas o codos en los vértices. El radio puede depender del servicio o del diámetro (`nominalSize`) si se asocia.
- **Componentes repetidos**: `InstancedMesh` por tipo de símbolo (cientos de válvulas iguales). Cargar `.glb` con `GLTFLoader`.
- **Componentes sin modelo 3D**: dibujar su `outline` con `LineSegments` sobre un plano, o una extrusión simple.
- **Capas**: un `THREE.Group` por capa, con color desde el JSON y un panel en Angular para encenderlas y apagarlas.
- **Textos**: `troika-three-text` o `CSS2DRenderer` para etiquetas siempre legibles.
- **Escala esquemática**: un P&ID no está a escala. Si se busca una vista "3D realista", la altura, los diámetros y las separaciones son decisiones de presentación, no datos del archivo.

---

## 11. Pruebas realizadas

Entorno: Windows 11, .NET SDK 9.0.312, ACadSharp 3.8.35. Archivo: `GENERAL BATERIA 2.dwg` (3,2 MB).

| # | Prueba | Resultado |
|---|---|---|
| 1 | Cabecera del archivo | `AC1027` (AutoCAD 2013–2017), unidades = metros, `PROXYGRAPHICS` = 1, layouts: `Model`, `PID ISO A1 Title Block` |
| 2 | Lectura con configuración por defecto | OK. 760 entidades en model space: 524 INSERT, 143 LINE, 56 MTEXT, 27 LEADER, 8 LWPOLYLINE, 1 TEXT, 1 VIEWPORT. 34 capas, 104 bloques con nombre. Rango Z: ~0 (dibujo 2D). Extents X -57,6…1907,1; Y -573,9…573,3 |
| 3 | Detección del producto | 3.440 avisos de clases desconocidas: `ACPPANNOTATIONDATA` 820, `ACPPASSET` 766, `SLINE` 267, `ACPPASSETSTYLE`, `ACPPLINESTYLE`… La `DxfClass.ApplicationName` indica "AutoCAD P&ID". El diccionario raíz contiene `Autodesk_PNP` (estilos, `PNP_PROJECTMGR` con `PlantProjectXML`, `FilePath`…) |
| 4 | `KeepUnknownEntities = true` | 1.793 entidades: aparecen 766 `ACPPASSET` (capas Annotation 429, Mechanical 279, Instrument 44, Equipment 9, GasLine 5) y 267 `SLINE`, pero **sin geometría** |
| 5 | `IgnoreProxyGraphics = false` | **Las 1.033 entidades personalizadas traen gráficos proxy.** SLINE: 1.403 `ProxyPolyline`. ACPPASSET: 3.032 `ProxyPolylineWithNormal`, 441 `ProxyShell`, 316 `ProxyCircularArc`, 32 `ProxyCircle` |
| 6 | Unión de tramos de SLINE (§6.3) | 266/267 líneas con start, end y vértices (1 SLINE solo tiene puntos de longitud cero). 208 recorridos simples, 58 con ramas. Solo 2 tramos quedaron fuera de un recorrido |
| 7 | Conectividad de extremos (§6.4) | 532 extremos: 316 a un asset, 93 en te, 38 a un INSERT, 85 abiertos |
| 8 | Validación visual | Se dibujó lo extraído en un `<canvas>` (`prototipos/salida-ejemplo/preview.html`). Se ve un P&ID coherente. **No se comparó contra el plano abierto en AutoCAD.** |
| 9 | Identificación por forma (§7.2) | 318/337 exactas, 2 dudosas, 17 sin coincidencia (probables válvulas de control) |
| 10 | Contenido de los huecos (§7.1) | Confirma que "hueco ≠ válvula" |
| 11 | Atributos y textos | Etiquetas con tag y diámetro (`HA-597`, `2"`). MText con códigos de formato (usar `PlainText`). Textos de equipos: `TK-3000-21`, `HT-001`, `BOMBA TRIPLEX`… |

### Código de las pruebas (en este repositorio)

| Carpeta | Qué hace | Cómo ejecutarlo |
|---|---|---|
| [`prototipos/01-Inspeccion`](prototipos/01-Inspeccion/Program.cs) | Inventario: versión, capas, tipos de entidad por capa, bloques y sus atributos, ejemplos, textos | `dotnet run -- "ruta.dwg"` |
| [`prototipos/02-ExtraccionLineas`](prototipos/02-ExtraccionLineas/Program.cs) | Lectura con proxy, unión de tramos de SLINE, bbox de assets, conectividad, exporta JSON | `dotnet run -- "ruta.dwg" salida.json` |
| [`prototipos/03-IdentificacionSimbolos`](prototipos/03-IdentificacionSimbolos/Program.cs) | Firma de forma, asignación asset → bloque, análisis del contenido de los huecos | `dotnet run -- "ruta.dwg"` |
| [`prototipos/salida-ejemplo`](prototipos/salida-ejemplo/) | `extract.json` (salida del 02) y `preview.html` (vista previa en canvas, abrir en el navegador) | — |

> Son **prototipos de exploración** (top-level statements, parámetros fijos como `GapTol = 12`, sin pruebas automáticas). Sirven como referencia de algoritmos, no como base de código de producción.

---

## 12. Limitaciones y riesgos

| Riesgo | Impacto | Mitigación |
|---|---|---|
| `IgnoreProxyGraphics` está marcado `[Obsolete]` en ACadSharp 3.8.35 ("will be removed in future versions") | Una actualización podría cambiar cómo se exponen los gráficos proxy | Fijar la versión; test de regresión que verifique que hay `ProxyGeometries` en un DWG de Plant; revisar el changelog antes de actualizar |
| Archivos guardados con `PROXYGRAPHICS = 0` | Los objetos personalizados llegan sin geometría | Detectarlo en la cabecera y avisar al usuario: "pida el archivo guardado con PROXYGRAPHICS=1 o exportado con EXPORTTOAUTOCAD" |
| Conectividad inferida, no oficial | Puede unir de más o de menos en casos raros | Tolerancias configurables, marcar `branched` y `open`, revisión visual |
| Identificación por forma | Símbolos muy parecidos o compuestos (válvulas de control) | Umbrales, reglas adicionales, tabla de correspondencia editable, estado `doubtful/unmatched` visible en la UI |
| Sólidos 3D (`3DSOLID`, ACIS) | ACadSharp no triangula ACIS | Usar sus gráficos proxy/malla si existen; si no, solo bbox. Relevante para modelos 3D de Plant (no P&ID) |
| Productos verticales distintos (Plant 3D modelo 3D, MEP, Civil 3D) | Clases y proxies distintos | Patrón de handlers + handler genérico de proxy; probar con un archivo real de cada tipo antes de prometer soporte |
| Referencias externas (xrefs) e imágenes | Contenido que no está en el archivo | Listarlas en el reporte; procesar los archivos referenciados si se suben juntos |
| Rendimiento con archivos grandes | Lectura e identificación O(n²) en la unión de tramos | Índice espacial (grid o R-tree) para búsquedas de cercanía; procesar en segundo plano; caché por hash |

---

## 13. Plan sugerido para la versión 1

1. **Solución .NET** con los proyectos de §8.1 y ACadSharp 3.8.35 fijado.
2. **Lector + reporte**: endpoint que recibe un DWG/DXF y devuelve el inventario (versión, unidades, capas, tipos, clases desconocidas, `PROXYGRAPHICS`). Es lo mismo que el prototipo 01, pero como servicio.
3. **Handlers estándar**: LINE, LWPOLYLINE, ARC, CIRCLE, TEXT/MTEXT (`PlainText`), INSERT con transformación y atributos.
4. **Handler genérico de proxy**: silueta + bbox de cualquier `UnknownEntity`.
5. **Handlers Plant P&ID**: SLINE (unión de tramos, tolerancia relativa) y ACPPASSET (firma de forma, tabla de correspondencia).
6. **Topología**: conectividad de extremos con índice espacial.
7. **Contrato JSON** (§9) versionado (`"schemaVersion": 1`) y caché por SHA-256.
8. **Frontend Angular**: componente visor three.js con capas, tuberías (`TubeGeometry`), componentes (`InstancedMesh` o siluetas), selección por `id` y panel de propiedades.
9. **Pruebas**: xUnit con este DWG como caso dorado (valores esperados: 266 líneas, 318 identificaciones exactas, etc.) y al menos **un DWG de AutoCAD normal** y **otro P&ID distinto** para validar la generalidad.

### Pendientes / decisiones abiertas

- [ ] Orientación de los componentes (§7.4).
- [ ] Regla o firma compuesta para válvulas de control (17 sin identificar).
- [ ] Asociación de etiquetas (tag/diámetro) a válvulas y líneas (§7.5).
- [ ] Qué analizar de los 429 `ACPPASSET` de la capa `Annotation` (probablemente etiquetas generadas por Plant; no analizados).
- [ ] Tolerancia `GapTol` relativa a la escala (§6.3).
- [ ] Conseguir más DWG de muestra (otros P&ID, planos AutoCAD sin Plant, algún 3D) para validar.
- [ ] Definir con negocio qué significa "3D" en la vista: P&ID extruido sobre un plano o modelo físico (este último requeriría otra fuente de datos).
