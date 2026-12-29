using DwgExtract.Business.Abstractions;
using DwgExtract.Business.Options;
using DwgExtract.Business.Plant;
using DwgExtract.Business.Plant.Sqlite;
using Microsoft.Extensions.DependencyInjection;

namespace DwgExtract.Business.Tests;

/// <summary>
/// Caché de Plant 3D incrustada en el DWG dorado. Los conteos esperados se obtuvieron leyendo la misma base con el motor
/// SQLite oficial (node:sqlite), así que validan el lector propio.
/// </summary>
[TestClass]
public sealed class PlantDataTests
{
    private const string FileName = "GENERAL BATERIA 2.dwg";
    private static SqliteDatabase _db = null!;
    private static PlantData _plant = null!;

    [ClassInitialize]
    public static void Load(TestContext _)
    {
        var path = TestServices.FindUpwards(FileName);
        if (path is null) Assert.Inconclusive($"No se encontró '{FileName}'.");

        using var services = TestServices.Create();
        using var stream = File.OpenRead(path);
        var document = services.GetRequiredService<IDwgReader>().Read(stream, FileName).Document;
        var bytes = PlantDataReader.ExtractDatabase(document, new DwgExtractOptions())!;
        _db = new SqliteDatabase(bytes);
        _plant = services.GetRequiredService<IPlantDataReader>().Read(document, out var warning)!;
        Assert.IsNull(warning);
    }

    [TestMethod]
    public void Sqlite_ReadsEveryTableWithTheOfficialRowCounts()
    {
        Assert.AreEqual(68, _db.Tables.Count);
        var expected = new Dictionary<string, int>
        {
            ["PnPDataLinks"] = 1318, ["PnPBase"] = 2781, ["PnPTables"] = 710, ["PnPProperties"] = 981,
            ["PnPColumnAttributes"] = 4046, ["PnPTableAttributes"] = 1856, ["PnPRowRelations"] = 2756,
            ["EngineeringItems"] = 582, ["PipeLines"] = 265, ["HandValves"] = 214, ["LineInlineAsset"] = 243,
            ["LineStartAsset"] = 58, ["LineEndAsset"] = 63, ["PipeLineGroup"] = 143, ["Tanks"] = 3,
            ["PnPRelationshipProperties"] = 0,
        };
        foreach (var (table, count) in expected)
            Assert.AreEqual(count, _db.ReadTable(table).Count(), table);
    }

    [TestMethod]
    public void Sqlite_ResolvesRowIdAliasAndTypes()
    {
        var lines = _db.ReadTable("PipeLines").ToList();
        Assert.IsTrue(lines.All(r => r["PnPID"] is long), "PnPID es alias del rowid: nunca nulo");
        var row = lines.Single(r => (long)r["PnPID"]! == 117);
        Assert.AreEqual("4\"-100HC01-?-?", row["Tag"]);
        Assert.AreEqual("4\"", row["Size"]);
        Assert.IsTrue(_db.ReadTable("PnPDataLinks").All(r => r["DwgHandleLow"] is long));
    }

    [TestMethod]
    public void Plant_LinksHandlesToObjectsAcrossTheClassChain()
    {
        Assert.AreEqual(1318, _plant.LinkCount);

        var line = _plant.ByHandle("698C")!;
        Assert.AreEqual("Primary", line.ClassName);
        Assert.AreEqual("Primary Line Segment", line.DisplayClass);
        Assert.AreEqual("4\"-100HC01-?-?", line.Get("Tag"));
        Assert.AreEqual("100HC01", line.Get("Spec"));
        Assert.IsTrue(line.Properties.Any(p => p.Column == "DesignPressure" && p.Value == ""), "Las propiedades vacías se conservan");
        Assert.IsFalse(line.Properties.Any(p => p.Column is "PnPID" or "AcquisitionProperties"));

        var valve = _plant.ByHandle("6997")!;
        Assert.AreEqual("GateValve", valve.ClassName);
        Assert.AreEqual("HA-597", valve.Get("Tag"));
        Assert.IsNull(_plant.ByHandle("FFFFFF"));
    }

    [TestMethod]
    public async Task Pipes_RunInFlowDirection_AgreeingWithPlantStartAndEnd()
    {
        // El inicio de cada tubería unida debe ser el inicio oficial de su línea en Plant (LineStartAsset/LineEndAsset)
        using var services = TestServices.Create();
        await using var stream = File.OpenRead(TestServices.FindUpwards(FileName)!);
        var drawings = services.GetRequiredService<IDrawingService>();
        var scene = drawings.GetScene((await drawings.UploadAsync(stream, FileName)).Id)!;
        int agree = 0, reversed = 0;
        foreach (var pipe in scene.Pipes)
        {
            var r = _plant.LineRelations(pipe.Id);
            if (r is null) continue;
            if (r.Start.Contains(pipe.Start.ConnectsTo ?? "") || r.End.Contains(pipe.End.ConnectsTo ?? "")) agree++;
            if (r.Start.Contains(pipe.End.ConnectsTo ?? "") || r.End.Contains(pipe.Start.ConnectsTo ?? "")) reversed++;
        }
        Console.WriteLine($"Sentido: {agree} coinciden con Plant, {reversed} al revés");
        Assert.IsTrue(agree >= 40, $"Coinciden: {agree}");
        Assert.IsTrue(reversed <= agree / 10, $"Al revés: {reversed} de {agree + reversed}");
        Assert.IsTrue(scene.Pipes.All(p => p.Directed));
    }

    [TestMethod]
    public void Plant_ExposesOfficialLineRelations()
    {
        var relations = _plant.LineRelations("6991")!;
        CollectionAssert.AreEqual(new[] { "751B" }, relations.End.ToList());
        CollectionAssert.AreEqual(new[] { "6997" }, relations.Inline.ToList());
        Assert.AreEqual(0, relations.Start.Count);
        Assert.IsNotNull(relations.LineGroup);

        Assert.AreEqual(7, _plant.LineRelations("69D7")!.Inline.Count);
    }
}
