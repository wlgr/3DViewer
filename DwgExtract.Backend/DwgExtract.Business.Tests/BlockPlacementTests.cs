using ACadSharp;
using ACadSharp.Entities;
using ACadSharp.Tables;
using CSMath;
using DwgExtract.Business.Geometry;
using DwgExtract.Business.Options;
using DwgExtract.Business.Topology;
using Microsoft.Extensions.Options;

namespace DwgExtract.Business.Tests;

/// <summary>
/// Geometría de bloques con transformación propia (no <c>Insert.Explode()</c> de ACadSharp), extents sin piezas sueltas
/// y reconocimiento de bloques contenedores. Casos tomados de planos reales (PLOT PLAN ECH 2022, ACN-102-2, GENERAL
/// BATERIA 2), reducidos a lo mínimo.
/// </summary>
[TestClass]
public sealed class BlockPlacementTests
{
    private static (CadDocument doc, BlockRecord block) Block(string name, params Entity[] entities)
    {
        var doc = new CadDocument();
        var block = new BlockRecord(name);
        doc.BlockRecords.Add(block);
        foreach (var e in entities) block.Entities.Add(e);
        return (doc, block);
    }

    private static Bounds2 WorldBounds(Entity entity)
    {
        var g = new ShapeGeometry();
        EntityGeometry.CollectWorld(entity, g);
        return g.GetBounds()!.Value;
    }

    private static void AssertBounds(Bounds2 expected, Bounds2 actual, double tolerance)
    {
        Assert.AreEqual(expected.MinX, actual.MinX, tolerance, "MinX");
        Assert.AreEqual(expected.MinY, actual.MinY, tolerance, "MinY");
        Assert.AreEqual(expected.MaxX, actual.MaxX, tolerance, "MaxX");
        Assert.AreEqual(expected.MaxY, actual.MaxY, tolerance, "MaxY");
    }

    [TestMethod]
    public void InsertWithNoisyZNormal_IsPlacedLikeExactZ_EvenWithGeoreferencedCoordinates()
    {
        // Bridas del PLOT PLAN: normal (−3.8e−12, −4.2e−12, 1) a 1.04e9 mm del origen; ACadSharp las dejaba a 1.395 km
        var (_, block) = Block("BRIDA", new Line { StartPoint = new XYZ(-300, -300, 0), EndPoint = new XYZ(300, 300, 0) });
        var point = new XYZ(1042873619.16, 926583645.42, 0);
        var noisy = new Insert(block) { InsertPoint = point, Rotation = 2.93, Normal = new XYZ(-3.83e-12, -4.25e-12, 1) };
        var exact = new Insert(block) { InsertPoint = point, Rotation = 2.93 };

        var b = WorldBounds(noisy);
        AssertBounds(WorldBounds(exact), b, 1e-3);
        Assert.IsTrue(b.Size < 1000, $"La brida mide {b.Size}");
    }

    [TestMethod]
    public void ArcWithNegativeZNormal_KeepsItsRadiusAndMirroredCenter()
    {
        // Bloque "trampa nueva 1": arco con normal −Z; ACadSharp le daba un radio de 2.785 km
        var arc = new Arc { Center = new XYZ(-1043030699.2, 926463166.4, -477857), Radius = 84.14, StartAngle = 2.304, EndAngle = 5.445, Normal = new XYZ(2.1e-16, 0, -1) };
        var (_, block) = Block("TRAMPA", arc);
        var g = new ShapeGeometry();
        EntityGeometry.CollectWorld(new Insert(block), g);

        Assert.AreEqual(1, g.Arcs.Count);
        Assert.AreEqual(84.14, g.Arcs[0].Radius, 1e-9);
        Assert.AreEqual(1043030699.2, g.Arcs[0].Center.X, 1e-3);
        Assert.AreEqual(926463166.4, g.Arcs[0].Center.Y, 1e-3);
        Assert.IsTrue(g.GetBounds()!.Value.Size <= 2 * 84.14 + 1e-6);
    }

    [TestMethod]
    public void ArcInsideInsertWithNegativeZNormal_JoinsItsLines()
    {
        // BOMBA de GENERAL BATERIA: inserción con normal −Z y giro 180°; la semicircunferencia debe empalmar con sus líneas
        var (_, block) = Block("BOMBA",
            new Arc { Center = new XYZ(0, -7.64, 0), Radius = 7.64, StartAngle = 0, EndAngle = Math.PI },
            new Line { StartPoint = new XYZ(-7.64, -7.64, 0), EndPoint = new XYZ(-7.64, -29.14, 0) });
        var insert = new Insert(block) { InsertPoint = new XYZ(-1413.04, -99.27, 0), Rotation = Math.PI, Normal = new XYZ(0, 0, -1) };
        var g = new ShapeGeometry();
        EntityGeometry.CollectWorld(insert, g);

        Assert.AreEqual(1, g.Arcs.Count);
        var arc = g.Arcs[0];
        var arcPoints = ShapeGeometry.ArcPoints(arc);
        Assert.AreEqual(1, g.Segments.Count);
        var line = g.Segments[0];
        // Un extremo del arco coincide con el de la línea
        Assert.IsTrue(new[] { arcPoints[0], arcPoints[^1] }.Any(p => p.DistanceTo(line.A) < 1e-6 || p.DistanceTo(line.B) < 1e-6));
        Assert.AreEqual(1413.04, arc.Center.X, 1e-6);
    }

    [TestMethod]
    public void TiltedArc_IsDiscretizedWithinItsSize()
    {
        // SOPORTES: arcos en un plano apenas inclinado y a 8 km de elevación
        var arc = new Arc
        {
            Center = new XYZ(1042994531.27, 926765113.45, 8072684.6), Radius = 12.66, StartAngle = 1.293, EndAngle = 3.531,
            Normal = new XYZ(0.003925, 0.004389, 0.99998266),
        };
        var b = WorldBounds(arc);
        Assert.IsTrue(b.Size <= 2 * 12.66 * 1.01, $"El arco mide {b.Size}");
    }

    [TestMethod]
    public void HatchOfMirroredInsert_StaysOnItsSide()
    {
        // POZO_ABANDONADO de ACN-102-2: inserción con escala X −1; el relleno quedaba en x negativo
        var hatch = new Hatch();
        var path = new Hatch.BoundaryPath();
        path.Edges.Add(new Hatch.BoundaryPath.Line { Start = new XY(1, -1), End = new XY(2, -1) });
        path.Edges.Add(new Hatch.BoundaryPath.Line { Start = new XY(2, -1), End = new XY(2, 1) });
        hatch.Paths.Add(path);
        var (_, block) = Block("POZO", hatch);
        var insert = new Insert(block) { InsertPoint = new XYZ(937.67, 905.96, 0), XScale = -1 };

        AssertBounds(new Bounds2(935.67, 904.96, 936.67, 906.96), WorldBounds(insert), 1e-9);
    }

    [TestMethod]
    public void HalfEllipse_BulgesTowardsItsMinorAxis()
    {
        // Tapas del tanque P1: media elipse de parámetros 0..π con eje mayor +X queda del lado +Y
        var ellipse = new Ellipse { Center = XYZ.Zero, MajorAxisEndPoint = new XYZ(5, 0, 0), RadiusRatio = 0.5, StartParameter = 0, EndParameter = Math.PI };
        AssertBounds(new Bounds2(-5, 0, 5, 2.5), WorldBounds(ellipse), 1e-9);
    }

    [TestMethod]
    public void MirroredInsertWithLwPolylineBulge_MatchesTheMirrorImage()
    {
        var poly = new LwPolyline();
        poly.Vertices.Add(new LwPolyline.Vertex(new XY(0, 0)) { Bulge = 1 });
        poly.Vertices.Add(new LwPolyline.Vertex(new XY(10, 0)));
        var (_, block) = Block("SEMICIRCULO", poly);
        // Bulge 1 de (0,0) a (10,0): semicírculo por debajo; espejado en X sigue por debajo, entre x −10 y 0
        AssertBounds(new Bounds2(-10, -5, 0, 0), WorldBounds(new Insert(block) { XScale = -1 }), 1e-9);
    }

    [TestMethod]
    public void RobustBounds_IgnoresFarAwayPiecesAndHugeCorruptBoxes()
    {
        var boxes = Enumerable.Range(0, 100).Select(i => new Bounds2(i, i % 10, i + 1, i % 10 + 1)).ToList();
        boxes.Add(new Bounds2(1.395e9, -1.0e7, 1.395e9 + 500, -1.0e7 + 500)); // pieza perdida a 1.395 km
        boxes.Add(new Bounds2(-2e9, -2e9, 2e9, 2e9));                          // círculo de radio corrupto

        var b = RobustBounds.Of(boxes, 1.0, out var outliers)!.Value;

        Assert.AreEqual(2, outliers);
        AssertBounds(new Bounds2(0, 0, 100, 10), b, 1e-9);
    }

    [TestMethod]
    public void RobustBounds_KeepsEverythingWhenThereAreFewPieces()
    {
        var boxes = new List<Bounds2> { new(0, 0, 1, 1), new(1e6, 1e6, 1e6 + 1, 1e6 + 1) };
        var b = RobustBounds.Of(boxes, 1.0, out var outliers)!.Value;
        Assert.AreEqual(0, outliers);
        Assert.AreEqual(1e6 + 1, b.MaxX);
    }

    [TestMethod]
    public void ContainerBlocks_AreRecognizedBySizeOrContent()
    {
        var detector = new ContainerBlockDetector(Microsoft.Extensions.Options.Options.Create(new DwgExtractOptions()));
        var drawing = new Bounds2(0, 0, 1000, 800);

        var (doc, small) = Block("VALVULA", new Line { StartPoint = XYZ.Zero, EndPoint = new XYZ(4, 0, 0) });
        var symbol = new Insert(small);
        Assert.IsFalse(detector.IsContainer(symbol, new Bounds2(0, 0, 4, 2), drawing), "Un símbolo pequeño no es contenedor");
        Assert.IsTrue(detector.IsContainer(symbol, new Bounds2(0, 0, 400, 50), drawing), "Ocupa el 40 % del dibujo");

        var area = new BlockRecord("AREA");
        doc.BlockRecords.Add(area);
        for (var i = 0; i < 25; i++) area.Entities.Add(new Insert(small) { InsertPoint = new XYZ(i * 5, 0, 0) });
        Assert.IsTrue(detector.IsContainer(new Insert(area), new Bounds2(0, 0, 125, 2), drawing), "25 bloques anidados");
    }
}
