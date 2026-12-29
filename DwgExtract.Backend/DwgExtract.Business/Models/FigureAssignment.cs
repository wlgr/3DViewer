namespace DwgExtract.Business.Models;

/// <summary>
/// Elección del usuario para un dibujo: una figura por grupo, excepciones por elemento y rol de cada capa de líneas.
/// Los valores de figura son ids del catálogo del frontend o una de las figuras especiales de <see cref="SpecialFigures"/>.
/// </summary>
public sealed record FigureAssignment
{
    /// <summary>groupKey → figureId</summary>
    public Dictionary<string, string> Groups { get; init; } = [];
    /// <summary>id del componente (handle) → figureId; tiene prioridad sobre el grupo.</summary>
    public Dictionary<string, string> Overrides { get; init; } = [];
    /// <summary>capa → pipe | line | hidden</summary>
    public Dictionary<string, string> LayerRoles { get; init; } = [];
    /// <summary>tipo de línea → pipe (según su capa) | line (trazo plano, nunca tubería). Ver <see cref="Models.LinetypeRoles"/>.</summary>
    public Dictionary<string, string> LinetypeRoles { get; init; } = [];
    /// <summary>
    /// groupKeys de las válvulas cerradas (cortan el paso del fluido); null = las que sugiere el cliente por su nombre
    /// (CER, CERR, CLOSED, NC…).
    /// </summary>
    public List<string>? ClosedGroups { get; init; }
    /// <summary>
    /// Atributos de bloque que rotulan las líneas (nombre del segmento y diámetro); null = los que reconoce el cliente
    /// por defecto (SEGMENT, LINE, DIAMETER…).
    /// </summary>
    public LineLabelTags? LineLabels { get; init; }
}

/// <summary>Nombres de atributo (tags) que dan el nombre y el diámetro de una línea, sin distinguir mayúsculas.</summary>
public sealed record LineLabelTags
{
    public const int MaxTags = 20;
    public const int MaxTagLength = 100;

    public List<string> Name { get; init; } = [];
    public List<string> Size { get; init; } = [];

    public bool IsValid() =>
        Name.Count <= MaxTags && Size.Count <= MaxTags &&
        Name.Concat(Size).All(t => !string.IsNullOrWhiteSpace(t) && t.Length <= MaxTagLength);

    public LineLabelTags Copy() => new() { Name = [.. Name], Size = [.. Size] };
}

public static class SpecialFigures
{
    /// <summary>Dibujar la silueta 2D del elemento.</summary>
    public const string Outline = "@outline";
    /// <summary>No mostrar el elemento.</summary>
    public const string Omit = "@omit";
}
