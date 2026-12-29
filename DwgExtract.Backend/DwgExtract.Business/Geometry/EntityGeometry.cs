using ACadSharp.Entities;
using ACadSharp.Entities.ProxyGraphics;
using ACadSharp.Tables;
using CSMath;

namespace DwgExtract.Business.Geometry;

/// <summary>
/// Conversión de entidades ACadSharp a primitivas 2D en planta. Los bloques se recorren con <see cref="Placement"/>
/// (transformación propia) y no con <c>Insert.Explode()</c>: así un arco con normal -Z o inclinada, o una inserción
/// con normal +Z con ruido numérico, quedan donde AutoCAD los dibuja.
/// </summary>
public static class EntityGeometry
{
    private const int MaxInsertDepth = 8;
    private const int EllipseSegments = 48;
    private const int SplineSegments = 64;

    /// <summary>Agrega la geometría de una entidad en espacio mundo. Los INSERT anidados se recorren recursivamente.</summary>
    public static void CollectWorld(Entity entity, ShapeGeometry g) => Collect(entity, g, Placement.Identity, 0);

    /// <summary>Agrega la geometría de una entidad cuyas coordenadas están en el espacio que <paramref name="placement"/> lleva a mundo.</summary>
    public static void Collect(Entity entity, ShapeGeometry g, Placement placement, int depth = 0)
    {
        switch (entity)
        {
            case Insert insert:
                if (depth >= MaxInsertDepth || insert.Block is null) return;
                foreach (var cell in Placement.CellsOf(insert))
                {
                    var inner = placement.Then(cell);
                    foreach (var child in insert.Block.Entities) Collect(child, g, inner, depth + 1);
                }
                break;
            case Hatch hatch:
                g.Fill = true;
                foreach (var p in SafeHatchPoints(hatch, placement)) g.ExtraPoints.Add(p);
                break;
            case AttributeDefinition or AttributeEntity or TextEntity or MText:
                break;
            case Arc arc:
                AddArc(g, arc.Center, arc.Normal, arc.Radius, arc.StartAngle, NormalizeSweep(arc.EndAngle - arc.StartAngle), placement, full: false);
                break;
            case Circle circle:
                AddArc(g, circle.Center, circle.Normal, circle.Radius, 0, 2 * Math.PI, placement, full: true);
                break;
            default:
                if (Paths(entity, placement) is { } paths)
                    foreach (var (pts, closed) in paths) g.AddPolyline(pts, closed);
                break;
        }
    }

    /// <summary>
    /// Trazos de una entidad lineal (LINE, LWPOLYLINE con bulges, POLYLINE 2D/3D, ELLIPSE, SPLINE) en espacio mundo.
    /// null si la entidad no es lineal. Arcos y círculos se devuelven discretizados solo con <paramref name="discretizeRound"/>.
    /// </summary>
    public static List<(List<Vec2> points, bool closed)>? Paths(Entity entity, bool discretizeRound = false) =>
        Paths(entity, Placement.Identity, discretizeRound);

    /// <summary>Como <see cref="Paths(Entity, bool)"/>, con la entidad en el espacio que <paramref name="placement"/> lleva a mundo.</summary>
    public static List<(List<Vec2> points, bool closed)>? Paths(Entity entity, Placement placement, bool discretizeRound = false)
    {
        switch (entity)
        {
            case Line l:
                return [([placement.To2D(l.StartPoint), placement.To2D(l.EndPoint)], false)];
            case LwPolyline p:
                return [(PlanarPath(p.Vertices.Select(v => (new Vec2(v.Location.X, v.Location.Y), v.Bulge)).ToList(),
                    p.IsClosed, p.Elevation, p.Normal, placement), p.IsClosed)];
            case Polyline2D p2:
                return [(PlanarPath(p2.Vertices.Select(v => (new Vec2(v.Location.X, v.Location.Y), v.Bulge)).ToList(),
                    p2.IsClosed, p2.Elevation, p2.Normal, placement), p2.IsClosed)];
            case Polyline3D p3:
                return [(p3.Vertices.Select(v => placement.To2D(v.Location)).ToList(), p3.IsClosed)];
            case Ellipse e:
                return [(SafePoints(() => EllipsePoints(e).Select(placement.To2D).ToList()), e.IsFullEllipse)];
            case Spline s:
                return [(SafePoints(() => s.TryPolygonalVertexes(SplineSegments, out var sp) ? sp.Select(placement.To2D).ToList() : []), s.IsClosed)];
            case Arc a when discretizeRound:
                return [(ArcWorldPoints(a.Center, a.Normal, a.Radius, a.StartAngle, NormalizeSweep(a.EndAngle - a.StartAngle), placement), false)];
            case Circle c when discretizeRound:
                return [(ArcWorldPoints(c.Center, c.Normal, c.Radius, 0, 2 * Math.PI, placement), true)];
            default:
                return null;
        }
    }

    /// <summary>
    /// Geometría de un bloque en su propio espacio, solo con las entidades de primer nivel que usa la firma
    /// (idéntico a prototipos/03: LINE, LWPOLYLINE sin bulge, ARC, CIRCLE, HATCH = relleno).
    /// </summary>
    public static ShapeGeometry BlockSignatureGeometry(BlockRecord block)
    {
        var g = new ShapeGeometry();
        foreach (var e in block.Entities)
        {
            switch (e)
            {
                case Line l: g.Segments.Add(new Segment2(Vec2.From(l.StartPoint), Vec2.From(l.EndPoint))); break;
                case LwPolyline p: g.AddPolyline(p.Vertices.Select(v => Vec2.From(v.Location)).ToList(), p.IsClosed); break;
                case Arc a: g.Arcs.Add(new ArcPrim(Vec2.From(a.Center), a.Radius, a.StartAngle, NormalizeSweep(a.EndAngle - a.StartAngle))); break;
                case Circle c: g.Circles.Add(new CirclePrim(Vec2.From(c.Center), c.Radius)); break;
                case Hatch: g.Fill = true; break;
            }
        }
        return g;
    }

    /// <summary>Geometría de los gráficos proxy de un objeto personalizado (ya vienen en espacio mundo).</summary>
    public static ShapeGeometry FromProxy(IEnumerable<IProxyGeometry> proxy)
    {
        var g = new ShapeGeometry();
        foreach (var item in proxy)
        {
            switch (item)
            {
                case ProxyPolyline p:
                    g.AddPolyline(p.Points.Select(Vec2.From).ToList());
                    if (p.Points.Count == 1) g.ExtraPoints.Add(Vec2.From(p.Points[0]));
                    break;
                case ProxyCircularArc a:
                    var start = Math.Atan2(a.StartVectorDirection.Y, a.StartVectorDirection.X);
                    g.Arcs.Add(new ArcPrim(Vec2.From(a.Center), a.Radius, start, a.Normal.Z < 0 ? -a.SweepAngle : a.SweepAngle));
                    break;
                case ProxyCircle c:
                    g.Circles.Add(new CirclePrim(Vec2.From(c.Center), c.Radius));
                    break;
                case ProxyMeshBase mesh:
                    g.Fill = true;
                    foreach (var v in mesh.Vertices) g.ExtraPoints.Add(Vec2.From(v));
                    break;
            }
        }
        return g;
    }

    /// <summary>Textos incluidos en los gráficos proxy (etiquetas de Plant).</summary>
    public static IEnumerable<(string text, Vec2 position, double height, double rotation)> ProxyTexts(IEnumerable<IProxyGeometry> proxy)
    {
        foreach (var item in proxy)
        {
            var (text, start, height, dir) = item switch
            {
                ProxyText t => (t.Text, t.StartPoint, t.Height, t.TextDirection),
                ProxyUnicodeText u => (u.Text, u.StartPoint, u.Height, u.TextDirection),
                _ => (null, default, 0d, default)
            };
            if (!string.IsNullOrWhiteSpace(text))
                yield return (text.Trim(), Vec2.From(start), height, Math.Atan2(dir.Y, dir.X));
        }
    }

    /// <summary>
    /// Geometría ya construida (p. ej. gráficos proxy) llevada a mundo con <paramref name="placement"/>: los arcos y
    /// círculos siguen siéndolo si el plano se ve sin deformar; si no, se discretizan.
    /// </summary>
    public static ShapeGeometry Map(ShapeGeometry g, Placement placement)
    {
        if (placement.IsIdentity) return g;
        Vec2 P(Vec2 p) => placement.To2D(new XYZ(p.X, p.Y, 0));
        var result = new ShapeGeometry { Fill = g.Fill };
        foreach (var s in g.Segments) result.Segments.Add(new Segment2(P(s.A), P(s.B)));
        var similarity = placement.PlanSimilarity();
        foreach (var a in g.Arcs)
        {
            if (similarity is var (scale, mirrored, rotation))
                result.Arcs.Add(new ArcPrim(P(a.Center), a.Radius * scale, mirrored ? rotation - a.StartAngle : rotation + a.StartAngle, mirrored ? -a.Sweep : a.Sweep));
            else result.AddPolyline(ShapeGeometry.ArcPoints(a).Select(P).ToList());
        }
        foreach (var c in g.Circles)
        {
            if (similarity is var (scale, _, _)) result.Circles.Add(new CirclePrim(P(c.Center), c.Radius * scale));
            else result.AddPolyline(ShapeGeometry.ArcPoints(new ArcPrim(c.Center, c.Radius, 0, 2 * Math.PI)).Select(P).ToList(), closed: true);
        }
        foreach (var p in g.ExtraPoints) result.ExtraPoints.Add(P(p));
        return result;
    }

    public static double NormalizeSweep(double sweep)
    {
        while (sweep <= 0) sweep += 2 * Math.PI;
        while (sweep > 2 * Math.PI) sweep -= 2 * Math.PI;
        return sweep;
    }

    /// <summary>
    /// Arco o círculo (centro y ángulos en el OCS de su normal) en planta: si el plano se ve sin deformar sigue siendo
    /// un arco (las firmas de forma cuentan arcos); si se ve deformado (inclinado, escala no uniforme) se discretiza.
    /// </summary>
    private static void AddArc(ShapeGeometry g, XYZ center, XYZ normal, double radius, double start, double sweep, Placement placement, bool full)
    {
        var frame = placement.Then(Placement.Ocs(normal));
        if (frame.PlanSimilarity() is var (scale, mirrored, rotation))
        {
            var c = frame.To2D(center);
            if (full) g.Circles.Add(new CirclePrim(c, radius * scale));
            else g.Arcs.Add(new ArcPrim(c, radius * scale, mirrored ? rotation - start : rotation + start, mirrored ? -sweep : sweep));
            return;
        }
        g.AddPolyline(ArcWorldPoints(center, normal, radius, start, sweep, placement), full);
    }

    private static List<Vec2> ArcWorldPoints(XYZ center, XYZ normal, double radius, double start, double sweep, Placement placement)
    {
        var frame = placement.Then(Placement.Ocs(normal));
        return ShapeGeometry.ArcPoints(new ArcPrim(new Vec2(center.X, center.Y), radius, start, sweep))
            .Select(p => frame.To2D(new XYZ(p.X, p.Y, center.Z)))
            .ToList();
    }

    /// <summary>Polilínea con bulges en su OCS: los arcos se discretizan en su plano y después se llevan a mundo.</summary>
    private static List<Vec2> PlanarPath(List<(Vec2 pt, double bulge)> verts, bool closed, double elevation, XYZ normal, Placement placement)
    {
        var frame = placement.Then(Placement.Ocs(normal));
        return BulgePath(verts, closed).Select(p => frame.To2D(new XYZ(p.X, p.Y, elevation))).ToList();
    }

    /// <summary>Puntos de una elipse (centro y eje mayor en mundo; eje menor = normal × mayor × razón).</summary>
    private static IEnumerable<XYZ> EllipsePoints(Ellipse e)
    {
        var n = Placement.CleanNormal(e.Normal);
        var major = e.MajorAxisEndPoint;
        var minor = new XYZ(n.Y * major.Z - n.Z * major.Y, n.Z * major.X - n.X * major.Z, n.X * major.Y - n.Y * major.X) * e.RadiusRatio;
        var start = e.StartParameter;
        var sweep = e.IsFullEllipse ? 2 * Math.PI : NormalizeSweep(e.EndParameter - e.StartParameter);
        var steps = Math.Max(4, (int)Math.Ceiling(EllipseSegments * sweep / (2 * Math.PI)));
        for (var i = 0; i <= steps; i++)
        {
            var t = start + sweep * i / steps;
            yield return e.Center + major * Math.Cos(t) + minor * Math.Sin(t);
        }
    }

    private static List<Vec2> BulgePath(List<(Vec2 pt, double bulge)> verts, bool closed)
    {
        var pts = new List<Vec2>();
        var n = verts.Count;
        for (var i = 0; i < n; i++)
        {
            if (!closed && i == n - 1) { pts.Add(verts[i].pt); break; }
            var next = verts[(i + 1) % n];
            var arc = ShapeGeometry.BulgePoints(verts[i].pt, next.pt, verts[i].bulge);
            pts.AddRange(arc.Take(arc.Count - 1));
            if (closed && i == n - 1) pts.Add(arc[^1]);
        }
        return pts;
    }

    private static List<Vec2> SafePoints(Func<List<Vec2>> f)
    {
        try { return f(); }
        catch { return []; }
    }

    /// <summary>
    /// Puntos que acotan un relleno: vértices de sus contornos (en el OCS del HATCH, a su elevación) llevados a mundo.
    /// Arcos y elipses aportan su caja.
    /// </summary>
    private static List<Vec2> SafeHatchPoints(Hatch hatch, Placement placement)
    {
        try
        {
            var frame = placement.Then(Placement.Ocs(hatch.Normal));
            var local = new List<Vec2>();
            foreach (var path in hatch.Paths)
                foreach (var edge in path.Edges)
                {
                    switch (edge)
                    {
                        case Hatch.BoundaryPath.Line l:
                            local.Add(new Vec2(l.Start.X, l.Start.Y));
                            local.Add(new Vec2(l.End.X, l.End.Y));
                            break;
                        case Hatch.BoundaryPath.Arc a:
                            local.Add(new Vec2(a.Center.X - a.Radius, a.Center.Y - a.Radius));
                            local.Add(new Vec2(a.Center.X + a.Radius, a.Center.Y + a.Radius));
                            break;
                        case Hatch.BoundaryPath.Ellipse el:
                            var r = new Vec2(el.MajorAxisEndPoint.X, el.MajorAxisEndPoint.Y).Length;
                            local.Add(new Vec2(el.Center.X - r, el.Center.Y - r));
                            local.Add(new Vec2(el.Center.X + r, el.Center.Y + r));
                            break;
                        case Hatch.BoundaryPath.Polyline pl:
                            local.AddRange(pl.Vertices.Select(v => new Vec2(v.X, v.Y)));
                            break;
                        case Hatch.BoundaryPath.Spline sp:
                            local.AddRange(sp.ControlPoints.Select(v => new Vec2(v.X, v.Y)));
                            break;
                    }
                }
            return local.Where(p => double.IsFinite(p.X) && double.IsFinite(p.Y))
                .Select(p => frame.To2D(new XYZ(p.X, p.Y, hatch.Elevation)))
                .ToList();
        }
        catch { return []; }
    }
}
