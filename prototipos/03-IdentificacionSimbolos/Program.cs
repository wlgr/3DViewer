#pragma warning disable CS0618
using ACadSharp;
using ACadSharp.Entities;
using ACadSharp.Entities.ProxyGraphics;
using ACadSharp.IO;
using CSMath;

var reader = new DwgReader(args[0]);
reader.Configuration = new DwgReaderConfiguration { Failsafe = true, KeepUnknownEntities = true, IgnoreProxyGraphics = false };
var doc = reader.Read();

// Firma invariante a posición/rotación/escala: longitudes de segmentos y radios normalizados por el tamaño del símbolo
Sig Make(List<(XYZ a, XYZ b)> segs, List<(XYZ c, double r)> arcs, List<(XYZ c, double r)> circles, bool fill)
{
    segs = segs.Where(s => Len(s.a, s.b) > 1e-6).ToList();
    var pts = segs.SelectMany(s => new[] { s.a, s.b }).Concat(arcs.Concat(circles).SelectMany(c => new[] { new XYZ(c.c.X - c.r, c.c.Y - c.r, 0), new XYZ(c.c.X + c.r, c.c.Y + c.r, 0) })).ToList();
    if (pts.Count == 0) return new Sig(0, 0, 0, Array.Empty<double>(), Array.Empty<double>(), fill);
    var size = Math.Max(pts.Max(p => p.X) - pts.Min(p => p.X), pts.Max(p => p.Y) - pts.Min(p => p.Y));
    if (size < 1e-9) size = 1;
    return new Sig(segs.Count, arcs.Count, circles.Count, segs.Select(s => Len(s.a, s.b) / size).OrderBy(x => x).ToArray(),
        arcs.Concat(circles).Select(c => c.r / size).OrderBy(x => x).ToArray(), fill);
}
static double Len(XYZ a, XYZ b) => Math.Sqrt((a.X - b.X) * (a.X - b.X) + (a.Y - b.Y) * (a.Y - b.Y));
double Dist(Sig a, Sig b)
{
    if (a.Segs != b.Segs || a.Arcs != b.Arcs || a.Circles != b.Circles) return 100 + Math.Abs(a.Segs - b.Segs) + 3 * Math.Abs(a.Arcs - b.Arcs) + 3 * Math.Abs(a.Circles - b.Circles);
    double d = a.SegLens.Zip(b.SegLens, (x, y) => Math.Abs(x - y)).DefaultIfEmpty(0).Sum() + a.Radii.Zip(b.Radii, (x, y) => Math.Abs(x - y)).DefaultIfEmpty(0).Sum();
    return d + (a.Fill != b.Fill ? 0.5 : 0);
}

// Firmas de los bloques del dibujo (los símbolos que usan los estilos de Plant)
var blockSigs = new List<(string name, Sig sig)>();
foreach (var b in doc.BlockRecords.Where(b => !b.Name.StartsWith("*") && !b.Name.Contains("_block") && !b.Name.Contains("Style")))
{
    var segs = new List<(XYZ, XYZ)>(); var arcs = new List<(XYZ, double)>(); var circ = new List<(XYZ, double)>(); bool fill = false;
    foreach (var e in b.Entities)
        switch (e)
        {
            case Line l: segs.Add((l.StartPoint, l.EndPoint)); break;
            case LwPolyline p:
                var v = p.Vertices.Select(x => new XYZ(x.Location.X, x.Location.Y, 0)).ToList();
                for (int i = 1; i < v.Count; i++) segs.Add((v[i - 1], v[i]));
                if (p.IsClosed && v.Count > 2) segs.Add((v[^1], v[0])); break;
            case Arc a: arcs.Add((a.Center, a.Radius)); break;
            case Circle c: circ.Add((c.Center, c.Radius)); break;
            case Hatch: fill = true; break;
        }
    if (segs.Count + arcs.Count + circ.Count > 0 && segs.Count < 60) blockSigs.Add((b.Name, Make(segs, arcs, circ, fill)));
}

var assets = doc.Entities.OfType<UnknownEntity>().Where(u => u.ObjectName == "ACPPASSET" && u.Layer?.Name != "Annotation").ToList();
var results = new List<(UnknownEntity a, string best, double d, string second, double d2)>();
foreach (var a in assets)
{
    var segs = new List<(XYZ, XYZ)>(); var arcs = new List<(XYZ, double)>(); var circ = new List<(XYZ, double)>(); bool fill = false;
    foreach (var g in a.ProxyGeometries)
        switch (g)
        {
            case ProxyPolyline p: for (int i = 1; i < p.Points.Count; i++) segs.Add((p.Points[i - 1], p.Points[i])); break;
            case ProxyCircularArc c: arcs.Add((c.Center, c.Radius)); break;
            case ProxyCircle c: circ.Add((c.Center, c.Radius)); break;
            case ProxyShell: fill = true; break;
        }
    var s = Make(segs, arcs, circ, fill);
    var ranked = blockSigs.Select(b => (b.name, d: Dist(s, b.sig))).OrderBy(x => x.d).ToList();
    results.Add((a, ranked[0].name, ranked[0].d, ranked[1].name, ranked[1].d));
}
Console.WriteLine("Asignación asset -> símbolo (d=distancia de forma; 0 = idéntico; >=100 = sin coincidencia)");
foreach (var g in results.GroupBy(r => (r.a.Layer?.Name, r.best)).OrderByDescending(g => g.Count()))
    Console.WriteLine($"  {g.Count(),4}  {g.Key.Name,-11} -> {g.Key.best,-38} d={g.Min(r => r.d):F3}..{g.Max(r => r.d):F3}   2º: {g.First().second} ({g.First().d2:F2})");
Console.WriteLine($"\nExactas (d<0.05): {results.Count(r => r.d < 0.05)}/{results.Count}   dudosas (0.05..100): {results.Count(r => r.d >= 0.05 && r.d < 100)}   sin coincidencia: {results.Count(r => r.d >= 100)}");

// ---- ¿Qué hay en cada hueco de las SLINE?
string TypeOf(UnknownEntity a) { var r = results.First(x => x.a == a); return r.d < 0.05 ? r.best : (r.d < 100 ? "~" + r.best : (r.a.ProxyGeometries.OfType<ProxyCircularArc>().Count() == 16 ? "(control valve?)" : "(sin identificar)")); }
var boxes = assets.Select(a => { var p = a.ProxyGeometries.OfType<ProxyPolyline>().SelectMany(x => x.Points).Concat(a.ProxyGeometries.OfType<ProxyCircularArc>().Select(c => c.Center)).ToList();
    return (a, minX: p.Min(q => q.X), minY: p.Min(q => q.Y), maxX: p.Max(q => q.X), maxY: p.Max(q => q.Y)); }).ToList();
var gapTypes = new Dictionary<string, int>();
foreach (var u in doc.Entities.OfType<UnknownEntity>().Where(u => u.ObjectName == "SLINE"))
{
    var pieces = u.ProxyGeometries.OfType<ProxyPolyline>().Where(p => p.Points.Count >= 2 && Len(p.Points[0], p.Points[^1]) > 1e-6).ToList();
    var ends = pieces.SelectMany((p, i) => new[] { (i, p.Points[0]), (i, p.Points[^1]) }).ToList();
    var seen = new HashSet<string>();
    foreach (var (i, e) in ends)
        foreach (var (j, f) in ends)
        {
            if (i >= j) continue; var d = Len(e, f); if (d < 0.5 || d > 12) continue;
            var mx = (e.X + f.X) / 2; var my = (e.Y + f.Y) / 2; var key = $"{mx:F1},{my:F1}"; if (!seen.Add(key)) continue;
            var hit = boxes.Where(b => mx >= b.minX - 0.5 && mx <= b.maxX + 0.5 && my >= b.minY - 0.5 && my <= b.maxY + 0.5).Select(b => TypeOf(b.a)).FirstOrDefault()
                ?? (doc.Entities.OfType<UnknownEntity>().Any(o => o.ObjectName == "SLINE" && o != u && o.ProxyGeometries.OfType<ProxyPolyline>().Any(p => p.Points.Count >= 2 && SegD(mx, my, p.Points[0], p.Points[^1]) < 1.0)) ? "CRUCE con otra línea (sin objeto)" : "(hueco vacío)");
            gapTypes[hit] = gapTypes.GetValueOrDefault(hit) + 1;
        }
}
Console.WriteLine();
Console.WriteLine("Contenido de los huecos de las líneas:");
foreach (var kv in gapTypes.OrderByDescending(k => k.Value)) Console.WriteLine($"  {kv.Value,4}  {kv.Key}");
static double SegD(double x, double y, XYZ a, XYZ b) { double dx = b.X - a.X, dy = b.Y - a.Y, L = dx * dx + dy * dy; double t = L > 0 ? Math.Clamp(((x - a.X) * dx + (y - a.Y) * dy) / L, 0, 1) : 0; return Math.Sqrt(Math.Pow(x - a.X - t * dx, 2) + Math.Pow(y - a.Y - t * dy, 2)); }
record Sig(int Segs, int Arcs, int Circles, double[] SegLens, double[] Radii, bool Fill);
