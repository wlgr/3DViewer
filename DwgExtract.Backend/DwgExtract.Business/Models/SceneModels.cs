namespace DwgExtract.Business.Models;

// Contrato backend → frontend (PROPUESTA §9). Coordenadas en unidades del dibujo: puntos como [x, y].

public sealed record DrawingScene
{
    public int SchemaVersion { get; init; } = 1;
    public required SourceInfo Source { get; init; }
    public required IReadOnlyList<LayerInfo> Layers { get; init; }
    /// <summary>Tipos de línea no continuos de las líneas sueltas.</summary>
    public IReadOnlyList<LinetypeInfo> Linetypes { get; init; } = [];
    /// <summary>Puntas de flecha sueltas (triángulos rellenos) que marcan el sentido del flujo sobre las tuberías.</summary>
    public IReadOnlyList<FlowArrowDto> FlowArrows { get; init; } = [];
    public required IReadOnlyList<PipeDto> Pipes { get; init; }
    public required IReadOnlyList<ComponentDto> Components { get; init; }
    public required IReadOnlyList<ComponentGroupDto> Groups { get; init; }
    public required IReadOnlyList<LineDto> Lines { get; init; }
    public required IReadOnlyList<TextDto> Texts { get; init; }
    /// <summary>Ficha de propiedades por id de tubería, línea abierta o componente.</summary>
    public IReadOnlyDictionary<string, PropertySheet> Properties { get; init; } = new Dictionary<string, PropertySheet>();
}

public sealed record SourceInfo
{
    public required string FileName { get; init; }
    public required string Sha256 { get; init; }
    public required string Version { get; init; }
    public required string Units { get; init; }
    /// <summary>Producto que generó el archivo (p. ej. "AutoCAD P&amp;ID"); "AutoCAD" si no hay clases personalizadas.</summary>
    public required string Producer { get; init; }
    /// <summary>Valor de PROXYGRAPHICS. Si es false, los objetos personalizados llegan sin geometría.</summary>
    public required bool ProxyGraphics { get; init; }
    public required Extents2D Extents { get; init; }
    /// <summary>Tolerancia de unión de tramos usada (relativa a la escala del dibujo).</summary>
    public required double GapTolerance { get; init; }
    public required IReadOnlyDictionary<string, int> EntityCounts { get; init; }
    public required IReadOnlyDictionary<string, int> UnknownClasses { get; init; }
    /// <summary>Tipos de entidad sin handler que no se representan (aparecen en el reporte, no en la escena).</summary>
    public required IReadOnlyDictionary<string, int> Unhandled { get; init; }
    public required int NotificationCount { get; init; }
    public required IReadOnlyList<string> Warnings { get; init; }
}

public sealed record Extents2D(double[] Min, double[] Max);

public sealed record LayerInfo
{
    public required string Name { get; init; }
    public required string Color { get; init; }
    public required bool Visible { get; init; }
    /// <summary>Rol sugerido para las líneas y tuberías de la capa: pipe | signal | line | hidden.</summary>
    public required string SuggestedRole { get; init; }
    /// <summary>Líneas sueltas (LINE, POLYLINE…) de la capa.</summary>
    public required int LineCount { get; init; }
    /// <summary>Líneas de proceso inteligentes (p. ej. SLINE de Plant 3D) de la capa.</summary>
    public int PipeCount { get; init; }
}

public static class LayerRoles
{
    public const string Pipe = "pipe";
    /// <summary>Línea de instrumento o señal: tubo fino que llega a la superficie del equipo, sin usar boquillas de proceso.</summary>
    public const string Signal = "signal";
    public const string Line = "line";
    public const string Hidden = "hidden";

    public static bool IsValid(string role) => role is Pipe or Signal or Line or Hidden;
}

public sealed record PipeDto
{
    public required string Id { get; init; }
    public required string Layer { get; init; }
    public required string Color { get; init; }
    public required string Source { get; init; }
    /// <summary>Recorrido con sus esquinas; el primero y el último son los extremos.</summary>
    public required IReadOnlyList<double[]> Vertices { get; init; }
    public required PipeEnd Start { get; init; }
    public required PipeEnd End { get; init; }
    /// <summary>simple | branched</summary>
    public required string Quality { get; init; }
    /// <summary>Los vértices van en el sentido del flujo (de <see cref="Start"/> a <see cref="End"/>).</summary>
    public bool Directed { get; init; }
}

public sealed record PipeEnd
{
    public required double[] Point { get; init; }
    /// <summary>asset | tee | insert | open</summary>
    public required string Kind { get; init; }
    public string? ConnectsTo { get; init; }
}

public sealed record ComponentDto
{
    public required string Id { get; init; }
    /// <summary>INSERT o el ObjectName de la clase personalizada (ACPPASSET, …).</summary>
    public required string Source { get; init; }
    public required string Layer { get; init; }
    public required string Color { get; init; }
    public required string GroupKey { get; init; }
    public string? Symbol { get; init; }
    /// <summary>Nombre legible del símbolo si el del bloque no lo es (p. ej. "POZO (bloque pegado)" para un A$C…).</summary>
    public string? SymbolLabel { get; init; }
    /// <summary>Cómo se obtuvo <see cref="SymbolLabel"/> (p. ej. "bloque pegado, por su forma").</summary>
    public string? SymbolLabelSource { get; init; }
    public MatchInfo? Match { get; init; }
    public required double[] Position { get; init; }
    /// <summary>Radianes, antihorario, en el plano del dibujo.</summary>
    public required double Rotation { get; init; }
    public required double Size { get; init; }
    /// <summary>[minX, minY, maxX, maxY]</summary>
    public required double[] Bbox { get; init; }
    public string? Tag { get; init; }
    public string? NominalSize { get; init; }
    public required IReadOnlyDictionary<string, string> Attributes { get; init; }
    public required OutlineDto Outline { get; init; }
    /// <summary>Si es una boquilla dibujada sobre un equipo: el id de ese equipo.</summary>
    public string? NozzleOf { get; init; }
    /// <summary>Dirección hacia afuera de la boquilla [dx, dy] (unitaria, ejes del dibujo): el lado del equipo donde está.</summary>
    public double[]? NozzleDirection { get; init; }
    /// <summary>
    /// Sentido del flujo que marca el símbolo (p. ej. una válvula check con su flecha dentro del bloque), ya girado y
    /// espejado como la inserción: [dx, dy] unitario en ejes del dibujo; null si no lo marca.
    /// </summary>
    public double[]? FlowDirection { get; init; }
}

public sealed record MatchInfo(string Status, double Distance);

public static class MatchStatus
{
    public const string Exact = "exact";
    public const string Doubtful = "doubtful";
    public const string Unmatched = "unmatched";
    /// <summary>INSERT: el nombre del bloque ya identifica el símbolo.</summary>
    public const string Named = "named";
}

/// <summary>Silueta 2D: segmentos [x1, y1, x2, y2] (arcos ya discretizados) y círculos [cx, cy, r].</summary>
public sealed record OutlineDto(IReadOnlyList<double[]> Segments, IReadOnlyList<double[]> Circles, bool Filled)
{
    public static readonly OutlineDto Empty = new([], [], false);
}

public sealed record ComponentGroupDto
{
    public required string Key { get; init; }
    public required string Label { get; init; }
    /// <summary>block | symbol | shape | proxy</summary>
    public required string Kind { get; init; }
    public required string MatchStatus { get; init; }
    public required int Count { get; init; }
    public required IReadOnlyList<string> Layers { get; init; }
    public required IReadOnlyList<string> Sources { get; init; }
    public required double MedianSize { get; init; }
    /// <summary>Silueta de un elemento representativo, centrada en (0, 0).</summary>
    public required OutlineDto Outline { get; init; }
    public required IReadOnlyList<string> ComponentIds { get; init; }
}

public sealed record LineDto
{
    public required string Id { get; init; }
    public required string Layer { get; init; }
    public required string Color { get; init; }
    public required IReadOnlyList<double[]> Points { get; init; }
    public required bool Closed { get; init; }

    /// <summary>Parte del dibujo de un símbolo (contorno de líneas sueltas o trazo dentro de él): no es tubería aunque su capa lo sea.</summary>
    public bool SymbolOutline { get; init; }

    /// <summary>Tipo de línea efectivo (ya resuelto POR CAPA); null si es continua.</summary>
    public string? Linetype { get; init; }
}

/// <summary>Punta de flecha suelta (SOLID triangular): dónde está su punta, hacia dónde apunta y su largo.</summary>
public sealed record FlowArrowDto
{
    public required string Id { get; init; }
    public required string Layer { get; init; }
    public required double[] Tip { get; init; }
    /// <summary>[dx, dy] unitario, ejes del dibujo (Y hacia arriba).</summary>
    public required double[] Direction { get; init; }
    public required double Length { get; init; }
}

/// <summary>Tipo de línea usado por las líneas sueltas del dibujo.</summary>
public sealed record LinetypeInfo
{
    public required string Name { get; init; }
    public string? Description { get; init; }
    /// <summary>Su patrón tiene huecos (trazos, puntos): se dibuja punteada.</summary>
    public required bool Dashed { get; init; }
    public required int LineCount { get; init; }
    /// <summary>Rol sugerido: las punteadas no son tubería (suelen ser inactivas, proyectadas o referencias).</summary>
    public string SuggestedRole => Dashed ? LinetypeRoles.Line : LinetypeRoles.Pipe;
}

/// <summary>Qué hacer con las líneas de un tipo: seguir el rol de su capa o dibujarlas planas (no son tubería).</summary>
public static class LinetypeRoles
{
    /// <summary>Según su capa (puede ser tubería).</summary>
    public const string Pipe = "pipe";
    /// <summary>Trazo plano: nunca tubería.</summary>
    public const string Line = "line";

    public static bool IsValid(string role) => role is Pipe or Line;
}

public sealed record TextDto
{
    public required string Id { get; init; }
    public required string Layer { get; init; }
    public required string Text { get; init; }
    public required double[] Position { get; init; }
    public required double Height { get; init; }
    public required double Rotation { get; init; }

    /// <summary>
    /// Si el texto es un atributo de un bloque: el handle del bloque (INSERT) dueño. Puede ser un componente o un bloque
    /// sin geometría (p. ej. el rótulo "SEGMENTO" de una línea, que no llega como componente).
    /// </summary>
    public string? OwnerId { get; init; }

    /// <summary>Nombre (tag) del atributo, p. ej. "SEGMENT" o "DIAMETER"; null si no es un atributo.</summary>
    public string? Attribute { get; init; }
}
