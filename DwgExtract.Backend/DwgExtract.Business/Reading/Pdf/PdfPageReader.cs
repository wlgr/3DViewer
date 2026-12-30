using DwgExtract.Business.Exceptions;
using DwgExtract.Business.Geometry;
using UglyToad.PdfPig;
using UglyToad.PdfPig.Core;
using UglyToad.PdfPig.DocumentLayoutAnalysis.WordExtractor;

namespace DwgExtract.Business.Reading.Pdf;

/// <summary>Texto del plano: su caja en puntos de página (Y hacia arriba) y su giro (0 o π/2).</summary>
public sealed record PlanText(string Text, Bounds2 Box, double Rotation)
{
    /// <summary>Altura de la letra: el lado corto de la caja.</summary>
    public double Height => Rotation == 0 ? Box.Height : Box.Width;
}

/// <summary>Trazos, puntas de flecha y textos de una página, en puntos y con Y hacia arriba.</summary>
public sealed record PdfPageContent(
    double Width, double Height, IReadOnlyList<Segment2> Segments, IReadOnlyList<Vec2[]> Arrows,
    IReadOnlyList<PlanText> Texts, int PageNumber, int PageCount);

/// <summary>Extrae los trazos vectoriales de un PDF (PdfPig). Un PDF escaneado no tiene y se rechaza.</summary>
public static class PdfPageReader
{
    /// <summary>Con menos trazos la página no es un plano vectorial.</summary>
    private const int MinSegments = 20;
    private const int CurveSteps = 8;
    /// <summary>Una punta de flecha es al menos así de alargada (largo / base); un triángulo más ancho es parte de un símbolo.</summary>
    private const double ArrowMinAspect = 1.5;
    /// <summary>Largo máximo de una punta de flecha respecto al lado mayor de la página.</summary>
    private const double ArrowMaxRatio = 0.015;

    /// <summary>Abre el PDF y entrega a <paramref name="read"/> la página con más dibujo y cuántas páginas hay.</summary>
    public static T Read<T>(Stream stream, string fileName, Func<UglyToad.PdfPig.Content.Page, int, T> read)
    {
        try
        {
            using var document = PdfDocument.Open(stream);
            // Un PDF con varias hojas: se toma la que tiene más dibujo
            var pages = document.GetPages().ToList();
            var page = pages.OrderByDescending(p => p.Paths.Count).FirstOrDefault()
                ?? throw new DrawingReadException($"'{fileName}' no tiene páginas.");
            return read(page, pages.Count);
        }
        catch (DrawingReadException) { throw; }
        catch (Exception ex)
        {
            throw new DrawingReadException($"No se pudo leer '{fileName}': {ex.Message}", ex);
        }
    }

    public static PdfPageContent Extract(UglyToad.PdfPig.Content.Page page, int pageCount, string fileName)
    {
        var content = Extract(page, pageCount);
        if (content.Segments.Count < MinSegments)
            throw new DrawingReadException(page.GetImages().Any()
                ? $"'{fileName}' es un PDF escaneado (una imagen). Solo se pueden leer PDF vectoriales, exportados desde el programa de CAD."
                : $"'{fileName}' no contiene un dibujo vectorial.");
        return content;
    }

    private static PdfPageContent Extract(UglyToad.PdfPig.Content.Page page, int pageCount)
    {
        var segments = new List<Segment2>();
        var arrows = new List<Vec2[]>();
        var seen = new HashSet<(long, long, long, long)>();
        var longSide = Math.Max(page.Width, page.Height);

        void Add(Vec2 a, Vec2 b)
        {
            if (a.DistanceTo(b) < 1e-3) return;
            // El mismo trazo dibujado dos veces (también al revés) cuenta una vez
            var (p, q) = (Key(a), Key(b));
            if (p.CompareTo(q) > 0) (p, q) = (q, p);
            if (seen.Add((p.Item1, p.Item2, q.Item1, q.Item2))) segments.Add(new Segment2(a, b));
        }

        foreach (var path in page.Paths)
        {
            if (path.IsClipping || (!path.IsStroked && !path.IsFilled)) continue;
            foreach (var subpath in path)
            {
                var points = Points(subpath);
                if (path.IsFilled && Triangle(points) is { } triangle)
                {
                    if (FlowArrow.FromTriangle(triangle[0], triangle[1], triangle[2]) is { } arrow
                        && arrow.Length <= longSide * ArrowMaxRatio && arrow.Length >= ArrowMinAspect * BaseOf(triangle))
                    {
                        if (!arrows.Any(t => FlowArrow.FromTriangle(t[0], t[1], t[2])!.Value.Tip.DistanceTo(arrow.Tip) < arrow.Length * 0.2
                                             && Vec2.Dot(FlowArrow.FromTriangle(t[0], t[1], t[2])!.Value.Direction, arrow.Direction) > 0.9))
                            arrows.Add(triangle);
                        continue;
                    }
                }
                // Un relleno sin contorno (letras gruesas, logotipos, fondos) no es un trazo del plano
                if (!path.IsStroked) continue;
                for (var i = 1; i < points.Count; i++) Add(points[i - 1], points[i]);
            }
        }
        // El borde de una punta de flecha suele venir aparte de su relleno: no es otro trazo del plano
        var tips = new SpatialGrid<int>(longSide * ArrowMaxRatio);
        for (var i = 0; i < arrows.Count; i++) tips.Add(Bounds2.FromPoints(arrows[i])!.Value, i);
        segments.RemoveAll(s => tips.Query((s.A + s.B) * 0.5, 0.2).Any(x =>
            arrows[x.item].Any(v => v.DistanceTo(s.A) < 0.2) && arrows[x.item].Any(v => v.DistanceTo(s.B) < 0.2)));
        return new PdfPageContent(page.Width, page.Height, segments, arrows, Texts(page), page.Number, pageCount);
    }

    internal static (long, long) Key(Vec2 p) => ((long)Math.Round(p.X * 50), (long)Math.Round(p.Y * 50));

    private static double BaseOf(Vec2[] t) => Math.Min(t[0].DistanceTo(t[1]), Math.Min(t[1].DistanceTo(t[2]), t[2].DistanceTo(t[0])));

    internal static List<Vec2> Points(PdfSubpath subpath)
    {
        var points = new List<Vec2>();
        foreach (var command in subpath.Commands)
            switch (command)
            {
                case PdfSubpath.Move m: points.Add(V(m.Location)); break;
                case PdfSubpath.Line l:
                    if (points.Count == 0) points.Add(V(l.From));
                    points.Add(V(l.To));
                    break;
                case PdfSubpath.CubicBezierCurve c:
                    var (p0, p1, p2, p3) = (V(c.StartPoint), V(c.FirstControlPoint), V(c.SecondControlPoint), V(c.EndPoint));
                    if (points.Count == 0) points.Add(p0);
                    for (var i = 1; i <= CurveSteps; i++)
                    {
                        var t = (double)i / CurveSteps;
                        var u = 1 - t;
                        points.Add(p0 * (u * u * u) + p1 * (3 * u * u * t) + p2 * (3 * u * t * t) + p3 * (t * t * t));
                    }
                    break;
                case PdfSubpath.Close when points.Count > 1: points.Add(points[0]); break;
            }
        return points;

        static Vec2 V(PdfPoint p) => new(p.X, p.Y);
    }

    /// <summary>Los tres vértices si el contorno es un triángulo; null si no.</summary>
    private static Vec2[]? Triangle(List<Vec2> points)
    {
        var distinct = new List<Vec2>();
        foreach (var p in points)
        {
            if (distinct.All(d => d.DistanceTo(p) > 0.15)) distinct.Add(p);
            if (distinct.Count > 3) return null;
        }
        return distinct.Count == 3 ? distinct.ToArray() : null;
    }

    /// <summary>Texto real del PDF (fuentes TrueType o PDFSHX): palabras del mismo renglón unidas.</summary>
    internal static List<PlanText> Texts(UglyToad.PdfPig.Content.Page page)
    {
        var lines = new List<PlanText>();
        // El extractor normal parte los textos girados letra por letra: esos van con el que sigue su dirección
        var turned = page.Letters.Where(l => l.TextOrientation is not UglyToad.PdfPig.Content.TextOrientation.Horizontal).ToList();
        var words = turned.Count == 0
            ? page.GetWords()
            : page.GetWords().Where(w => w.TextOrientation is UglyToad.PdfPig.Content.TextOrientation.Horizontal)
                .Concat(NearestNeighbourWordExtractor.Instance.GetWords(turned));
        foreach (var word in words.Where(w => !string.IsNullOrWhiteSpace(w.Text)))
        {
            var r = word.BoundingBox;
            var box = Bounds2.FromPoints(new[] { r.BottomLeft, r.BottomRight, r.TopLeft, r.TopRight }.Select(p => new Vec2(p.X, p.Y)))!.Value;
            var vertical = word.TextOrientation is UglyToad.PdfPig.Content.TextOrientation.Rotate90 or UglyToad.PdfPig.Content.TextOrientation.Rotate270;
            if (!vertical && lines.Count > 0 && lines[^1] is { Rotation: 0 } last
                && Math.Abs(last.Box.MinY - box.MinY) < last.Height * 0.4 && box.MinX >= last.Box.MinX && box.MinX - last.Box.MaxX < last.Height * 1.2)
                lines[^1] = new PlanText($"{last.Text} {word.Text}", last.Box.Union(box), 0);
            else lines.Add(new PlanText(word.Text, box, vertical ? Math.PI / 2 : 0));
        }
        return lines;
    }
}
