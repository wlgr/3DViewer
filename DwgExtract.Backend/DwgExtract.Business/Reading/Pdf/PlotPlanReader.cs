using System.Text.RegularExpressions;
using ACadSharp;
using ACadSharp.Entities;
using ACadSharp.Tables;
using CSMath;
using DwgExtract.Business.Abstractions;
using DwgExtract.Business.Geometry;
using DwgExtract.Business.Options;
using UglyToad.PdfPig.Content;
using UglyToad.PdfPig.Core;
using UglyToad.PdfPig.Graphics;

namespace DwgExtract.Business.Reading.Pdf;

/// <summary>Un equipo de la planta: su tag, la huella que ocupa, cómo se dedujo si no es de un contorno propio y la zona clasificada donde está (0 = ninguna).</summary>
public sealed record PlotEquipment(string Tag, Bounds2 Box, bool IsRound, string? Footprint, int Division);

/// <summary>
/// Plano de planta exportado de AutoCAD con sus capas y sus tags como texto real (áreas clasificadas, plot plan). No es un
/// diagrama: no hay símbolos repetidos ni red de tuberías. Cada equipo sale de su tag, que lleva una línea guía hasta él o
/// está escrito encima; el resto del dibujo queda como fondo y los achurados de las áreas clasificadas en su propia capa.
/// </summary>
public sealed class PlotPlanReader(DwgExtractOptions options)
{
    public const string DrawingLayer = "PLANTA Dibujo", EquipmentLayer = "PLANTA Equipos", TextLayer = "PLANTA Textos", ZoneLayerPrefix = "ZONA Division ";
    /// <summary>Comienzo del nombre de los grupos: el frontend propone la figura según el tipo que sigue.</summary>
    public const string GroupPrefix = "Planta - ";
    public const string ZoneAttribute = "AREA CLASIFICADA";

    /// <summary>Atributo HUELLA: tamaño genérico, uno de una fila de contornos iguales o repartido junto al tag de la lista.</summary>
    public const string Approximate = "aproximada", ListRow = "estimada (fila de la lista)", ListSpread = "estimada (repartida junto al tag)";

    private const int MinLayers = 5, MinTags = 10;
    /// <summary>Trazos del fondo que se envían al visor: los más largos (vías, tuberías, contornos).</summary>
    private const int MaxDrawingSegments = 15_000;

    private static readonly Regex ZoneLayer = new(@"DIV\w*[\s._-]*([12])\s*$", RegexOptions.IgnoreCase);
    /// <summary>Capas de rótulos, cotas y detalles: no son la planta.</summary>
    private static readonly Regex NoteLayer = new(@"text|^rot-|dim|cota|tabla|figura|cont-fig|detalle|hatch|achurad|clasific|areas", RegexOptions.IgnoreCase);

    /// <summary>Tipos de equipo por la letra del tag. Hay campos que anteponen una A a todos (ATK, AP, ASEP).</summary>
    private static readonly Dictionary<string, string> Kinds = new()
    {
        ["TK"] = "Tanque", ["T"] = "Tanque", ["P"] = "Bomba", ["SEP"] = "Separador", ["V"] = "Vasija", ["ET"] = "Tratador", ["CT"] = "Tratador",
        ["H"] = "Calentador", ["E"] = "Intercambiador", ["TEA"] = "Tea", ["F"] = "Filtro", ["MZ"] = "Mezclador",
    };

    /// <summary>¿Es una planta? Capas, tags como texto real y zonas clasificadas o muchísimos trazos.</summary>
    public bool Matches(Page page)
    {
        if (page.Paths.Count == 0) return false;
        var layers = page.GetOptionalContents().Keys.ToList();
        if (layers.Count < MinLayers || (page.Paths.Count < options.PdfPlotPlanMinPaths && !layers.Any(ZoneLayer.IsMatch))) return false;
        var tag = new Regex(options.PdfTagPattern);
        return PdfPageReader.Texts(page).SelectMany(t => TagText.Find(t.Text, tag)).Distinct().Count() >= MinTags;
    }

    public DwgReadResult Read(Page page, int pageCount)
    {
        var u = Math.Max(page.Width, page.Height) / 1224;
        var pattern = new Regex(options.PdfTagPattern);
        var texts = PdfPageReader.Texts(page);
        var labels = texts.Select(t => (text: t, tags: TagText.Find(t.Text, pattern))).Where(l => l.tags.Count > 0).ToList();

        // La vista en planta es la zona de los tags: las figuras de detalle, las notas y el rótulo no tienen
        var region = Expand(labels.Select(l => l.text.Box).Aggregate((a, b) => a.Union(b)), 60 * u);
        var (drawing, circles, zones) = Collect(page, region);
        var equipment = Locate(labels, drawing, circles, zones, u);

        var document = Build(drawing, zones, equipment, texts.Where(t => region.Contains(t.Box.Center)), u);
        var approximate = equipment.Count(e => e.Footprint == Approximate);
        var listed = equipment.Count(e => e.Footprint is ListRow or ListSpread);
        var notes = new List<string>
        {
            $"Leído como plano de planta: {equipment.Count} equipos ubicados por su tag. No hay red de tuberías ni sentido de flujo.",
            "Las figuras son una ayuda visual: el tamaño, la orientación y el tipo de cada equipo se dedujeron del plano. Revíselos.",
        };
        if (approximate > 0) notes.Add($"{approximate} equipos sin un contorno claro quedaron con un tamaño genérico junto a su tag (atributo HUELLA = aproximada).");
        if (listed > 0) notes.Add($"{listed} equipos vienen de tags en lista (AP-7403A/B/C/D): su posición es estimada, y también a cuál corresponde cada letra (atributo HUELLA).");
        if (zones.Count > 0) notes.Add("Las áreas clasificadas se copian del achurado del plano; para decisiones de seguridad use siempre el plano original.");
        if (drawing.Count > MaxDrawingSegments) notes.Add($"El fondo muestra los {MaxDrawingSegments:N0} trazos más largos de {drawing.Count:N0}.");
        if (pageCount > 1) notes.Add($"El PDF tiene {pageCount} páginas: se leyó solo la {page.Number}, la que tiene más dibujo.");
        return new DwgReadResult(document, notes) { Producer = "PDF plano de planta", IsPlotPlan = true };
    }

    // ---------- Trazos por capa

    private static (List<Segment2> Drawing, List<(Vec2 Center, double Radius)> Circles, List<(int Division, Segment2 Segment)> Zones) Collect(Page page, Bounds2 region)
    {
        var layered = new HashSet<PdfPath>(ReferenceEqualityComparer.Instance);
        var drawing = new List<Segment2>();
        var zones = new List<(int, Segment2)>();
        var arcs = new Dictionary<(long, long, long), (Vec2 center, double radius, double angle)>();
        var seen = new HashSet<(int, long, long, long, long)>();

        void Add(PdfPath path, int division)
        {
            if (path.IsClipping || !path.IsStroked) return;
            foreach (var subpath in path)
            {
                if (division == 0) foreach (var c in subpath.Commands.OfType<PdfSubpath.CubicBezierCurve>()) AddArc(c);
                var points = PdfPageReader.Points(subpath);
                for (var i = 1; i < points.Count; i++)
                {
                    var (a, b) = (points[i - 1], points[i]);
                    if (a.DistanceTo(b) < 0.02 || !region.Contains(a) || !region.Contains(b)) continue;
                    var (p, q) = (PdfPageReader.Key(a), PdfPageReader.Key(b));
                    if (p.CompareTo(q) > 0) (p, q) = (q, p);
                    if (!seen.Add((division, p.Item1, p.Item2, q.Item1, q.Item2))) continue;
                    if (division == 0) drawing.Add(new Segment2(a, b));
                    else zones.Add((division, new Segment2(a, b)));
                }
            }
        }

        // Un círculo llega como varias curvas con el mismo centro y radio
        void AddArc(PdfSubpath.CubicBezierCurve c)
        {
            var (p0, p1, p2, p3) = (V(c.StartPoint), V(c.FirstControlPoint), V(c.SecondControlPoint), V(c.EndPoint));
            var middle = p0 * 0.125 + p1 * 0.375 + p2 * 0.375 + p3 * 0.125;
            if (CircleOf(p0, middle, p3) is not { } circle || !region.Contains(circle.center)) return;
            var angle = 2 * Math.Asin(Math.Min(1, p0.DistanceTo(p3) / 2 / circle.radius));
            var key = ((long)Math.Round(circle.center.X * 2), (long)Math.Round(circle.center.Y * 2), (long)Math.Round(circle.radius * 2));
            arcs[key] = (circle.center, circle.radius, arcs.GetValueOrDefault(key).angle + angle);
        }

        foreach (var (name, contents) in page.GetOptionalContents())
        {
            var division = ZoneLayer.Match(name) is { Success: true } m ? int.Parse(m.Groups[1].Value) : 0;
            var skip = division == 0 && NoteLayer.IsMatch(name);
            foreach (var path in contents.SelectMany(c => c.MarkedContent.Paths))
                if (layered.Add(path) && !skip) Add(path, division);
        }
        foreach (var path in page.Paths) if (!layered.Contains(path)) Add(path, 0);

        return (drawing, arcs.Values.Where(a => a.angle >= 1.6 * Math.PI).Select(a => (a.center, a.radius)).ToList(), zones);

        static Vec2 V(PdfPoint p) => new(p.X, p.Y);
    }

    private static (Vec2 center, double radius)? CircleOf(Vec2 a, Vec2 b, Vec2 c)
    {
        var (p, q) = (b - a, c - a);
        var d = 2 * Vec2.Cross(p, q);
        if (Math.Abs(d) < 1e-6) return null;
        var (pp, qq) = (Vec2.Dot(p, p), Vec2.Dot(q, q));
        var o = new Vec2((q.Y * pp - p.Y * qq) / d, (p.X * qq - q.X * pp) / d);
        return (a + o, new Vec2(0, 0).DistanceTo(o));
    }

    // ---------- Equipos

    private static List<PlotEquipment> Locate(
        List<(PlanText text, IReadOnlyList<string> tags)> labels, List<Segment2> drawing, List<(Vec2 Center, double Radius)> circles,
        List<(int Division, Segment2 Segment)> zones, double u)
    {
        var longGrid = new SpatialGrid<int>(15 * u);
        for (var i = 0; i < drawing.Count; i++) if (drawing[i].Length > 3 * u) longGrid.Add(BoxOf(drawing[i]), i);
        var anchors = labels.Select(l => Leader(l.text, drawing, longGrid)).ToList();
        var points = labels.Select((l, i) => anchors[i]?.point ?? l.text.Box.Center).ToList();

        var shapes = Shapes(drawing, anchors.Where(a => a is not null).Select(a => a!.Value.segment).ToHashSet(), u);
        shapes.AddRange(circles.Where(c => c.Radius >= 1.2 * u && c.Radius <= 40 * u)
            .Select(c => (new Bounds2(c.Center.X - c.Radius, c.Center.Y - c.Radius, c.Center.X + c.Radius, c.Center.Y + c.Radius), true)));
        var shapeGrid = new SpatialGrid<int>(15 * u);
        for (var i = 0; i < shapes.Count; i++) shapeGrid.Add(shapes[i].Box, i);
        var rows = Rows(shapes.Select(s => s.Box).ToList(), u);
        var zoneGrid = new SpatialGrid<int>(15 * u);
        for (var i = 0; i < zones.Count; i++) zoneGrid.Add(BoxOf(zones[i].Segment), i);

        var result = new List<PlotEquipment>();
        var done = new HashSet<string>();
        // Un tag escrito dos veces es el mismo equipo: vale el que tiene línea guía
        foreach (var i in Enumerable.Range(0, labels.Count).OrderBy(i => anchors[i] is null))
        {
            var (label, tags) = labels[i];
            var fresh = tags.Where(done.Add).ToList();
            if (fresh.Count == 0) continue;
            var (code, kind) = KindOf(fresh[0]);
            var tank = kind == "Tanque";
            var others = points.Where((_, j) => j != i && !labels[j].tags.Intersect(tags).Any()).ToList();
            bool Fits((Bounds2 Box, bool IsRound) s) =>
                s.Box.Size <= (s.IsRound && tank ? 80 : 30) * u && s.Box.Size >= 2.5 * u && Math.Min(s.Box.Width, s.Box.Height) >= 1.2 * u
                // La huella de un solo equipo no contiene el punto de otro (un dique o una placa con varios) ni es la de otro
                && !others.Any(p => s.Box.Contains(p)) && !result.Any(r => Overlap(r.Box, s.Box) > 0.5);
            // El tag de un tanque va dentro de su círculo o pegado a él: se busca desde el tag, no desde una línea cercana
            var best = (tank ? NearestRound(label.Box.Center) : null)
                ?? (anchors[i] is { } leader ? OnLeader(label, leader.point, leader.start) : Nearest(points[i]));
            var half = 2.5 * u;
            var p0 = points[i];
            var box = best?.Box ?? new Bounds2(p0.X - half, p0.Y - half, p0.X + half, p0.Y + half);

            (Bounds2 Box, bool IsRound)? NearestRound(Vec2 p) => shapeGrid.Query(p, 15 * u).Select(x => shapes[x.item])
                .Where(s => s.IsRound && s.Box.Size >= 5 * u && Fits(s))
                .OrderBy(s => Math.Round(Distance(p, s.Box) / (2 * u))).ThenByDescending(s => s.Box.Area)
                .Select(s => ((Bounds2, bool)?)s).FirstOrDefault();

            (Bounds2 Box, bool IsRound)? Nearest(Vec2 p) => shapeGrid.Query(p, 7 * u).Select(x => shapes[x.item]).Where(Fits)
                .OrderBy(s => Math.Round(Distance(p, s.Box) / (2 * u))).ThenByDescending(s => s.Box.Area)
                .Select(s => ((Bounds2, bool)?)s).FirstOrDefault();

            // La guía sigue el eje del equipo: su huella está centrada en ella, no como los tramos de tubería que cruza. Un
            // equipo puede tener varios contornos sueltos (cuerpo, tapas): se unen los centrados que se tocan
            (Bounds2 Box, bool IsRound)? OnLeader(PlanText text, Vec2 end, Vec2 start)
            {
                var vertical = text.Rotation != 0;
                double Offset(Bounds2 b) => vertical ? Math.Abs(b.Center.X - end.X) / b.Width : Math.Abs(b.Center.Y - end.Y) / b.Height;
                var half = new Vec2((start.X + end.X) / 2, (start.Y + end.Y) / 2);
                var reach = new Bounds2(Math.Min(half.X, end.X) - 1.5 * u, Math.Min(half.Y, end.Y) - 1.5 * u, Math.Max(half.X, end.X) + 1.5 * u, Math.Max(half.Y, end.Y) + 1.5 * u);
                var centered = shapeGrid.Query(reach.Center, reach.Size / 2).Select(x => shapes[x.item])
                    .Where(s => Touches(s.Box, reach) && Fits(s) && Offset(s.Box) <= 0.2).OrderByDescending(s => s.Box.Area).ToList();
                if (centered.Count == 0) return null;
                var whole = centered[0];
                for (var grown = true; grown;)
                {
                    grown = false;
                    foreach (var (near, _) in shapeGrid.Query(whole.Box.Center, whole.Box.Size / 2 + 0.5 * u).ToList())
                    {
                        if (!Touches(near, Expand(whole.Box, 0.5 * u)) || Offset(near) > 0.2) continue;
                        var joined = (Box: whole.Box.Union(near), IsRound: false);
                        if (joined.Box.Area <= 1.02 * whole.Box.Area || Offset(joined.Box) > 0.2 || !Fits(joined)) continue;
                        whole = joined;
                        grown = true;
                    }
                }
                return whole;
            }
            if (fresh.Count == 1)
            {
                Add(fresh[0], box, best?.IsRound ?? false, best is null ? Approximate : null);
                continue;
            }
            // Una lista ("AP-7403A/B/C/D") es un equipo por tag: la fila de contornos iguales más cercana o, si no hay, repartidos
            var row = rows.Where(x => x.Count == fresh.Count && x.All(b => Fits((b, false))))
                .Select(x => (boxes: x, distance: x.Min(b => Distance(label.Box.Center, b))))
                .Where(x => x.distance <= 40 * u).OrderBy(x => Math.Round(x.distance / (5 * u))).ThenByDescending(x => x.boxes[0].Area)
                .Select(x => x.boxes).FirstOrDefault();
            var places = row ?? Spread(box, fresh.Count);
            for (var k = 0; k < fresh.Count; k++) Add(fresh[k], places[k], false, row is null ? ListSpread : ListRow);

            void Add(string tag, Bounds2 at, bool isRound, string? footprint) =>
                result.Add(new PlotEquipment(tag, at, isRound, footprint, DivisionAt(at, zones, zoneGrid)));

            // Uno al lado del otro, con el punto de la lista en el centro
            List<Bounds2> Spread(Bounds2 around, int count) => Enumerable.Range(0, count).Select(k =>
            {
                var x = around.Center.X + (k - (count - 1) / 2.0) * 6 * u;
                return new Bounds2(x - half, around.Center.Y - half, x + half, around.Center.Y + half);
            }).ToList();
        }
        return result;
    }

    /// <summary>Línea guía: una recta paralela al texto que pasa junto a él y sigue de largo; su otro extremo está en el equipo.</summary>
    private static (Vec2 point, Vec2 start, int segment)? Leader(PlanText text, List<Segment2> drawing, SpatialGrid<int> grid)
    {
        var vertical = text.Rotation != 0;
        var h = text.Height;
        var (from, to) = vertical ? (text.Box.MinY, text.Box.MaxY) : (text.Box.MinX, text.Box.MaxX);
        (Vec2 point, Vec2 start, int segment)? best = null;
        var bestReach = 2 * h;
        foreach (var (_, i) in grid.Query(text.Box.Center, text.Box.Size / 2 + h))
        {
            var s = drawing[i];
            var (along, across) = vertical ? (Math.Abs(s.B.Y - s.A.Y), Math.Abs(s.B.X - s.A.X)) : (Math.Abs(s.B.X - s.A.X), Math.Abs(s.B.Y - s.A.Y));
            if (across > 0.03 * along || s.Length > 60 * h / 2) continue;
            var offset = vertical ? Math.Abs((s.A.X + s.B.X) / 2 - text.Box.Center.X) : Math.Abs((s.A.Y + s.B.Y) / 2 - text.Box.Center.Y);
            if (offset > 1.3 * h) continue;
            var (lowEnd, highEnd) = (vertical ? s.A.Y <= s.B.Y : s.A.X <= s.B.X) ? (s.A, s.B) : (s.B, s.A);
            var (low, high) = vertical ? (lowEnd.Y, highEnd.Y) : (lowEnd.X, highEnd.X);
            if (high < from - h || low > to + h) continue;
            var (before, after) = (from - low, high - to);
            // Una vía o una tubería sigue por los dos lados
            if (Math.Min(before, after) > 1.5 * h) continue;
            if (Math.Max(before, after) <= bestReach) continue;
            bestReach = Math.Max(before, after);
            best = before > after ? (lowEnd, highEnd, i) : (highEnd, lowEnd, i);
        }
        return best;
    }

    /// <summary>Contornos del dibujo: trazos cortos unidos por sus extremos (los largos son vías, diques y tuberías).</summary>
    private static List<(Bounds2 Box, bool IsRound)> Shapes(List<Segment2> drawing, HashSet<int> leaders, double u)
    {
        var ids = new Dictionary<(long, long), int>();
        int NodeOf(Vec2 p)
        {
            var key = ((long)Math.Round(p.X / (0.1 * u)), (long)Math.Round(p.Y / (0.1 * u)));
            if (!ids.TryGetValue(key, out var id)) ids[key] = id = ids.Count;
            return id;
        }
        var kept = Enumerable.Range(0, drawing.Count).Where(i => drawing[i].Length <= 25 * u && !leaders.Contains(i)).ToList();
        var ends = kept.Select(i => (a: NodeOf(drawing[i].A), b: NodeOf(drawing[i].B))).ToList();
        var union = new UnionFind(ids.Count);
        foreach (var (a, b) in ends) union.Union(a, b);
        var boxes = new Dictionary<int, Bounds2>();
        for (var k = 0; k < kept.Count; k++)
        {
            var root = union.Find(ends[k].a);
            var box = BoxOf(drawing[kept[k]]);
            boxes[root] = boxes.TryGetValue(root, out var b) ? b.Union(box) : box;
        }
        return boxes.Values.Where(b => b.Size >= 2.5 * u && b.Size <= 80 * u).Select(b => (b, false)).ToList();
    }

    /// <summary>
    /// Filas y columnas de tres o más contornos iguales, alineados y a la misma distancia: un banco de bombas o de filtros.
    /// De izquierda a derecha o de arriba hacia abajo, que es como se leen los tags de una lista.
    /// </summary>
    private static List<List<Bounds2>> Rows(List<Bounds2> shapes, double u)
    {
        var rows = new List<List<Bounds2>>();
        var candidates = shapes.Where(b => b.Size is var size && size <= 30 * u && size >= 2.5 * u && Math.Min(b.Width, b.Height) >= 1.5 * u).ToList();
        foreach (var horizontal in new[] { true, false })
        {
            double Along(Bounds2 b) => horizontal ? b.Center.X : -b.Center.Y;
            double Across(Bounds2 b) => horizontal ? b.Center.Y : b.Center.X;
            bool Same(Bounds2 a, Bounds2 b) => Math.Abs(a.Width - b.Width) <= 0.1 * a.Width + 0.1 * u && Math.Abs(a.Height - b.Height) <= 0.1 * a.Height + 0.1 * u
                && Math.Abs(Across(a) - Across(b)) <= 0.5 * u;
            var grid = new SpatialGrid<int>(15 * u);
            for (var i = 0; i < candidates.Count; i++) grid.Add(candidates[i].Center, i);
            int? Next(int i) => grid.Query(candidates[i].Center, 40 * u).Select(x => x.item)
                .Where(j => Along(candidates[j]) - Along(candidates[i]) > 0.5 * u && Same(candidates[i], candidates[j]))
                .OrderBy(j => Along(candidates[j])).Select(j => (int?)j).FirstOrDefault();
            var next = Enumerable.Range(0, candidates.Count).Select(Next).ToList();
            var followed = next.OfType<int>().ToHashSet();
            foreach (var start in Enumerable.Range(0, candidates.Count).Where(i => !followed.Contains(i)))
            {
                var row = new List<Bounds2>();
                for (int? i = start; i is { } k; i = next[k]) row.Add(candidates[k]);
                if (row.Count < 3) continue;
                var gaps = row.Zip(row.Skip(1), (a, b) => Along(b) - Along(a)).ToList();
                if (gaps.Max() <= 1.15 * gaps.Min()) rows.Add(row);
            }
        }
        return rows;
    }

    /// <summary>Zona cuyo achurado cruza el centro del equipo; si están las dos, la más exigente.</summary>
    private static int DivisionAt(Bounds2 box, List<(int Division, Segment2 Segment)> zones, SpatialGrid<int> grid)
    {
        var radius = Math.Max(Math.Min(box.Width, box.Height) / 2, 1);
        return grid.Query(box.Center, radius).Select(x => zones[x.item])
            .Where(z => Vec2.DistanceToSegment(box.Center, z.Segment.A, z.Segment.B) <= radius)
            .Select(z => z.Division).DefaultIfEmpty(0).Order().FirstOrDefault(d => d > 0);
    }

    /// <summary>"ATK-7401A" → (ATK, Tanque); un código desconocido no tiene tipo.</summary>
    public static (string Code, string? Kind) KindOf(string tag)
    {
        var code = Regex.Match(tag, @"[A-Z]+").Value;
        return (code, Kinds.GetValueOrDefault(code) ?? (code.Length > 1 && code[0] == 'A' ? Kinds.GetValueOrDefault(code[1..]) : null));
    }

    // ---------- Documento

    private static CadDocument Build(List<Segment2> drawing, List<(int Division, Segment2 Segment)> zones, List<PlotEquipment> equipment, IEnumerable<PlanText> texts, double u)
    {
        var document = new CadDocument();
        document.Header.ProxyGraphics = true;
        Layer LayerOf(string name, Color? color = null)
        {
            if (document.Layers.TryGetValue(name, out var layer)) return layer;
            document.Layers.Add(layer = new Layer(name) { Color = color ?? new Color(8) });
            return layer;
        }

        var round = equipment.GroupBy(e => KindOf(e.Tag).Code).Where(g => 2 * g.Count(e => e.IsRound) > g.Count()).Select(g => g.Key).ToHashSet();
        foreach (var e in equipment)
        {
            var (code, kind) = KindOf(e.Tag);
            // La huella es un cuadrado o un círculo de lado 1 escalado: así los del mismo tipo son un solo grupo
            var name = GroupPrefix + (kind is null ? code : $"{kind} ({code})");
            if (!document.BlockRecords.TryGetValue(name, out var block))
            {
                block = new BlockRecord(name);
                if (round.Contains(code)) block.Entities.Add(new Circle { Radius = 0.5 });
                else
                {
                    XYZ[] c = [new(-0.5, -0.5, 0), new(0.5, -0.5, 0), new(0.5, 0.5, 0), new(-0.5, 0.5, 0)];
                    for (var i = 0; i < 4; i++) block.Entities.Add(new Line { StartPoint = c[i], EndPoint = c[(i + 1) % 4] });
                }
                document.BlockRecords.Add(block);
            }
            // El lado largo del equipo es el eje X de la figura
            var turned = e.Box.Height > 1.05 * e.Box.Width;
            var insert = new Insert(block)
            {
                InsertPoint = P(e.Box.Center), Rotation = turned ? Math.PI / 2 : 0, Layer = LayerOf(EquipmentLayer, new Color(4)),
                XScale = Math.Max(e.Box.Width, e.Box.Height), YScale = e.IsRound ? e.Box.Size : Math.Min(e.Box.Width, e.Box.Height),
            };
            insert.Attributes.Add(new AttributeEntity { Tag = "TAG", Value = e.Tag, Height = 0 });
            insert.Attributes.Add(new AttributeEntity { Tag = ZoneAttribute, Value = e.Footprint == ListSpread ? "Por confirmar" : e.Division == 0 ? "Sin achurado detectado" : $"Clase I, División {e.Division}", Height = 0 });
            if (e.Footprint is not null) insert.Attributes.Add(new AttributeEntity { Tag = "HUELLA", Value = e.Footprint, Height = 0 });
            document.Entities.Add(insert);
        }

        foreach (var s in drawing.OrderByDescending(s => s.Length).Take(MaxDrawingSegments))
            document.Entities.Add(new Line { StartPoint = P(s.A), EndPoint = P(s.B), Layer = LayerOf(DrawingLayer) });
        foreach (var (division, s) in zones)
            document.Entities.Add(new Line { StartPoint = P(s.A), EndPoint = P(s.B), Layer = LayerOf(ZoneLayerPrefix + division, new Color(division == 1 ? (short)1 : (short)5)) });
        foreach (var t in texts)
            document.Entities.Add(new TextEntity
            {
                Value = t.Text, Height = Math.Max(t.Height, 0.1), Rotation = t.Rotation, Layer = LayerOf(TextLayer),
                InsertPoint = t.Rotation == 0 ? new XYZ(t.Box.MinX, t.Box.MinY, 0) : new XYZ(t.Box.MaxX, t.Box.MinY, 0),
            });
        return document;

        static XYZ P(Vec2 p) => new(p.X, p.Y, 0);
    }

    private static Bounds2 BoxOf(Segment2 s) => new(Math.Min(s.A.X, s.B.X), Math.Min(s.A.Y, s.B.Y), Math.Max(s.A.X, s.B.X), Math.Max(s.A.Y, s.B.Y));
    private static bool Touches(Bounds2 a, Bounds2 b) => a.MinX <= b.MaxX && b.MinX <= a.MaxX && a.MinY <= b.MaxY && b.MinY <= a.MaxY;
    /// <summary>Área común respecto a la unión (1 = la misma caja).</summary>
    private static double Overlap(Bounds2 a, Bounds2 b)
    {
        var common = Math.Max(0, Math.Min(a.MaxX, b.MaxX) - Math.Max(a.MinX, b.MinX)) * Math.Max(0, Math.Min(a.MaxY, b.MaxY) - Math.Max(a.MinY, b.MinY));
        return common / Math.Max(a.Area + b.Area - common, 1e-9);
    }
    private static Bounds2 Expand(Bounds2 b, double m) => new(b.MinX - m, b.MinY - m, b.MaxX + m, b.MaxY + m);
    private static double Distance(Vec2 p, Bounds2 b) =>
        Math.Sqrt(Math.Pow(Math.Max(0, Math.Max(b.MinX - p.X, p.X - b.MaxX)), 2) + Math.Pow(Math.Max(0, Math.Max(b.MinY - p.Y, p.Y - b.MaxY)), 2));
}
