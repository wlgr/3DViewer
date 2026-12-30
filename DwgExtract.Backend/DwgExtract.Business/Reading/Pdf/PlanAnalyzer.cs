using DwgExtract.Business.Abstractions;
using DwgExtract.Business.Geometry;

namespace DwgExtract.Business.Reading.Pdf;

/// <summary>Símbolo del plano: un contorno pequeño con todo lo que lleva dentro.</summary>
public sealed record PlanSymbol(List<Segment2> Segments, Bounds2 Box);

/// <summary>Número de corriente: el rombo con texto que se apoya en una tubería.</summary>
public sealed record PlanStream(string Text, Vec2 Center, double TextHeight, double PipeRotation);

/// <summary>Un plano ya separado en lo que es cada trazo.</summary>
public sealed class PlanContent
{
    public List<List<Vec2>> Pipes { get; } = [];
    public List<PlanSymbol> Symbols { get; } = [];
    public List<PlanStream> Streams { get; } = [];
    /// <summary>Puntas de flecha del proceso (sin las del cajetín).</summary>
    public List<Vec2[]> Arrows { get; } = [];
    public List<PlanText> Texts { get; } = [];
    /// <summary>Trazos que no son tubería ni símbolo, por capa.</summary>
    public List<(string Layer, Segment2 Segment)> Lines { get; } = [];
    public int UnreadGlyphs { get; set; }
}

/// <summary>
/// Separa los trazos de un PDF, que no trae bloques ni capas, solo por su geometría:
/// <list type="number">
/// <item>el marco y el cajetín: rectas que recorren casi toda la hoja;</item>
/// <item>las letras: grupos pequeños de trazos que no tocan nada más (van al OCR);</item>
/// <item>los símbolos: contornos cerrados pequeños, con curvas o diagonales, o rectángulos limpios;</item>
/// <item>las tuberías: las rectas que quedan, unidas en sus esquinas y a través de los cortes de cruce.</item>
/// </list>
/// Las medidas son proporcionales a la hoja (en puntos de una hoja de 1224, tamaño B).
/// </summary>
public sealed class PlanAnalyzer(PdfPageContent page, ITextRecognizer recognizer)
{
    public const string FrameLayer = "PDF Marco", TitleLayer = "PDF Cajetin", NotesLayer = "PDF Anotaciones", UnreadLayer = "PDF Texto sin leer",
        DashedLayer = "PDF Trazos sueltos", StreamLayer = "PDF Corrientes";

    /// <summary>Unidad: 1 punto en una hoja de 1224 de lado mayor.</summary>
    private readonly double _u = Math.Max(page.Width, page.Height) / 1224;
    private double Tolerance => 0.16 * _u;
    /// <summary>Separación máxima entre dos trazos que se dibujaron unidos (la tapa de un tanque y su cuerpo).</summary>
    private double JoinTolerance => 0.3 * _u;
    private double Touch => 0.45 * _u;
    private double MaxGlyph => 11 * _u;
    private double MaxSymbol => 98 * _u;
    private double MaxCrossingGap => 14 * _u;

    private readonly PlanContent _result = new();
    private IReadOnlyList<Vec2[]> _arrows = page.Arrows;
    private readonly List<List<Segment2>> _unread = [];
    /// <summary>Trazos de cada texto leído por OCR.</summary>
    private readonly Dictionary<PlanText, List<Segment2>> _strokes = new(ReferenceEqualityComparer.Instance);

    public PlanContent Analyze()
    {
        var segments = SplitGlyphs(RemoveFrame(page.Segments));
        segments = RemoveClouds(segments);
        var graph = new PlanarGraph(segments, JoinTolerance);
        var clusters = Symbols(graph, segments, out var free);
        SplitStreams(clusters);
        _result.UnreadGlyphs = _unread.Count;
        _result.Lines.AddRange(_unread.SelectMany(g => g).Select(s => (UnreadLayer, s)));
        Pipes(graph, free);
        LocateStreams();
        _result.Arrows.AddRange(_arrows);
        return _result;
    }

    // ---------- 1. Marco y cajetín

    private List<Segment2> RemoveFrame(IReadOnlyList<Segment2> all)
    {
        var horizontal = all.Where(s => IsHorizontal(s) && s.Length >= 0.7 * page.Width).ToList();
        var vertical = all.Where(s => IsVertical(s) && s.Length >= 0.7 * page.Height).ToList();
        if (horizontal.Count < 2 || vertical.Count < 2) return all.ToList();
        var frame = PlanTextReader.BoxOf(horizontal.Concat(vertical));
        if (frame.Width < 0.7 * page.Width || frame.Height < 0.7 * page.Height) return all.ToList();

        // Cajetín: debajo de la recta de lado a lado más alta del tercio inferior
        var title = horizontal.Where(s => s.Length >= 0.97 * frame.Width && s.A.Y > frame.MinY + 0.02 * frame.Height && s.A.Y < frame.MinY + 0.35 * frame.Height)
            .Select(s => (double?)s.A.Y).Max() ?? frame.MinY;
        var border = 1.5 * _u;
        _arrows = page.Arrows.Where(a => a.All(p => p.Y > title + border && frame.Contains(p, -border))).ToList();
        var kept = new List<Segment2>();
        foreach (var s in all)
        {
            var box = PlanTextReader.BoxOf([s]);
            if (box.MinX <= frame.MinX + border || box.MaxX >= frame.MaxX - border || box.MaxY >= frame.MaxY - border || box.MinY <= frame.MinY + border)
                _result.Lines.Add((FrameLayer, s));
            else if (box.Center.Y <= title + border) _result.Lines.Add((TitleLayer, s));
            else kept.Add(s);
        }
        return kept;
    }

    // ---------- 2. Letras

    private List<Segment2> SplitGlyphs(List<Segment2> segments)
    {
        var groups = Connected(segments, Tolerance);
        var large = new List<Segment2>();
        var small = new List<List<Segment2>>();
        foreach (var g in groups)
            if (PlanTextReader.BoxOf(g).Size <= MaxGlyph) small.Add(g);
            else large.AddRange(g);

        // Un grupo pequeño que toca un trazo grande es del dibujo (una válvula en su tubería), no una letra
        var grid = GridOf(large);
        var ends = new SpatialGrid<int>(10 * _u);
        for (var i = 0; i < large.Count; i++) { ends.Add(large[i].A, 2 * i); ends.Add(large[i].B, 2 * i + 1); }
        bool Anchored(List<Segment2> g)
        {
            if (g.SelectMany(s => new[] { s.A, s.B }).Any(p => grid.Query(p, Touch).Any(x => Vec2.DistanceToSegment(p, large[x.item].A, large[x.item].B) <= Touch)))
                return true;
            var box = PlanTextReader.BoxOf(g);
            return ends.Query(box.Center, box.Size / 2 + Touch)
                .Any(x => g.Any(s => Vec2.DistanceToSegment(x.item % 2 == 0 ? large[x.item / 2].A : large[x.item / 2].B, s.A, s.B) <= Touch));
        }

        var glyphs = new List<List<Segment2>>();
        var boxes = small.Select(PlanTextReader.BoxOf).ToList();
        var centers = new SpatialGrid<int>(MaxGlyph);
        for (var i = 0; i < small.Count; i++) centers.Add(boxes[i].Center, i);
        // Un círculo o un rombo con texto adentro es un símbolo, no una letra
        bool Encloses(int i) => boxes[i].Size > 0.4 * MaxGlyph && centers.Query(boxes[i].Center, boxes[i].Size / 2).Any(x => x.item != i && Inside(boxes[x.item], boxes[i], 0));
        var drawing = new List<Segment2>();
        for (var i = 0; i < small.Count; i++)
            if (Anchored(small[i]) || Encloses(i)) drawing.AddRange(small[i]);
            else glyphs.Add(small[i]);
        large.AddRange(drawing);

        var (texts, read) = PlanTextReader.Read(glyphs, Enumerable.Range(0, small.Count).Where(Encloses).Select(i => boxes[i]).ToList(), recognizer);
        _result.Texts.AddRange(page.Texts);
        foreach (var (text, strokes) in texts)
        {
            _result.Texts.Add(text);
            _strokes[text] = strokes.SelectMany(i => glyphs[i]).ToList();
        }
        // Lo que no se leyó y no parece parte de un renglón vuelve al dibujo (las piezas de una bomba)
        var glyphBoxes = glyphs.Select(PlanTextReader.BoxOf).ToList();
        var letters = new SpatialGrid<int>(MaxGlyph);
        for (var i = 0; i < glyphs.Count; i++) if (IsLetterLike(glyphs[i], glyphBoxes[i])) letters.Add(glyphBoxes[i], i);
        bool InTextLine(int i) => IsLetterLike(glyphs[i], glyphBoxes[i]) && letters.Query(glyphBoxes[i].Center, glyphBoxes[i].Size / 2 + 2.5 * _u)
            .Any(x => x.item != i && (Math.Abs(x.box.Height - glyphBoxes[i].Height) <= 0.15 * glyphBoxes[i].Height && Math.Abs(x.box.MinY - glyphBoxes[i].MinY) <= 0.5 * _u
                                      || Math.Abs(x.box.Width - glyphBoxes[i].Width) <= 0.15 * glyphBoxes[i].Width && Math.Abs(x.box.MinX - glyphBoxes[i].MinX) <= 0.5 * _u));
        bool InSmallShape(int i) => glyphBoxes[i].Size <= 4.2 * _u && centers.Query(glyphBoxes[i].Center, MaxGlyph / 2)
            .Any(x => boxes[x.item].Size > glyphBoxes[i].Size && Inside(glyphBoxes[i], boxes[x.item], 0) && Encloses(x.item));
        for (var i = 0; i < glyphs.Count; i++)
        {
            if (read.Contains(i)) continue;
            if (!InTextLine(i) && !InSmallShape(i)) { large.AddRange(glyphs[i]); continue; }
            _unread.Add(glyphs[i]);
        }
        return large;
    }

    private bool IsLetterLike(List<Segment2> glyph, Bounds2 box) => glyph.Count >= 2 && box.Height <= 4.2 * _u && glyph.Any(s => !IsAxial(s));

    // ---------- 3. Símbolos

    /// <summary>Marcas de revisión: las nubes (cadenas de arcos con picos entre uno y otro) y los triángulos con su número.</summary>
    private List<Segment2> RemoveClouds(List<Segment2> segments)
    {
        bool IsArcPiece(Segment2 s) => s.Length < 4 * _u;
        var kept = new List<Segment2>();
        foreach (var g in Connected(segments.Where(IsArcPiece).ToList(), Touch))
        {
            var size = PlanTextReader.BoxOf(g).Size;
            if (size > MaxSymbol || size > 20 * _u && Cusps(g) >= 4) _result.Lines.AddRange(g.Select(s => (NotesLayer, s)));
            else kept.AddRange(g);
        }
        foreach (var g in Connected(segments.Where(s => !IsArcPiece(s) && s.Length < MaxSymbol / 2 && s.Length > 10 * _u).ToList(), Tolerance))
        {
            var box = PlanTextReader.BoxOf(g);
            var isMark = g.Count == 3 && g.Count(s => !IsAxial(s)) >= 2 && g.All(s => s.Length > 0.7 * box.Size)
                && _result.Texts.Any(t => box.Contains(t.Box.Center) && t.Text.Length <= 3);
            if (isMark) _result.Lines.AddRange(g.Select(s => (NotesLayer, s)));
            else kept.AddRange(g);
        }
        kept.AddRange(segments.Where(s => !IsArcPiece(s) && (s.Length >= MaxSymbol / 2 || s.Length <= 10 * _u)));
        return kept;
    }

    /// <summary>Quiebres bruscos en una cadena de trazos sin ramas; 0 si tiene ramas (una malla).</summary>
    private int Cusps(List<Segment2> chain)
    {
        var graph = new PlanarGraph(chain, Touch);
        if (graph.Incident.Count(i => i.Count > 2) > 2) return 0;
        return Enumerable.Range(0, graph.Nodes.Count).Count(n => graph.Incident[n].Count == 2
            && Vec2.Dot(graph.Direction(graph.Incident[n][0], n), graph.Direction(graph.Incident[n][1], n)) > -0.77);
    }

    private sealed class Cluster
    {
        public HashSet<int> Edges { get; } = [];
        public Bounds2 Box { get; set; }
    }

    private List<PlanSymbol> Symbols(PlanarGraph graph, List<Segment2> segments, out HashSet<int> free)
    {
        var pipe = PipeSegments(segments);
        var axial = graph.Edges.Select(e => IsAxial(new Segment2(graph.Nodes[e.A], graph.Nodes[e.B]))).ToList();
        var accepted = new List<(List<int> Edges, List<int> Nodes)>();
        var rectangles = new List<(List<int> Edges, List<int> Nodes)>();
        foreach (var walk in graph.Faces())
        {
            // Una tubería que entra a un tanque se recorre de ida y vuelta: no es parte de su contorno
            var inner = walk.Edges.GroupBy(e => e).Where(g => g.Count() > 1).Select(g => g.Key).ToHashSet();
            var kept = Enumerable.Range(0, walk.Edges.Count).Where(i => !inner.Contains(walk.Edges[i])).ToList();
            var face = (Edges: kept.Select(i => walk.Edges[i]).ToList(), Nodes: kept.Select(i => walk.Nodes[i]).ToList());
            if (face.Nodes.Count < 3) continue;
            if (Bounds2.FromPoints(face.Nodes.Select(n => graph.Nodes[n]))!.Value.Size > MaxSymbol) continue;
            if (face.Edges.Any(e => pipe.Contains(graph.Edges[e].Source))) continue;
            var perimeter = face.Edges.Sum(graph.Length);
            var slanted = face.Edges.Where(e => !axial[e]).Sum(graph.Length);
            if (slanted < 0.1 * perimeter) rectangles.Add(face);
            else if (ReflexTurn(graph, face.Nodes) <= 2.1) accepted.Add(face);
        }

        // Un rectángulo es un equipo si sus rectas no siguen de largo más que por el borde de otro contorno (el cuerpo de un
        // tanque entre sus tapas y sus patas). Entre tuberías paralelas siempre hay una que sigue: al descartar ese hueco se
        // descarta el vecino, y así todos
        rectangles.RemoveAll(f => AreaOf(graph, f.Nodes) < 0.7 * Bounds2.FromPoints(f.Nodes.Select(n => graph.Nodes[n]))!.Value.Area);
        // Una franja muy angosta no es el espacio entre dos tuberías, sino una pieza (el eje de una bomba)
        bool IsNarrow((List<int> Edges, List<int> Nodes) f) =>
            Bounds2.FromPoints(f.Nodes.Select(n => graph.Nodes[n]))!.Value is var b && Math.Min(b.Width, b.Height) <= 4.5 * _u && b.Size <= 25 * _u;
        accepted.AddRange(rectangles.Where(IsNarrow));
        rectangles.RemoveAll(IsNarrow);
        while (true)
        {
            var outlines = accepted.Concat(rectangles).SelectMany(f => f.Edges).ToHashSet();
            var before = rectangles.Count;
            rectangles.RemoveAll(f => f.Edges.Any(e => new[] { graph.Edges[e].A, graph.Edges[e].B }.Any(n =>
                graph.Incident[n].Any(o => o != e && !outlines.Contains(o) && Vec2.Dot(graph.Direction(e, n), graph.Direction(o, n)) < -0.99))));
            if (rectangles.Count == before) break;
        }
        accepted.AddRange(rectangles);
        accepted.AddRange(Boxes(graph, segments, pipe));

        // Los contornos que comparten un nodo son el mismo símbolo
        var union = new UnionFind(graph.Nodes.Count);
        foreach (var (_, nodes) in accepted)
            foreach (var n in nodes) union.Union(n, nodes[0]);
        var clusters = accepted.GroupBy(f => union.Find(f.Nodes[0])).Select(g =>
        {
            var c = new Cluster();
            foreach (var f in g) c.Edges.UnionWith(f.Edges);
            c.Box = BoxOf(graph, c.Edges);
            return c;
        }).ToList();

        var remaining = Enumerable.Range(0, graph.Edges.Count).ToHashSet();
        foreach (var c in clusters) remaining.ExceptWith(c.Edges);

        // Curvas sin contorno cerrado (tapas, resortes, ventiladores): del símbolo que tocan, o un símbolo propio
        foreach (var chain in Chains(graph, remaining.Where(e => !axial[e]).ToList()))
        {
            var box = BoxOf(graph, chain);
            var owner = clusters.Where(c => Overlaps(c.Box, box, Touch) && c.Edges.Any(a => chain.Any(b => EdgeDistance(graph, a, b) <= Touch))).OrderByDescending(c => c.Box.Area).FirstOrDefault();
            if (owner is null) clusters.Add(owner = new Cluster { Box = box });
            owner.Edges.UnionWith(chain);
            owner.Box = owner.Box.Union(box);
            remaining.ExceptWith(chain);
        }

        // Lo que está dentro de un símbolo es suyo (mallas, serpentines, internos de un tanque)
        MergeContained(clusters);
        var edgeGrid = new SpatialGrid<int>(20 * _u);
        foreach (var e in remaining) edgeGrid.Add(BoxOf(graph, [e]), e);
        foreach (var c in clusters)
            foreach (var (box, e) in edgeGrid.Query(c.Box.Center, c.Box.Size / 2 + Touch).ToList())
            {
                if (!remaining.Contains(e) || !Inside(box, c.Box, Touch) || !c.Box.Contains(box.Center, -0.05 * _u)) continue;
                c.Edges.Add(e);
                remaining.Remove(e);
            }

        // Un dibujo aislado pegado a un símbolo es parte de él (el ventilador de un enfriador); lejos de todo, una anotación
        bool Touches(Cluster c, double reach) => edgeGrid.Query(c.Box.Center, c.Box.Size / 2 + reach)
            .Any(x => remaining.Contains(x.item) && graph.Length(x.item) > 2 * _u && c.Edges.Any(e => EdgeDistance(graph, e, x.item) <= reach));
        MergeNear(graph, clusters, 0.7 * _u, 6 * _u);
        bool OnNetwork(Cluster c)
        {
            // Un equipo puede quedar a una brida de su tubería; una válvula, casi sobre ella
            var reach = c.Box.Size >= 6 * _u ? 2.5 * _u : 1.2 * _u;
            return Touches(c, reach)
                || _arrows.Any(a => a.Any(p => c.Box.Contains(p, reach)))
                || IsRhombus(new PlanSymbol(c.Edges.Select(e => SegmentOf(graph, e)).ToList(), c.Box));
        }
        // Dibujo que no toca ninguna línea y va centrado sobre un equipo: es una pieza suya aunque pase una tubería cerca
        bool IsAttachment(Cluster c) => c.Box.Size >= 6 * _u && !Touches(c, Touch)
            && !IsRhombus(new PlanSymbol(c.Edges.Select(e => SegmentOf(graph, e)).ToList(), c.Box))
            && clusters.Any(o => o != c && o.Box.Area > c.Box.Area && Overlaps(o.Box, c.Box, 1.8 * _u) && Touches(o, Touch)
                && Math.Min(Math.Abs(o.Box.Center.X - c.Box.Center.X), Math.Abs(o.Box.Center.Y - c.Box.Center.Y)) <= _u);
        var connected = clusters.Where(c => OnNetwork(c) && !IsAttachment(c)).ToList();
        foreach (var c in clusters.Except(connected).ToList())
        {
            var owner = connected.Where(o => Overlaps(o.Box, c.Box, 1.8 * _u)).OrderBy(o => o.Box.Center.DistanceTo(c.Box.Center)).FirstOrDefault();
            if (owner is null) _result.Lines.AddRange(c.Edges.Select(e => (NotesLayer, SegmentOf(graph, e))));
            else { owner.Edges.UnionWith(c.Edges); owner.Box = owner.Box.Union(c.Box); }
        }

        free = remaining;
        return connected.Select(c => new PlanSymbol(c.Edges.Select(e => SegmentOf(graph, e)).ToList(), c.Box)).ToList();
    }

    /// <summary>Cajas de cuatro rectas unidas justo en sus esquinas: valen aunque su interior tenga dibujo (el serpentín de un enfriador).</summary>
    private IEnumerable<(List<int> Edges, List<int> Nodes)> Boxes(PlanarGraph graph, List<Segment2> segments, HashSet<int> pipe)
    {
        var bySource = graph.Edges.Select((e, i) => (e.Source, i)).ToLookup(x => x.Source, x => x.i);
        var starts = new SpatialGrid<int>(10 * _u);
        var candidates = Enumerable.Range(0, segments.Count).Where(i => !pipe.Contains(i) && IsAxial(segments[i]) && segments[i].Length > 3 * _u).ToList();
        foreach (var i in candidates) { starts.Add(segments[i].A, 2 * i); starts.Add(segments[i].B, 2 * i + 1); }
        Vec2 End(int e) => e % 2 == 0 ? segments[e / 2].A : segments[e / 2].B;
        IEnumerable<int> At(Vec2 p, bool vertical) => starts.Query(p, JoinTolerance).Select(x => x.item).Where(e => End(e).DistanceTo(p) <= JoinTolerance && IsVertical(segments[e / 2]) == vertical);

        var seen = new HashSet<(int, int)>();
        foreach (var bottom in candidates.Where(i => IsHorizontal(segments[i])))
            foreach (var left in At(segments[bottom].A, true))
                foreach (var right in At(segments[bottom].B, true))
                    foreach (var top in At(End(left ^ 1), false))
                    {
                        if (top / 2 == bottom || End(top ^ 1).DistanceTo(End(right ^ 1)) > JoinTolerance) continue;
                        if (!seen.Add((Math.Min(bottom, top / 2), Math.Max(bottom, top / 2)))) continue;
                        var edges = new[] { bottom, left / 2, right / 2, top / 2 }.SelectMany(i => bySource[i]).ToList();
                        if (edges.Count >= 4) yield return (edges, edges.SelectMany(e => new[] { graph.Edges[e].A, graph.Edges[e].B }).Distinct().ToList());
                    }
    }

    /// <summary>Trazos que seguro son tubería: rectas más largas que cualquier símbolo y las que llevan una punta de flecha.</summary>
    private HashSet<int> PipeSegments(List<Segment2> segments)
    {
        var pipe = new HashSet<int>();
        for (var i = 0; i < segments.Count; i++) if (IsAxial(segments[i]) && segments[i].Length > MaxSymbol) pipe.Add(i);
        var grid = GridOf(segments);
        foreach (var t in _arrows)
        {
            var arrow = FlowArrow.FromTriangle(t[0], t[1], t[2])!.Value;
            var back = arrow.Tip - arrow.Direction * (arrow.Length * 0.9);
            foreach (var (_, i) in grid.Query(back, Touch))
            {
                var s = segments[i];
                var along = Math.Abs(Vec2.Dot((s.B - s.A) * (1 / s.Length), arrow.Direction));
                if (along > 0.99 && s.Length > arrow.Length && Vec2.DistanceToSegment(back, s.A, s.B) <= Touch) pipe.Add(i);
            }
        }
        return pipe;
    }

    /// <summary>
    /// Suma de los giros hacia adentro (radianes). El contorno de un equipo es casi convexo; el hueco que encierran un
    /// equipo, su instrumento y las líneas que los unen rodea al instrumento por fuera y gira mucho hacia adentro.
    /// </summary>
    private static double ReflexTurn(PlanarGraph graph, List<int> nodes)
    {
        double turn = 0;
        for (var i = 0; i < nodes.Count; i++)
        {
            var a = graph.Nodes[nodes[(i + nodes.Count - 1) % nodes.Count]];
            var b = graph.Nodes[nodes[i]];
            var c = graph.Nodes[nodes[(i + 1) % nodes.Count]];
            var angle = Math.Atan2(Vec2.Cross(b - a, c - b), Vec2.Dot(b - a, c - b));
            if (angle < 0) turn -= angle;
        }
        return turn;
    }

    private static double AreaOf(PlanarGraph graph, List<int> nodes)
    {
        var origin = graph.Nodes[nodes[0]];
        return Math.Abs(Enumerable.Range(0, nodes.Count).Sum(i => Vec2.Cross(graph.Nodes[nodes[i]] - origin, graph.Nodes[nodes[(i + 1) % nodes.Count]] - origin))) / 2;
    }

    private static void MergeContained(List<Cluster> clusters)
    {
        clusters.Sort((a, b) => b.Box.Area.CompareTo(a.Box.Area));
        for (var i = 0; i < clusters.Count; i++)
            for (var j = clusters.Count - 1; j > i; j--)
            {
                if (!Inside(clusters[j].Box, clusters[i].Box, 0)) continue;
                clusters[i].Edges.UnionWith(clusters[j].Edges);
                clusters.RemoveAt(j);
            }
    }

    /// <summary>Une las piezas de un mismo dibujo que casi se tocan (motor y cuerpo de una bomba), si al menos una es un equipo.</summary>
    private void MergeNear(PlanarGraph graph, List<Cluster> clusters, double gap, double minSize)
    {
        bool IsStream(Cluster c) => Math.Abs(c.Box.Width - c.Box.Height) < 0.1 * c.Box.Size && c.Edges.Count is >= 4 and <= 8;
        for (var i = 0; i < clusters.Count; i++)
            for (var j = clusters.Count - 1; j > i; j--)
            {
                if (Math.Max(clusters[i].Box.Size, clusters[j].Box.Size) < minSize || IsStream(clusters[i]) || IsStream(clusters[j])) continue;
                if (!Overlaps(clusters[i].Box, clusters[j].Box, gap) || clusters[i].Box.Union(clusters[j].Box).Size > MaxSymbol) continue;
                if (!clusters[i].Edges.Any(a => clusters[j].Edges.Any(b => EdgeDistance(graph, a, b) <= gap))) continue;
                clusters[i].Edges.UnionWith(clusters[j].Edges);
                clusters[i].Box = clusters[i].Box.Union(clusters[j].Box);
                clusters.RemoveAt(j);
                j = clusters.Count;
            }
    }

    private void SplitStreams(List<PlanSymbol> symbols)
    {
        foreach (var s in symbols)
        {
            if (!IsRhombus(s))
            {
                // Una letra sola dentro de un símbolo es parte de su dibujo (el ojo de una bomba leído como "c")
                foreach (var letter in _result.Texts.Where(t => t.Text.Length == 1 && s.Box.Contains(t.Box.Center) && _strokes.ContainsKey(t)).ToList())
                {
                    s.Segments.AddRange(_strokes[letter]);
                    _result.Texts.Remove(letter);
                }
                if (!_result.Texts.Any(t => s.Box.Contains(t.Box.Center)) && _unread.Where(g => Inside(PlanTextReader.BoxOf(g), s.Box, 0)).ToList() is [var eye])
                {
                    s.Segments.AddRange(eye);
                    _unread.Remove(eye);
                }
                // Más pequeño que cualquier válvula: un resto de trazo
                if (s.Box.Size < 2.6 * _u) _result.Lines.AddRange(s.Segments.Select(x => (NotesLayer, x)));
                else _result.Symbols.Add(s);
                continue;
            }
            _result.Lines.AddRange(s.Segments.Select(x => (StreamLayer, x)));
            var text = _result.Texts.Where(t => s.Box.Contains(t.Box.Center)).OrderBy(t => t.Box.Center.DistanceTo(s.Box.Center)).FirstOrDefault();
            if (text is null) continue;
            _result.Texts.Remove(text);
            _result.Streams.Add(new PlanStream(StreamName(text.Text), s.Box.Center, text.Height, 0));
        }
    }

    /// <summary>Número de corriente (22A) sin los signos que inventa el OCR.</summary>
    private static string StreamName(string text) =>
        string.Concat(text.Where(char.IsLetterOrDigit).Select(c => c is 'I' or 'l' ? '1' : c is 'O' ? '0' : char.ToUpperInvariant(c)));

    /// <summary>Rombo: caja cuadrada y solo trazos diagonales que unen los puntos medios de sus lados.</summary>
    private bool IsRhombus(PlanSymbol s)
    {
        var (c, r) = (s.Box.Center, s.Box.Size / 2);
        if (Math.Abs(s.Box.Width - s.Box.Height) > 0.1 * s.Box.Size || s.Box.Size > 3 * MaxGlyph) return false;
        return s.Segments.SelectMany(x => new[] { x.A, x.B, (x.A + x.B) * 0.5 }).All(p => Math.Abs(Math.Abs(p.X - c.X) + Math.Abs(p.Y - c.Y) - r) <= 0.12 * r);
    }

    /// <summary>El rombo se apoya en su tubería: el rótulo toma la dirección del tramo más cercano, así el visor se la da a esa línea.</summary>
    private void LocateStreams()
    {
        for (var i = 0; i < _result.Streams.Count; i++)
        {
            var center = _result.Streams[i].Center;
            var nearest = _result.Pipes.SelectMany(p => p.Zip(p.Skip(1), (a, b) => new Segment2(a, b))).OrderBy(s => Vec2.DistanceToSegment(center, s.A, s.B)).FirstOrDefault();
            if (nearest.Length > 0 && IsVertical(nearest)) _result.Streams[i] = _result.Streams[i] with { PipeRotation = Math.PI / 2 };
        }
    }

    // ---------- 4. Tuberías

    private void Pipes(PlanarGraph graph, HashSet<int> free)
    {
        // En cada nodo la recta sigue de largo; si solo llegan dos trazos, es una esquina y también siguen juntos
        var next = new Dictionary<(int edge, int node), int>();
        for (var n = 0; n < graph.Nodes.Count; n++)
        {
            var here = graph.Incident[n].Where(free.Contains).ToList();
            var open = new List<int>(here);
            foreach (var e in here)
            {
                if (!open.Contains(e)) continue;
                var ahead = open.Where(o => o != e).OrderBy(o => Vec2.Dot(graph.Direction(e, n), graph.Direction(o, n))).Cast<int?>().FirstOrDefault();
                if (ahead is not { } a || Vec2.Dot(graph.Direction(e, n), graph.Direction(a, n)) > -0.998) continue;
                Join(e, a);
                open.Remove(e);
                open.Remove(a);
            }
            if (here.Count == 2 && open.Count == 2 && graph.Incident[n].Count == 2) Join(open[0], open[1]);

            void Join(int e, int o) { next[(e, n)] = o; next[(o, n)] = e; }
        }

        var chains = new List<List<Vec2>>();
        var used = new HashSet<int>();
        foreach (var start in free.OrderBy(e => e))
        {
            if (used.Contains(start)) continue;
            // Hasta un extremo, y desde ahí todo el recorrido
            var (edge, node) = (start, graph.Edges[start].A);
            var guard = new HashSet<int> { start };
            while (next.TryGetValue((edge, node), out var previous) && guard.Add(previous)) (edge, node) = (previous, graph.Other(previous, node));
            var points = new List<Vec2> { graph.Nodes[node] };
            while (used.Add(edge))
            {
                node = graph.Other(edge, node);
                points.Add(graph.Nodes[node]);
                if (!next.TryGetValue((edge, node), out edge)) break;
            }
            chains.Add(Simplify(points));
        }

        BridgeCrossings(chains);

        // Rayas sueltas (límites de un paquete dibujados con guiones): no tocan nada en ningún extremo
        var all = chains.SelectMany((c, i) => c.Zip(c.Skip(1), (a, b) => (chain: i, segment: new Segment2(a, b)))).Where(x => x.segment.Length > 0).ToList();
        var grid = new SpatialGrid<int>(40 * _u);
        for (var i = 0; i < all.Count; i++) grid.Add(PlanTextReader.BoxOf([all[i].segment]), i);
        for (var i = 0; i < chains.Count; i++)
        {
            var c = chains[i];
            bool Free(Vec2 p) =>
                !grid.Query(p, Touch).Any(x => all[x.item].chain != i && Vec2.DistanceToSegment(p, all[x.item].segment.A, all[x.item].segment.B) <= Touch)
                && !_result.Symbols.Any(s => s.Box.Contains(p, 1.5 * _u))
                && !_arrows.Any(a => a.Any(q => q.DistanceTo(p) <= 2 * Touch));
            var length = c.Zip(c.Skip(1), (a, b) => a.DistanceTo(b)).Sum();
            if (length < 0.5 * _u) continue;
            if (length <= 45 * _u && Free(c[0]) && Free(c[^1]) || length < 3 * _u && (Free(c[0]) || Free(c[^1])))
                _result.Lines.AddRange(c.Zip(c.Skip(1), (a, b) => (DashedLayer, new Segment2(a, b))));
            else _result.Pipes.Add(c);
        }
    }

    /// <summary>Une los dos lados de una tubería cortada para dejar pasar a otra: alineados, cerca y con una recta que cruza por el hueco.</summary>
    private void BridgeCrossings(List<List<Vec2>> chains)
    {
        for (var changed = true; changed;)
        {
            changed = false;
            var walls = chains.SelectMany(c => c.Zip(c.Skip(1), (a, b) => new Segment2(a, b))).Where(s => s.Length > 0).ToList();
            var wallGrid = GridOf(walls);
            var ends = new SpatialGrid<(int chain, bool last)>(MaxCrossingGap);
            for (var i = 0; i < chains.Count; i++) { ends.Add(chains[i][0], (i, false)); ends.Add(chains[i][^1], (i, true)); }
            var merged = new HashSet<int>();
            for (var i = 0; i < chains.Count; i++)
                foreach (var last in new[] { false, true })
                {
                    if (merged.Contains(i)) break;
                    var (tip, before) = last ? (chains[i][^1], chains[i][^2]) : (chains[i][0], chains[i][1]);
                    var u = (tip - before) * (1 / tip.DistanceTo(before));
                    var best = ends.Query(tip, MaxCrossingGap).Select(x => x.item).Where(x => x.chain != i && !merged.Contains(x.chain))
                        .Select(x => (x.chain, x.last, p: x.last ? chains[x.chain][^1] : chains[x.chain][0], q: x.last ? chains[x.chain][^2] : chains[x.chain][1]))
                        .Where(x => Vec2.Dot(x.p - tip, u) is var t && t > Tolerance && t <= MaxCrossingGap && Math.Abs(Vec2.Cross(x.p - tip, u)) <= Touch
                                    && Vec2.Dot((x.q - x.p) * (1 / x.q.DistanceTo(x.p)), u) > 0.998)
                        .OrderBy(x => x.p.DistanceTo(tip)).Cast<(int chain, bool last, Vec2 p, Vec2 q)?>().FirstOrDefault();
                    if (best is not { } o || !Crossed(tip, o.p)) continue;
                    var head = last ? chains[i] : Enumerable.Reverse(chains[i]).ToList();
                    var tail = o.last ? Enumerable.Reverse(chains[o.chain]).ToList() : chains[o.chain];
                    chains[i] = Simplify([.. head, .. tail]);
                    merged.Add(i);
                    merged.Add(o.chain);
                    chains[o.chain] = [];
                }
            if (merged.Count == 0) continue;
            chains.RemoveAll(c => c.Count == 0);
            changed = true;

            bool Crossed(Vec2 a, Vec2 b) => wallGrid.Query((a + b) * 0.5, a.DistanceTo(b) / 2).Any(x =>
            {
                var (d, w) = (b - a, walls[x.item].B - walls[x.item].A);
                var cross = Vec2.Cross(d, w);
                if (Math.Abs(cross) < 0.5 * d.Length * w.Length) return false;
                var t = Vec2.Cross(walls[x.item].A - a, w) / cross;
                var v = Vec2.Cross(walls[x.item].A - a, d) / cross;
                return t is > 0.02 and < 0.98 && v is > 0 and < 1;
            });
        }
    }

    // ---------- Auxiliares

    private static List<Vec2> Simplify(List<Vec2> points)
    {
        var result = new List<Vec2> { points[0] };
        for (var i = 1; i < points.Count - 1; i++)
        {
            var (a, b) = (points[i] - result[^1], points[i + 1] - points[i]);
            if (Math.Abs(Vec2.Cross(a, b)) > 0.02 * a.Length * b.Length || Vec2.Dot(a, b) < 0) result.Add(points[i]);
        }
        result.Add(points[^1]);
        return result;
    }

    private static List<List<Segment2>> Connected(List<Segment2> segments, double tolerance)
    {
        var union = new UnionFind(segments.Count);
        var ends = new SpatialGrid<int>(tolerance * 8);
        for (var i = 0; i < segments.Count; i++)
        {
            foreach (var p in new[] { segments[i].A, segments[i].B })
            {
                foreach (var (box, e) in ends.Query(p, tolerance)) if (box.Center.DistanceTo(p) <= tolerance) union.Union(e / 2, i);
            }
            ends.Add(segments[i].A, 2 * i);
            ends.Add(segments[i].B, 2 * i + 1);
        }
        return Enumerable.Range(0, segments.Count).GroupBy(union.Find).Select(g => g.Select(i => segments[i]).ToList()).ToList();
    }

    private static List<List<int>> Chains(PlanarGraph graph, List<int> edges)
    {
        var union = new UnionFind(graph.Nodes.Count);
        foreach (var e in edges) union.Union(graph.Edges[e].A, graph.Edges[e].B);
        return edges.GroupBy(e => union.Find(graph.Edges[e].A)).Select(g => g.ToList()).ToList();
    }

    private SpatialGrid<int> GridOf(IReadOnlyList<Segment2> segments)
    {
        var grid = new SpatialGrid<int>(20 * _u);
        for (var i = 0; i < segments.Count; i++) grid.Add(PlanTextReader.BoxOf([segments[i]]), i);
        return grid;
    }

    private static Segment2 SegmentOf(PlanarGraph graph, int e) => new(graph.Nodes[graph.Edges[e].A], graph.Nodes[graph.Edges[e].B]);
    private static Bounds2 BoxOf(PlanarGraph graph, IEnumerable<int> edges) => PlanTextReader.BoxOf(edges.Select(e => SegmentOf(graph, e)));

    private static double EdgeDistance(PlanarGraph graph, int a, int b)
    {
        var (s, t) = (SegmentOf(graph, a), SegmentOf(graph, b));
        return new[] { Vec2.DistanceToSegment(s.A, t.A, t.B), Vec2.DistanceToSegment(s.B, t.A, t.B), Vec2.DistanceToSegment(t.A, s.A, s.B), Vec2.DistanceToSegment(t.B, s.A, s.B) }.Min();
    }

    private static bool Inside(Bounds2 inner, Bounds2 outer, double margin) =>
        inner.MinX >= outer.MinX - margin && inner.MaxX <= outer.MaxX + margin && inner.MinY >= outer.MinY - margin && inner.MaxY <= outer.MaxY + margin;

    private static bool Overlaps(Bounds2 a, Bounds2 b, double margin) =>
        a.MinX <= b.MaxX + margin && b.MinX <= a.MaxX + margin && a.MinY <= b.MaxY + margin && b.MinY <= a.MaxY + margin;

    private static bool IsHorizontal(Segment2 s) => Math.Abs(s.B.Y - s.A.Y) <= Math.Max(0.03 * s.Length, 0.05);
    private static bool IsVertical(Segment2 s) => Math.Abs(s.B.X - s.A.X) <= Math.Max(0.03 * s.Length, 0.05);
    private static bool IsAxial(Segment2 s) => IsHorizontal(s) || IsVertical(s);
}
