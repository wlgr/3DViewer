using DwgExtract.Business.Handlers;
using DwgExtract.Business.Models;

namespace DwgExtract.Business.Abstractions;

/// <summary>Reconoce por su geometría las capas de un dibujo sin objetos de tubería, sea cual sea su nombre.</summary>
public interface IPipeLayerDetector
{
    /// <summary>
    /// Capas cuyas líneas se comportan como tuberías: conectan símbolos entre sí, con otras líneas de la capa o con
    /// tuberías de otras capas. <paramref name="knownPipeLayers"/> son las que ya se saben de tuberías (p. ej. por su nombre).
    /// </summary>
    PipeLayerDetection Detect(
        IReadOnlyList<LineDto> lines, IReadOnlyList<ComponentDraft> components, double gapTolerance, IReadOnlySet<string> knownPipeLayers);
}

/// <param name="PipeLayers">Capas reconocidas como tuberías.</param>
/// <param name="SymbolOutlines">Ids de las líneas que dibujan un símbolo: no son tubería aunque su capa lo sea.</param>
public sealed record PipeLayerDetection(IReadOnlySet<string> PipeLayers, IReadOnlySet<string> SymbolOutlines)
{
    public static PipeLayerDetection None { get; } = new(new HashSet<string>(), new HashSet<string>());
}
