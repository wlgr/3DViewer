using DwgExtract.Business.Abstractions;
using DwgExtract.Business.Geometry;
using DwgExtract.Business.Handlers;
using DwgExtract.Business.Models;
using DwgExtract.Business.Options;
using Microsoft.Extensions.Options;

namespace DwgExtract.Business.Topology;

/// <summary>
/// Una capa es de tuberías si sus líneas abiertas forman una red anclada a los símbolos o a otras tuberías. Así se
/// distinguen de las cuadrículas (no tocan nada), los cajetines (no llegan a nada) y el dibujo de un símbolo (trazos
/// dentro de él o un contorno pequeño de líneas sueltas, que además se marcan para no dibujarlos como tubería). Se
/// repite hasta que no cambia: una capa de empalmes (del pozo a la troncal) se reconoce cuando ya se sabe que la
/// troncal es tubería.
/// </summary>
public sealed class PipeLayerDetector(IOptions<DwgExtractOptions> options) : IPipeLayerDetector
{
    private readonly DwgExtractOptions _options = options.Value;

    /// <summary>
    /// Un extremo de un trazo "toca" otro componente o línea a esta fracción del margen de contacto: la conexión está
    /// dibujada justo hasta el borde, y con el margen completo cualquier detalle junto a otro símbolo contaría.
    /// </summary>
    private const double ConnectionTouchFactor = 0.25;

    public PipeLayerDetection Detect(
        IReadOnlyList<LineDto> lines, IReadOnlyList<ComponentDraft> components, double gapTolerance, IReadOnlySet<string> knownPipeLayers)
    {
        var margin = gapTolerance / 4;
        var symbols = components.Where(c => c.Bounds.Size <= gapTolerance * 50).ToList(); // sin cajetines ni marcos
        if (symbols.Count == 0) return PipeLayerDetection.None;

        var sizes = symbols.Select(c => c.Bounds.Size).OrderBy(s => s).ToList();
        var symbolSize = sizes[sizes.Count / 2];
        var boxes = new SpatialGrid<ComponentDraft>(gapTolerance * 2);
        foreach (var c in symbols) boxes.Add(c.Bounds, c);

        bool TouchesSymbol(Vec2 p) => boxes.Query(p, margin).Any(x => x.box.Contains(p, margin));
        List<ComponentDraft> SymbolsContaining(List<Vec2> path) =>
            boxes.Query(path[0], margin).Where(x => path.All(p => x.box.Contains(p, margin))).Select(x => x.item).ToList();

        // Un trazo dentro de un símbolo es su dibujo, salvo que un extremo toque otro componente o una línea de afuera:
        // entonces es la conexión (p. ej. el tramito de una válvula al centro de un nodo, o de una línea a la cola de un pozo)
        var open = lines.Where(l => !l.Closed && l.Points.Count >= 2)
            .Select(l => (line: l, path: l.Points.Select(p => new Vec2(p[0], p[1])).ToList()))
            .Select(x => (x.line, x.path, owners: SymbolsContaining(x.path)))
            .ToList();
        var touch = margin * ConnectionTouchFactor;
        var outsideEnds = new SpatialGrid<Vec2>(gapTolerance * 2);
        foreach (var (_, path, owners) in open.Where(x => x.owners.Count == 0))
            foreach (var end in new[] { path[0], path[^1] }) outsideEnds.Add(end, end);
        bool IsConnection(List<Vec2> path, List<ComponentDraft> owners) =>
            new[] { path[0], path[^1] }.Any(end =>
                boxes.Query(end, touch).Any(x => !owners.Contains(x.item) && x.box.Contains(end, touch))
                || outsideEnds.Query(end, touch).Any(x => x.item.DistanceTo(end) <= touch));

        // Las líneas abiertas de cada capa, sin el dibujo de los símbolos
        var outlines = new HashSet<string>();
        var layers = new List<LayerPaths>();
        foreach (var group in open.GroupBy(x => x.line.Layer))
        {
            var candidates = new List<(string id, List<Vec2> path)>();
            foreach (var (line, path, owners) in group)
            {
                if (owners.Count > 0 && !IsConnection(path, owners)) outlines.Add(line.Id);
                else candidates.Add((line.Id, path));
            }
            var loops = SmallLoops(candidates.Select(c => c.path).ToList(), margin, symbolSize * 2);
            outlines.UnionWith(loops.Select(i => candidates[i].id));
            var paths = candidates.Where((_, i) => !loops.Contains(i)).Select(c => c.path).ToList();
            if (paths.Count > 0) layers.Add(new LayerPaths(group.Key, paths));
        }

        var segments = new SpatialGrid<(string layer, int path, Vec2 a, Vec2 b)>(gapTolerance * 2);
        foreach (var layer in layers)
            for (var i = 0; i < layer.Paths.Count; i++)
                for (var k = 1; k < layer.Paths[i].Count; k++)
                {
                    var (a, b) = (layer.Paths[i][k - 1], layer.Paths[i][k]);
                    segments.Add(Bounds2.FromPoints([a, b])!.Value, (layer.Name, i, a, b));
                }

        IEnumerable<(string layer, int path)> LinesAt(Vec2 p) => segments.Query(p, margin)
            .Where(x => Vec2.DistanceToSegment(p, x.item.a, x.item.b) <= margin)
            .Select(x => (x.item.layer, x.item.path));

        var pipes = new HashSet<string>(knownPipeLayers, StringComparer.OrdinalIgnoreCase);
        var detected = new HashSet<string>();
        for (var changed = true; changed;)
        {
            changed = false;
            foreach (var layer in layers.Where(l => !pipes.Contains(l.Name)))
            {
                if (!IsPipeLayer(layer)) continue;
                pipes.Add(layer.Name);
                detected.Add(layer.Name);
                changed = true;
            }
        }
        return new PipeLayerDetection(detected, outlines);

        bool IsPipeLayer(LayerPaths layer)
        {
            int ends = layer.Paths.Count * 2, anchored = 0, connected = 0;
            for (var i = 0; i < layer.Paths.Count; i++)
                foreach (var end in new[] { layer.Paths[i][0], layer.Paths[i][^1] })
                {
                    var touching = LinesAt(end).ToList();
                    var onNetwork = TouchesSymbol(end) || touching.Any(t => t.layer != layer.Name && pipes.Contains(t.layer));
                    if (onNetwork) anchored++;
                    if (onNetwork || touching.Any(t => t.layer == layer.Name && t.path != i)) connected++;
                }

            var averageLength = layer.Paths.Sum(p => p.Zip(p.Skip(1), (a, b) => a.DistanceTo(b)).Sum()) / layer.Paths.Count;
            return connected >= ends * _options.PipeLayerMinConnectedEnds
                && anchored >= ends * _options.PipeLayerMinAnchoredEnds
                && averageLength >= symbolSize;
        }
    }

    /// <summary>
    /// Índices de los grupos de líneas unidas extremo con extremo que cierran un contorno (ningún extremo queda libre)
    /// y caben en <paramref name="maxSize"/>: son el dibujo de un símbolo (p. ej. un cuadro de cuatro líneas).
    /// </summary>
    private static HashSet<int> SmallLoops(List<List<Vec2>> paths, double margin, double maxSize)
    {
        var parent = Enumerable.Range(0, paths.Count).ToArray();
        int Find(int i) => parent[i] == i ? i : parent[i] = Find(parent[i]);
        var ends = paths.SelectMany((p, i) => new[] { (path: i, point: p[0]), (path: i, point: p[^1]) }).ToList();
        var grid = new SpatialGrid<int>(Math.Max(margin * 4, 1e-6));
        for (var e = 0; e < ends.Count; e++) grid.Add(ends[e].point, e);

        var matched = new bool[ends.Count];
        for (var e = 0; e < ends.Count; e++)
            foreach (var (_, other) in grid.Query(ends[e].point, margin))
            {
                if (other == e || ends[e].point.DistanceTo(ends[other].point) > margin) continue;
                matched[e] = true;
                parent[Find(ends[e].path)] = Find(ends[other].path);
            }

        // El contorno encierra un área: dos líneas iguales superpuestas (un tramo duplicado) no son un símbolo
        bool IsSmallOutline(Bounds2? b) => b is { } box && box.Size <= maxSize && Math.Min(box.Width, box.Height) > margin;
        return Enumerable.Range(0, paths.Count)
            .GroupBy(Find)
            .Where(g => g.All(i => matched[2 * i] && matched[2 * i + 1]) && IsSmallOutline(Bounds2.FromPoints(g.SelectMany(i => paths[i]))))
            .SelectMany(g => g)
            .ToHashSet();
    }

    private sealed record LayerPaths(string Name, List<List<Vec2>> Paths);
}
