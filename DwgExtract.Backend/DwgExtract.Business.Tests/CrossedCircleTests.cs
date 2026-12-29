using ACadSharp;
using DwgExtract.Business.Abstractions;
using DwgExtract.Business.Geometry;
using DwgExtract.Business.Handlers;
using DwgExtract.Business.Models;
using DwgExtract.Business.Options;
using DwgExtract.Business.Topology;

namespace DwgExtract.Business.Tests;

/// <summary>
/// Convención de planta "círculo con cruz" (tanques del PLOT PLAN ECH 2022): un círculo, o un arco casi completo, cruzado
/// por sus ejes es un componente sea cual sea su tamaño.
/// </summary>
[TestClass]
public sealed class CrossedCircleTests
{
    // Coordenadas georreferenciadas en mm, como en el plano real
    private static readonly Vec2 Origin = new(1043170766, 926739168);
    private int _next;

    private LineDto Line(bool closed, params Vec2[] points) => new()
    {
        Id = $"L{_next++}",
        Layer = "8. MEC-TANQUES",
        Color = "#9900FF",
        Points = points.Select(p => new[] { p.X, p.Y }).ToList(),
        Closed = closed,
    };

    private LineDto Circle(Vec2 center, double radius) =>
        Line(true, ShapeGeometry.ArcPoints(new ArcPrim(center, radius, 0, 2 * Math.PI)).SkipLast(1).ToArray());

    private LineDto Arc(Vec2 center, double radius, double start, double sweep) =>
        Line(false, ShapeGeometry.ArcPoints(new ArcPrim(center, radius, start, sweep)).ToArray());

    /// <summary>Cruz girada 42° (la planta no está alineada con los ejes) que sobresale 17 % del diámetro.</summary>
    private IEnumerable<LineDto> Cross(Vec2 center, double radius, double angle = 0.73, double overhang = 1.17)
    {
        var half = radius * overhang;
        var (s, c) = Math.SinCos(angle);
        var u = new Vec2(c, s) * half;
        var v = new Vec2(-s, c) * half;
        yield return Line(false, center - u, center + u);
        yield return Line(false, center - v, center + v);
    }

    private static LooseSymbolDetection Detect(IReadOnlyList<LineDto> lines) =>
        new LooseSymbolDetector(Microsoft.Extensions.Options.Options.Create(new DwgExtractOptions()))
            .Detect(new CadDocument(), lines, [], gapTolerance: 300);

    [TestMethod]
    public void CircleWithCross_IsAComponent_WhateverItsSize()
    {
        var lines = new List<LineDto> { Circle(Origin, 12954) };
        lines.AddRange(Cross(Origin, 12954));

        var result = Detect(lines);

        Assert.AreEqual(1, result.Components.Count);
        var tank = result.Components[0];
        Assert.AreEqual(LooseSymbolDetector.CrossedCircleLabel, tank.SymbolLabel);
        Assert.AreEqual(2 * 12954, tank.Bounds.Size, 1);
        Assert.AreEqual(3, result.ConsumedLineIds.Count, "El círculo y sus dos ejes forman el símbolo");
    }

    [TestMethod]
    public void WideArcWithCrossAndConcentricRings_IsOneComponent()
    {
        // Pared cortada por la escalera (345°), anillos de techo y pasarela, y una marca pequeña en el centro
        var lines = new List<LineDto>
        {
            Arc(Origin, 12954, 0.3, 345 * Math.PI / 180),
            Arc(Origin, 13254, 1.1, 293 * Math.PI / 180),
            Arc(Origin, 11854, 0.3, 345 * Math.PI / 180),
            Circle(Origin, 150),
        };
        lines.AddRange(Cross(Origin, 12954));

        var result = Detect(lines);

        var tank = result.Components.Single(c => c.SymbolLabel == LooseSymbolDetector.CrossedCircleLabel);
        Assert.AreEqual(2 * 13254, tank.Bounds.Size, 1, "La caja es la del anillo mayor");
        Assert.AreEqual(5, result.ConsumedLineIds.Count, "Tres anillos y dos ejes; la marca del centro no es un anillo");
    }

    [TestMethod]
    public void AllCrossedCircles_ShareOneGroup()
    {
        var other = Origin + new Vec2(60000, 0);
        var lines = new List<LineDto> { Circle(Origin, 12954), Circle(other, 7300), Circle(other, 6000) };
        lines.AddRange(Cross(Origin, 12954, overhang: 1.17));
        lines.AddRange(Cross(other, 7300, overhang: 1.05));

        var result = Detect(lines);
        var grouper = new Matching.ComponentGrouper(Microsoft.Extensions.Options.Options.Create(new DwgExtractOptions()));

        Assert.AreEqual(2, result.Components.Count);
        Assert.AreEqual(1, result.Components.Select(grouper.GroupKeyOf).Distinct().Count());
    }

    [TestMethod]
    public void CircleWithoutCross_OrWithParallelLines_IsNotACrossedCircle()
    {
        var center = Origin;
        var lines = new List<LineDto>
        {
            Circle(center, 12954),
            // Dos paralelas por el centro no son una cruz
            Line(false, center + new Vec2(-15000, 0), center + new Vec2(15000, 0)),
            Line(false, center + new Vec2(-15000, 100), center + new Vec2(15000, 100)),
            // Un arco corto (90°) con su cruz tampoco es un círculo
            Arc(center + new Vec2(80000, 0), 5000, 0, Math.PI / 2),
        };
        lines.AddRange(Cross(center + new Vec2(80000, 0), 5000));

        var result = Detect(lines);

        Assert.IsFalse(result.Components.Any(c => c.SymbolLabel == LooseSymbolDetector.CrossedCircleLabel));
    }

    [TestMethod]
    public void WideArcFit_RecoversCenterAndRadius_AndRejectsShortArcs()
    {
        var wide = ShapeGeometry.ArcPoints(new ArcPrim(Origin, 12854, 0.3, 345 * Math.PI / 180));
        var circle = LooseSymbolDetector.AsWideArc(wide);
        Assert.IsNotNull(circle);
        Assert.AreEqual(12854, circle.Value.Radius, 1e-3);
        Assert.AreEqual(0, circle.Value.Center.DistanceTo(Origin), 1e-3);

        var shortArc = ShapeGeometry.ArcPoints(new ArcPrim(Origin, 12854, 0, Math.PI));
        Assert.IsNull(LooseSymbolDetector.AsWideArc(shortArc));
    }
}
