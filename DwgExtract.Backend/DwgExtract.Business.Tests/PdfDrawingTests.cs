using System.Text.RegularExpressions;
using DwgExtract.Business.Abstractions;
using DwgExtract.Business.Exceptions;
using DwgExtract.Business.Geometry;
using DwgExtract.Business.Models;
using DwgExtract.Business.Options;
using DwgExtract.Business.Reading.Pdf;
using Microsoft.Extensions.DependencyInjection;
using UglyToad.PdfPig.Content;
using UglyToad.PdfPig.Core;
using UglyToad.PdfPig.Fonts.Standard14Fonts;
using UglyToad.PdfPig.Writer;

namespace DwgExtract.Business.Tests;

/// <summary>PDF vectorial: sin bloques ni capas, todo se deduce de los trazos. Hoja de 1224 × 792 con texto real (sin OCR).</summary>
[TestClass]
public sealed class PdfDrawingTests
{
    /// <summary>Dibuja la hoja con las mismas primitivas que un ploteo: rectas sueltas, sin bloques.</summary>
    private sealed class Sheet
    {
        private readonly PdfDocumentBuilder _builder = new();
        private readonly PdfPageBuilder _page;
        private readonly PdfDocumentBuilder.AddedFont _font;

        public Sheet()
        {
            _page = _builder.AddPage(1224, 792);
            _font = _builder.AddStandard14Font(Standard14Font.Helvetica);
        }

        public Sheet Path(params (double x, double y)[] points)
        {
            for (var i = 1; i < points.Length; i++) _page.DrawLine(new PdfPoint(points[i - 1].x, points[i - 1].y), new PdfPoint(points[i].x, points[i].y), 0.4);
            return this;
        }

        public Sheet Text(string text, double x, double y) { _page.AddText(text, 4, new PdfPoint(x, y), _font); return this; }
        /// <summary>Válvula: dos triángulos unidos por la punta, de 8 × 4.</summary>
        public Sheet Valve(double x, double y) => Path((x - 4, y - 2), (x + 4, y + 2), (x + 4, y - 2), (x - 4, y + 2), (x - 4, y - 2));
        public Sheet VerticalValve(double x, double y) => Path((x - 2, y - 4), (x + 2, y + 4), (x - 2, y + 4), (x + 2, y - 4), (x - 2, y - 4));
        /// <summary>Tanque de techo cónico, de 30 × 40, con la base en (x, y).</summary>
        public Sheet Tank(double x, double y) => Path((x, y), (x + 30, y), (x + 30, y + 34), (x + 15, y + 40), (x, y + 34), (x, y)).Path((x, y + 34), (x + 30, y + 34));
        public byte[] Build() => _builder.Build();
    }

    private static Sheet Plan()
    {
        var s = new Sheet();
        // Marco y cajetín
        s.Path((40, 40), (1184, 40), (1184, 752), (40, 752), (40, 40)).Path((40, 100), (1184, 100)).Path((300, 40), (300, 100));
        s.Tank(200, 400).Text("16T-1001", 206, 390);
        s.Tank(600, 400).Text("16T-1002", 606, 390);
        // Del primer tanque al segundo, con una válvula; otra tubería la cruza por un corte
        s.Path((230, 420), (346, 420)).Valve(350, 420).Path((354, 420), (445, 420)).Path((455, 420), (600, 420));
        s.Path((450, 250), (450, 546)).VerticalValve(450, 550).Path((450, 554), (450, 700));
        // Esquina
        s.Path((630, 410), (760, 410), (760, 300), (900, 300)).Valve(904, 300).Path((908, 300), (1100, 300));
        return s;
    }

    private static async Task<DrawingScene> UploadAsync(byte[] pdf, string name = "plano.pdf")
    {
        using var services = TestServices.Create();
        var drawings = services.GetRequiredService<IDrawingService>();
        return drawings.GetScene((await drawings.UploadAsync(new MemoryStream(pdf), name)).Id)!;
    }

    [TestMethod]
    public async Task Symbols_AreGroupedByShape_EvenTurned()
    {
        var scene = await UploadAsync(Plan().Build());

        Assert.AreEqual("PDF vectorial", scene.Source.Producer);
        CollectionAssert.AreEqual(new[] { 3, 2 }, scene.Groups.Select(g => g.Count).OrderByDescending(c => c).ToList(), "3 válvulas y 2 tanques");
        var valves = scene.Groups.Single(g => g.Count == 3).ComponentIds.Select(id => scene.Components.Single(c => c.Id == id)).ToList();
        Assert.AreEqual(1, valves.Count(v => Math.Abs(Math.Sin(v.Rotation)) > 0.99), "La válvula vertical es la misma, girada");
    }

    [TestMethod]
    public async Task Tags_GoToTheEquipmentTheyAreWrittenUnder()
    {
        var scene = await UploadAsync(Plan().Build());
        CollectionAssert.AreEqual(new[] { "16T-1001", "16T-1002" }, scene.Components.OrderBy(c => c.Position[0]).Where(c => c.Tag is not null).Select(c => c.Tag).ToList());
        Assert.IsTrue(scene.Components.Where(c => c.Tag is not null).All(c => c.Size > 30));
    }

    [TestMethod]
    public async Task Pipes_KeepTheirCornersAndPassThroughCrossings()
    {
        var scene = await UploadAsync(Plan().Build());
        Assert.AreEqual(LayerRoles.Pipe, scene.Layers.Single(l => l.Name == PdfDrawingReader.PipeLayer).SuggestedRole);
        var pipes = scene.Lines.Where(l => l.Layer == PdfDrawingReader.PipeLayer).ToList();
        Assert.AreEqual(6, pipes.Count);
        Assert.IsTrue(pipes.Any(p => Ends(p, 354, 600)), "La cortada por el cruce es una sola");
        Assert.IsTrue(pipes.Any(p => p.Points.Count == 4), "La de las esquinas es una sola");
        Assert.AreEqual(LayerRoles.Hidden, scene.Layers.Single(l => l.Name == PlanAnalyzer.FrameLayer).SuggestedRole);

        static bool Ends(LineDto p, double a, double b)
        {
            var x = new[] { p.Points[0][0], p.Points[^1][0] }.Order().ToList();
            return Math.Abs(x[0] - a) < 0.5 && Math.Abs(x[1] - b) < 0.5;
        }
    }

    [TestMethod]
    public async Task ParallelPipesWithRungs_AreNotAnEquipment()
    {
        // Dos cabezales unidos por ramales: los rectángulos que encierran no son cajas
        var sheet = new Sheet().Path((200, 200), (200, 330)).Path((260, 200), (260, 330));
        for (var y = 220; y <= 310; y += 30) sheet.Path((200, y), (260, y));
        for (var i = 0; i < 10; i++) sheet.Tank(400 + 60 * i, 500).Path((415 + 60 * i, 500), (415 + 60 * i, 400));
        var scene = await UploadAsync(sheet.Build());
        Assert.AreEqual(10, scene.Components.Count);
        Assert.AreEqual(1, scene.Groups.Count);
    }

    [TestMethod]
    public async Task SameFile_GivesTheSameGroupKeys()
    {
        var pdf = Plan().Build();
        CollectionAssert.AreEqual((await UploadAsync(pdf)).Groups.Select(g => g.Key).ToList(), (await UploadAsync(pdf)).Groups.Select(g => g.Key).ToList());
    }

    [TestMethod]
    public async Task PdfWithoutADrawing_OrCorrupt_IsRejected()
    {
        await Assert.ThrowsExceptionAsync<DrawingReadException>(() => UploadAsync(new Sheet().Text("Solo texto", 100, 100).Build()));
        await Assert.ThrowsExceptionAsync<DrawingReadException>(() => UploadAsync([1, 2, 3, 4]));
    }

    [TestMethod]
    public void OcrTags_AreRepaired()
    {
        var tag = new Regex(new DwgExtractOptions().PdfTagPattern);
        CollectionAssert.AreEqual(new[] { "16V-1001" }, TagText.Find("1 6V-lOOl", tag).ToList());
        CollectionAssert.AreEqual(new[] { "16P-3545", "16P-3546", "16P-3547" }, TagText.Find("16P-3545/46/47", tag).ToList());
        CollectionAssert.AreEqual(new[] { "16V-2002" }, TagText.Find("16V-2002 K.O.", tag).ToList());
        Assert.AreEqual(0, TagText.Find("CAPACITY: 20.000 BPD", tag).Count);
        Assert.AreEqual("NOTE 5", TagText.Clean("NOTE 5", tag));

        var box = new Bounds2(0, 0, 1, 1);
        var texts = new[] { "16V-1002", "16V-1003", "16P-3034", "IN-1002", "6V-1501", "16IN-1003" }.Select(t => new PlanText(t, box, 0)).ToList();
        TagText.Repair(texts, tag);
        Assert.AreEqual("16V-1002", texts[3].Text);
        Assert.AreEqual("16V-1501", texts[4].Text);
        Assert.AreEqual("16V-1003", texts[5].Text);
    }
}
