using DwgExtract.Business.Geometry;
using DwgExtract.Business.Handlers;
using DwgExtract.Business.Topology;

namespace DwgExtract.Business.Tests;

[TestClass]
public sealed class GeometryTests
{
    private static ShapeGeometry Bowtie(Vec2 origin, double scale, double angle)
    {
        Vec2 T(double x, double y)
        {
            var (s, c) = Math.SinCos(angle);
            return new Vec2(origin.X + scale * (x * c - y * s), origin.Y + scale * (x * s + y * c));
        }
        var g = new ShapeGeometry();
        g.AddPolyline([T(-2, -1), T(2, 1), T(2, -1), T(-2, 1)], closed: true);
        g.Circles.Add(new CirclePrim(T(0, 0), 0.5 * scale));
        return g;
    }

    [TestMethod]
    public void Signature_IsInvariantToPositionScaleAnd90DegreeRotation()
    {
        var a = ShapeSignature.From(Bowtie(new Vec2(0, 0), 1, 0));
        var b = ShapeSignature.From(Bowtie(new Vec2(500, -30), 7.5, Math.PI / 2));
        Assert.AreEqual(0, ShapeSignature.Distance(a, b), 1e-9);
        Assert.AreEqual(a.Hash(), b.Hash());
    }

    [TestMethod]
    public void Signature_DifferentCountsAreNotAMatch()
    {
        var a = ShapeSignature.From(Bowtie(default, 1, 0));
        var g = Bowtie(default, 1, 0);
        g.Circles.Clear();
        Assert.IsTrue(ShapeSignature.Distance(a, ShapeSignature.From(g)) >= 100);
    }

    [TestMethod]
    public void Bounds_ArcCountsOnlyItsDrawnSpan()
    {
        // Arco corto (20°) de un círculo de radio 50 alrededor de 0°: la caja es una franja fina, no el círculo de 100×100
        var g = new ShapeGeometry();
        g.Arcs.Add(new ArcPrim(new Vec2(0, 0), 50, -Math.PI / 18, Math.PI / 9));
        var b = g.GetBounds()!.Value;
        Assert.AreEqual(50, b.MaxX, 1e-9, "Pasa por 0°: el extremo derecho del círculo cuenta");
        Assert.AreEqual(50 * Math.Cos(Math.PI / 18), b.MinX, 1e-9);
        Assert.AreEqual(50 * Math.Sin(Math.PI / 18), b.MaxY, 1e-9);
        Assert.AreEqual(-50 * Math.Sin(Math.PI / 18), b.MinY, 1e-9);
        Assert.IsTrue(b.Size < 20, $"Tamaño {b.Size}");

        // Sentido horario (barrido negativo): de 260° a 100° pasando por 180°, sin tocar 90° ni 270°
        var cw = new ShapeGeometry();
        cw.Arcs.Add(new ArcPrim(new Vec2(0, 0), 10, 13 * Math.PI / 9, -8 * Math.PI / 9));
        var c = cw.GetBounds()!.Value;
        Assert.AreEqual(-10, c.MinX, 1e-9, "Recorre 180°");
        Assert.AreEqual(10 * Math.Sin(5 * Math.PI / 9), c.MaxY, 1e-9, "Termina en 100°, antes de 90°");
        Assert.AreEqual(-10 * Math.Sin(5 * Math.PI / 9), c.MinY, 1e-9, "Empieza en 260°, antes de 270°");
        Assert.AreEqual(10 * Math.Cos(5 * Math.PI / 9), c.MaxX, 1e-9, "No pasa por 0°");

        // Los círculos siguen contando completos
        var circle = new ShapeGeometry();
        circle.Circles.Add(new CirclePrim(new Vec2(1, 1), 2));
        Assert.AreEqual(new Bounds2(-1, -1, 3, 3), circle.GetBounds()!.Value);
    }

    [TestMethod]
    public void BulgeOne_IsASemicircle()
    {
        var pts = ShapeGeometry.BulgePoints(new Vec2(0, 0), new Vec2(10, 0), 1);
        Assert.AreEqual(new Vec2(0, 0), pts[0]);
        Assert.AreEqual(new Vec2(10, 0), pts[^1]);
        Assert.IsTrue(pts.All(p => Math.Abs(p.DistanceTo(new Vec2(5, 0)) - 5) < 1e-9));
        Assert.IsTrue(pts.Skip(1).SkipLast(1).All(p => p.Y < 0), "Bulge positivo = antihorario: el arco queda a la derecha al ir de p1 a p2");
    }

    [TestMethod]
    public void PipeJoiner_BridgesGapsAndKeepsCorners()
    {
        // Línea en L partida en tres tramos, con un hueco de 4 (válvula) y un punto marcador de extremo
        var pipe = new PipeDraft
        {
            Id = "1", Source = "SLINE", Layer = "Process", Color = "#FFFFFF",
            Pieces = [[new(0, 0), new(10, 0)], [new(14, 0), new(30, 0)], [new(30, 0), new(30, 20)]],
            Dots = [new(-4, 0)],
        };
        var joined = new PipeJoiner().Join(pipe, gapTolerance: 6)!;
        Assert.IsFalse(joined.Branched);
        Assert.AreEqual(0, joined.UnusedPieces);
        var vertices = joined.Vertices.ToList();
        if (vertices[0] != new Vec2(-4, 0)) vertices.Reverse();
        CollectionAssert.AreEqual(new[] { new Vec2(-4, 0), new Vec2(30, 0), new Vec2(30, 20) }, vertices);
    }

    [TestMethod]
    public void PipeJoiner_GapLargerThanToleranceLeavesPiecesOut()
    {
        var pipe = new PipeDraft
        {
            Id = "2", Source = "SLINE", Layer = "Process", Color = "#FFFFFF",
            Pieces = [[new(0, 0), new(10, 0)], [new(50, 0), new(60, 0)]],
            Dots = [],
        };
        var joined = new PipeJoiner().Join(pipe, gapTolerance: 6)!;
        Assert.AreEqual(1, joined.UnusedPieces);
        Assert.IsTrue(joined.Branched);
    }

    [TestMethod]
    public void SpatialGrid_FindsLargeAndSmallBoxes()
    {
        var grid = new SpatialGrid<string>(1);
        grid.Add(new Bounds2(0, 0, 1, 1), "small");
        grid.Add(new Bounds2(-1e5, -1e5, 1e5, 1e5), "huge");
        var found = grid.Query(new Vec2(0.5, 0.5), 0.1).Select(x => x.item).ToList();
        CollectionAssert.AreEquivalent(new[] { "small", "huge" }, found);
        Assert.AreEqual("huge", grid.Query(new Vec2(500, 500), 0.1).Single().item);
    }
}
