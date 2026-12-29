namespace DwgExtract.Business.Models;

/// <summary>Ficha de propiedades de una entidad (tubería, línea o componente) para el dialog de la vista 3D.</summary>
public sealed record PropertySheet
{
    public required string Name { get; init; }
    /// <summary>Clase o símbolo, p. ej. "Primary Line Segment · GasLine".</summary>
    public string? Subtitle { get; init; }
    /// <summary>pipe | line | component</summary>
    public required string Kind { get; init; }
    public required IReadOnlyList<PropertySection> Sections { get; init; }
}

public sealed record PropertySection
{
    public required string Title { get; init; }
    public required IReadOnlyList<PropertyItem> Items { get; init; }
    /// <summary>Propiedades definidas pero sin valor (el dialog las muestra plegadas).</summary>
    public IReadOnlyList<string> Empty { get; init; } = [];
}

public sealed record PropertyItem(string Label, string Value);

public static class PropertySheetKinds
{
    public const string Pipe = "pipe";
    public const string Line = "line";
    public const string Component = "component";
}
