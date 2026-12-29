using DwgExtract.Business.Abstractions;
using DwgExtract.Business.Models;
using Microsoft.Extensions.DependencyInjection;

namespace DwgExtract.Business.Tests;

/// <summary>
/// Caso dorado: P&amp;ID de Plant 3D usado en la propuesta (PROPUESTA §11). Los valores esperados salen de los prototipos.
/// </summary>
[TestClass]
public sealed class GoldenDwgTests
{
    private const string FileName = "GENERAL BATERIA 2.dwg";
    private static DrawingScene _scene = null!;
    private static DrawingSummary _summary = null!;
    private static ServiceProvider _services = null!;

    [ClassInitialize]
    public static async Task Load(TestContext _)
    {
        var path = TestServices.FindUpwards(FileName);
        if (path is null) Assert.Inconclusive($"No se encontró '{FileName}'.");

        _services = TestServices.Create();
        var drawings = _services.GetRequiredService<IDrawingService>();
        await using var stream = File.OpenRead(path);
        _summary = await drawings.UploadAsync(stream, FileName);
        _scene = drawings.GetScene(_summary.Id)!;
    }

    [ClassCleanup]
    public static void Cleanup() => _services?.Dispose();

    [TestMethod]
    public void Report_DetectsPlantPid()
    {
        Assert.AreEqual("AC1027", _scene.Source.Version);
        Assert.AreEqual("Meters", _scene.Source.Units);
        Assert.IsTrue(_scene.Source.ProxyGraphics);
        Assert.AreEqual("AutoCAD P&ID", _scene.Source.Producer);
        Assert.AreEqual(267, _scene.Source.UnknownClasses["SLINE"]);
        Assert.AreEqual(766, _scene.Source.UnknownClasses["ACPPASSET"]);
    }

    [TestMethod]
    public void Pipes_AreJoinedWithStartEndAndVertices()
    {
        // 266 de 267 SLINE (una solo trae puntos de longitud cero)
        Assert.AreEqual(266, _scene.Pipes.Count);
        Assert.IsTrue(_scene.Pipes.All(p => p.Vertices.Count >= 2));
        Assert.IsTrue(_scene.Pipes.Count(p => p.Quality == "simple") >= 200, "La mayoría de las líneas deberían tener recorrido simple");
    }

    [TestMethod]
    public void Pipes_EndsConnectToComponents()
    {
        var ends = _scene.Pipes.SelectMany(p => new[] { p.Start, p.End }).ToList();
        var connected = ends.Count(e => e.Kind != "open");
        Assert.IsTrue(connected >= ends.Count * 0.75, $"Extremos conectados: {connected}/{ends.Count}");
    }

    [TestMethod]
    public void Components_AreIdentifiedByShape()
    {
        var proxies = _scene.Components.Where(c => c.Source == "ACPPASSET").ToList();
        Assert.AreEqual(337, proxies.Count, "Objetos inteligentes sin contar la capa de anotación");
        var exact = proxies.Count(c => c.Match?.Status == MatchStatus.Exact);
        Assert.IsTrue(exact >= 318, $"Coincidencias exactas: {exact}");
    }

    [TestMethod]
    public void Groups_GateValvesFormOneGroup()
    {
        var gate = _scene.Groups.Single(g => g.Key == "symbol:PIP GATE VALVE");
        Assert.AreEqual(145, gate.Count);
        Assert.AreEqual(MatchStatus.Exact, gate.MatchStatus);
    }

    [TestMethod]
    public void Components_ArcsDoNotInflateSymbolSize()
    {
        // La válvula de retención tiene dos arcos cortos de un círculo de radio ~12,9: contados como círculos completos
        // su caja medía 48,9 en vez de ~10 (el tamaño de las demás válvulas)
        var check = _scene.Components.Where(c => c.Symbol == "PIP CHECK VALVE").ToList();
        Assert.AreEqual(21, check.Count);
        Assert.IsTrue(check.All(c => c.Size is > 5 and <= 15), $"Tamaños: {string.Join(", ", check.Select(c => c.Size).Distinct())}");
    }

    [TestMethod]
    public void Nozzles_BelongToTheirEquipmentWithTheSideTheyLeaveFrom()
    {
        // El calentador 8068 trae 8 boquillas dibujadas: una arriba, una a la izquierda y seis a la derecha
        var heater = _scene.Components.Where(c => c.NozzleOf == "8068").ToDictionary(c => c.Id);
        CollectionAssert.AreEquivalent(new[] { "7D4D", "9042", "967F", "9755", "A238", "A240", "A248", "A250" }, heater.Keys.ToList());
        CollectionAssert.AreEqual(new double[] { 0, 1 }, heater["7D4D"].NozzleDirection);
        CollectionAssert.AreEqual(new double[] { -1, 0 }, heater["9042"].NozzleDirection);
        CollectionAssert.AreEqual(new double[] { 1, 0 }, heater["967F"].NozzleDirection);

        // Ninguna válvula ni equipo queda como boquilla, y las de Plant (FlangedNozzle) también tienen dueño
        Assert.IsTrue(_scene.Components.Where(c => c.NozzleOf is not null).All(c => c.Symbol?.Contains("NOZZLE") == true));
        Assert.IsTrue(_scene.Components.Count(c => c.Source == "ACPPASSET" && c.NozzleOf is not null) >= 6);

        var sheet = _scene.Properties["8068"].Sections.Single(s => s.Title == "Conexiones").Items;
        Assert.AreEqual("Boquillas del dibujo (8)", sheet.Single(i => i.Label.StartsWith("Boquillas")).Label);
    }

    [TestMethod]
    public void Layers_InstrumentLinesAreSuggestedAsSignals()
    {
        var roles = _scene.Layers.ToDictionary(l => l.Name, l => l.SuggestedRole);
        Assert.AreEqual(LayerRoles.Signal, roles["InstrumentLine"]);
        Assert.AreEqual(LayerRoles.Signal, roles["Instrument Line"]);
        Assert.AreEqual(LayerRoles.Pipe, roles["GasLine"]);
        Assert.AreEqual(LayerRoles.Pipe, roles["RedContraIncendios"]);
        Assert.IsTrue(_scene.Layers.Single(l => l.Name == "GasLine").PipeCount > 0);
    }

    [TestMethod]
    public void Groups_UnmatchedControlValvesAreGroupedByShape()
    {
        // Las 17 probables válvulas de control (16 arcos) vienen en dos variantes con distinto número de segmentos
        var shapes = _scene.Groups.Where(g => g.Key.StartsWith("shape:ACPPASSET:")).ToList();
        Assert.AreEqual(17, shapes.Sum(g => g.Count));
        Assert.AreEqual(2, shapes.Count);
        Assert.IsTrue(shapes.All(g => g.MatchStatus == MatchStatus.Unmatched));
    }

    [TestMethod]
    public void Groups_InsertAndProxyOfTheSameSymbolShareAGroup()
    {
        var blind = _scene.Groups.Single(g => g.Key == "symbol:PIP BLIND FLANGE");
        Assert.AreEqual(25, blind.Count);
        CollectionAssert.AreEquivalent(new[] { "INSERT", "ACPPASSET" }, blind.Sources.ToList());
    }

    [TestMethod]
    public void Groups_CoverEveryComponentOnce()
    {
        Assert.AreEqual(_scene.Components.Count, _scene.Groups.Sum(g => g.Count));
        Assert.IsTrue(_scene.Groups.All(g => g.Outline.Segments.Count + g.Outline.Circles.Count > 0 || g.Kind == "block"));
    }

    [TestMethod]
    public void Labels_GiveTagsToValves()
    {
        var tagged = _scene.Components.Count(c => c.Tag is not null);
        Assert.IsTrue(tagged >= 100, $"Componentes con tag: {tagged}");
    }

    [TestMethod]
    public void Properties_PipesAreNamedAndCarryPlantData()
    {
        Assert.IsTrue(_scene.Pipes.All(p => _scene.Properties.ContainsKey(p.Id)), "Toda tubería tiene ficha");
        Assert.IsTrue(_scene.Components.All(c => _scene.Properties.ContainsKey(c.Id)), "Todo componente tiene ficha");

        var pipe = _scene.Properties["698C"];
        Assert.AreEqual("pipe", pipe.Kind);
        Assert.AreEqual("4\"-100HC01", pipe.Name);
        var plant = pipe.Sections.Single(s => s.Title == "Plant 3D");
        Assert.IsTrue(plant.Items.Any(i => i.Value == "4\""), "Diámetro");
        Assert.IsTrue(plant.Items.Any(i => i.Value == "100HC01"), "Especificación");
        Assert.IsTrue(plant.Empty.Count > 0, "Las propiedades sin valor van aparte");
        Assert.IsTrue(pipe.Sections.Single(s => s.Title == "General").Items.Any(i => i.Label == "Longitud" && i.Value.EndsWith("m, esquemática")));

        var named = _scene.Pipes.Count(p => !_scene.Properties[p.Id].Name.Contains(" · "));
        Assert.IsTrue(named >= 200, $"Tuberías con nombre de Plant: {named}");
    }

    [TestMethod]
    public void Properties_UseOfficialPlantConnections()
    {
        var connections = _scene.Properties["6991"].Sections.Single(s => s.Title == "Conexiones").Items;
        StringAssert.Contains(connections.Single(i => i.Label == "Fin").Value, "(751B)");
        var inline = connections.Single(i => i.Label.StartsWith("En línea"));
        Assert.AreEqual("En línea (1)", inline.Label);
        StringAssert.Contains(inline.Value, "HA-597");

        var valve = _scene.Properties["6997"];
        Assert.AreEqual("component", valve.Kind);
        Assert.AreEqual("HA-597", valve.Name);
        StringAssert.Contains(valve.Subtitle, "Gate Valve");
        StringAssert.Contains(valve.Sections.Single(s => s.Title == "Conexiones").Items[0].Value, "(6991)");
    }

    [TestMethod]
    public async Task Upload_SameFileTwice_ReturnsSameId()
    {
        var path = TestServices.FindUpwards(FileName)!;
        await using var stream = File.OpenRead(path);
        var again = await _services.GetRequiredService<IDrawingService>().UploadAsync(stream, FileName);
        Assert.AreEqual(_summary.Id, again.Id);
    }

    [TestMethod]
    public void PrintStats()
    {
        var s = _scene;
        var ends = s.Pipes.SelectMany(p => new[] { p.Start, p.End }).GroupBy(e => e.Kind).Select(g => $"{g.Key}={g.Count()}");
        Console.WriteLine($"GapTol={s.Source.GapTolerance} pipes={s.Pipes.Count} branched={s.Pipes.Count(p => p.Quality == "branched")} ends: {string.Join(" ", ends)}");
        Console.WriteLine($"components={s.Components.Count} groups={s.Groups.Count} lines={s.Lines.Count} texts={s.Texts.Count}");
        Console.WriteLine("Tamaño por símbolo: " + string.Join(", ", s.Components.Where(c => c.Symbol is not null).GroupBy(c => c.Symbol)
            .Select(g => $"{g.Key}={g.Min(c => c.Size)}..{g.Max(c => c.Size)}")));
        foreach (var g in s.Groups) Console.WriteLine($"  {g.Count,4} {g.Kind,-6} {g.MatchStatus,-9} {g.Key} | {g.Label}");
        Console.WriteLine("Unhandled: " + string.Join(", ", s.Source.Unhandled.Select(kv => $"{kv.Key}={kv.Value}")));
        Console.WriteLine("Warnings: " + string.Join(" / ", s.Source.Warnings.Take(5)));
        Console.WriteLine("Layer roles: " + string.Join(", ", s.Layers.Select(l => $"{l.Name}:{l.SuggestedRole}:{l.LineCount}")));
    }
}
