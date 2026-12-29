namespace DwgExtract.Business.Models;

/// <summary>
/// Archivo descargable con la asignación de un dibujo, para volver a aplicarla al reimportar el DWG
/// (el backend no persiste nada entre reinicios). Los grupos se identifican por su groupKey, así que
/// también sirve para otro dibujo o una versión editada del mismo: se aplica lo que coincida.
/// </summary>
public sealed record AssignmentFile
{
    public const string FileKind = "dwgextract-assignment";
    public const int CurrentSchemaVersion = 1;

    public string Kind { get; init; } = FileKind;
    public int SchemaVersion { get; init; } = CurrentSchemaVersion;
    /// <summary>Dibujo del que se exportó (informativo: permite avisar si se aplica a otro).</summary>
    public AssignmentFileDrawing? Drawing { get; init; }
    /// <summary>groupKey → figureId</summary>
    public Dictionary<string, string>? Groups { get; init; } = [];
    /// <summary>id del componente (handle) → figureId</summary>
    public Dictionary<string, string>? Overrides { get; init; } = [];
    /// <summary>capa → pipe | line | hidden</summary>
    public Dictionary<string, string>? LayerRoles { get; init; } = [];
    /// <summary>tipo de línea → pipe | line; los archivos anteriores no lo traen (se usan los sugeridos).</summary>
    public Dictionary<string, string>? LinetypeRoles { get; init; }
    /// <summary>groupKeys de las válvulas cerradas; null = las sugeridas (archivos anteriores no lo traen).</summary>
    public List<string>? ClosedGroups { get; init; }
    /// <summary>Atributos que rotulan las líneas; null = los de por defecto (archivos anteriores no lo traen).</summary>
    public LineLabelTags? LineLabels { get; init; }
}

public sealed record AssignmentFileDrawing(string FileName, string Sha256);

/// <summary>
/// Lo aplicable de un <see cref="AssignmentFile"/> a un dibujo concreto. No se guarda: el cliente lo combina
/// con la asignación en edición y el usuario decide si guardar.
/// </summary>
public sealed record AssignmentImportResult
{
    /// <summary>Solo las entradas que existen en este dibujo y son válidas.</summary>
    public required FigureAssignment Assignment { get; init; }
    /// <summary>El archivo se exportó de este mismo dibujo (mismo SHA-256).</summary>
    public required bool SameDrawing { get; init; }
    public required string? SourceFileName { get; init; }
    /// <summary>groupKeys que no existen en este dibujo.</summary>
    public required IReadOnlyList<string> DiscardedGroups { get; init; }
    /// <summary>ids de componentes que no existen en este dibujo.</summary>
    public required IReadOnlyList<string> DiscardedOverrides { get; init; }
    /// <summary>Capas que no existen o con un rol inválido ("capa=rol").</summary>
    public required IReadOnlyList<string> DiscardedLayerRoles { get; init; }
    /// <summary>Tipos de línea que no existen o con un rol inválido ("tipo=rol").</summary>
    public IReadOnlyList<string> DiscardedLinetypeRoles { get; init; } = [];
    /// <summary>El archivo traía atributos de rótulo inválidos (demasiados o vacíos) y se descartaron.</summary>
    public bool DiscardedLineLabels { get; init; }
}
