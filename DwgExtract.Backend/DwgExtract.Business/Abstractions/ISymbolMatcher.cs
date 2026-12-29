using ACadSharp;
using DwgExtract.Business.Geometry;
using DwgExtract.Business.Matching;
using DwgExtract.Business.Models;

namespace DwgExtract.Business.Abstractions;

/// <summary>Identifica objetos sin nombre comparando su forma con los bloques del propio dibujo (PROPUESTA §7.2).</summary>
public interface ISymbolMatcher
{
    SymbolLibrary BuildLibrary(CadDocument document);

    /// <returns>El símbolo más parecido (null si la biblioteca está vacía) y la calidad de la coincidencia.</returns>
    (string? symbol, MatchInfo match) Match(ShapeSignature signature, SymbolLibrary library);
}
