using System.Text.Json;
using ACadSharp;
using ACadSharp.Entities;
using ACadSharp.IO;
using ACadSharp.Tables;
using ACadSharp.XData;
using CSMath;
using DwgExtract.Business.Abstractions;
using DwgExtract.Business.Exceptions;
using DwgExtract.Business.Models;
using Microsoft.Extensions.DependencyInjection;

namespace DwgExtract.Business.Tests;

/// <summary>Un dibujo de AutoCAD "normal" (sin Plant): bloques con nombre, líneas y textos.</summary>
[TestClass]
public sealed class SyntheticDrawingTests
{
    private static async Task<(DrawingScene scene, ServiceProvider services, string id)> UploadAsync(CadDocument document)
    {
        var path = Path.Combine(Path.GetTempPath(), $"dwgextract-{Guid.NewGuid():N}.dxf");
        try
        {
            DxfWriter.Write(path, document, false, null, null);
            var services = TestServices.Create();
            var drawings = services.GetRequiredService<IDrawingService>();
            await using var stream = File.OpenRead(path);
            var summary = await drawings.UploadAsync(stream, "plano.dxf");
            return (drawings.GetScene(summary.Id)!, services, summary.Id);
        }
        finally
        {
            File.Delete(path);
        }
    }

    private static CadDocument BuildPlan()
    {
        var doc = new CadDocument();
        var process = new Layer("Process");
        var notes = new Layer("Notas");
        doc.Layers.Add(process);
        doc.Layers.Add(notes);

        var valve = new BlockRecord("VALVULA COMPUERTA");
        valve.Entities.Add(new Line { StartPoint = new XYZ(-2, -1, 0), EndPoint = new XYZ(2, 1, 0) });
        valve.Entities.Add(new Line { StartPoint = new XYZ(-2, 1, 0), EndPoint = new XYZ(2, -1, 0) });
        valve.Entities.Add(new Line { StartPoint = new XYZ(-2, -1, 0), EndPoint = new XYZ(-2, 1, 0) });
        valve.Entities.Add(new Line { StartPoint = new XYZ(2, -1, 0), EndPoint = new XYZ(2, 1, 0) });
        doc.BlockRecords.Add(valve);

        var tank = new BlockRecord("TANQUE");
        tank.Entities.Add(new Circle { Center = XYZ.Zero, Radius = 10 });
        doc.BlockRecords.Add(tank);

        doc.Entities.Add(new Insert(valve) { InsertPoint = new XYZ(50, 0, 0) });
        doc.Entities.Add(new Insert(valve) { InsertPoint = new XYZ(50, 40, 0), Rotation = Math.PI / 2 });
        doc.Entities.Add(new Insert(tank) { InsertPoint = new XYZ(0, 0, 0) });
        doc.Entities.Add(new Line { StartPoint = new XYZ(10, 0, 0), EndPoint = new XYZ(100, 0, 0), Layer = process });
        var poly = new LwPolyline { Layer = process };
        poly.Vertices.Add(new LwPolyline.Vertex(new XY(0, 10)) { Bulge = 1 });
        poly.Vertices.Add(new LwPolyline.Vertex(new XY(0, 20)));
        doc.Entities.Add(poly);
        doc.Entities.Add(new TextEntity { Value = "TK-100", InsertPoint = new XYZ(0, -15, 0), Height = 2.5, Layer = notes });
        return doc;
    }

    [TestMethod]
    public async Task LayersOfLinesConnectingSymbols_AreSuggestedAsPipes_WhateverTheirName()
    {
        var doc = new CadDocument();
        var network = new Layer("TRONCAL 20-1");
        var grid = new Layer("CUADRICULA");
        var symbolDetail = new Layer("DETALLE");
        var tieIns = new Layer("EMPALMES");
        doc.Layers.Add(tieIns);
        doc.Layers.Add(network);
        doc.Layers.Add(grid);
        doc.Layers.Add(symbolDetail);

        var valve = new BlockRecord("VALVULA");
        valve.Entities.Add(new Circle { Center = XYZ.Zero, Radius = 2 });
        doc.BlockRecords.Add(valve);
        foreach (var x in new[] { 0.0, 100.0, 200.0 }) doc.Entities.Add(new Insert(valve) { InsertPoint = new XYZ(x, 0, 0) });

        // Red: une los símbolos y una rama en te llega a la línea principal desde otro símbolo
        doc.Entities.Add(new Insert(valve) { InsertPoint = new XYZ(50, 60, 0) });
        doc.Entities.Add(new Line { StartPoint = new XYZ(2, 0, 0), EndPoint = new XYZ(98, 0, 0), Layer = network });
        doc.Entities.Add(new Line { StartPoint = new XYZ(102, 0, 0), EndPoint = new XYZ(198, 0, 0), Layer = network });
        doc.Entities.Add(new Line { StartPoint = new XYZ(50, 58, 0), EndPoint = new XYZ(50, 0, 0), Layer = network });
        // Empalmes: de un pozo a la troncal (otra capa); solo con la troncal ya reconocida quedan anclados a la red
        doc.Entities.Add(new Insert(valve) { InsertPoint = new XYZ(150, -40, 0) });
        doc.Entities.Add(new Insert(valve) { InsertPoint = new XYZ(30, -40, 0) });
        doc.Entities.Add(new Line { StartPoint = new XYZ(150, -38, 0), EndPoint = new XYZ(150, 0, 0), Layer = tieIns });
        doc.Entities.Add(new Line { StartPoint = new XYZ(30, -38, 0), EndPoint = new XYZ(30, 0, 0), Layer = tieIns });
        // Tramo de la red dibujado dos veces: sigue siendo tubería, no un contorno
        doc.Entities.Add(new Line { StartPoint = new XYZ(120, 0, 0), EndPoint = new XYZ(120, 6, 0), Layer = network });
        doc.Entities.Add(new Line { StartPoint = new XYZ(120, 6, 0), EndPoint = new XYZ(120, 0, 0), Layer = network });
        // Cuadrícula: no toca ningún símbolo ni termina sobre otra línea
        doc.Entities.Add(new Line { StartPoint = new XYZ(-300, 200, 0), EndPoint = new XYZ(300, 200, 0), Layer = grid });
        doc.Entities.Add(new Line { StartPoint = new XYZ(-300, 300, 0), EndPoint = new XYZ(300, 300, 0), Layer = grid });
        // Trazo dentro de un símbolo y un cuadro de cuatro líneas sueltas pegado a la red: no son conexiones
        doc.Entities.Add(new Line { StartPoint = new XYZ(-1, 0, 0), EndPoint = new XYZ(1, 0, 0), Layer = symbolDetail });
        XYZ[] square = [new(60, 0, 0), new(64, 0, 0), new(64, 4, 0), new(60, 4, 0)];
        for (var i = 0; i < square.Length; i++)
            doc.Entities.Add(new Line { StartPoint = square[i], EndPoint = square[(i + 1) % square.Length], Layer = symbolDetail });

        var (scene, services, _) = await UploadAsync(doc);
        using var _ = services;

        Assert.AreEqual(LayerRoles.Pipe, scene.Layers.Single(l => l.Name == network.Name).SuggestedRole);
        Assert.AreEqual(LayerRoles.Pipe, scene.Layers.Single(l => l.Name == tieIns.Name).SuggestedRole);
        Assert.AreEqual(5, scene.Lines.Count(l => l.Layer == symbolDetail.Name && l.SymbolOutline), "El trazo y el cuadro son dibujo de símbolo");
        Assert.IsFalse(scene.Lines.Any(l => l.Layer != symbolDetail.Name && l.SymbolOutline));
        Assert.AreEqual(LayerRoles.Line, scene.Layers.Single(l => l.Name == grid.Name).SuggestedRole);
        Assert.AreEqual(LayerRoles.Line, scene.Layers.Single(l => l.Name == symbolDetail.Name).SuggestedRole);
    }

    [TestMethod]
    public async Task DashedLines_AreSuggestedAsNotPipesAndTheirRoleSurvivesExportAndImport()
    {
        // Como el empalme punteado de LY-121 en ACN-102-2 (tipo HIDDEN)
        var doc = new CadDocument();
        var process = new Layer("Process");
        doc.Layers.Add(process);
        var hidden = new LineType("HIDDEN") { Description = "Hidden __ __ __" };
        hidden.AddSegment(new LineType.Segment { Length = 0.25 });
        hidden.AddSegment(new LineType.Segment { Length = -0.125 });
        doc.LineTypes.Add(hidden);
        var dashed = new Line { StartPoint = new XYZ(0, 0, 0), EndPoint = new XYZ(50, 0, 0), Layer = process, LineType = hidden };
        var solid = new Line { StartPoint = new XYZ(50, 0, 0), EndPoint = new XYZ(100, 0, 0), Layer = process };
        doc.Entities.Add(dashed);
        doc.Entities.Add(solid);

        var (scene, services, id) = await UploadAsync(doc);
        using var _ = services;

        Assert.AreEqual("HIDDEN", scene.Lines.Single(l => l.Id == dashed.Handle.ToString("X")).Linetype);
        Assert.IsNull(scene.Lines.Single(l => l.Id == solid.Handle.ToString("X")).Linetype, "Las continuas no llevan tipo");
        var info = scene.Linetypes.Single();
        Assert.IsTrue(info.Dashed);
        Assert.AreEqual(1, info.LineCount);

        var assignments = services.GetRequiredService<IFigureAssignmentService>();
        Assert.AreEqual(LinetypeRoles.Line, assignments.Get(id)!.LinetypeRoles["HIDDEN"], "Punteada: no es tubería");
        var saved = assignments.Save(id, new FigureAssignment { LinetypeRoles = { ["hidden"] = LinetypeRoles.Pipe } })!;
        Assert.AreEqual(LinetypeRoles.Pipe, saved.LinetypeRoles["HIDDEN"], "La elección del usuario se conserva");
        Assert.ThrowsException<ArgumentException>(() => assignments.Save(id, new FigureAssignment { LinetypeRoles = { ["HIDDEN"] = "tubo" } }));

        var file = assignments.Export(id)!;
        Assert.AreEqual(LinetypeRoles.Pipe, file.LinetypeRoles!["HIDDEN"]);
        var imported = assignments.ResolveImport(id, file with { LinetypeRoles = new() { ["HIDDEN"] = "line", ["DASHDOT"] = "line" } })!;
        Assert.AreEqual(LinetypeRoles.Line, imported.Assignment.LinetypeRoles["HIDDEN"]);
        CollectionAssert.AreEqual(new[] { "DASHDOT=line" }, imported.DiscardedLinetypeRoles.ToArray());
    }

    [TestMethod]
    public async Task StrokeFromAValveToANode_IsAConnectionNotSymbolDrawing()
    {
        // Como V513 y el nodo 20-2.09 de ACN-102-2: la válvula queda pegada al nodo y el tramito que las une cae casi
        // entero en la caja del nodo
        var doc = new CadDocument();
        var process = new Layer("Process");
        doc.Layers.Add(process);
        var node = new BlockRecord("NODO");
        node.Entities.Add(new Circle { Center = XYZ.Zero, Radius = 1.67 });
        doc.BlockRecords.Add(node);
        var valve = new BlockRecord("VALV");
        XYZ[] body = [new(-1.8, -0.9, 0), new(1.8, -0.9, 0), new(1.8, 0.9, 0), new(-1.8, 0.9, 0)];
        for (var i = 0; i < body.Length; i++) valve.Entities.Add(new Line { StartPoint = body[i], EndPoint = body[(i + 1) % body.Length] });
        doc.BlockRecords.Add(valve);

        doc.Entities.Add(new Insert(node) { InsertPoint = new XYZ(100, 0, 0) });
        doc.Entities.Add(new Insert(valve) { InsertPoint = new XYZ(96.1, 0, 0) });
        doc.Entities.Add(new Insert(valve) { InsertPoint = new XYZ(40, -60, 0) });
        doc.Entities.Add(new Line { StartPoint = new XYZ(100, -60, 0), EndPoint = new XYZ(100, 60, 0), Layer = process }); // troncal
        doc.Entities.Add(new Line { StartPoint = new XYZ(41.8, -60, 0), EndPoint = new XYZ(100, -60, 0), Layer = process });
        doc.Entities.Add(new Line { StartPoint = new XYZ(40, 0, 0), EndPoint = new XYZ(94.3, 0, 0), Layer = process }); // ramal
        var stroke = new Line { StartPoint = new XYZ(97.9, 0, 0), EndPoint = new XYZ(100, 0, 0), Layer = process };
        var detail = new Line { StartPoint = new XYZ(99.5, 1, 0), EndPoint = new XYZ(100.5, 1, 0), Layer = process };
        doc.Entities.Add(stroke);
        doc.Entities.Add(detail);

        var (scene, services, _) = await UploadAsync(doc);
        using var _ = services;

        Assert.IsFalse(scene.Lines.Single(l => l.Id == stroke.Handle.ToString("X")).SymbolOutline, "Une la válvula con el nodo");
        Assert.IsTrue(scene.Lines.Single(l => l.Id == detail.Handle.ToString("X")).SymbolOutline, "Un trazo que solo está dentro del nodo es su dibujo");
    }

    /// <summary>Plano con pozos como en ACN-102-2: el bloque POZO (dos círculos y una cola) insertado dos veces.</summary>
    private static (CadDocument doc, Layer process) WellPlan()
    {
        var doc = new CadDocument();
        var process = new Layer("Process");
        doc.Layers.Add(process);
        var well = new BlockRecord("POZO");
        well.Entities.Add(new Circle { Center = XYZ.Zero, Radius = 2.02 });
        well.Entities.Add(new Circle { Center = XYZ.Zero, Radius = 1.82 });
        var tail = new LwPolyline();
        tail.Vertices.Add(new LwPolyline.Vertex(new XY(0, 2.02)));
        tail.Vertices.Add(new LwPolyline.Vertex(new XY(0, 10)));
        well.Entities.Add(tail);
        doc.BlockRecords.Add(well);
        doc.Entities.Add(new Insert(well) { InsertPoint = new XYZ(0, 0, 0) });
        doc.Entities.Add(new Insert(well) { InsertPoint = new XYZ(40, 0, 0) });
        doc.Entities.Add(new Line { StartPoint = new XYZ(0, 10, 0), EndPoint = new XYZ(0, 30, 0), Layer = process });
        doc.Entities.Add(new Line { StartPoint = new XYZ(40, 10, 0), EndPoint = new XYZ(40, 30, 0), Layer = process });
        doc.Entities.Add(new Line { StartPoint = new XYZ(0, 30, 0), EndPoint = new XYZ(200, 30, 0), Layer = process });
        return (doc, process);
    }

    [TestMethod]
    public async Task ExplodedBlock_BecomesAComponentWithItsLooseAttributes()
    {
        // El pozo LY-121 de ACN-102-2: sus círculos y sus ATTDEF sueltos (el dato en el tag, el nombre en el prompt)
        var (doc, process) = WellPlan();
        doc.Entities.Add(new Circle { Center = new XYZ(100, 0, 0), Radius = 2.02 });
        doc.Entities.Add(new Circle { Center = new XYZ(100, 0, 0), Radius = 1.82 });
        doc.Entities.Add(new Line { StartPoint = new XYZ(100, 2.02, 0), EndPoint = new XYZ(100, 30, 0), Layer = process });
        doc.Entities.Add(new AttributeDefinition { Tag = "LY-121", Prompt = "POZO_NO", Value = "", Height = 1.7, InsertPoint = new XYZ(88, -1, 0) });
        // Rótulo de línea suelto, lejos de los pozos: SEGMENT y DIAMETER con "-" como valor
        doc.Entities.Add(new AttributeDefinition { Tag = "LF-LY-121-4\"", Prompt = "SEGMENT", Value = "-", Height = 1.7, InsertPoint = new XYZ(150, 32, 0) });
        doc.Entities.Add(new AttributeDefinition { Tag = "4\"", Prompt = "DIAMETER", Value = "-", Height = 1.7, InsertPoint = new XYZ(157, 35, 0) });

        var (scene, services, _) = await UploadAsync(doc);
        using var _ = services;

        var loose = scene.Components.Single(c => c.Source == "LINEWORK");
        Assert.AreEqual("loose:POZO", loose.GroupKey, "Sus círculos son los del bloque POZO");
        Assert.AreEqual("LY-121", loose.Attributes["POZO_NO"]);
        Assert.AreEqual(2, loose.Outline.Circles.Count);
        Assert.AreEqual("POZO (dibujo suelto)", scene.Groups.Single(g => g.Key == loose.GroupKey).Label);
        Assert.IsFalse(scene.Lines.Any(l => l.Closed), "Los círculos son el dibujo del componente, no líneas");

        var name = scene.Texts.Single(t => t.Text == "LY-121");
        Assert.AreEqual(loose.Id, name.OwnerId);
        Assert.AreEqual("POZO_NO", name.Attribute);
        var segment = scene.Texts.Single(t => t.Attribute == "SEGMENT");
        var diameter = scene.Texts.Single(t => t.Attribute == "DIAMETER");
        Assert.AreEqual("LF-LY-121-4\"", segment.Text);
        Assert.AreEqual(segment.OwnerId, diameter.OwnerId, "Es un rótulo de línea, como un bloque SEGMENTO");
        Assert.IsFalse(scene.Components.Any(c => c.Id == segment.OwnerId));
        Assert.IsFalse(scene.Source.Unhandled.ContainsKey("ATTDEF"));
    }

    [TestMethod]
    public async Task LooseAttributes_NameABlockPastedWithoutThem()
    {
        // Como los pozos A$C57A76BA5 de ACN-102-2: bloque pegado sin atributos y su POZO_NO como ATTDEF suelto al lado
        var (doc, _) = WellPlan();
        var pasted = new BlockRecord("A$C57A76BA5");
        pasted.Entities.Add(new Circle { Center = XYZ.Zero, Radius = 2.02 });
        doc.BlockRecords.Add(pasted);
        doc.Entities.Add(new Insert(pasted) { InsertPoint = new XYZ(100, 0, 0) });
        doc.Entities.Add(new AttributeDefinition { Tag = "LY-201", Prompt = "POZO_NO", Value = "", Height = 1.7, InsertPoint = new XYZ(90, 0, 0) });

        var (scene, services, _) = await UploadAsync(doc);
        using var _ = services;

        var component = scene.Components.Single(c => c.Symbol == "A$C57A76BA5");
        Assert.AreEqual("LY-201", component.Attributes["POZO_NO"]);
        Assert.AreEqual(component.Id, scene.Texts.Single(t => t.Text == "LY-201").OwnerId);
    }

    [TestMethod]
    public async Task PastedBlocks_GetAReadableName_FromTheirShapeOrTheirAttributes()
    {
        // "Pegar como bloque" de AutoCAD: A$C + hexadecimal. Uno copia la forma del bloque POZO; el otro no se parece a
        // ningún bloque pero sus elementos tienen POZO_NO
        var (doc, _) = WellPlan();
        var copy = new BlockRecord("A$C44D418E5");
        copy.Entities.Add(new Circle { Center = XYZ.Zero, Radius = 2.02 });
        copy.Entities.Add(new Circle { Center = XYZ.Zero, Radius = 1.82 });
        var tail = new LwPolyline();
        tail.Vertices.Add(new LwPolyline.Vertex(new XY(0, 2.02)));
        tail.Vertices.Add(new LwPolyline.Vertex(new XY(0, 10)));
        copy.Entities.Add(tail);
        doc.BlockRecords.Add(copy);
        var filled = new BlockRecord("A$C57A76BA5");
        filled.Entities.Add(new Circle { Center = XYZ.Zero, Radius = 2.24 });
        filled.Entities.Add(new Circle { Center = XYZ.Zero, Radius = 1.82 });
        filled.Entities.Add(new Line { StartPoint = new XYZ(-1, 0, 0), EndPoint = new XYZ(1, 0, 0) });
        doc.BlockRecords.Add(filled);
        doc.Entities.Add(new Insert(copy) { InsertPoint = new XYZ(100, 0, 0) });
        doc.Entities.Add(new Insert(filled) { InsertPoint = new XYZ(200, 0, 0) });
        doc.Entities.Add(new AttributeDefinition { Tag = "LY-201", Prompt = "POZO_NO", Value = "", Height = 1.7, InsertPoint = new XYZ(190, 0, 0) });

        var (scene, services, _) = await UploadAsync(doc);
        using var _ = services;

        var shaped = scene.Components.Single(c => c.Symbol == "A$C44D418E5");
        Assert.AreEqual("POZO (bloque pegado)", shaped.SymbolLabel, "Copia la forma del bloque POZO");
        Assert.AreEqual("symbol:A$C44D418E5", shaped.GroupKey, "La clave del grupo no cambia: se conservan las figuras asignadas");
        var byAttributes = scene.Components.Single(c => c.Symbol == "A$C57A76BA5");
        Assert.AreEqual("POZO (bloque pegado)", byAttributes.SymbolLabel, "Sus elementos tienen POZO_NO");
        Assert.AreEqual("POZO (bloque pegado) · A$C57A76BA5", scene.Groups.Single(g => g.Key == byAttributes.GroupKey).Label);
        Assert.IsNull(scene.Components.First(c => c.Symbol == "POZO").SymbolLabel, "Un bloque con nombre no cambia");
        Assert.AreEqual("POZO (bloque pegado)", scene.Properties[byAttributes.Id].Name);
    }

    [TestMethod]
    public async Task FlowMarks_LooseArrowsAndCheckValvesGiveTheFlowDirection()
    {
        // Como ACN-102-2: puntas de flecha sueltas (SOLID) en la capa de tuberías y la válvula check LFPCHK_sb con su
        // flecha dentro del bloque, insertada normal, girada y espejada
        var (doc, process) = WellPlan();
        doc.Entities.Add(new Solid
        {
            FirstCorner = new XYZ(100, -0.5, 0), SecondCorner = new XYZ(100, 0.5, 0), ThirdCorner = new XYZ(101.7, 0, 0), FourthCorner = new XYZ(101.7, 0, 0),
            Layer = process,
        });
        var check = new BlockRecord("LFPCHK_sb");
        check.Entities.Add(new Line { StartPoint = new XYZ(-0.8, -0.7, 0), EndPoint = new XYZ(-0.8, 0.4, 0) });
        check.Entities.Add(new Solid { FirstCorner = new XYZ(0, -0.3, 0), SecondCorner = new XYZ(0, 0.3, 0), ThirdCorner = new XYZ(1, 0, 0), FourthCorner = new XYZ(1, 0, 0) });
        doc.BlockRecords.Add(check);
        var plain = new Insert(check) { InsertPoint = new XYZ(150, 0, 0), XScale = 1.58, YScale = 1.58 };
        var turned = new Insert(check) { InsertPoint = new XYZ(150, 50, 0), XScale = 1.58, YScale = 1.58, Rotation = Math.PI / 2 };
        var mirrored = new Insert(check) { InsertPoint = new XYZ(150, 100, 0), XScale = -1.58, YScale = 1.58 };
        doc.Entities.Add(plain);
        doc.Entities.Add(turned);
        doc.Entities.Add(mirrored);

        var (scene, services, _) = await UploadAsync(doc);
        using var _ = services;

        var arrow = scene.FlowArrows.Single();
        CollectionAssert.AreEqual(new[] { 101.7, 0.0 }, arrow.Tip);
        CollectionAssert.AreEqual(new[] { 1.0, 0.0 }, arrow.Direction);
        Assert.IsFalse(scene.Source.Unhandled.ContainsKey("SOLID"));
        double[] DirectionOf(Insert insert) => scene.Components.Single(c => c.Id == insert.Handle.ToString("X")).FlowDirection!.Select(v => Math.Round(v, 3)).ToArray();
        CollectionAssert.AreEqual(new[] { 1.0, 0.0 }, DirectionOf(plain));
        CollectionAssert.AreEqual(new[] { 0.0, 1.0 }, DirectionOf(turned));
        CollectionAssert.AreEqual(new[] { -1.0, 0.0 }, DirectionOf(mirrored));
        Assert.IsNull(scene.Components.First(c => c.Symbol == "POZO").FlowDirection, "Un símbolo sin flecha no marca sentido");
    }

    [TestMethod]
    public async Task ClosedValveGroups_AreSavedExportedAndImported()
    {
        var (scene, services, id) = await UploadAsync(BuildPlan());
        using var _ = services;
        var assignments = services.GetRequiredService<IFigureAssignmentService>();
        var valve = scene.Groups.Single(g => g.Key == "symbol:VALVULA COMPUERTA").Key;

        Assert.IsNull(assignments.Get(id)!.ClosedGroups, "Sin elegir, el cliente usa las sugeridas por su nombre");
        CollectionAssert.AreEqual(new[] { valve }, assignments.Save(id, new FigureAssignment { ClosedGroups = [valve, valve] })!.ClosedGroups);
        Assert.ThrowsException<ArgumentException>(() => assignments.Save(id, new FigureAssignment { ClosedGroups = ["symbol:NO EXISTE"] }));

        var file = assignments.Export(id)!;
        CollectionAssert.AreEqual(new[] { valve }, file.ClosedGroups);
        var imported = assignments.ResolveImport(id, file with { ClosedGroups = [valve, "symbol:OTRO DIBUJO"] })!;
        CollectionAssert.AreEqual(new[] { valve }, imported.Assignment.ClosedGroups);
        Assert.IsNull(assignments.ResolveImport(id, file with { ClosedGroups = null })!.Assignment.ClosedGroups);
    }

    [TestMethod]
    public async Task LooseCircle_WithoutBlockShapeOrConnection_StaysALine()
    {
        var (doc, _) = WellPlan();
        doc.Entities.Add(new Circle { Center = new XYZ(100, -40, 0), Radius = 3 });

        var (scene, services, _) = await UploadAsync(doc);
        using var _ = services;

        Assert.IsFalse(scene.Components.Any(c => c.Source == "LINEWORK"));
        Assert.AreEqual(1, scene.Lines.Count(l => l.Closed));
    }

    [TestMethod]
    public void LooseAttributeDefinition_TakesItsDataFromTheTagWhenTheValueIsEmpty()
    {
        Assert.AreEqual(("POZO_NO", "LY-121"), Handlers.TextHandler.ReadDefinition("LY-121", "POZO_NO", ""));
        Assert.AreEqual(("SEGMENT", "LF-1"), Handlers.TextHandler.ReadDefinition("LF-1", "SEGMENT", "-"));
        Assert.AreEqual(("POZO_NO", "LY-007"), Handlers.TextHandler.ReadDefinition("POZO_NO", "Número", "LY-007"));
        Assert.IsNull(Handlers.TextHandler.ReadDefinition("TAG", "", ""));
    }

    [TestMethod]
    public async Task LineLabelBlocks_KeepTheirAttributeNamesAndOwner()
    {
        // Rótulo de línea como en ACN-102-2: bloque sin geometría con SEGMENT y DIAMETER junto al tramo
        var doc = new CadDocument();
        var process = new Layer("Process");
        doc.Layers.Add(process);
        var segment = new BlockRecord("SEGMENTO");
        segment.Entities.Add(new AttributeDefinition { Tag = "DIAMETER", Height = 1.7 });
        segment.Entities.Add(new AttributeDefinition { Tag = "SEGMENT", Height = 1.7 });
        doc.BlockRecords.Add(segment);
        doc.Entities.Add(new Line { StartPoint = new XYZ(0, 0, 0), EndPoint = new XYZ(100, 0, 0), Layer = process });
        var label = new Insert(segment) { InsertPoint = new XYZ(50, 1, 0) };
        label.Attributes.Add(new AttributeEntity { Tag = "DIAMETER", Value = "12\"", Height = 1.7, InsertPoint = new XYZ(50, -2, 0) });
        label.Attributes.Add(new AttributeEntity { Tag = "SEGMENT", Value = "20-1.08.03", Height = 1.7, InsertPoint = new XYZ(50, 2, 0) });
        doc.Entities.Add(label);

        var (scene, services, _) = await UploadAsync(doc);
        using var _ = services;

        Assert.AreEqual(0, scene.Components.Count, "El rótulo no es un componente");
        var texts = scene.Texts.Where(t => t.OwnerId is not null).ToDictionary(t => t.Attribute!, t => t);
        Assert.AreEqual("20-1.08.03", texts["SEGMENT"].Text);
        Assert.AreEqual("12\"", texts["DIAMETER"].Text);
        Assert.AreEqual(texts["SEGMENT"].OwnerId, texts["DIAMETER"].OwnerId);
    }

    [TestMethod]
    public async Task Assignment_KeepsLineLabelTagsAndRejectsInvalidOnes()
    {
        var (_, services, id) = await UploadAsync(BuildPlan());
        using var _ = services;
        var assignments = services.GetRequiredService<IFigureAssignmentService>();
        var tags = new LineLabelTags { Name = ["LINEA_NUM"], Size = ["PULG"] };

        Assert.IsNull(assignments.Get(id)!.LineLabels, "Sin elegir, el cliente usa los de por defecto");
        var saved = assignments.Save(id, new FigureAssignment { LineLabels = tags })!;
        CollectionAssert.AreEqual(new[] { "LINEA_NUM" }, saved.LineLabels!.Name);
        CollectionAssert.AreEqual(new[] { "PULG" }, assignments.Export(id)!.LineLabels!.Size);
        Assert.ThrowsException<ArgumentException>(() => assignments.Save(id, new FigureAssignment { LineLabels = new LineLabelTags { Name = [" "] } }));

        var file = assignments.Export(id)!;
        Assert.AreEqual("LINEA_NUM", assignments.ResolveImport(id, file)!.Assignment.LineLabels!.Name.Single());
        var invalid = assignments.ResolveImport(id, file with { LineLabels = new LineLabelTags { Size = [""] } })!;
        Assert.IsNull(invalid.Assignment.LineLabels);
        Assert.IsTrue(invalid.DiscardedLineLabels);
    }

    [TestMethod]
    public async Task PlainAutoCadDrawing_ProducesComponentsLinesAndTexts()
    {
        var (scene, services, _) = await UploadAsync(BuildPlan());
        using var _ = services;

        Assert.AreEqual("AutoCAD", scene.Source.Producer);
        Assert.AreEqual(0, scene.Pipes.Count);
        Assert.AreEqual(3, scene.Components.Count);

        var valves = scene.Groups.Single(g => g.Key == "symbol:VALVULA COMPUERTA");
        Assert.AreEqual(2, valves.Count);
        Assert.AreEqual(MatchStatus.Named, valves.MatchStatus);
        Assert.AreEqual(1, scene.Groups.Single(g => g.Key == "symbol:TANQUE").Count);

        var rotated = scene.Components.Single(c => c.GroupKey == valves.Key && c.Position[1] > 20);
        Assert.AreEqual(Math.PI / 2, rotated.Rotation, 1e-6);
        CollectionAssert.AreEqual(new[] { 50.0, 40.0 }, rotated.Position);

        Assert.AreEqual(2, scene.Lines.Count);
        Assert.IsTrue(scene.Lines.Single(l => l.Points.Count > 2).Points.Count >= 5, "El bulge se discretiza en arco");
        Assert.AreEqual("TK-100", scene.Texts.Single().Text);
        Assert.AreEqual(LayerRoles.Pipe, scene.Layers.Single(l => l.Name == "Process").SuggestedRole);
        Assert.AreEqual(LayerRoles.Line, scene.Layers.Single(l => l.Name == "Notas").SuggestedRole);
    }

    [TestMethod]
    public async Task Assignments_ValidateAndFeedTheSessionLibrary()
    {
        var (scene, services, id) = await UploadAsync(BuildPlan());
        using var _ = services;
        var assignments = services.GetRequiredService<IFigureAssignmentService>();

        var initial = assignments.Get(id)!;
        Assert.AreEqual(0, initial.Groups.Count);
        Assert.AreEqual(LayerRoles.Pipe, initial.LayerRoles["Process"]);

        var valveId = scene.Components.First(c => c.GroupKey == "symbol:VALVULA COMPUERTA").Id;
        var saved = assignments.Save(id, new FigureAssignment
        {
            Groups = { ["symbol:VALVULA COMPUERTA"] = "valvula", ["symbol:TANQUE"] = "tanque" },
            Overrides = { [valveId] = SpecialFigures.Omit },
            LayerRoles = { ["Process"] = LayerRoles.Line },
        })!;
        Assert.AreEqual(LayerRoles.Line, saved.LayerRoles["Process"]);
        Assert.AreEqual(scene.Layers.Count, saved.LayerRoles.Count, "Las capas no enviadas conservan el rol sugerido");

        Assert.ThrowsException<ArgumentException>(() => assignments.Save(id, new FigureAssignment { Groups = { ["symbol:NO-EXISTE"] = "x" } }));
        Assert.ThrowsException<ArgumentException>(() => assignments.Save(id, new FigureAssignment { LayerRoles = { ["Process"] = "tuberia" } }));
        Assert.IsNull(assignments.Get("desconocido"));

        // Otro dibujo con los mismos bloques recibe las figuras como propuesta inicial
        var other = BuildPlan();
        other.Entities.Add(new TextEntity { Value = "otro", InsertPoint = new XYZ(5, 5, 0), Height = 1 });
        var path = Path.Combine(Path.GetTempPath(), $"dwgextract-{Guid.NewGuid():N}.dxf");
        DxfWriter.Write(path, other, false, null, null);
        try
        {
            await using var stream = File.OpenRead(path);
            var summary = await services.GetRequiredService<IDrawingService>().UploadAsync(stream, "otro.dxf");
            Assert.AreNotEqual(id, summary.Id);
            Assert.AreEqual("tanque", assignments.Get(summary.Id)!.Groups["symbol:TANQUE"]);
        }
        finally
        {
            File.Delete(path);
        }
    }

    [TestMethod]
    public async Task Properties_PlainLinesGetGenericSheetsWithXData()
    {
        var plan = BuildPlan();
        var pipe = plan.Entities.OfType<Line>().Single();
        pipe.ExtendedData.Add(new AppId("MI_EMPRESA"), new ExtendedData([new ExtendedDataString("MATERIAL=A106"), new ExtendedDataReal(3.5)]));
        var (scene, services, _) = await UploadAsync(plan);
        using var _ = services;

        var line = scene.Lines.Single(l => l.Points.Count == 2 && l.Layer == "Process");
        var sheet = scene.Properties[line.Id];
        Assert.AreEqual("line", sheet.Kind);
        Assert.AreEqual($"Process · {line.Id}", sheet.Name);
        Assert.IsFalse(sheet.Sections.Any(s => s.Title == "Plant 3D"), "Sin caché de Plant no hay sección de Plant");
        var xdata = sheet.Sections.Single(s => s.Title.StartsWith("Datos extendidos")).Items.Single();
        Assert.AreEqual("MI_EMPRESA", xdata.Label);
        StringAssert.Contains(xdata.Value, "MATERIAL=A106");
        StringAssert.Contains(xdata.Value, "3.5");
        Assert.IsTrue(sheet.Sections.Single(s => s.Title == "General").Items.Any(i => i.Label == "Longitud" && i.Value.StartsWith("90")));

        Assert.IsFalse(scene.Source.Warnings.Any(w => w.Contains("Plant 3D")), "Un dibujo sin Plant no genera avisos de Plant");
        Assert.IsTrue(scene.Components.All(c => scene.Properties[c.Id].Kind == "component"));
    }

    [TestMethod]
    public async Task AssignmentFile_RoundTripsAndAppliesOnlyWhatMatches()
    {
        var (scene, services, id) = await UploadAsync(BuildPlan());
        using var _ = services;
        var assignments = services.GetRequiredService<IFigureAssignmentService>();
        var valveId = scene.Components.First(c => c.GroupKey == "symbol:VALVULA COMPUERTA").Id;
        assignments.Save(id, new FigureAssignment
        {
            Groups = { ["symbol:VALVULA COMPUERTA"] = "valvula" },
            Overrides = { [valveId] = SpecialFigures.Outline },
            LayerRoles = { ["Process"] = LayerRoles.Line },
        });

        // Exportar → serializar como lo hace el endpoint → leer de vuelta
        var exported = assignments.Export(id)!;
        Assert.AreEqual(AssignmentFile.FileKind, exported.Kind);
        Assert.AreEqual(scene.Source.Sha256, exported.Drawing!.Sha256);
        var json = JsonSerializer.Serialize(exported, new JsonSerializerOptions(JsonSerializerDefaults.Web));
        var file = JsonSerializer.Deserialize<AssignmentFile>(json, new JsonSerializerOptions(JsonSerializerDefaults.Web))!;

        var same = assignments.ResolveImport(id, file)!;
        Assert.IsTrue(same.SameDrawing);
        Assert.AreEqual("valvula", same.Assignment.Groups["symbol:VALVULA COMPUERTA"]);
        Assert.AreEqual(SpecialFigures.Outline, same.Assignment.Overrides[valveId]);
        Assert.AreEqual(LayerRoles.Line, same.Assignment.LayerRoles["Process"]);
        Assert.AreEqual(0, same.DiscardedGroups.Count + same.DiscardedOverrides.Count + same.DiscardedLayerRoles.Count);

        // Archivo de otro dibujo / editado a mano: se aplica lo que existe y lo demás se informa
        var foreign = file with
        {
            Drawing = new AssignmentFileDrawing("otro.dwg", "abc"),
            Groups = new() { ["symbol:VALVULA COMPUERTA"] = "valvula", ["symbol:NO-EXISTE"] = "x", ["symbol:TANQUE"] = " " },
            Overrides = new() { ["FFFF"] = "valvula" },
            LayerRoles = new() { ["Process"] = "tuberia", ["Notas"] = LayerRoles.Hidden, ["Fantasma"] = LayerRoles.Pipe },
        };
        var other = assignments.ResolveImport(id, foreign)!;
        Assert.IsFalse(other.SameDrawing);
        Assert.AreEqual("otro.dwg", other.SourceFileName);
        CollectionAssert.AreEquivalent(new[] { "symbol:VALVULA COMPUERTA" }, other.Assignment.Groups.Keys.ToList());
        CollectionAssert.AreEquivalent(new[] { "symbol:NO-EXISTE", "symbol:TANQUE" }, other.DiscardedGroups.ToList());
        CollectionAssert.AreEquivalent(new[] { "FFFF" }, other.DiscardedOverrides.ToList());
        CollectionAssert.AreEquivalent(new[] { "Notas" }, other.Assignment.LayerRoles.Keys.ToList());
        CollectionAssert.AreEquivalent(new[] { "Process=tuberia", "Fantasma=pipe" }, other.DiscardedLayerRoles.ToList());

        // Importar no guarda: lo guardado sigue igual
        Assert.AreEqual(SpecialFigures.Outline, assignments.Get(id)!.Overrides[valveId]);

        Assert.ThrowsException<ArgumentException>(() => assignments.ResolveImport(id, file with { Kind = "otra-cosa" }));
        Assert.ThrowsException<ArgumentException>(() => assignments.ResolveImport(id, file with { SchemaVersion = 99 }));
        Assert.IsNull(assignments.ResolveImport("desconocido", file));
        Assert.IsNull(assignments.Export("desconocido"));

        // Campos nulos en un archivo editado a mano no rompen la importación
        var sparse = JsonSerializer.Deserialize<AssignmentFile>("""{"kind":"dwgextract-assignment","schemaVersion":1,"groups":null}""",
            new JsonSerializerOptions(JsonSerializerDefaults.Web))!;
        Assert.AreEqual(0, assignments.ResolveImport(id, sparse)!.Assignment.Groups.Count);
    }

    [TestMethod]
    public async Task Upload_RejectsUnsupportedAndCorruptFiles()
    {
        using var services = TestServices.Create();
        var drawings = services.GetRequiredService<IDrawingService>();
        await Assert.ThrowsExceptionAsync<UnsupportedDrawingException>(() => drawings.UploadAsync(new MemoryStream([1, 2, 3]), "plano.pdf"));
        await Assert.ThrowsExceptionAsync<UnsupportedDrawingException>(() => drawings.UploadAsync(new MemoryStream(), "vacio.dwg"));
        await Assert.ThrowsExceptionAsync<DrawingReadException>(() => drawings.UploadAsync(new MemoryStream("no es un dwg"u8.ToArray()), "roto.dwg"));
    }

    [TestMethod]
    public async Task ContainerBlock_IsDrawnAsItsContent_AndFarAwayPiecesDoNotStretchTheExtents()
    {
        // Como "SOPORTES" del PLOT PLAN: un bloque insertado en el origen que agrupa media planta (símbolos y líneas con
        // coordenadas absolutas). No es un equipo: cada válvula es un componente y sus líneas se dibujan.
        var doc = BuildPlan();
        var valve = doc.BlockRecords["VALVULA COMPUERTA"];
        var supports = new Layer("SOPORTES");
        doc.Layers.Add(supports);
        var area = new BlockRecord("SOPORTES");
        doc.BlockRecords.Add(area);
        for (var i = 0; i < 25; i++)
            area.Entities.Add(new Insert(valve) { InsertPoint = new XYZ(i * 4, -30, 0) });
        area.Entities.Add(new Line { StartPoint = new XYZ(0, -40, 0), EndPoint = new XYZ(100, -40, 0) });
        area.Entities.Add(new TextEntity { Value = "SOPORTE S-1", InsertPoint = new XYZ(0, -45, 0), Height = 2 });
        doc.Entities.Add(new Insert(area) { Layer = supports });
        // Texto olvidado a 100 km del plano
        doc.Entities.Add(new TextEntity { Value = "CY-36", InsertPoint = new XYZ(-1e8, 6e7, 0), Height = 2.5 });

        var (scene, services, _) = await UploadAsync(doc);
        using var _s = services;

        Assert.IsFalse(scene.Components.Any(c => c.Symbol == "SOPORTES"), "El contenedor no es un componente");
        var inner = scene.Components.Where(c => c.Symbol == "VALVULA COMPUERTA" && c.Id.Contains('/')).ToList();
        Assert.AreEqual(25, inner.Count, "Cada válvula del contenedor es un componente");
        Assert.AreEqual(25, inner.Select(c => c.Id).Distinct().Count(), "Ids únicos");
        Assert.IsTrue(inner.All(c => c.Layer == "SOPORTES"), "La capa 0 hereda la de la inserción");
        Assert.IsTrue(scene.Lines.Any(l => l.Id.Contains('/') && l.Points[0][1] == -40), "Las líneas del contenedor se dibujan");
        Assert.IsTrue(scene.Texts.Any(t => t.Text == "SOPORTE S-1"), "Los textos del contenedor se conservan");
        Assert.IsTrue(scene.Source.Warnings.Any(w => w.Contains("contenedores") && w.Contains("SOPORTES")));

        Assert.IsTrue(scene.Texts.Any(t => t.Text == "CY-36"), "La pieza lejana se sigue enviando");
        Assert.IsTrue(scene.Source.Extents.Min[0] > -1000, $"Extents sin la pieza lejana: {scene.Source.Extents.Min[0]}");
    }
}
