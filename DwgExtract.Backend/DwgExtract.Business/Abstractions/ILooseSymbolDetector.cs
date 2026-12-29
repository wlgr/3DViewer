using ACadSharp;
using DwgExtract.Business.Handlers;
using DwgExtract.Business.Models;

namespace DwgExtract.Business.Abstractions;

/// <summary>
/// Reconoce símbolos dibujados con líneas sueltas (p. ej. un bloque explotado): los convierte en componentes para que el
/// usuario pueda asignarles una figura.
/// </summary>
public interface ILooseSymbolDetector
{
    LooseSymbolDetection Detect(CadDocument document, IReadOnlyList<LineDto> lines, IReadOnlyList<ComponentDraft> components, double gapTolerance);
}

/// <summary>Componentes nuevos y las líneas sueltas que forman su dibujo (ya no se dibujan como líneas).</summary>
public sealed record LooseSymbolDetection(IReadOnlyList<ComponentDraft> Components, IReadOnlySet<string> ConsumedLineIds)
{
    public static LooseSymbolDetection None { get; } = new([], new HashSet<string>());
}
