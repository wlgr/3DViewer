using System.Globalization;
using System.Text;
using DwgExtract.Business.Abstractions;
using DwgExtract.Business.Models;
using DwgExtract.Business.Reading.Pdf;
using Microsoft.Extensions.DependencyInjection;

namespace DwgExtract.Business.Tests;

/// <summary>Plano de planta en PDF: capas de AutoCAD, tags como texto real con línea guía y achurado de áreas clasificadas.</summary>
[TestClass]
public sealed class PlotPlanTests
{
    /// <summary>PDF mínimo escrito a mano: el constructor de PdfPig no crea capas (contenido opcional).</summary>
    private sealed class LayeredPdf
    {
        private readonly List<string> _layers = [];
        private readonly StringBuilder _content = new();

        public LayeredPdf Layer(string name)
        {
            if (_layers.Count > 0) _content.Append("EMC\n");
            _layers.Add(name);
            _content.Append($"/OC /L{_layers.Count - 1} BDC\n");
            return this;
        }

        public LayeredPdf Line(double x1, double y1, double x2, double y2) =>
            Add(string.Create(CultureInfo.InvariantCulture, $"{x1} {y1} m {x2} {y2} l S"));

        public LayeredPdf Box(double x, double y, double w, double h) =>
            Line(x, y, x + w, y).Line(x + w, y, x + w, y + h).Line(x + w, y + h, x, y + h).Line(x, y + h, x, y);

        public LayeredPdf Circle(double x, double y, double r)
        {
            var k = 0.5523 * r;
            return Add(string.Create(CultureInfo.InvariantCulture,
                $"{x + r} {y} m {x + r} {y + k} {x + k} {y + r} {x} {y + r} c {x - k} {y + r} {x - r} {y + k} {x - r} {y} c {x - r} {y - k} {x - k} {y - r} {x} {y - r} c {x + k} {y - r} {x + r} {y - k} {x + r} {y} c S"));
        }

        public LayeredPdf Text(string text, double x, double y, bool vertical = false) =>
            Add($"BT /F1 2 Tf {(vertical ? "0 1 -1 0" : "1 0 0 1")} {x} {y} Tm ({text}) Tj ET");

        private LayeredPdf Add(string operators) { _content.Append(operators).Append('\n'); return this; }

        public byte[] Build()
        {
            var content = _content + "EMC\n";
            const int first = 6;
            var refs = string.Join(" ", _layers.Select((_, i) => $"{first + i} 0 R"));
            var objects = new List<string>
            {
                $"<</Type/Catalog/Pages 2 0 R/OCProperties<</OCGs[{refs}]/D<</Order[{refs}]>>>>>>",
                "<</Type/Pages/Kids[3 0 R]/Count 1>>",
                $"<</Type/Page/Parent 2 0 R/MediaBox[0 0 1224 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>/Properties<<{string.Concat(_layers.Select((_, i) => $"/L{i} {first + i} 0 R"))}>>>>>>",
                $"<</Length {content.Length}>>stream\n{content}endstream",
                "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
            };
            objects.AddRange(_layers.Select(l => $"<</Type/OCG/Name({l})>>"));
            var pdf = new StringBuilder("%PDF-1.5\n");
            var offsets = new List<int>();
            for (var i = 0; i < objects.Count; i++) { offsets.Add(pdf.Length); pdf.Append($"{i + 1} 0 obj\n{objects[i]}\nendobj\n"); }
            var xref = pdf.Length;
            pdf.Append($"xref\n0 {objects.Count + 1}\n0000000000 65535 f \n");
            foreach (var o in offsets) pdf.Append($"{o:0000000000} 00000 n \n");
            pdf.Append($"trailer<</Size {objects.Count + 1}/Root 1 0 R>>\nstartxref\n{xref}\n%%EOF");
            return Encoding.ASCII.GetBytes(pdf.ToString());
        }
    }

    private static LayeredPdf Plan()
    {
        var pdf = new LayeredPdf().Layer("PLANTA");
        // Tanques con el tag escrito adentro, en su dique
        for (var i = 0; i < 5; i++) pdf.Circle(200 + 60 * i, 500, 20).Text($"ATK-740{i}", 196 + 60 * i, 505);
        pdf.Box(170, 470, 300, 60);
        // Una línea junto al tag de un tanque que termina en el vecino no es su guía
        pdf.Line(318, 504, 372, 504);
        // Vasijas verticales: el tag va abajo, con una línea guía por su eje; el cuerpo está suelto del cabezal
        for (var i = 0; i < 6; i++)
        {
            var x = 200 + 30 * i;
            pdf.Box(x - 3, 400, 6, 16).Box(x - 2, 416.2, 4, 3).Line(x, 370, x, 408).Text($"ASEP-741{i}", x + 2, 372, vertical: true);
            // Tubería que sale hacia un lado
            pdf.Line(x + 2, 417, x + 12, 417);
        }
        // Listas: una con su fila de bombas iguales y otra sin dibujo
        pdf.Text("AP-7403A/B/C/D", 480, 400);
        for (var i = 0; i < 4; i++) pdf.Box(510 + 9 * i, 398, 4, 7);
        pdf.Text("AP-7409A/B", 480, 440);
        // Tag sin dibujo cerca
        pdf.Text("AX-7499", 420, 380);
        pdf.Layer("Hatch-Div 1");
        for (var y = 398; y < 420; y += 2) pdf.Line(190, y, 210, y);
        pdf.Layer("Hatch-Div 2");
        for (var y = 398; y < 420; y += 2) pdf.Line(190, y + 1, 240, y + 1);
        // Figura de detalle: otra vista, sin tags y lejos
        pdf.Layer("DETALLES").Circle(900, 500, 30).Layer("ROT-Bordes").Box(20, 20, 1180, 750).Layer("COTA").Line(200, 450, 260, 450);
        return pdf;
    }

    private static async Task<DrawingScene> UploadAsync(byte[] pdf)
    {
        using var services = TestServices.Create();
        var drawings = services.GetRequiredService<IDrawingService>();
        return drawings.GetScene((await drawings.UploadAsync(new MemoryStream(pdf), "planta.pdf")).Id)!;
    }

    [TestMethod]
    public async Task Equipment_IsLocatedByItsTag_AndGroupedByType()
    {
        var scene = await UploadAsync(Plan().Build());

        Assert.AreEqual("PDF plano de planta", scene.Source.Producer);
        CollectionAssert.AreEquivalent(new[] { "Planta - Tanque (ATK):5", "Planta - Separador (ASEP):6", "Planta - AX:1", "Planta - Bomba (AP):6" }, scene.Groups.Select(g => $"{g.Label}:{g.Count}").ToList());

        var tank = scene.Components.Single(c => c.Tag == "ATK-7402");
        Assert.AreEqual(320, tank.Position[0], 0.5);
        Assert.AreEqual(40, tank.Size, 0.5);
        CollectionAssert.AreEqual(Enumerable.Range(0, 5).Select(i => 200 + 60 * i).ToList(),
            scene.Components.Where(c => c.Tag!.StartsWith("ATK")).OrderBy(c => c.Tag).Select(c => (int)Math.Round(c.Position[0])).ToList());
        var vessel = scene.Components.Single(c => c.Tag == "ASEP-7413");
        Assert.AreEqual(290, vessel.Position[0], 0.5);
        Assert.AreEqual(19.2, vessel.Size, 0.5, "Cuerpo y cabezal son el mismo equipo; la tubería no");
        Assert.AreEqual(1, Math.Abs(Math.Sin(vessel.Rotation)), 0.01, "El eje largo es vertical");
        Assert.AreEqual("aproximada", scene.Components.Single(c => c.Tag == "AX-7499").Attributes["HUELLA"]);
    }

    [TestMethod]
    public async Task ClassifiedAreas_KeepTheirLayer_AndTheStrictestAppliesToTheEquipment()
    {
        var scene = await UploadAsync(Plan().Build());
        string Zone(string tag) => scene.Components.Single(c => c.Tag == tag).Attributes[PlotPlanReader.ZoneAttribute];
        Assert.AreEqual("Clase I, División 1", Zone("ASEP-7410"), "Está en las dos");
        Assert.AreEqual("Clase I, División 2", Zone("ASEP-7411"));
        Assert.AreEqual("Sin achurado detectado", Zone("ATK-7400"));
        Assert.AreEqual(11, scene.Lines.Count(l => l.Layer == PlotPlanReader.ZoneLayerPrefix + "1"));
        Assert.AreEqual(1, scene.Lines.Where(l => l.Layer == PlotPlanReader.ZoneLayerPrefix + "2").Select(l => l.Color).Distinct().Count());
    }

    [TestMethod]
    public async Task DetailsAndTitleBlock_AreLeftOut_AndNothingIsAPipe()
    {
        var scene = await UploadAsync(Plan().Build());
        Assert.IsTrue(scene.Lines.All(l => l.Points.All(p => p[0] < 600)));
        Assert.IsFalse(scene.Lines.Any(l => l.Points[0][1] == 450), "Las cotas no son parte de la planta");
        Assert.IsFalse(scene.Layers.Any(l => l.SuggestedRole == LayerRoles.Pipe));
        Assert.AreEqual(0, scene.Pipes.Count);
    }

    [TestMethod]
    public async Task TagLists_AreOneEquipmentPerTag_OnTheirRowOrNextToTheTag()
    {
        var scene = await UploadAsync(Plan().Build());
        var pumps = scene.Components.Where(c => c.Tag!.StartsWith("AP-7403")).OrderBy(c => c.Tag).ToList();
        CollectionAssert.AreEqual(new[] { 512, 521, 530, 539 }, pumps.Select(c => (int)Math.Round(c.Position[0])).ToList());
        Assert.IsTrue(pumps.All(c => c.Attributes["HUELLA"] == PlotPlanReader.ListRow));
        var spread = scene.Components.Where(c => c.Tag!.StartsWith("AP-7409")).OrderBy(c => c.Tag).ToList();
        Assert.AreEqual(2, spread.Count);
        Assert.IsTrue(spread[0].Bbox[2] < spread[1].Bbox[0], "Sin montarse");
        Assert.IsTrue(spread.All(c => c.Attributes["HUELLA"] == PlotPlanReader.ListSpread));
        Assert.IsTrue(spread.All(c => c.Attributes[PlotPlanReader.ZoneAttribute] == "Por confirmar"), "Su posición no es la del equipo");
    }

    [TestMethod]
    public void TagLists_AreExpandedByLetter()
    {
        var tag = new System.Text.RegularExpressions.Regex(new Options.DwgExtractOptions().PdfTagPattern);
        CollectionAssert.AreEqual(new[] { "AF-7402C", "AF-7402D" }, TagText.Find("AF-7402/C/D", tag).ToList());
        CollectionAssert.AreEqual(new[] { "AP-7403A", "AP-7403B", "AP-7403C" },
            TagText.Find("AP-7403A/B/C", tag).ToList());
    }
}
