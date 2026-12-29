using ACadSharp;
using ACadSharp.Entities;
using ACadSharp.IO;
using ACadSharp.Tables;
using CSMath;

var path = args[0];
var notifications = new List<string>();
var config = new DwgReaderConfiguration { Failsafe = true };
CadDocument doc;
using (var reader = new DwgReader(path))
{
    reader.Configuration = config;
    reader.OnNotification += (s, e) => { if (e.NotificationType != NotificationType.None) notifications.Add($"{e.NotificationType}: {e.Message}"); };
    doc = reader.Read();
}

Console.WriteLine($"Version: {doc.Header.Version}");
Console.WriteLine($"Units (INSUNITS): {doc.Header.InsUnits}");
Console.WriteLine($"Notifications (warnings/errors): {notifications.Count}");
foreach (var g in notifications.GroupBy(n => n.Length > 90 ? n[..90] : n).OrderByDescending(g => g.Count()).Take(8))
    Console.WriteLine($"   {g.Count(),5} x {g.Key}");

Console.WriteLine($"\nLayers: {doc.Layers.Count()}");
foreach (var l in doc.Layers) Console.WriteLine($"   {l.Name}  color={l.Color}  on={l.IsOn}");

var model = doc.Entities.ToList();
Console.WriteLine($"\nModelSpace entities: {model.Count}");
foreach (var g in model.GroupBy(e => e.GetType().Name).OrderByDescending(g => g.Count()))
    Console.WriteLine($"   {g.Key,-20} {g.Count()}");

Console.WriteLine("\nEntities by layer (model space):");
foreach (var g in model.GroupBy(e => e.Layer?.Name).OrderByDescending(g => g.Count()))
    Console.WriteLine($"   {g.Key,-30} {g.Count(),6}  [{string.Join(", ", g.GroupBy(x => x.GetType().Name).Select(t => $"{t.Key}:{t.Count()}"))}]");

var userBlocks = doc.BlockRecords.Where(b => !b.Name.StartsWith("*")).ToList();
Console.WriteLine($"\nBlock definitions (non-anonymous): {userBlocks.Count}");
var inserts = model.OfType<Insert>().ToList();
foreach (var g in inserts.GroupBy(i => i.Block?.Name).OrderByDescending(g => g.Count()).Take(40))
{
    var b = g.First().Block;
    var content = b.Entities.GroupBy(e => e.GetType().Name).Select(t => $"{t.Key}:{t.Count()}");
    var attDefs = b.Entities.OfType<AttributeDefinition>().Select(a => a.Tag);
    Console.WriteLine($"   {g.Key,-35} inserts={g.Count(),4}  content=[{string.Join(", ", content)}]  attDefs=[{string.Join(",", attDefs)}]");
}

double minZ = double.MaxValue, maxZ = double.MinValue;
void Z(double z) { minZ = Math.Min(minZ, z); maxZ = Math.Max(maxZ, z); }
foreach (var e in model)
{
    switch (e)
    {
        case Line ln: Z(ln.StartPoint.Z); Z(ln.EndPoint.Z); break;
        case Insert i: Z(i.InsertPoint.Z); break;
        case LwPolyline p: Z(p.Elevation); break;
        case Circle c: Z(c.Center.Z); break;
    }
}
Console.WriteLine($"\nZ range (lines/inserts/polylines/circles): {minZ} .. {maxZ}");

try
{
    var bb = model.Select(e => { try { return (BoundingBox?)e.GetBoundingBox(); } catch { return null; } })
        .Where(b => b.HasValue && b.Value.Extent != BoundingBoxExtent.Null).Select(b => b!.Value).ToList();
    if (bb.Count > 0)
        Console.WriteLine($"Drawing extents: X {bb.Min(b => b.Min.X):F2}..{bb.Max(b => b.Max.X):F2}  Y {bb.Min(b => b.Min.Y):F2}..{bb.Max(b => b.Max.Y):F2}");
}
catch (Exception ex) { Console.WriteLine("extents err: " + ex.Message); }

Console.WriteLine("\n--- Samples ---");
foreach (var i in inserts.Take(6))
{
    var atts = string.Join("; ", i.Attributes.Select(a => $"{a.Tag}={a.Value}"));
    Console.WriteLine($"INSERT block='{i.Block?.Name}' layer={i.Layer?.Name} pos=({i.InsertPoint.X:F2},{i.InsertPoint.Y:F2},{i.InsertPoint.Z:F2}) rot={i.Rotation * 180 / Math.PI:F1} scale=({i.XScale},{i.YScale}) handle={i.Handle:X} atts=[{atts}]");
}
foreach (var l in model.OfType<Line>().Take(5))
    Console.WriteLine($"LINE layer={l.Layer?.Name} ({l.StartPoint.X:F2},{l.StartPoint.Y:F2}) -> ({l.EndPoint.X:F2},{l.EndPoint.Y:F2}) handle={l.Handle:X}");
foreach (var p in model.OfType<LwPolyline>().Take(4))
    Console.WriteLine($"LWPOLYLINE layer={p.Layer?.Name} verts={p.Vertices.Count} closed={p.IsClosed} first=({p.Vertices[0].Location.X:F2},{p.Vertices[0].Location.Y:F2})");
foreach (var t in model.OfType<TextEntity>().Take(8))
    Console.WriteLine($"TEXT layer={t.Layer?.Name} '{t.Value}' at ({t.InsertPoint.X:F2},{t.InsertPoint.Y:F2})");
foreach (var t in model.OfType<MText>().Take(8))
    Console.WriteLine($"MTEXT layer={t.Layer?.Name} '{(t.Value.Length > 80 ? t.Value[..80] : t.Value)}' at ({t.InsertPoint.X:F2},{t.InsertPoint.Y:F2})");

var texts = model.OfType<TextEntity>().Select(t => t.Value).Concat(model.OfType<MText>().Select(t => t.Value))
    .Concat(inserts.SelectMany(i => i.Attributes.Select(a => a.Value))).Where(s => !string.IsNullOrWhiteSpace(s)).Distinct().Take(60);
Console.WriteLine("\nDistinct text/attribute values (first 60):");
Console.WriteLine("   " + string.Join(" | ", texts));

Console.WriteLine($"\nLayouts: {string.Join(", ", doc.Layouts.Select(l => l.Name))}");
Console.WriteLine($"PaperSpace entities: {doc.PaperSpace?.Entities.Count() ?? 0}");
