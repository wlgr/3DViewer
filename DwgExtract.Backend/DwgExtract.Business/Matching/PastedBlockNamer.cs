using System.Text.RegularExpressions;
using DwgExtract.Business.Geometry;
using DwgExtract.Business.Handlers;
using DwgExtract.Business.Models;

namespace DwgExtract.Business.Matching;

/// <summary>
/// Bloques creados con "Pegar como bloque" de AutoCAD: se llaman A$C + un número hexadecimal, un nombre que no dice qué
/// son. Se les da un nombre legible, por bloque (todos sus elementos se llaman igual):
/// <list type="number">
/// <item>el bloque con nombre del dibujo con la misma forma (la copia de un símbolo): "POZO_INYECTOR (bloque pegado)";</item>
/// <item>si no, lo que dicen sus atributos de nombre: POZO_NO → "POZO (bloque pegado)";</item>
/// <item>si tampoco, "Bloque pegado".</item>
/// </list>
/// El nombre del bloque (y con él la clave de grupo y las figuras ya asignadas) no cambia.
/// </summary>
public static class PastedBlockNamer
{
    public const string Suffix = " (bloque pegado)";
    public const string Unnamed = "Bloque pegado";
    /// <summary>Cómo se obtuvo el nombre legible (para la ficha).</summary>
    public const string ByShape = "bloque pegado, por su forma";
    public const string ByAttributes = "bloque pegado, por sus atributos";
    public const string NotIdentified = "bloque pegado, sin identificar";

    private static readonly Regex PastedName = new(@"^A\$C[0-9A-F]+$", RegexOptions.IgnoreCase);
    /// <summary>Atributo que nombra al elemento: POZO_NO, NO_VALVULA, TAG_EQUIPO… El tipo es el resto del nombre.</summary>
    private static readonly Regex NameAttribute = new(@"(^|_)(NO|NUM|NUMERO|TAG|NOMBRE|NAME)(_|$)", RegexOptions.IgnoreCase);

    public static bool IsPasted(string? blockName) => blockName is not null && PastedName.IsMatch(blockName);

    /// <param name="match">
    /// Identificación por forma de la definición de un bloque pegado (por su nombre) contra los bloques con nombre.
    /// </param>
    public static void Name(IReadOnlyList<ComponentDraft> components, Func<string, (string? symbol, MatchInfo match)> match)
    {
        foreach (var block in components.Where(c => IsPasted(c.BlockName)).GroupBy(c => c.BlockName!, StringComparer.OrdinalIgnoreCase))
        {
            var (symbol, info) = match(block.Key);
            var byShape = info.Status == MatchStatus.Exact && symbol is not null && !IsPasted(symbol);
            var kind = byShape ? null : KindFromAttributes(block);
            var label = byShape ? symbol + Suffix : kind is not null ? kind + Suffix : Unnamed;
            var source = byShape ? ByShape : kind is not null ? ByAttributes : NotIdentified;
            foreach (var c in block) (c.SymbolLabel, c.SymbolLabelSource) = (label, source);
        }
    }

    /// <summary>El tipo que dicen los atributos de nombre más usados en el bloque: POZO_NO → "POZO", NO_VALVULA → "VALVULA".</summary>
    public static string? KindFromAttributes(IEnumerable<ComponentDraft> components) =>
        components
            .SelectMany(c => c.Attributes.Where(a => !string.IsNullOrWhiteSpace(a.Value)).Select(a => a.Key))
            .Select(KindOf)
            .Where(k => k is not null)
            .GroupBy(k => k!, StringComparer.OrdinalIgnoreCase)
            .OrderByDescending(g => g.Count())
            .Select(g => g.Key)
            .FirstOrDefault();

    private static string? KindOf(string attribute)
    {
        if (!NameAttribute.IsMatch(attribute)) return null;
        var kind = NameAttribute.Replace(attribute, "_").Trim('_', ' ');
        return kind.Length > 0 ? kind.ToUpperInvariant() : null;
    }
}
