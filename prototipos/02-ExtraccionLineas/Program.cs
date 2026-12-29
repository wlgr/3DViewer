#pragma warning disable CS0618
using ACadSharp;
using ACadSharp.Entities;
using ACadSharp.Entities.ProxyGraphics;
using ACadSharp.IO;
using CSMath;
using System.Text.Json;

const double GapTol = 12.0;   // max hueco entre tramos de una misma SLINE (válvulas / cruces)
var reader = new DwgReader(args[0]);
reader.Configuration = new DwgReaderConfiguration { Failsafe = true, KeepUnknownEntities = true, IgnoreProxyGraphics = false };
var doc = reader.Read();
var unknown = doc.Entities.OfType<UnknownEntity>().ToList();

// ---- assets (válvulas, equipos, instrumentos): bbox de sus gráficos proxy
IEnumerable<XYZ> GeoPoints(IProxyGeometry g) => g switch
{
    ProxyPolyline p => p.Points,
    ProxyCircle c => new[] { new XYZ(c.Center.X - c.Radius, c.Center.Y - c.Radius, 0), new XYZ(c.Center.X + c.Radius, c.Center.Y + c.Radius, 0) },
    ProxyCircularArc a => new[] { new XYZ(a.Center.X - a.Radius, a.Center.Y - a.Radius, 0), new XYZ(a.Center.X + a.Radius, a.Center.Y + a.Radius, 0) },
    ProxyShell s => (IEnumerable<XYZ>)s.GetType().GetProperty("Vertices")?.GetValue(s)! ?? Array.Empty<XYZ>(),
    _ => Array.Empty<XYZ>()
};
var assets = unknown.Where(u => u.ObjectName == "ACPPASSET").Select(u =>
{
    var pts = u.ProxyGeometries.SelectMany(GeoPoints).ToList();
    return new { u.Handle, Layer = u.Layer?.Name, MinX = pts.Min(p => p.X), MinY = pts.Min(p => p.Y), MaxX = pts.Max(p => p.X), MaxY = pts.Max(p => p.Y), N = pts.Count };
}).ToList();

// ---- SLINE: unir tramos en un recorrido
var lines = new List<object>();
int simple = 0, branched = 0, connected = 0, endsTotal = 0;
foreach (var u in unknown.Where(u => u.ObjectName == "SLINE"))
{
    var segs = u.ProxyGeometries.OfType<ProxyPolyline>().Select(p => p.Points).Where(p => p.Count >= 2 && p[0].DistanceFrom(p[^1]) > 1e-6).ToList();
    var ends = segs.SelectMany((s, i) => new[] { (seg: i, end: 0, pt: s[0]), (seg: i, end: 1, pt: s[^1]) }).ToList();
    var free = ends.Where(e => !ends.Any(o => o.seg != e.seg && o.pt.DistanceFrom(e.pt) <= GapTol)).ToList();
    if (segs.Count == 0) { Console.WriteLine($"   SLINE {u.Handle:X} sin tramos con longitud (proxy: {string.Join(",", u.ProxyGeometries.OfType<ProxyPolyline>().Select(p => p.Points.Count + "pts"))})"); continue; }
    if (free.Count == 2) simple++; else branched++;

    // recorrido ordenado desde el primer extremo libre
    var route = new List<XYZ>();
    var used = new HashSet<int>();
    var cur = free.Count > 0 ? free[0] : ends[0];
    while (true)
    {
        used.Add(cur.seg);
        var s = segs[cur.seg];
        var ordered = cur.end == 0 ? s : Enumerable.Reverse(s).ToList();
        foreach (var p in ordered) if (route.Count == 0 || route[^1].DistanceFrom(p) > 1e-6) route.Add(p);
        var tail = route[^1];
        var next = ends.Where(e => !used.Contains(e.seg)).OrderBy(e => e.pt.DistanceFrom(tail)).FirstOrDefault();
        if (next == default || next.pt.DistanceFrom(tail) > GapTol) break;
        cur = next;
    }
    // quitar vértices colineales (los huecos quedan "puenteados")
    var clean = new List<XYZ> { route[0] };
    for (int i = 1; i < route.Count - 1; i++)
    {
        var a = clean[^1]; var b = route[i]; var c = route[i + 1];
        var cross = (b.X - a.X) * (c.Y - b.Y) - (b.Y - a.Y) * (c.X - b.X);
        if (Math.Abs(cross) > 1e-6) clean.Add(b);
    }
    clean.Add(route[^1]);
    // los puntos aislados (tramos de longitud 0) marcan el extremo real de la línea: extender si está alineado
    var dots = u.ProxyGeometries.OfType<ProxyPolyline>().Where(p => p.Points.Count >= 1 && p.Points[0].DistanceFrom(p.Points[^1]) <= 1e-6).Select(p => p.Points[0]).ToList();
    void Extend(int idx, int nb) {
        var e = clean[idx]; var n = clean[nb];
        var d = dots.Where(p => p.DistanceFrom(e) > 1e-6 && p.DistanceFrom(e) <= GapTol && Math.Abs((e.X - n.X) * (p.Y - e.Y) - (e.Y - n.Y) * (p.X - e.X)) < 1e-3 && ((p.X - e.X) * (e.X - n.X) + (p.Y - e.Y) * (e.Y - n.Y)) > 0)
            .OrderBy(p => p.DistanceFrom(e)).FirstOrDefault();
        if (d.DistanceFrom(e) > 1e-6 && d.DistanceFrom(e) <= GapTol) clean[idx] = d;
    }
    if (clean.Count >= 2) { Extend(0, 1); Extend(clean.Count - 1, clean.Count - 2); }

    string? Touch(XYZ p) => assets.Where(a => p.X >= a.MinX - 1 && p.X <= a.MaxX + 1 && p.Y >= a.MinY - 1 && p.Y <= a.MaxY + 1)
        .OrderBy(a => (a.MaxX - a.MinX) * (a.MaxY - a.MinY)).Select(a => a.Handle.ToString("X")).FirstOrDefault();
    var start = clean[0]; var end = clean[^1];
    var ts = Touch(start); var te = Touch(end);
    endsTotal += 2; if (ts != null) connected++; if (te != null) connected++;
    lines.Add(new
    {
        handle = u.Handle.ToString("X"), layer = u.Layer?.Name,
        start = new[] { Math.Round(start.X, 3), Math.Round(start.Y, 3) }, end = new[] { Math.Round(end.X, 3), Math.Round(end.Y, 3) },
        vertices = clean.Select(p => new[] { Math.Round(p.X, 3), Math.Round(p.Y, 3) }),
        unusedPieces = segs.Count - used.Count, startTouchesAsset = ts, endTouchesAsset = te
    });
}
Console.WriteLine($"SLINE: {lines.Count}  rutas simples (2 extremos)={simple}  con ramas/huecos grandes={branched}");
Console.WriteLine($"Extremos que tocan un asset (válvula/equipo): {connected}/{endsTotal}");
Console.WriteLine($"Tramos no incluidos en el recorrido: {lines.Sum(l => (int)l.GetType().GetProperty("unusedPieces")!.GetValue(l)!)}");
Console.WriteLine($"Assets con geometría: {assets.Count(a => a.N > 0)}/{assets.Count}");
var opts = new JsonSerializerOptions { WriteIndented = false };
var plain = doc.Entities.OfType<Line>().Select(l => new[] { l.StartPoint.X, l.StartPoint.Y, l.EndPoint.X, l.EndPoint.Y });
var inserts = doc.Entities.OfType<Insert>().Select(i => new { block = i.Block.Name, layer = i.Layer?.Name, x = i.InsertPoint.X, y = i.InsertPoint.Y, rot = i.Rotation, atts = i.Attributes.ToDictionary(a => a.Tag, a => a.Value) });
File.WriteAllText(args[1], JsonSerializer.Serialize(new { plain, inserts, lines, assets = assets.Select(a => new { handle = a.Handle.ToString("X"), a.Layer, bbox = new[] { a.MinX, a.MinY, a.MaxX, a.MaxY } }) }, opts));
foreach (var l in lines.Take(4)) Console.WriteLine(JsonSerializer.Serialize(l));
static class XyzExt { public static double DistanceFrom(this XYZ a, XYZ b) => Math.Sqrt((a.X - b.X) * (a.X - b.X) + (a.Y - b.Y) * (a.Y - b.Y)); }
