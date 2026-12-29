using ACadSharp;
using DwgExtract.Business.Abstractions;
using DwgExtract.Business.Geometry;
using DwgExtract.Business.Models;
using DwgExtract.Business.Options;
using Microsoft.Extensions.Options;

namespace DwgExtract.Business.Matching;

/// <summary>Firmas de los bloques de símbolo de un dibujo. Se calculan por archivo: no hay biblioteca fija.</summary>
public sealed record SymbolLibrary(IReadOnlyList<(string Name, ShapeSignature Signature)> Symbols);

/// <summary>Portado de prototipos/03-IdentificacionSimbolos (L32-71).</summary>
public sealed class SymbolMatcher(IOptions<DwgExtractOptions> options) : ISymbolMatcher
{
    private const int MaxSymbolSegments = 60;
    private readonly DwgExtractOptions _options = options.Value;

    public SymbolLibrary BuildLibrary(CadDocument document)
    {
        var symbols = new List<(string, ShapeSignature)>();
        foreach (var block in document.BlockRecords)
        {
            if (block.Name.StartsWith('*') || _options.LabelBlockPatterns.Any(p => block.Name.Contains(p, StringComparison.OrdinalIgnoreCase)))
                continue;
            var signature = ShapeSignature.From(EntityGeometry.BlockSignatureGeometry(block));
            if (!signature.IsEmpty && signature.Segs < MaxSymbolSegments) symbols.Add((block.Name, signature));
        }
        return new SymbolLibrary(symbols);
    }

    public (string? symbol, MatchInfo match) Match(ShapeSignature signature, SymbolLibrary library)
    {
        string? best = null;
        var bestDistance = double.MaxValue;
        foreach (var (name, candidate) in library.Symbols)
        {
            var d = ShapeSignature.Distance(signature, candidate);
            if (d < bestDistance) (best, bestDistance) = (name, d);
        }
        if (best is null) return (null, new MatchInfo(MatchStatus.Unmatched, 100));

        var status = bestDistance < _options.ExactMatchThreshold ? MatchStatus.Exact
            : bestDistance < _options.DoubtfulMatchThreshold ? MatchStatus.Doubtful
            : MatchStatus.Unmatched;
        return (status == MatchStatus.Unmatched ? null : best, new MatchInfo(status, Math.Round(bestDistance, 4)));
    }
}
