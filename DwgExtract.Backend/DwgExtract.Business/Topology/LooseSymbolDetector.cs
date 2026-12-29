using ACadSharp;
using DwgExtract.Business.Abstractions;
using DwgExtract.Business.Geometry;
using DwgExtract.Business.Handlers;
using DwgExtract.Business.Models;
using DwgExtract.Business.Options;
using Microsoft.Extensions.Options;

namespace DwgExtract.Business.Topology;

/// <summary>
/// Símbolos dibujados con líneas sueltas, como un bloque explotado (p. ej. el pozo LY-121 de ACN-102-2: dos círculos en la
/// capa 0 en vez de un INSERT de POZO_ACTIVO). Se agrupan los contornos cerrados pequeños que se superponen (círculos
/// concéntricos, cuadros) fuera de cualquier bloque, y el grupo es un componente si:
/// <list type="bullet">
/// <item>sus círculos son los de un bloque del propio dibujo (mismos radios): es ese símbolo explotado; o</item>
/// <item>una línea abierta termina en su borde: algo se conecta a él, como a un equipo.</item>
/// </list>
/// Un contorno suelto que no cumple ninguna de las dos sigue siendo una línea (una nota, un detalle del plano).
/// </summary>
public sealed class LooseSymbolDetector(IOptions<DwgExtractOptions> options) : ILooseSymbolDetector
{
    public const string Source = "LINEWORK";
    /// <summary>Un contorno es un símbolo si mide hasta esto × el tamaño mediano de los componentes.</summary>
    private const double MaxSizeFactor = 2;
    /// <summary>Radios iguales: diferencia relativa máxima.</summary>
    private const double RadiusTolerance = 0.02;
    /// <summary>Un contorno discretizado es un círculo si todos sus puntos están a su radio (diferencia relativa).</summary>
    private const double CircleTolerance = 0.01;
    private const int MinCirclePoints = 12;

    private readonly DwgExtractOptions _options = options.Value;

    public LooseSymbolDetection Detect(CadDocument document, IReadOnlyList<LineDto> lines, IReadOnlyList<ComponentDraft> components, double gapTolerance)
    {
        var margin = gapTolerance / 4;
        var symbols = components.Where(c => c.Bounds.Size <= gapTolerance * 50).ToList(); // sin cajetines ni marcos
        var sizes = symbols.Select(c => c.Bounds.Size).OrderBy(s => s).ToList();
        var symbolSize = sizes.Count > 0 ? sizes[sizes.Count / 2] : gapTolerance / _options.GapToleranceFactor;
        var maxSize = symbolSize * MaxSizeFactor;

        var blocks = new SpatialGrid<ComponentDraft>(gapTolerance * 2);
        foreach (var c in symbols) blocks.Add(c.Bounds, c);
        bool InsideBlock(Bounds2 box) => blocks.Query(box.Center, margin).Any(x => x.box.Contains(box.Center, margin));

        // Círculos marcados con sus ejes (tanques, recipientes en planta): componentes sea cual sea su tamaño
        var crossed = CrossedCircles(lines, InsideBlock, margin);
        var found = new List<ComponentDraft>(crossed.Components);
        var consumed = new HashSet<string>(crossed.ConsumedLineIds);

        // Contornos cerrados pequeños fuera de los bloques
        var outlines = new List<Outline>();
        foreach (var line in lines.Where(l => l.Closed && l.Points.Count >= 3 && !consumed.Contains(l.Id)))
        {
            var points = line.Points.Select(p => new Vec2(p[0], p[1])).ToList();
            if (Bounds2.FromPoints(points) is not { } box || box.Size > maxSize || box.Size <= margin || InsideBlock(box)) continue;
            outlines.Add(new Outline(line, points, box, AsCircle(points)));
        }
        if (outlines.Count == 0) return found.Count == 0 ? LooseSymbolDetection.None : new LooseSymbolDetection(found, consumed);

        // Los que se superponen son un mismo símbolo (círculos concéntricos, un cuadro con una cruz…)
        var parent = Enumerable.Range(0, outlines.Count).ToArray();
        int Find(int i) => parent[i] == i ? i : parent[i] = Find(parent[i]);
        var grid = new SpatialGrid<int>(Math.Max(maxSize, 1e-6));
        for (var i = 0; i < outlines.Count; i++) grid.Add(outlines[i].Box, i);
        for (var i = 0; i < outlines.Count; i++)
            foreach (var (box, j) in grid.Query(outlines[i].Box.Center, outlines[i].Box.Size / 2 + margin))
                if (j != i && Overlap(outlines[i].Box, box, margin)) parent[Find(i)] = Find(j);

        var heads = BlockHeads(document, components);
        var ends = new SpatialGrid<Vec2>(gapTolerance * 2);
        foreach (var line in lines.Where(l => !l.Closed && l.Points.Count >= 2))
            foreach (var p in new[] { line.Points[0], line.Points[^1] })
                ends.Add(new Vec2(p[0], p[1]), new Vec2(p[0], p[1]));

        foreach (var cluster in Enumerable.Range(0, outlines.Count).GroupBy(Find).Select(g => g.Select(i => outlines[i]).OrderBy(o => o.Line.Id).ToList()))
        {
            var bounds = cluster.Skip(1).Aggregate(cluster[0].Box, (b, o) => b.Union(o.Box));
            if (bounds.Size > maxSize) continue;
            var block = cluster.All(o => o.Circle is not null) ? MatchHead(cluster.Select(o => o.Circle!.Value.Radius), heads) : null;
            if (block is null && !ends.Query(bounds.Center, bounds.Size / 2 + margin).Any(e => OnBorder(e.item, cluster, margin))) continue;

            var geometry = new ShapeGeometry();
            foreach (var o in cluster)
                if (o.Circle is { } circle) geometry.Circles.Add(circle);
                else geometry.AddPolyline(o.Points, closed: true);
            var first = cluster[0].Line;
            found.Add(new ComponentDraft
            {
                Id = first.Id,
                Source = Source,
                Layer = first.Layer,
                Color = first.Color,
                Geometry = geometry,
                Bounds = bounds,
                Symbol = block,
                Match = block is null ? new MatchInfo(MatchStatus.Unmatched, 100) : new MatchInfo(MatchStatus.Doubtful, 0),
            });
            consumed.UnionWith(cluster.Select(o => o.Line.Id));
        }
        return found.Count == 0 ? LooseSymbolDetection.None : new LooseSymbolDetection(found, consumed);
    }

    /// <summary>Nombre del grupo de los círculos marcados con sus ejes.</summary>
    public const string CrossedCircleLabel = "Círculo con cruz";
    /// <summary>Largo de cada eje respecto al diámetro.</summary>
    private const double CrossMinLength = 0.8, CrossMaxLength = 1.6;
    /// <summary>Distancia máxima del centro al eje, y de su punto medio al centro, respecto al diámetro.</summary>
    private const double CrossCenterTolerance = 0.03, CrossMidTolerance = 0.15;
    /// <summary>Los dos ejes forman al menos 45° (seno del ángulo).</summary>
    private const double CrossMinSine = 0.7;
    /// <summary>Anillos del mismo equipo: concéntricos (centro a 2 % del radio) y de 0,5 a 1,5 veces el radio del cruzado (los círculos menores del centro son otros detalles).</summary>
    private const double RingCenterTolerance = 0.02, RingMinRadiusFactor = 0.5, RingMaxRadiusFactor = 1.5;
    /// <summary>Un arco abierto cuenta como contorno redondo si recorre al menos esto (270°) con al menos tantos puntos.</summary>
    private const double MinArcCoverage = 1.5 * Math.PI;
    private const int MinArcPoints = 8;

    /// <summary>
    /// Círculo de un arco abierto casi completo: ajuste por mínimos cuadrados (Kåsa, con el centroide como origen para no
    /// perder precisión con coordenadas georreferenciadas); null si algún punto se aparta más de 1 % del radio o si el
    /// arco recorre menos de <see cref="MinArcCoverage"/>.
    /// </summary>
    public static CirclePrim? AsWideArc(IReadOnlyList<Vec2> points)
    {
        if (points.Count < MinArcPoints) return null;
        var mean = new Vec2(points.Average(p => p.X), points.Average(p => p.Y));
        double suu = 0, svv = 0, suv = 0, suuu = 0, svvv = 0, suvv = 0, svuu = 0;
        foreach (var p in points)
        {
            var (u, v) = (p.X - mean.X, p.Y - mean.Y);
            suu += u * u; svv += v * v; suv += u * v;
            suuu += u * u * u; svvv += v * v * v; suvv += u * v * v; svuu += v * u * u;
        }
        var det = suu * svv - suv * suv;
        if (Math.Abs(det) < 1e-12 * Math.Max(1, suu * svv)) return null; // colineales
        var (b1, b2) = ((suuu + suvv) / 2, (svvv + svuu) / 2);
        var uc = (b1 * svv - b2 * suv) / det;
        var vc = (suu * b2 - suv * b1) / det;
        var radius = Math.Sqrt(uc * uc + vc * vc + (suu + svv) / points.Count);
        var center = new Vec2(mean.X + uc, mean.Y + vc);
        if (!(radius > 1e-9) || points.Any(p => Math.Abs(p.DistanceTo(center) - radius) > CircleTolerance * radius)) return null;

        // Recorrido = vuelta completa menos el mayor hueco entre ángulos consecutivos
        var angles = points.Select(p => Math.Atan2(p.Y - center.Y, p.X - center.X)).OrderBy(a => a).ToList();
        var gap = angles.Zip(angles.Skip(1).Append(angles[0] + 2 * Math.PI), (a, b) => b - a).Max();
        return 2 * Math.PI - gap >= MinArcCoverage ? new CirclePrim(center, radius) : null;
    }

    /// <summary>
    /// Convención de planta para un equipo circular (tanque, recipiente, bomba): un círculo cruzado por sus ejes, dos
    /// rectas sueltas que pasan por su centro, forman al menos 45° y miden entre 0,8 y 1,6 diámetros. Se agrupa con sus
    /// anillos concéntricos (pared y techo, base) y consume sus ejes. No depende del tamaño: en un plano de planta un
    /// tanque mide decenas de veces lo que una válvula.
    /// </summary>
    private static LooseSymbolDetection CrossedCircles(IReadOnlyList<LineDto> lines, Func<Bounds2, bool> insideBlock, double margin)
    {
        // Contornos redondos: círculos cerrados y arcos casi completos (la pared de un tanque cortada por su escalera)
        var circles = new List<(LineDto line, CirclePrim circle, Bounds2 box, List<Vec2> points)>();
        foreach (var line in lines.Where(l => l.Points.Count >= MinArcPoints))
        {
            var points = line.Points.Select(p => new Vec2(p[0], p[1])).ToList();
            var circle = line.Closed ? AsCircle(points) : AsWideArc(points);
            if (circle is not { } c) continue;
            var box = new Bounds2(c.Center.X - c.Radius, c.Center.Y - c.Radius, c.Center.X + c.Radius, c.Center.Y + c.Radius);
            if (insideBlock(box)) continue;
            circles.Add((line, c, box, points));
        }
        if (circles.Count == 0) return LooseSymbolDetection.None;

        // Ejes candidatos: líneas rectas de dos puntos
        var axes = lines.Where(l => !l.Closed && l.Points.Count == 2)
            .Select(l => (line: l, a: new Vec2(l.Points[0][0], l.Points[0][1]), b: new Vec2(l.Points[1][0], l.Points[1][1])))
            .Where(s => s.a.DistanceTo(s.b) > 1e-9)
            .ToList();
        var maxRadius = circles.Max(c => c.circle.Radius);
        var axisGrid = new SpatialGrid<int>(Math.Max(maxRadius, 1e-6));
        for (var i = 0; i < axes.Count; i++) axisGrid.Add(Bounds2.FromPoints([axes[i].a, axes[i].b])!.Value, i);
        var ringGrid = new SpatialGrid<int>(Math.Max(maxRadius, 1e-6));
        for (var i = 0; i < circles.Count; i++) ringGrid.Add(circles[i].box, i);

        var found = new List<ComponentDraft>();
        var consumed = new HashSet<string>();
        var used = new HashSet<int>();
        foreach (var i in Enumerable.Range(0, circles.Count).OrderByDescending(i => circles[i].circle.Radius))
        {
            if (used.Contains(i)) continue;
            var (line, circle, _, _) = circles[i];
            var diameter = 2 * circle.Radius;
            var cross = axisGrid.Query(circle.Center, diameter * CrossMaxLength / 2)
                .Select(q => axes[q.item])
                .Where(s => !consumed.Contains(s.line.Id))
                .Where(s =>
                {
                    var length = s.a.DistanceTo(s.b);
                    return length >= CrossMinLength * diameter && length <= CrossMaxLength * diameter
                        && Vec2.DistanceToSegment(circle.Center, s.a, s.b) <= CrossCenterTolerance * diameter
                        && ((s.a + s.b) * 0.5).DistanceTo(circle.Center) <= CrossMidTolerance * diameter;
                })
                .DistinctBy(s => s.line.Id)
                .ToList();
            var perpendicular = cross.Any(s => cross.Any(t =>
            {
                var u = s.b - s.a;
                var v = t.b - t.a;
                return Math.Abs(Vec2.Cross(u, v)) >= CrossMinSine * u.Length * v.Length;
            }));
            if (!perpendicular) continue;

            // Anillos concéntricos libres (incluido el propio círculo)
            var rings = ringGrid.Query(circle.Center, circle.Radius * RingMaxRadiusFactor)
                .Select(q => q.item)
                .Distinct()
                .Where(j => !used.Contains(j)
                    && circles[j].circle.Center.DistanceTo(circle.Center) <= Math.Max(margin, RingCenterTolerance * circle.Radius)
                    && circles[j].circle.Radius >= circle.Radius * RingMinRadiusFactor
                    && circles[j].circle.Radius <= circle.Radius * RingMaxRadiusFactor)
                .OrderByDescending(j => circles[j].circle.Radius)
                .ToList();
            used.UnionWith(rings);
            var outer = circles[rings[0]];

            var geometry = new ShapeGeometry();
            foreach (var j in rings)
                if (circles[j].line.Closed) geometry.Circles.Add(circles[j].circle);
                else geometry.AddPolyline(circles[j].points);
            foreach (var s in cross) geometry.Segments.Add(new Segment2(s.a, s.b));
            found.Add(new ComponentDraft
            {
                Id = outer.line.Id,
                Source = Source,
                Layer = outer.line.Layer,
                Color = outer.line.Color,
                Geometry = geometry,
                Bounds = rings.Skip(1).Aggregate(circles[rings[0]].box, (b, j) => b.Union(circles[j].box)),
                Match = new MatchInfo(MatchStatus.Unmatched, 100),
                SymbolLabel = CrossedCircleLabel,
                // Firma canónica: todos los círculos con cruz van a un mismo grupo (se les asigna figura de una vez), tengan
                // los anillos que tengan y sobresalgan sus ejes lo que sobresalgan; las excepciones se asignan por elemento
                Signature = CrossedCircleSignature,
            });
            consumed.UnionWith(rings.Select(j => circles[j].line.Id));
            consumed.UnionWith(cross.Select(s => s.line.Id));
        }
        return found.Count == 0 ? LooseSymbolDetection.None : new LooseSymbolDetection(found, consumed);
    }

    /// <summary>Firma de un círculo unitario con su cruz: la comparten todos los círculos con cruz.</summary>
    public static ShapeSignature CrossedCircleSignature { get; } = BuildCrossedCircleSignature();

    private static ShapeSignature BuildCrossedCircleSignature()
    {
        var g = new ShapeGeometry();
        g.Circles.Add(new CirclePrim(default, 1));
        g.Segments.Add(new Segment2(new Vec2(-1, 0), new Vec2(1, 0)));
        g.Segments.Add(new Segment2(new Vec2(0, -1), new Vec2(0, 1)));
        return ShapeSignature.From(g);
    }

    /// <summary>
    /// Radios de los círculos de cada bloque del dibujo, con cuántas veces está insertado. Los anónimos, los de rótulo y
    /// los que no tienen círculos no cuentan.
    /// </summary>
    private List<BlockHead> BlockHeads(CadDocument document, IReadOnlyList<ComponentDraft> components)
    {
        var uses = components.Where(c => c.BlockName is not null).GroupBy(c => c.BlockName!).ToDictionary(g => g.Key, g => g.Count());
        var heads = new List<BlockHead>();
        foreach (var block in document.BlockRecords)
        {
            if (block.Name.StartsWith('*') || _options.LabelBlockPatterns.Any(p => block.Name.Contains(p, StringComparison.OrdinalIgnoreCase)))
                continue;
            var geometry = EntityGeometry.BlockSignatureGeometry(block);
            var radii = geometry.Circles.Select(c => c.Radius).OrderBy(r => r).ToArray();
            if (radii.Length > 0) heads.Add(new BlockHead(block.Name, radii, geometry.Fill, uses.GetValueOrDefault(block.Name)));
        }
        return heads;
    }

    /// <summary>Círculos de un bloque del dibujo, si tiene relleno y cuántas veces está insertado.</summary>
    public sealed record BlockHead(string Name, double[] Radii, bool Fill, int Uses);

    /// <summary>
    /// El bloque cuyos círculos tienen los mismos radios (el contorno del símbolo sin sus trazos: un bloque explotado pierde
    /// a veces la cola). Gana el de radios más parecidos; uno con relleno (p. ej. un pozo abandonado) solo si no hay otro
    /// sin relleno igual de parecido, porque los círculos sueltos no lo tienen; a igual parecido, el más usado.
    /// </summary>
    public static string? MatchHead(IEnumerable<double> clusterRadii, IEnumerable<BlockHead> heads)
    {
        var radii = clusterRadii.OrderBy(r => r).ToArray();
        double Difference(BlockHead h) => h.Radii.Zip(radii).Max(p => Math.Abs(p.First - p.Second) / Math.Max(p.First, p.Second));
        return heads
            .Where(h => h.Radii.Length == radii.Length && Difference(h) <= RadiusTolerance)
            .OrderBy(h => Math.Round(Difference(h), 3) + (h.Fill ? RadiusTolerance : 0))
            .ThenByDescending(h => h.Uses)
            .ThenBy(h => h.Name, StringComparer.Ordinal)
            .Select(h => h.Name)
            .FirstOrDefault();
    }

    /// <summary>Círculo de un contorno discretizado (todos sus puntos a la misma distancia del centro); null si no lo es.</summary>
    public static CirclePrim? AsCircle(IReadOnlyList<Vec2> points)
    {
        var ring = points.Count > 1 && points[0].DistanceTo(points[^1]) < 1e-9 ? points.Take(points.Count - 1).ToList() : points.ToList();
        if (ring.Count < MinCirclePoints) return null;
        var center = new Vec2(ring.Average(p => p.X), ring.Average(p => p.Y));
        var radius = ring.Average(p => p.DistanceTo(center));
        if (radius < 1e-9 || ring.Any(p => Math.Abs(p.DistanceTo(center) - radius) > CircleTolerance * radius)) return null;
        return new CirclePrim(center, radius);
    }

    private static bool Overlap(Bounds2 a, Bounds2 b, double margin) =>
        a.MinX <= b.MaxX + margin && b.MinX <= a.MaxX + margin && a.MinY <= b.MaxY + margin && b.MinY <= a.MaxY + margin;

    /// <summary>El punto está sobre el borde exterior del símbolo: a <paramref name="margin"/> de su contorno más grande.</summary>
    private static bool OnBorder(Vec2 p, List<Outline> cluster, double margin)
    {
        var outer = cluster.OrderByDescending(o => o.Box.Area).First();
        if (outer.Circle is { } c) return Math.Abs(p.DistanceTo(c.Center) - c.Radius) <= margin;
        var pts = outer.Points;
        for (var i = 0; i < pts.Count; i++)
            if (Vec2.DistanceToSegment(p, pts[i], pts[(i + 1) % pts.Count]) <= margin) return true;
        return false;
    }

    private sealed record Outline(LineDto Line, List<Vec2> Points, Bounds2 Box, CirclePrim? Circle);
}
