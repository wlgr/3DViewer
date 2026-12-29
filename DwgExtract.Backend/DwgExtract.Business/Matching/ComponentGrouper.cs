using DwgExtract.Business.Abstractions;
using DwgExtract.Business.Geometry;
using DwgExtract.Business.Handlers;
using DwgExtract.Business.Models;
using DwgExtract.Business.Options;
using DwgExtract.Business.Topology;
using Microsoft.Extensions.Options;

namespace DwgExtract.Business.Matching;

/// <summary>
/// Clave de grupo estable entre dibujos, para que una figura elegida en un DWG sirva en otro:
/// <list type="bullet">
/// <item><c>symbol:&lt;nombre&gt;</c> — INSERT de un bloque con nombre, u objeto personalizado cuya forma coincide
/// exactamente con ese bloque: ambos son el mismo símbolo y comparten figura.</item>
/// <item><c>symbol~:&lt;bloque&gt;</c> — coincidencia dudosa, separada para que el usuario la revise.</item>
/// <item><c>shape:&lt;origen&gt;:&lt;hash&gt;</c> — sin nombre ni coincidencia: se agrupan las formas idénticas.</item>
/// </list>
/// </summary>
public sealed class ComponentGrouper(IOptions<DwgExtractOptions> options) : IComponentGrouper
{
    private readonly DwgExtractOptions _options = options.Value;

    public string GroupKeyOf(ComponentDraft c)
    {
        if (c.BlockName is not null) return $"symbol:{c.BlockName}";
        // Dibujo suelto con la forma de un bloque (explotado): grupo propio, para no mezclarlo con los bloques sin revisar
        if (c.Source == LooseSymbolDetector.Source && c.Symbol is not null) return $"loose:{c.Symbol}";
        if (c.Symbol is not null && c.Match is { } m)
            return m.Status == MatchStatus.Exact ? $"symbol:{c.Symbol}" : $"symbol~:{c.Symbol}";
        var signature = c.Signature ?? ShapeSignature.From(c.Geometry);
        return $"shape:{c.Source}:{signature.Hash()}";
    }

    public IReadOnlyList<ComponentGroupDto> Group(IReadOnlyList<ComponentDraft> components, IReadOnlyList<ComponentDto> dtos)
    {
        var byId = components.ToDictionary(c => c.Id);
        var shapeIndex = new Dictionary<string, int>();

        return dtos
            .GroupBy(d => d.GroupKey)
            .Select(g =>
            {
                var items = g.ToList();
                // Con INSERT y objetos personalizados mezclados, el representante es un INSERT (su silueta es la del bloque)
                var first = items.Select(i => byId[i.Id]).OrderBy(c => c.BlockName is null).First();
                var kind = first.Source == LooseSymbolDetector.Source ? "shape"
                    : g.Key.StartsWith("shape:") ? (first.IsProxy ? "proxy" : "shape")
                    : first.BlockName is not null ? "block"
                    : "symbol";
                var sizes = items.Select(i => i.Size).OrderBy(s => s).ToList();
                var layers = items.GroupBy(i => i.Layer).OrderByDescending(l => l.Count()).Select(l => l.Key).ToList();
                return new ComponentGroupDto
                {
                    Key = g.Key,
                    Label = Label(g.Key, first, layers[0], shapeIndex),
                    Kind = kind,
                    MatchStatus = first.BlockName is not null ? MatchStatus.Named : first.Match?.Status ?? MatchStatus.Unmatched,
                    Count = items.Count,
                    Layers = layers,
                    Sources = items.Select(i => i.Source).Distinct().ToList(),
                    MedianSize = Math.Round(sizes[sizes.Count / 2], 4),
                    Outline = first.Geometry.ToOutline(_options.MaxOutlineSegments, first.Bounds.Center),
                    ComponentIds = items.Select(i => i.Id).ToList(),
                };
            })
            .OrderBy(g => g.MatchStatus == MatchStatus.Unmatched ? 1 : 0)
            .ThenByDescending(g => g.Count)
            .ThenBy(g => g.Label, StringComparer.OrdinalIgnoreCase)
            .ToList();
    }

    private static string Label(string key, ComponentDraft first, string mainLayer, Dictionary<string, int> shapeIndex)
    {
        // Bloque pegado (A$C…): su nombre legible; sin uno mejor, "Bloque pegado" con su capa y el código para distinguirlos
        // Dibujo suelto reconocido por su convención (p. ej. "Círculo con cruz"): ese nombre y su capa
        if (first.SymbolLabel is not null && first.BlockName is null)
            return $"{first.SymbolLabel} ({mainLayer})";
        if (first.SymbolLabel is not null)
            return first.SymbolLabel == PastedBlockNamer.Unnamed ? $"{first.SymbolLabel} {first.BlockName} ({mainLayer})" : $"{first.SymbolLabel} · {first.BlockName}";
        if (first.BlockName is not null) return first.BlockName;
        var loose = first.Source == LooseSymbolDetector.Source;
        if (loose && first.Symbol is not null) return $"{first.Symbol} (dibujo suelto)";
        if (first.Symbol is not null) return key.StartsWith("symbol~:") ? $"{first.Symbol} (dudoso)" : first.Symbol;
        var prefix = loose ? "Dibujo suelto" : first.IsProxy ? $"{first.Source} sin identificar" : "Bloque anónimo";
        var n = shapeIndex[prefix] = shapeIndex.GetValueOrDefault(prefix) + 1;
        return $"{prefix} #{n} ({mainLayer})";
    }
}
