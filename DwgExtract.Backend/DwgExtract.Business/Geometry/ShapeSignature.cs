using System.Globalization;
using System.Security.Cryptography;
using System.Text;

namespace DwgExtract.Business.Geometry;

/// <summary>
/// Firma de forma invariante a posición, rotación y escala (PROPUESTA §7.2; portada de prototipos/03 Make/Dist):
/// conteos de primitivas, longitudes de segmentos y radios ordenados y divididos por el tamaño del símbolo, y relleno.
/// </summary>
public sealed record ShapeSignature(int Segs, int Arcs, int Circles, double[] SegLens, double[] Radii, bool Fill)
{
    public static readonly ShapeSignature Empty = new(0, 0, 0, [], [], false);

    public bool IsEmpty => Segs == 0 && Arcs == 0 && Circles == 0;

    public static ShapeSignature From(ShapeGeometry g)
    {
        var segs = g.Segments.Where(s => s.Length > 1e-6).ToList();
        var round = g.Arcs.Select(a => (a.Center, a.Radius)).Concat(g.Circles.Select(c => (c.Center, c.Radius))).ToList();
        var pts = segs.SelectMany(s => new[] { s.A, s.B })
            .Concat(round.SelectMany(c => new[] { new Vec2(c.Center.X - c.Radius, c.Center.Y - c.Radius), new Vec2(c.Center.X + c.Radius, c.Center.Y + c.Radius) }))
            .ToList();
        if (pts.Count == 0) return Empty with { Fill = g.Fill };
        var size = Math.Max(pts.Max(p => p.X) - pts.Min(p => p.X), pts.Max(p => p.Y) - pts.Min(p => p.Y));
        if (size < 1e-9) size = 1;
        return new ShapeSignature(
            segs.Count, g.Arcs.Count, g.Circles.Count,
            segs.Select(s => s.Length / size).OrderBy(x => x).ToArray(),
            round.Select(c => c.Radius / size).OrderBy(x => x).ToArray(),
            g.Fill);
    }

    /// <summary>0 = idéntica. ≥ 100 = conteos distintos (sin coincidencia).</summary>
    public static double Distance(ShapeSignature a, ShapeSignature b)
    {
        if (a.Segs != b.Segs || a.Arcs != b.Arcs || a.Circles != b.Circles)
            return 100 + Math.Abs(a.Segs - b.Segs) + 3 * Math.Abs(a.Arcs - b.Arcs) + 3 * Math.Abs(a.Circles - b.Circles);
        var d = a.SegLens.Zip(b.SegLens, (x, y) => Math.Abs(x - y)).Sum() + a.Radii.Zip(b.Radii, (x, y) => Math.Abs(x - y)).Sum();
        return d + (a.Fill != b.Fill ? 0.5 : 0);
    }

    /// <summary>Hash estable de la firma redondeada, para agrupar formas iguales que no tienen nombre.</summary>
    public string Hash()
    {
        var sb = new StringBuilder();
        sb.Append(CultureInfo.InvariantCulture, $"{Segs}|{Arcs}|{Circles}|{Fill}|");
        foreach (var v in SegLens) sb.Append(CultureInfo.InvariantCulture, $"{Math.Round(v, 2):0.00},");
        sb.Append('|');
        foreach (var v in Radii) sb.Append(CultureInfo.InvariantCulture, $"{Math.Round(v, 2):0.00},");
        var bytes = SHA1.HashData(Encoding.UTF8.GetBytes(sb.ToString()));
        return Convert.ToHexString(bytes, 0, 5);
    }
}
