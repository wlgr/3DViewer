using ACadSharp;
using ACadSharp.Entities;
using DwgExtract.Business.Geometry;
using DwgExtract.Business.Models;
using DwgExtract.Business.Options;

namespace DwgExtract.Business.Handlers;

/// <summary>Estado compartido mientras los handlers recorren model space: acumula el borrador de la escena.</summary>
public sealed class HandlerContext(CadDocument document, DwgExtractOptions options)
{
    public CadDocument Document { get; } = document;
    public DwgExtractOptions Options { get; } = options;

    public List<ComponentDraft> Components { get; } = [];
    public List<PipeDraft> Pipes { get; } = [];
    public List<LineDto> Lines { get; } = [];
    public List<TextDto> Texts { get; } = [];
    public List<LabelDraft> Labels { get; } = [];
    /// <summary>ATTDEF sueltos en model space (de un bloque explotado): se asocian después a su componente.</summary>
    public List<LooseAttribute> LooseAttributes { get; } = [];
    /// <summary>Puntas de flecha sueltas (SOLID triangulares): marcan el sentido del flujo.</summary>
    public List<FlowArrowDto> FlowArrows { get; } = [];
    public Dictionary<string, int> Unhandled { get; } = [];

    /// <summary>Bloques contenedores recorridos como model space (nombre → inserciones).</summary>
    public Dictionary<string, int> Containers { get; } = new(StringComparer.OrdinalIgnoreCase);

    private ContainerScope? _scope;

    /// <summary>
    /// Transformación del espacio en que están las entidades que se procesan a mundo: identidad en model space; la de
    /// la inserción mientras se recorre el contenido de un bloque contenedor.
    /// </summary>
    public Placement Placement => _scope?.Placement ?? Placement.Identity;

    /// <summary>
    /// Entra al contenido de una inserción contenedora (una celda, si es MINSERT): hasta liberar el resultado, las
    /// entidades se llevan a mundo con su transformación, sus ids llevan el de la inserción delante y las que están en
    /// la capa 0 o con color POR BLOQUE toman los de la inserción.
    /// </summary>
    public IDisposable EnterContainer(Insert insert, Placement cell, int cellIndex)
    {
        var parent = _scope;
        var id = Id(insert);
        _scope = new ContainerScope(
            parent,
            Placement.Then(cell),
            cellIndex == 0 ? id : $"{id}#{cellIndex}",
            Layer(insert),
            Color(insert));
        return new ScopeExit(() => _scope = parent);
    }

    /// <summary>Id único de la entidad: su handle, precedido por los de las inserciones contenedoras.</summary>
    public string Id(Entity e) => _scope is null ? IdOf(e) : $"{_scope.IdPrefix}/{IdOf(e)}";

    /// <summary>Capa efectiva: dentro de un contenedor, la capa 0 hereda la de la inserción.</summary>
    public string Layer(Entity e)
    {
        var layer = LayerOf(e);
        return _scope is not null && layer == "0" ? _scope.Layer : layer;
    }

    /// <summary>Color efectivo: dentro de un contenedor, POR BLOQUE (o POR CAPA en la capa 0) hereda el de la inserción.</summary>
    public string Color(Entity e)
    {
        if (_scope is null) return ColorOf(e);
        if (e.Color.IsByBlock || (e.Color.IsByLayer && LayerOf(e) == "0")) return _scope.Color;
        return ColorOf(e);
    }

    /// <summary>Punto (en el OCS de <paramref name="normal"/>, o en mundo si es null) llevado a planta.</summary>
    public Vec2 World(CSMath.XYZ point, CSMath.XYZ? normal = null) =>
        (normal is { } n ? Placement.Then(Placement.Ocs(n)) : Placement).To2D(point);

    /// <summary>
    /// Giro y altura de un texto en planta: el giro (en el OCS de <paramref name="normal"/>) se lleva a mundo con la
    /// transformación actual y la altura se escala.
    /// </summary>
    public (double rotation, double height) WorldText(double rotation, double height, CSMath.XYZ? normal = null)
    {
        var frame = normal is { } n ? Placement.Then(Placement.Ocs(n)) : Placement;
        if (frame.IsIdentity) return (rotation, height);
        var dir = frame.ApplyVector(new CSMath.XYZ(Math.Cos(rotation), Math.Sin(rotation), 0));
        var scale = frame.PlanSimilarity()?.scale ?? 1;
        return (Math.Atan2(dir.Y, dir.X), height * scale);
    }

    private sealed record ContainerScope(ContainerScope? Parent, Placement Placement, string IdPrefix, string Layer, string Color);

    private sealed class ScopeExit(Action exit) : IDisposable
    {
        private Action? _exit = exit;
        public void Dispose() { _exit?.Invoke(); _exit = null; }
    }

    public void CountUnhandled(string kind) => Unhandled[kind] = Unhandled.GetValueOrDefault(kind) + 1;

    public bool IsAnnotationLayer(string layer) =>
        Options.AnnotationLayers.Any(l => string.Equals(l, layer, StringComparison.OrdinalIgnoreCase));

    public bool IsLabelBlock(string blockName) =>
        Options.LabelBlockPatterns.Any(p => blockName.Contains(p, StringComparison.OrdinalIgnoreCase));

    public static string IdOf(Entity e) => e.Handle.ToString("X");

    /// <summary>Tipo de línea efectivo de la entidad (POR CAPA resuelto); null si es continua o no se puede leer.</summary>
    public static string? LinetypeOf(Entity e)
    {
        try
        {
            var name = e.GetActiveLineType()?.Name;
            return string.IsNullOrWhiteSpace(name) || IsContinuous(name) ? null : name;
        }
        catch { return null; }
    }

    public static bool IsContinuous(string name) =>
        name.Equals("Continuous", StringComparison.OrdinalIgnoreCase) || name.Equals("ByLayer", StringComparison.OrdinalIgnoreCase)
        || name.Equals("ByBlock", StringComparison.OrdinalIgnoreCase);
    public static string LayerOf(Entity e) => e.Layer?.Name ?? "0";

    public static string ColorOf(Entity e)
    {
        try
        {
            var rgb = e.GetActiveColor().GetRgb();
            return rgb.Length >= 3 ? $"#{rgb[0]:X2}{rgb[1]:X2}{rgb[2]:X2}" : "#FFFFFF";
        }
        catch { return "#FFFFFF"; }
    }

    public static string ColorOf(Color color)
    {
        try
        {
            var rgb = color.GetRgb();
            return rgb.Length >= 3 ? $"#{rgb[0]:X2}{rgb[1]:X2}{rgb[2]:X2}" : "#FFFFFF";
        }
        catch { return "#FFFFFF"; }
    }
}

/// <summary>Componente (equipo, válvula, instrumento, símbolo…) antes de clasificar.</summary>
public sealed class ComponentDraft
{
    public required string Id { get; init; }
    /// <summary>INSERT o ObjectName de la clase personalizada.</summary>
    public required string Source { get; init; }
    public required string Layer { get; init; }
    public required string Color { get; init; }
    /// <summary>Geometría en espacio mundo.</summary>
    public required ShapeGeometry Geometry { get; init; }
    public required Bounds2 Bounds { get; init; }

    /// <summary>Nombre del bloque (INSERT con nombre). null en bloques anónimos y objetos personalizados.</summary>
    public string? BlockName { get; init; }
    public double Rotation { get; set; }
    public Dictionary<string, string> Attributes { get; init; } = [];

    public ShapeSignature? Signature { get; set; }
    public string? Symbol { get; set; }
    public MatchInfo? Match { get; set; }
    public string? Tag { get; set; }
    public string? NominalSize { get; set; }
    /// <summary>Nombre legible cuando el del bloque no lo es (p. ej. "POZO (bloque pegado)" para un A$C…); null si no hace falta.</summary>
    public string? SymbolLabel { get; set; }
    /// <summary>Cómo se obtuvo <see cref="SymbolLabel"/> (p. ej. "bloque pegado, por su forma").</summary>
    public string? SymbolLabelSource { get; set; }
    /// <summary>Sentido del flujo que marca el símbolo (flecha dentro del bloque), en ejes del dibujo; null si no lo marca.</summary>
    public Vec2? FlowDirection { get; init; }

    public bool IsProxy => Source != "INSERT";
}

/// <summary>Línea de proceso con sus tramos sueltos (p. ej. SLINE de Plant 3D).</summary>
public sealed class PipeDraft
{
    public required string Id { get; init; }
    public required string Source { get; init; }
    public required string Layer { get; init; }
    public required string Color { get; init; }
    /// <summary>Tramos con longitud &gt; 0, cada uno como lista de puntos.</summary>
    public required List<List<Vec2>> Pieces { get; init; }
    /// <summary>Tramos de longitud 0: marcan el extremo real de la línea.</summary>
    public required List<Vec2> Dots { get; init; }
}

/// <summary>
/// Atributo suelto (ATTDEF en model space): nombre y valor ya resueltos, su texto en <see cref="HandlerContext.Texts"/>
/// (<paramref name="TextId"/>, null si es invisible) y su punto de inserción.
/// </summary>
public sealed record LooseAttribute(string Id, string? TextId, string Name, string Value, Vec2 Position, double Height);

/// <summary>Etiqueta (bloque de anotación con atributos) que se asociará al componente más cercano.</summary>
public sealed record LabelDraft(string Id, string Layer, Vec2 Position, IReadOnlyDictionary<string, string> Attributes);
