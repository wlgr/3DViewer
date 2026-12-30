using System.Text.RegularExpressions;
using ACadSharp;
using ACadSharp.Entities;
using ACadSharp.Tables;
using DwgExtract.Business.Abstractions;
using DwgExtract.Business.Geometry;
using DwgExtract.Business.Handlers;
using DwgExtract.Business.Matching;
using DwgExtract.Business.Models;
using DwgExtract.Business.Options;
using DwgExtract.Business.Plant;
using DwgExtract.Business.Topology;
using Microsoft.Extensions.Options;

namespace DwgExtract.Business.Services;

/// <summary>Orquesta el recorrido de model space: handlers → unión de tuberías → identificación → conectividad → grupos.</summary>
public sealed class SceneBuilder(
    IEnumerable<IEntityHandler> handlers,
    IPipeJoiner pipeJoiner,
    IConnectivityService connectivity,
    IPipeLayerDetector pipeLayerDetector,
    ILooseSymbolDetector looseSymbolDetector,
    ISymbolMatcher symbolMatcher,
    IComponentGrouper grouper,
    IPlantDataReader plantReader,
    INozzleResolver nozzleResolver,
    IPropertySheetBuilder sheetBuilder,
    IContainerBlockDetector containerDetector,
    IOptions<DwgExtractOptions> options) : ISceneBuilder
{
    private const int MaxWarnings = 30;
    private const int MaxContainerDepth = 8;
    private readonly IReadOnlyList<IEntityHandler> _handlers = handlers.OrderByDescending(h => h.Priority).ToList();
    private readonly DwgExtractOptions _options = options.Value;

    public DrawingScene Build(DwgReadResult read, string fileName, string sha256)
    {
        var document = read.Document;
        var context = new HandlerContext(document, _options);
        var entityCounts = new Dictionary<string, int>();
        var unknownClasses = new Dictionary<string, int>();
        var entities = new Dictionary<string, Entity>(StringComparer.OrdinalIgnoreCase);

        // Caja del dibujo principal (sin piezas sueltas lejanas): referencia para reconocer bloques contenedores
        var modelBounds = document.Entities.ToDictionary(e => e, e => BoundsOf(e, Placement.Identity));
        var frame = RobustBounds.Of(modelBounds.Values.OfType<Bounds2>().ToList(), _options.OutlierSpanFactor, out _);

        foreach (var entity in document.Entities)
        {
            entities.TryAdd(HandlerContext.IdOf(entity), entity);
            var kind = entity is UnknownEntity u ? u.ObjectName : entity.ObjectName;
            entityCounts[kind] = entityCounts.GetValueOrDefault(kind) + 1;
            if (entity is UnknownEntity) unknownClasses[kind] = unknownClasses.GetValueOrDefault(kind) + 1;
            Dispatch(entity, context, frame, modelBounds[entity], 0);
        }

        var components = context.Components;
        var gapTolerance = GapTolerance(components, context);

        // Tuberías: unión de tramos y conectividad de extremos
        var joined = context.Pipes.Select(p => pipeJoiner.Join(p, gapTolerance)).OfType<JoinedPipe>().ToList();
        var ends = connectivity.Connect(joined, components, gapTolerance);

        // Identificación por forma de los objetos sin nombre, contra los bloques del propio dibujo
        var library = symbolMatcher.BuildLibrary(document);
        foreach (var c in components.Where(c => c.IsProxy))
        {
            c.Signature = ShapeSignature.From(c.Geometry);
            (c.Symbol, c.Match) = symbolMatcher.Match(c.Signature, library);
        }

        // Sin líneas inteligentes, los símbolos dibujados con líneas sueltas (bloques explotados) también son componentes
        if (context.Pipes.Count == 0 && !read.IsPlotPlan)
        {
            var loose = looseSymbolDetector.Detect(document, context.Lines, components, gapTolerance);
            components.AddRange(loose.Components);
            context.Lines.RemoveAll(l => loose.ConsumedLineIds.Contains(l.Id));
        }

        var byId = components.ToDictionary(c => c.Id);
        foreach (var (id, rotation) in connectivity.InlineRotations(joined, components))
            byId[id].Rotation = rotation;

        var labelRadius = MedianSize(components) * 4;
        LabelAssociator.Associate(context.Labels, components, labelRadius);
        LooseAttributeAssociator.Associate(context.LooseAttributes, components, context.Texts, labelRadius);

        // Bloques pegados (A$C…): nombre legible por su forma (contra los bloques con nombre) o por sus atributos
        var namedLibrary = new SymbolLibrary(library.Symbols.Where(s => !PastedBlockNamer.IsPasted(s.Name)).ToList());
        PastedBlockNamer.Name(components, blockName =>
        {
            var pasted = document.BlockRecords.FirstOrDefault(b => b.Name.Equals(blockName, StringComparison.OrdinalIgnoreCase));
            return pasted is null
                ? (null, new MatchInfo(MatchStatus.Unmatched, 100))
                : symbolMatcher.Match(ShapeSignature.From(EntityGeometry.BlockSignatureGeometry(pasted)), namedLibrary);
        });

        var componentDtos = components.Select(c => new ComponentDto
        {
            Id = c.Id,
            Source = c.Source,
            Layer = c.Layer,
            Color = c.Color,
            GroupKey = grouper.GroupKeyOf(c),
            Symbol = c.BlockName ?? c.Symbol,
            SymbolLabel = c.SymbolLabel,
            SymbolLabelSource = c.SymbolLabelSource,
            FlowDirection = c.FlowDirection?.ToArray(6),
            Match = c.BlockName is not null ? new MatchInfo(MatchStatus.Named, 0) : c.Match,
            Position = c.Bounds.Center.ToArray(),
            Rotation = Math.Round(c.Rotation, 6),
            Size = Math.Round(c.Bounds.Size, 4),
            Bbox = c.Bounds.ToArray(),
            Tag = c.Tag,
            NominalSize = c.NominalSize,
            Attributes = c.Attributes,
            Outline = c.Geometry.ToOutline(_options.MaxOutlineSegments),
        }).ToList();

        var pipeDtos = joined.Select((p, i) => new PipeDto
        {
            Id = p.Draft.Id,
            Layer = p.Draft.Layer,
            Color = p.Draft.Color,
            Source = p.Draft.Source,
            Vertices = p.Vertices.Select(v => v.ToArray()).ToList(),
            Start = ends[i].start,
            End = ends[i].end,
            Quality = p.Branched ? "branched" : "simple",
            Directed = _options.PipeObjectsFollowFlow,
        }).ToList();

        var groups = grouper.Group(components, componentDtos);
        var header = document.Header;
        var producer = read.Producer ?? Producer(document);
        var plant = plantReader.Read(document, out var plantWarning);
        if (plant is not null) pipeDtos = pipeDtos.Select(p => FollowPlantFlow(p, plant)).ToList();
        var nozzles = nozzleResolver.Resolve(componentDtos, plant);
        componentDtos = componentDtos
            .Select(c => nozzles.TryGetValue(c.Id, out var n) ? c with { NozzleOf = n.OwnerId, NozzleDirection = n.Direction } : c)
            .ToList();
        var properties = sheetBuilder.Build(new PropertySheetInput(
            entities, plant, pipeDtos, context.Lines, componentDtos, header.InsUnits.ToString(),
            Schematic: producer.Contains("P&ID", StringComparison.OrdinalIgnoreCase)));
        var source = new SourceInfo
        {
            FileName = fileName,
            Sha256 = sha256,
            Version = header.Version.ToString(),
            Units = header.InsUnits.ToString(),
            Producer = producer,
            ProxyGraphics = header.ProxyGraphics,
            Extents = Extents(components, joined, context, out var outliers),
            GapTolerance = Math.Round(gapTolerance, 4),
            EntityCounts = entityCounts,
            UnknownClasses = unknownClasses,
            Unhandled = context.Unhandled,
            NotificationCount = read.Notifications.Count,
            Warnings = Warnings(read, context, header.ProxyGraphics, joined, plantWarning, outliers),
        };

        // Con líneas de proceso inteligentes las líneas sueltas no son la red; sin ellas, la geometría la reconoce
        var rolesByName = RolesByName(document, context);
        var detection = context.Pipes.Count == 0 && !read.IsPlotPlan
            ? pipeLayerDetector.Detect(context.Lines, components, gapTolerance,
                rolesByName.Where(r => r.Value == LayerRoles.Pipe).Select(r => r.Key).ToHashSet(StringComparer.OrdinalIgnoreCase))
            : PipeLayerDetection.None;

        return new DrawingScene
        {
            Source = source,
            Layers = Layers(document, context, rolesByName, detection.PipeLayers),
            Linetypes = Linetypes(document, context.Lines),
            Pipes = pipeDtos,
            Components = componentDtos,
            Groups = groups,
            Lines = context.Lines.Select(l => detection.SymbolOutlines.Contains(l.Id) ? l with { SymbolOutline = true } : l).ToList(),
            Texts = context.Texts,
            FlowArrows = context.FlowArrows,
            Properties = properties,
        };
    }

    /// <summary>
    /// Si Plant dice cuál es el inicio de la línea (LineStartAsset/LineEndAsset) y la tubería quedó al revés, se invierte:
    /// el dato oficial manda sobre el orden de los tramos.
    /// </summary>
    private static PipeDto FollowPlantFlow(PipeDto pipe, PlantData plant)
    {
        if (plant.LineRelations(pipe.Id) is not { } r) return pipe;
        bool Has(IReadOnlyList<string> handles, PipeEnd end) => end.ConnectsTo is { } id && handles.Contains(id, StringComparer.OrdinalIgnoreCase);
        var agrees = Has(r.Start, pipe.Start) || Has(r.End, pipe.End);
        var reversed = Has(r.Start, pipe.End) || Has(r.End, pipe.Start);
        if (!reversed || agrees) return pipe;
        return pipe with { Vertices = pipe.Vertices.Reverse().ToList(), Start = pipe.End, End = pipe.Start, Directed = true };
    }

    /// <summary>GapTol relativo a la escala: factor × tamaño mediano de los símbolos (12 con símbolos de 10 en el P&amp;ID de prueba).</summary>
    private double GapTolerance(IReadOnlyList<ComponentDraft> components, HandlerContext context)
    {
        if (_options.GapTolerance is > 0) return _options.GapTolerance.Value;
        var proxies = components.Where(c => c.IsProxy).ToList();
        var median = MedianSize(proxies.Count > 0 ? proxies : components);
        if (median > 0) return median * _options.GapToleranceFactor;

        var pieces = context.Pipes.SelectMany(p => p.Pieces).SelectMany(p => p);
        var size = Bounds2.FromPoints(pieces)?.Size ?? 0;
        return size > 0 ? size * 0.01 : 1;
    }

    /// <summary>
    /// Tipos de línea no continuos de las líneas sueltas, con cuántas líneas los usan. Es punteado si su patrón tiene
    /// huecos (largos negativos); un tipo que no está en la tabla se toma por su nombre (DASH, HIDDEN, PHANTOM…).
    /// </summary>
    private static List<LinetypeInfo> Linetypes(CadDocument document, IReadOnlyList<LineDto> lines) =>
        lines.Where(l => l.Linetype is not null)
            .GroupBy(l => l.Linetype!, StringComparer.OrdinalIgnoreCase)
            .Select(g =>
            {
                var table = document.LineTypes.FirstOrDefault(t => t.Name.Equals(g.Key, StringComparison.OrdinalIgnoreCase));
                var dashed = table is not null && table.Segments.Any()
                    ? table.Segments.Any(s => s.Length < 0)
                    : DashedName.IsMatch(g.Key);
                return new LinetypeInfo { Name = g.Key, Description = table?.Description, Dashed = dashed, LineCount = g.Count() };
            })
            .OrderByDescending(t => t.LineCount)
            .ThenBy(t => t.Name, StringComparer.OrdinalIgnoreCase)
            .ToList();

    private static readonly Regex DashedName = new("DASH|HIDDEN|PHANTOM|CENTER|DOT|DIVIDE|BORDER", RegexOptions.IgnoreCase);

    private static double MedianSize(IReadOnlyList<ComponentDraft> components)
    {
        if (components.Count == 0) return 0;
        var sizes = components.Select(c => c.Bounds.Size).OrderBy(s => s).ToList();
        return sizes[sizes.Count / 2];
    }

    private static string Producer(CadDocument document)
    {
        var app = document.Entities.OfType<UnknownEntity>()
            .Select(u => u.DxfClass?.ApplicationName)
            .Where(a => !string.IsNullOrWhiteSpace(a) && !a.Contains("ObjectDBX", StringComparison.OrdinalIgnoreCase))
            .GroupBy(a => a!)
            .OrderByDescending(g => g.Count())
            .Select(g => g.Key)
            .FirstOrDefault();
        if (app is null) return "AutoCAD";

        // Plant guarda una ficha: "\"PnIDObjects |Product Desc: AutoCAD P&ID |Company: …\""
        var match = Regex.Match(app, @"Product Desc:\s*([^|""]+)", RegexOptions.IgnoreCase);
        return match.Success ? match.Groups[1].Value.Trim() : app.Split('|')[0].Trim(' ', '"');
    }

    /// <summary>
    /// Entrega la entidad a su handler. Un INSERT contenedor (ver <see cref="IContainerBlockDetector"/>) no es un
    /// componente: su contenido se recorre como model space, con la transformación de la inserción.
    /// </summary>
    private void Dispatch(Entity entity, HandlerContext context, Bounds2? frame, Bounds2? bounds, int depth)
    {
        if (entity is Insert insert && insert.Block is { } block && frame is { } f && depth < MaxContainerDepth
            && bounds is { } b && containerDetector.IsContainer(insert, b, f))
        {
            var name = block.IsAnonymous || block.Name.StartsWith('*') ? block.Source?.Name ?? block.Name : block.Name;
            context.Containers[name] = context.Containers.GetValueOrDefault(name) + 1;
            InsertHandler.AddAttributeTexts(insert, context.Id(insert), context.Layer(insert), context);
            var cells = Placement.CellsOf(insert).ToList();
            for (var i = 0; i < cells.Count; i++)
            {
                using var scope = context.EnterContainer(insert, cells[i], i);
                // Las definiciones de atributo de un bloque son plantillas: los valores están en la inserción
                foreach (var child in block.Entities.Where(c => c is not AttributeDefinition))
                    Dispatch(child, context, frame, child is Insert ? BoundsOf(child, context.Placement) : null, depth + 1);
            }
            return;
        }

        var handler = _handlers.FirstOrDefault(h => h.CanHandle(entity, context));
        if (handler is null) context.CountUnhandled(entity is UnknownEntity u ? u.ObjectName : entity.ObjectName);
        else handler.Handle(entity, context);
    }

    /// <summary>Caja de una entidad en mundo (los textos, por su punto de inserción); null si no tiene geometría.</summary>
    private static Bounds2? BoundsOf(Entity entity, Placement placement)
    {
        switch (entity)
        {
            case MText m:
                return Point(placement.To2D(m.InsertPoint));
            case TextEntity t:
                return Point(placement.Then(Placement.Ocs(t.Normal)).To2D(t.InsertPoint));
            case UnknownEntity { HasProxyGeometries: true } u:
                return EntityGeometry.Map(EntityGeometry.FromProxy(u.ProxyGeometries), placement).GetBounds();
            default:
                var g = new ShapeGeometry();
                EntityGeometry.Collect(entity, g, placement);
                return g.GetBounds();
        }

        static Bounds2 Point(Vec2 p) => new(p.X, p.Y, p.X, p.Y);
    }

    /// <summary>
    /// Extents de lo que se envía (componentes, tuberías, líneas y textos) sin piezas sueltas muy alejadas del dibujo
    /// principal: el visor los usa como origen local y para el encuadre. <paramref name="outliers"/> = piezas descartadas.
    /// </summary>
    private Extents2D Extents(IReadOnlyList<ComponentDraft> components, IReadOnlyList<JoinedPipe> pipes, HandlerContext context, out int outliers)
    {
        var boxes = components.Select(c => c.Bounds)
            .Concat(pipes.Select(p => Bounds2.FromPoints(p.Vertices)).OfType<Bounds2>())
            .Concat(context.Lines.Select(l => Bounds2.FromPoints(l.Points.Select(p => new Vec2(p[0], p[1])))).OfType<Bounds2>())
            .Concat(context.Texts.Select(t => new Bounds2(t.Position[0], t.Position[1], t.Position[0], t.Position[1])))
            .ToList();
        var b = RobustBounds.Of(boxes, _options.OutlierSpanFactor, out outliers) ?? new Bounds2(0, 0, 0, 0);
        return new Extents2D([Math.Round(b.MinX, 4), Math.Round(b.MinY, 4)], [Math.Round(b.MaxX, 4), Math.Round(b.MaxY, 4)]);
    }

    /// <summary>Rol por nombre; una capa con líneas de proceso inteligentes es de tuberías salvo que su nombre diga otra cosa.</summary>
    private Dictionary<string, string> RolesByName(CadDocument document, HandlerContext context)
    {
        var pipeRegex = new Regex(_options.PipeLayerPattern, RegexOptions.IgnoreCase);
        var signalRegex = new Regex(_options.SignalLayerPattern, RegexOptions.IgnoreCase);
        var hiddenRegex = new Regex(_options.HiddenLayerPattern, RegexOptions.IgnoreCase);
        var smartPipeLayers = context.Pipes.Select(p => p.Layer).ToHashSet(StringComparer.OrdinalIgnoreCase);
        return document.Layers.ToDictionary(
            l => l.Name,
            l => hiddenRegex.IsMatch(l.Name) || !l.IsOn ? LayerRoles.Hidden
                : signalRegex.IsMatch(l.Name) ? LayerRoles.Signal
                : pipeRegex.IsMatch(l.Name) || smartPipeLayers.Contains(l.Name) ? LayerRoles.Pipe
                : LayerRoles.Line,
            StringComparer.OrdinalIgnoreCase);
    }

    private static IReadOnlyList<LayerInfo> Layers(
        CadDocument document, HandlerContext context, Dictionary<string, string> byName, IReadOnlySet<string> detectedPipeLayers)
    {
        var lineCounts = context.Lines.GroupBy(l => l.Layer).ToDictionary(g => g.Key, g => g.Count());
        var pipeCounts = context.Pipes.GroupBy(p => p.Layer).ToDictionary(g => g.Key, g => g.Count());

        return document.Layers
            .Select(l => new LayerInfo
            {
                Name = l.Name,
                Color = HandlerContext.ColorOf(l.Color),
                Visible = l.IsOn,
                SuggestedRole = byName[l.Name] == LayerRoles.Line && detectedPipeLayers.Contains(l.Name) ? LayerRoles.Pipe : byName[l.Name],
                LineCount = lineCounts.GetValueOrDefault(l.Name),
                PipeCount = pipeCounts.GetValueOrDefault(l.Name),
            })
            .OrderBy(l => l.Name, StringComparer.OrdinalIgnoreCase)
            .ToList();
    }

    private static List<string> Warnings(DwgReadResult read, HandlerContext context, bool proxyGraphics, IReadOnlyList<JoinedPipe> pipes, string? plantWarning, int outliers)
    {
        var warnings = new List<string>();
        if (plantWarning is not null) warnings.Add(plantWarning);
        if (context.Containers.Count > 0)
            warnings.Add("Bloques contenedores dibujados con su contenido (no como un equipo): " +
                         string.Join(", ", context.Containers.Select(c => c.Value > 1 ? $"{c.Key} (×{c.Value})" : c.Key)) + ".");
        if (outliers > 0)
            warnings.Add($"{outliers} objetos muy alejados del dibujo principal no cuentan para el encuadre.");
        var withoutProxy = context.Unhandled.Where(u => u.Key.Contains("sin gráficos proxy")).Sum(u => u.Value);
        if (!proxyGraphics || withoutProxy > 0)
            warnings.Add($"PROXYGRAPHICS={(proxyGraphics ? 1 : 0)}: {withoutProxy} objetos personalizados llegaron sin geometría. " +
                         "Pida el archivo guardado con PROXYGRAPHICS=1 o exportado con EXPORTTOAUTOCAD.");
        var branched = pipes.Count(p => p.Branched);
        if (branched > 0) warnings.Add($"{branched} tuberías tienen ramas o huecos grandes: revisar en la vista.");

        // Resumen de notificaciones del lector: los mensajes se repiten por cada objeto
        warnings.AddRange(read.Notifications
            .GroupBy(n => n)
            .OrderByDescending(g => g.Count())
            .Take(MaxWarnings - warnings.Count)
            .Select(g => g.Count() > 1 ? $"{g.Key} (×{g.Count()})" : g.Key));
        return warnings;
    }
}
