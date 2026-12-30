using System.Security.Cryptography;
using System.Text;
using DwgExtract.Business.Geometry;

namespace DwgExtract.Business.Reading.Pdf;

/// <summary>Un símbolo colocado: su tipo y la transformación (espejo en X, luego giro) de la forma del tipo a la suya.</summary>
public sealed record PlacedSymbol(PlanSymbol Symbol, SymbolType Type, double Rotation, bool Mirrored);

public sealed record SymbolType(string Name, IReadOnlyList<Segment2> Shape);

/// <summary>
/// Agrupa los símbolos con el mismo dibujo, aunque estén girados en pasos de 90° o en espejo: así se elige la figura una
/// sola vez por tipo. El nombre sale de la forma, para que el mismo archivo dé siempre los mismos grupos.
/// </summary>
public static class SymbolCatalog
{
    /// <summary>Diferencia máxima de tamaño y de posición de los trazos, relativa al tamaño del símbolo.</summary>
    private const double SizeTolerance = 0.05, ShapeTolerance = 0.05;
    /// <summary>Fracción de los puntos que debe coincidir.</summary>
    private const double MinCoverage = 0.96;
    private const int SamplesPerSide = 30;

    public static List<PlacedSymbol> Classify(IReadOnlyList<PlanSymbol> symbols, double minTolerance)
    {
        var types = new List<(PlanSymbol model, List<Vec2> samples, SymbolType type)>();
        var placed = new List<PlacedSymbol>();
        foreach (var s in symbols)
        {
            var samples = Samples(s);
            var match = types.Select(t => (t.type, fit: Fit(t.model, t.samples, s, samples, minTolerance))).FirstOrDefault(m => m.fit is not null);
            if (match.fit is { } fit) { placed.Add(new PlacedSymbol(s, match.type, fit.rotation, fit.mirrored)); continue; }
            var type = new SymbolType(NameOf(s, types.Select(t => t.type.Name)), s.Segments.Select(x => new Segment2(x.A - s.Box.Center, x.B - s.Box.Center)).ToList());
            types.Add((s, samples, type));
            placed.Add(new PlacedSymbol(s, type, 0, false));
        }
        return placed;
    }

    private static (double rotation, bool mirrored)? Fit(PlanSymbol model, List<Vec2> modelSamples, PlanSymbol other, List<Vec2> samples, double minTolerance)
    {
        var size = Math.Max(model.Box.Size, other.Box.Size);
        var tolerance = Math.Max(size * SizeTolerance, minTolerance);
        foreach (var mirrored in new[] { false, true })
            for (var quarter = 0; quarter < 4; quarter++)
            {
                var (w, h) = quarter % 2 == 0 ? (model.Box.Width, model.Box.Height) : (model.Box.Height, model.Box.Width);
                if (Math.Abs(w - other.Box.Width) > tolerance || Math.Abs(h - other.Box.Height) > tolerance) continue;
                var turned = modelSamples.Select(p => Turn(p, quarter, mirrored)).ToList();
                var near = Math.Max(size * ShapeTolerance, minTolerance);
                if (Coverage(turned, samples, near) >= MinCoverage && Coverage(samples, turned, near) >= MinCoverage) return (quarter * Math.PI / 2, mirrored);
            }
        return null;
    }

    private static Vec2 Turn(Vec2 p, int quarter, bool mirrored)
    {
        if (mirrored) p = new Vec2(-p.X, p.Y);
        return quarter switch { 0 => p, 1 => new Vec2(-p.Y, p.X), 2 => new Vec2(-p.X, -p.Y), _ => new Vec2(p.Y, -p.X) };
    }

    private static double Coverage(List<Vec2> points, List<Vec2> others, double distance)
    {
        var grid = new SpatialGrid<int>(distance * 2);
        for (var i = 0; i < others.Count; i++) grid.Add(others[i], i);
        return (double)points.Count(p => grid.Query(p, distance).Any(x => x.box.Center.DistanceTo(p) <= distance)) / points.Count;
    }

    /// <summary>Puntos a lo largo de los trazos, con el centro de la caja como origen.</summary>
    private static List<Vec2> Samples(PlanSymbol s)
    {
        var step = Math.Max(s.Box.Size / SamplesPerSide, 1e-3);
        var points = new List<Vec2>();
        foreach (var x in s.Segments)
        {
            var n = Math.Max(1, (int)Math.Ceiling(x.Length / step));
            for (var i = 0; i <= n; i++) points.Add(x.A + (x.B - x.A) * ((double)i / n) - s.Box.Center);
        }
        return points;
    }

    private static string NameOf(PlanSymbol s, IEnumerable<string> used)
    {
        var shape = string.Join(";", s.Segments.Select(x => new[] { x.A - s.Box.Center, x.B - s.Box.Center }.OrderBy(p => p.X).ThenBy(p => p.Y).ToArray())
            .Select(p => FormattableString.Invariant($"{p[0].X:0.0},{p[0].Y:0.0},{p[1].X:0.0},{p[1].Y:0.0}")).Order(StringComparer.Ordinal));
        var hash = Convert.ToHexString(SHA1.HashData(Encoding.UTF8.GetBytes(shape)), 0, 3);
        var name = $"Símbolo PDF {s.Box.Width:0}x{s.Box.Height:0} {hash}";
        var taken = used.ToHashSet();
        for (var n = 2; taken.Contains(name); n++) name = $"Símbolo PDF {s.Box.Width:0}x{s.Box.Height:0} {hash}-{n}";
        return name;
    }
}
