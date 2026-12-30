using System.Text.RegularExpressions;
using ACadSharp;
using ACadSharp.Entities;
using ACadSharp.Tables;
using CSMath;
using DwgExtract.Business.Abstractions;
using DwgExtract.Business.Geometry;
using DwgExtract.Business.Options;
using Microsoft.Extensions.Options;

namespace DwgExtract.Business.Reading.Pdf;

/// <summary>
/// PDF vectorial exportado de un programa de CAD. Entrega el mismo documento que un DWG: los símbolos reconocidos como
/// bloques, las tuberías como polilíneas en su capa y las flechas como SOLID; el resto del proceso no cambia. Las
/// coordenadas quedan en puntos de la hoja. Un plano de planta (con capas y tags de texto) se lee con <see cref="PlotPlanReader"/>.
/// </summary>
public sealed class PdfDrawingReader(ITextRecognizer recognizer, IOptions<DwgExtractOptions> options) : IDwgReader
{
    /// <summary>Capa de las tuberías: su nombre cumple el patrón de capas de tubería.</summary>
    public const string PipeLayer = "PDF Tuberias", SymbolLayer = "PDF Simbolos", TextLayer = "PDF Textos";
    /// <summary>Bloque de rótulo sin geometría con el número de corriente: el visor se lo da a la línea junto a la que está.</summary>
    private const string StreamBlock = "PDF_CORRIENTE_block";

    private readonly DwgExtractOptions _options = options.Value;

    public bool Supports(string fileName) => Path.GetExtension(fileName).Equals(".pdf", StringComparison.OrdinalIgnoreCase);

    public DwgReadResult Read(Stream stream, string fileName) => PdfPageReader.Read(stream, fileName, (page, pageCount) =>
    {
        var plotPlan = new PlotPlanReader(_options);
        return plotPlan.Matches(page) ? plotPlan.Read(page, pageCount) : ReadDiagram(PdfPageReader.Extract(page, pageCount, fileName));
    });

    private DwgReadResult ReadDiagram(PdfPageContent page)
    {
        var plan = new PlanAnalyzer(page, recognizer).Analyze();
        var tagPattern = new Regex(_options.PdfTagPattern);
        TagText.Repair(plan.Texts, tagPattern);
        var unit = Math.Max(page.Width, page.Height) / 1224;
        var placed = SymbolCatalog.Classify(plan.Symbols, 0.35 * unit);
        var tags = Tags(plan, placed, tagPattern, unit);
        return new DwgReadResult(Build(page, plan, placed, tags, tagPattern), Notifications(page, plan, placed, tags)) { Producer = "PDF vectorial" };
    }

    /// <summary>
    /// Nombre de cada símbolo: el texto que tiene centrado adentro (un instrumento, una caja rotulada) o el tag de equipo más
    /// cercano. Cada tag va a un solo símbolo; los de un banco de equipos iguales ("P-1/P-2" arriba y "P-3" abajo, para tres
    /// bombas) se reparten de arriba hacia abajo si son tantos como equipos.
    /// </summary>
    private Dictionary<PlanSymbol, string> Tags(PlanContent plan, List<PlacedSymbol> placed, Regex pattern, double unit)
    {
        var result = new Dictionary<PlanSymbol, string>(ReferenceEqualityComparer.Instance);
        var labels = plan.Texts.Select(t => (text: t, tags: TagText.Find(t.Text, pattern))).Where(t => t.tags.Count > 0).ToList();
        foreach (var s in plan.Symbols)
        {
            var inner = plan.Texts.Where(t => s.Box.Contains(t.Box.Center) && t.Box.Width <= s.Box.Width && Math.Abs(t.Box.Center.X - s.Box.Center.X) <= 0.25 * s.Box.Width && t.Text.Length > 1 && labels.All(l => l.text != t)).OrderByDescending(t => t.Box.MaxY).ToList();
            if (inner.Count > 0) result[s] = string.Join(" ", inner.Select(t => t.Text));
        }

        var free = placed.Where(p => p.Symbol.Box.Size >= _options.PdfMinEquipmentSize * unit && !result.ContainsKey(p.Symbol)).ToList();
        var owner = labels.ToDictionary(l => l.text, l => free.Select(p => (p, d: Score(l.text.Box, p.Symbol.Box, unit))).Where(x => x.d < double.MaxValue).OrderBy(x => x.d).FirstOrDefault().p,
            (IEqualityComparer<PlanText>)ReferenceEqualityComparer.Instance);
        foreach (var bank in Banks(free, unit))
        {
            var own = labels.Where(l => owner[l.text] is { } p && bank.Contains(p)).OrderByDescending(l => l.text.Box.Center.Y).SelectMany(l => l.tags).Distinct().ToList();
            if (own.Count != bank.Count) continue;
            for (var i = 0; i < bank.Count; i++) result[bank[i].Symbol] = own[i];
            labels.RemoveAll(l => owner[l.text] is { } p && bank.Contains(p));
        }

        var pairs = from label in labels
                    from symbol in plan.Symbols
                    where symbol.Box.Size >= _options.PdfMinEquipmentSize * unit && !result.ContainsKey(symbol)
                    let score = Score(label.text.Box, symbol.Box, unit)
                    where score < double.MaxValue
                    orderby score
                    select (label, symbol);
        var used = new HashSet<PlanText>(ReferenceEqualityComparer.Instance);
        foreach (var (label, symbol) in pairs.ToList())
            if (!used.Contains(label.text) && result.TryAdd(symbol, string.Join("/", label.tags))) used.Add(label.text);
        return result;
    }

    /// <summary>El tag va centrado encima o debajo de su equipo: uno cercano pero corrido es de otro.</summary>
    private double Score(Bounds2 label, Bounds2 symbol, double unit)
    {
        var distance = Distance(label, symbol);
        return distance > _options.PdfTagDistance * unit ? double.MaxValue : distance + 0.5 * Math.Abs(label.Center.X - symbol.Center.X);
    }

    /// <summary>Equipos iguales en columna, de arriba hacia abajo.</summary>
    private static IEnumerable<List<PlacedSymbol>> Banks(List<PlacedSymbol> symbols, double unit)
    {
        foreach (var column in symbols.GroupBy(s => (s.Type.Name, Math.Round(s.Symbol.Box.Center.X / (2 * unit)))))
        {
            var bank = new List<PlacedSymbol>();
            foreach (var s in column.OrderByDescending(s => s.Symbol.Box.Center.Y))
            {
                if (bank.Count > 0 && bank[^1].Symbol.Box.MinY - s.Symbol.Box.MaxY > 30 * unit)
                {
                    if (bank.Count > 1) yield return bank;
                    bank = [];
                }
                bank.Add(s);
            }
            if (bank.Count > 1) yield return bank;
        }
    }

    private static CadDocument Build(PdfPageContent page, PlanContent plan, List<PlacedSymbol> placed, Dictionary<PlanSymbol, string> tags, Regex tagPattern)
    {
        var document = new CadDocument();
        document.Header.ProxyGraphics = true; // no hay objetos personalizados que hayan perdido su dibujo
        Layer LayerOf(string name)
        {
            if (document.Layers.TryGetValue(name, out var layer)) return layer;
            document.Layers.Add(layer = new Layer(name));
            return layer;
        }

        foreach (var type in placed.Select(p => p.Type).Distinct())
        {
            var block = new BlockRecord(type.Name);
            foreach (var s in type.Shape) block.Entities.Add(new Line { StartPoint = P(s.A), EndPoint = P(s.B) });
            document.BlockRecords.Add(block);
        }
        foreach (var p in placed)
        {
            var insert = new Insert(document.BlockRecords[p.Type.Name])
            {
                InsertPoint = P(p.Symbol.Box.Center), Rotation = p.Rotation, XScale = p.Mirrored ? -1 : 1, Layer = LayerOf(SymbolLayer),
            };
            // Altura 0: el texto ya está en el plano, el atributo solo lleva el dato
            if (tags.TryGetValue(p.Symbol, out var tag)) insert.Attributes.Add(new AttributeEntity { Tag = "TAG", Value = tag, Height = 0 });
            document.Entities.Add(insert);
        }

        if (plan.Streams.Count > 0) document.BlockRecords.Add(new BlockRecord(StreamBlock));
        foreach (var s in plan.Streams)
        {
            var insert = new Insert(document.BlockRecords[StreamBlock]) { InsertPoint = P(s.Center), Layer = LayerOf(TextLayer) };
            insert.Attributes.Add(new AttributeEntity
            {
                Tag = "SEGMENT", Value = s.Text, Height = Math.Max(s.TextHeight, 0.1), InsertPoint = P(s.Center), Rotation = s.PipeRotation, Layer = LayerOf(TextLayer),
            });
            document.Entities.Add(insert);
        }

        foreach (var pipe in plan.Pipes)
        {
            var line = new LwPolyline { Layer = LayerOf(PipeLayer) };
            foreach (var v in pipe) line.Vertices.Add(new LwPolyline.Vertex(new XY(v.X, v.Y)));
            document.Entities.Add(line);
        }
        foreach (var t in plan.Arrows)
            document.Entities.Add(new Solid { FirstCorner = P(t[0]), SecondCorner = P(t[1]), ThirdCorner = P(t[2]), FourthCorner = P(t[2]), Layer = LayerOf(PipeLayer) });
        foreach (var (layer, s) in plan.Lines)
            document.Entities.Add(new Line { StartPoint = P(s.A), EndPoint = P(s.B), Layer = LayerOf(layer) });
        foreach (var t in plan.Texts)
            document.Entities.Add(new TextEntity
            {
                Value = TagText.Clean(t.Text, tagPattern), Height = Math.Max(t.Height, 0.1), Rotation = t.Rotation, Layer = LayerOf(TextLayer),
                InsertPoint = t.Rotation == 0 ? new XYZ(t.Box.MinX, t.Box.MinY, 0) : new XYZ(t.Box.MaxX, t.Box.MinY, 0),
            });
        return document;

        static XYZ P(Vec2 p) => new(p.X, p.Y, 0);
    }

    private List<string> Notifications(PdfPageContent page, PlanContent plan, List<PlacedSymbol> placed, Dictionary<PlanSymbol, string> tags)
    {
        var notes = new List<string>
        {
            $"Leído desde un PDF: los tipos de símbolo, las tuberías y los tags se dedujeron del dibujo ({placed.Select(p => p.Type).Distinct().Count()} tipos, {tags.Count} de {placed.Count} símbolos con nombre). Revíselos antes de usar la escena.",
        };
        if (page.PageCount > 1) notes.Add($"El PDF tiene {page.PageCount} páginas: se leyó solo la {page.PageNumber}, la que tiene más dibujo.");
        if (page.Texts.Count == 0 && !recognizer.IsAvailable) notes.Add("Las letras del PDF son trazos y este servidor no tiene OCR: el plano queda sin tags ni textos.");
        else if (plan.UnreadGlyphs > 0) notes.Add($"{plan.UnreadGlyphs} trazos pequeños no se pudieron leer como texto; quedan en la capa '{PlanAnalyzer.UnreadLayer}'.");
        return notes;
    }

    private static double Distance(Bounds2 a, Bounds2 b)
    {
        var dx = Math.Max(0, Math.Max(a.MinX - b.MaxX, b.MinX - a.MaxX));
        var dy = Math.Max(0, Math.Max(a.MinY - b.MaxY, b.MinY - a.MaxY));
        return Math.Sqrt(dx * dx + dy * dy);
    }
}
