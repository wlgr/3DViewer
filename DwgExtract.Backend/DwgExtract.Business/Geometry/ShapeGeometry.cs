using DwgExtract.Business.Models;

namespace DwgExtract.Business.Geometry;

/// <summary>Primitivas 2D de un símbolo (en espacio mundo o en el espacio del bloque).</summary>
public sealed class ShapeGeometry
{
    public List<Segment2> Segments { get; } = [];
    public List<ArcPrim> Arcs { get; } = [];
    public List<CirclePrim> Circles { get; } = [];
    /// <summary>Puntos que solo cuentan para la caja (vértices de rellenos).</summary>
    public List<Vec2> ExtraPoints { get; } = [];
    public bool Fill { get; set; }

    public bool IsEmpty => Segments.Count == 0 && Arcs.Count == 0 && Circles.Count == 0 && ExtraPoints.Count == 0;

    public void AddPolyline(IReadOnlyList<Vec2> points, bool closed = false)
    {
        for (var i = 1; i < points.Count; i++) Segments.Add(new Segment2(points[i - 1], points[i]));
        if (closed && points.Count > 2) Segments.Add(new Segment2(points[^1], points[0]));
    }

    /// <summary>Caja de las primitivas: los círculos con su cuadrado envolvente y los arcos solo con su tramo dibujado.</summary>
    public Bounds2? GetBounds() => Bounds2.FromPoints(BoundPoints(includeExtra: true));

    internal IEnumerable<Vec2> BoundPoints(bool includeExtra)
    {
        foreach (var s in Segments) { yield return s.A; yield return s.B; }
        foreach (var a in Arcs)
            foreach (var p in ArcExtremes(a)) yield return p;
        foreach (var c in Circles)
        {
            yield return new Vec2(c.Center.X - c.Radius, c.Center.Y - c.Radius);
            yield return new Vec2(c.Center.X + c.Radius, c.Center.Y + c.Radius);
        }
        if (includeExtra) foreach (var p in ExtraPoints) yield return p;
    }

    /// <summary>
    /// Puntos que definen la caja exacta de un arco: sus extremos y los cuadrantes (0°, 90°, 180°, 270°) que recorre.
    /// Un arco corto de un círculo grande (p. ej. la válvula de retención) ocupa mucho menos que su círculo.
    /// </summary>
    public static IEnumerable<Vec2> ArcExtremes(ArcPrim a)
    {
        Vec2 At(double t) => new(a.Center.X + a.Radius * Math.Cos(t), a.Center.Y + a.Radius * Math.Sin(t));
        var sweep = Math.Abs(a.Sweep);
        var start = a.Sweep < 0 ? a.StartAngle + a.Sweep : a.StartAngle; // recorrido equivalente en sentido antihorario
        yield return At(start);
        yield return At(start + sweep);
        if (sweep >= 2 * Math.PI) sweep = 2 * Math.PI;
        for (var k = Math.Ceiling(start / (Math.PI / 2)); k * Math.PI / 2 <= start + sweep; k++)
            yield return At(k * Math.PI / 2);
    }

    /// <summary>Silueta para el frontend: arcos discretizados, desplazada por -origin.</summary>
    public OutlineDto ToOutline(int maxSegments, Vec2 origin = default)
    {
        var segs = new List<double[]>();
        void Add(Vec2 a, Vec2 b)
        {
            if (segs.Count >= maxSegments || a.DistanceTo(b) < 1e-9) return;
            a -= origin; b -= origin;
            segs.Add([Math.Round(a.X, 4), Math.Round(a.Y, 4), Math.Round(b.X, 4), Math.Round(b.Y, 4)]);
        }
        foreach (var s in Segments) Add(s.A, s.B);
        foreach (var a in Arcs)
        {
            var pts = ArcPoints(a);
            for (var i = 1; i < pts.Count; i++) Add(pts[i - 1], pts[i]);
        }
        var circles = Circles.Take(maxSegments)
            .Select(c => new[] { Math.Round(c.Center.X - origin.X, 4), Math.Round(c.Center.Y - origin.Y, 4), Math.Round(c.Radius, 4) })
            .ToList();
        return new OutlineDto(segs, circles, Fill);
    }

    public static List<Vec2> ArcPoints(ArcPrim a, double maxStep = Math.PI / 12)
    {
        var n = Math.Max(2, (int)Math.Ceiling(Math.Abs(a.Sweep) / maxStep));
        var pts = new List<Vec2>(n + 1);
        for (var i = 0; i <= n; i++)
        {
            var t = a.StartAngle + a.Sweep * i / n;
            pts.Add(new Vec2(a.Center.X + a.Radius * Math.Cos(t), a.Center.Y + a.Radius * Math.Sin(t)));
        }
        return pts;
    }

    /// <summary>Puntos de un tramo con bulge (arco entre dos vértices de polilínea).</summary>
    public static List<Vec2> BulgePoints(Vec2 p1, Vec2 p2, double bulge)
    {
        var chord = p1.DistanceTo(p2);
        if (Math.Abs(bulge) < 1e-9 || chord < 1e-12) return [p1, p2];
        var theta = 4 * Math.Atan(bulge);
        var mid = (p1 + p2) * 0.5;
        var dir = (p2 - p1) * (1 / chord);
        var left = new Vec2(-dir.Y, dir.X);
        var center = mid + left * (chord / 2 / Math.Tan(theta / 2));
        var radius = center.DistanceTo(p1);
        var start = Math.Atan2(p1.Y - center.Y, p1.X - center.X);
        var pts = ArcPoints(new ArcPrim(center, radius, start, theta));
        pts[0] = p1;
        pts[^1] = p2;
        return pts;
    }
}
