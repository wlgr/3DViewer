using DwgExtract.Business.Abstractions;
using DwgExtract.Business.Geometry;

namespace DwgExtract.Business.Reading.Pdf;

/// <summary>Dibuja solo los trazos que parecen letras y los pasa por el OCR: en horizontal y, las columnas que sobren, giradas 90°.</summary>
public static class PlanTextReader
{
    private const double PixelsPerPoint = 8;
    /// <summary>Radio del trazo en px: con líneas de un píxel el OCR pierde letras.</summary>
    private const int PenRadius = 1;
    private const int Margin = 40;
    /// <param name="shapes">Cajas de los símbolos pequeños con letras adentro (rombos, círculos): se leen una por una.</param>
    /// <returns>Los textos con sus trazos y los índices de <paramref name="glyphs"/> que quedaron leídos.</returns>
    public static (List<(PlanText Text, List<int> Glyphs)> texts, HashSet<int> read) Read(
        IReadOnlyList<List<Segment2>> glyphs, IReadOnlyList<Bounds2> shapes, ITextRecognizer recognizer)
    {
        var texts = new List<(PlanText Text, List<int> Glyphs)>();
        var read = new HashSet<int>();
        if (!recognizer.IsAvailable || glyphs.Count == 0) return (texts, read);
        var boxes = glyphs.Select(BoxOf).ToList();

        ReadAll();
        RereadPartialLines();
        ReadShapes();
        ReadColumns();
        return (texts, read);

        // Renglones que en la imagen completa quedaron a medias ("-2532" de "16P-2531/16P-2532"): se leen solos y más grandes
        void RereadPartialLines()
        {
            foreach (var line in Lines(boxes))
            {
                if (line.All(read.Contains)) continue;
                var box = line.Select(i => boxes[i]).Aggregate((a, b) => a.Union(b));
                var text = ReadAlone(line, p => p);
                var previous = texts.Where(t => box.Contains(t.Text.Box.Center, 0.5)).ToList();
                if (text.Count(char.IsLetterOrDigit) <= previous.Sum(t => t.Text.Text.Count(char.IsLetterOrDigit))) continue;
                texts.RemoveAll(previous.Contains);
                texts.Add((new PlanText(text, box, 0), line));
                read.UnionWith(line);
            }
        }

        void ReadAll()
        {
            foreach (var (text, box) in Recognize(glyphs.SelectMany(g => g).ToList(), PixelsPerPoint, p => p, p => p))
            {
                var inside = Enumerable.Range(0, glyphs.Count).Where(i => !read.Contains(i) && box.Contains(boxes[i].Center, 0.5)).ToList();
                if (inside.Count == 0) continue;
                read.UnionWith(inside);
                texts.Add((new PlanText(text, box, 0), inside));
            }
        }

        void ReadShapes()
        {
            foreach (var shape in shapes)
            {
                var inside = Enumerable.Range(0, glyphs.Count).Where(i => shape.Contains(boxes[i].Center) && boxes[i].Size < shape.Size * 0.8).ToList();
                if (inside.Count == 0 || inside.Any(read.Contains)) continue;
                var text = ReadAlone(inside, p => p);
                if (text.Length == 0) continue;
                read.UnionWith(inside);
                texts.Add((new PlanText(text, inside.Select(i => boxes[i]).Aggregate((a, b) => a.Union(b)), 0), inside));
            }
        }

        // Un rótulo solo, a varios tamaños: el OCR falla en uno y acierta en otro. Se queda con la lectura más completa
        string ReadAlone(List<int> members, Func<Vec2, Vec2> turn)
        {
            var strokes = members.SelectMany(i => glyphs[i]).ToList();
            var best = "";
            foreach (var zoom in new[] { 1.5, 1, 2.5 })
            {
                var text = string.Join(" ", Recognize(strokes, PixelsPerPoint * zoom, turn, p => p).OrderBy(t => t.box.MinX).Select(t => t.text));
                if (text.Count(char.IsLetterOrDigit) > best.Count(char.IsLetterOrDigit)) best = text;
                if (best.Count(char.IsLetterOrDigit) >= members.Count) break;
            }
            return best;
        }

        // Texto que sube por el plano (junto a una tubería vertical): se gira -90° para leerlo
        void ReadColumns()
        {
            var pending = Enumerable.Range(0, glyphs.Count).Where(i => !read.Contains(i)).ToList();
            foreach (var column in Lines(pending.Select(i => new Bounds2(boxes[i].MinY, -boxes[i].MaxX, boxes[i].MaxY, -boxes[i].MinX)).ToList()))
            {
                var members = column.Select(k => pending[k]).ToList();
                var text = ReadAlone(members, p => new Vec2(p.Y, -p.X));
                // Tantas letras como grupos de trazos: si no, son piezas del dibujo
                var letters = text.Count(char.IsLetterOrDigit);
                if (letters < 2 || Math.Abs(letters - members.Count) > 1) continue;
                read.UnionWith(members);
                texts.Add((new PlanText(text, members.Select(i => boxes[i]).Aggregate((a, b) => a.Union(b)), Math.PI / 2), members));
            }
        }

        List<(string text, Bounds2 box)> Recognize(List<Segment2> strokes, double wantedScale, Func<Vec2, Vec2> turn, Func<Vec2, Vec2> back)
        {
            var area = Bounds2.FromPoints(strokes.SelectMany(s => new[] { turn(s.A), turn(s.B) }))!.Value;
            var scale = Math.Min(wantedScale, (recognizer.MaxImageSize - 2 * Margin - 1) / Math.Max(area.Size, 1));
            var (width, height) = ((int)(area.Width * scale) + 2 * Margin + 1, (int)(area.Height * scale) + 2 * Margin + 1);
            var image = new byte[width * height];
            Array.Fill(image, (byte)255);
            foreach (var s in strokes) Draw(Pixel(turn(s.A)), Pixel(turn(s.B)));
            // Un renglón sin letras ni números son trazos del dibujo (bridas, cruces) leídos como signos
            return recognizer.Recognize(image, width, height).Where(l => l.Text.Any(char.IsLetterOrDigit))
                .Select(l => (l.Text.Trim(), Bounds2.FromPoints(new[] { Point(l.Box.MinX, l.Box.MinY), Point(l.Box.MaxX, l.Box.MaxY) }.Select(back))!.Value)).ToList();

            Vec2 Pixel(Vec2 p) => new((p.X - area.MinX) * scale + Margin, (area.MaxY - p.Y) * scale + Margin);
            Vec2 Point(double x, double y) => new((x - Margin) / scale + area.MinX, area.MaxY - (y - Margin) / scale);
            void Draw(Vec2 a, Vec2 b)
            {
                var steps = (int)Math.Ceiling(a.DistanceTo(b)) + 1;
                for (var k = 0; k <= steps; k++)
                {
                    var p = a + (b - a) * ((double)k / steps);
                    for (var dx = -PenRadius; dx <= PenRadius; dx++)
                        for (var dy = -PenRadius; dy <= PenRadius; dy++)
                            image[((int)p.Y + dy) * width + (int)p.X + dx] = 0;
                }
            }
        }
    }

    /// <summary>Renglones: letras a la misma altura y a menos de un espacio y medio una de otra.</summary>
    private static List<List<int>> Lines(List<Bounds2> boxes)
    {
        var tall = boxes.Select(b => b.Height).Where(h => h > 0).OrderBy(h => h).ToList();
        if (tall.Count == 0) return [];
        var union = new UnionFind(boxes.Count);
        var grid = new SpatialGrid<int>(tall[tall.Count / 2] * 4);
        for (var i = 0; i < boxes.Count; i++) grid.Add(boxes[i], i);
        for (var i = 0; i < boxes.Count; i++)
        {
            var h = Math.Max(boxes[i].Height, tall[tall.Count / 2]);
            foreach (var (box, j) in grid.Query(boxes[i].Center, boxes[i].Width / 2 + 1.5 * h))
                if (j != i && Math.Abs(box.Center.Y - boxes[i].Center.Y) <= 0.3 * h && Math.Max(box.Height, boxes[i].Height) <= 1.6 * h) union.Union(i, j);
        }
        return Enumerable.Range(0, boxes.Count).GroupBy(union.Find).Where(g => g.Count() >= 2).Select(g => g.ToList()).ToList();
    }

    internal static Bounds2 BoxOf(IEnumerable<Segment2> segments) => Bounds2.FromPoints(segments.SelectMany(s => new[] { s.A, s.B }))!.Value;
}
