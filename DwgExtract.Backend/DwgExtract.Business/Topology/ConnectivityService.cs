using DwgExtract.Business.Abstractions;
using DwgExtract.Business.Geometry;
using DwgExtract.Business.Handlers;
using DwgExtract.Business.Models;

namespace DwgExtract.Business.Topology;

public sealed class ConnectivityService : IConnectivityService
{
    public static class Kinds
    {
        public const string Asset = "asset";
        public const string Tee = "tee";
        public const string Insert = "insert";
        public const string Open = "open";
    }

    public IReadOnlyList<(PipeEnd start, PipeEnd end)> Connect(IReadOnlyList<JoinedPipe> pipes, IReadOnlyList<ComponentDraft> components, double gapTolerance)
    {
        // Margen de la caja de un objeto inteligente: 1 unidad con GapTol = 12 en el archivo de prueba
        var assetMargin = gapTolerance / 12;
        // Te: el extremo cae sobre otra línea (≈ medio hueco de cruce); INSERT: boquilla o conector a ≤ medio GapTol
        var teeDistance = gapTolerance / 4;
        var near = gapTolerance / 2;
        var maxComponentSize = gapTolerance * 50; // excluye cajetines y marcos que lo contienen todo

        var assets = new SpatialGrid<ComponentDraft>(gapTolerance * 2);
        var inserts = new SpatialGrid<ComponentDraft>(gapTolerance * 2);
        foreach (var c in components.Where(c => c.Bounds.Size <= maxComponentSize))
            (c.IsProxy ? assets : inserts).Add(c.Bounds, c);

        var segments = new SpatialGrid<(int pipe, Vec2 a, Vec2 b)>(gapTolerance * 2);
        for (var i = 0; i < pipes.Count; i++)
        {
            var v = pipes[i].Vertices;
            for (var k = 1; k < v.Count; k++)
                segments.Add(Bounds2.FromPoints([v[k - 1], v[k]])!.Value, (i, v[k - 1], v[k]));
        }

        PipeEnd Resolve(int pipeIndex, Vec2 p)
        {
            var asset = assets.Query(p, assetMargin)
                .Where(x => x.box.Contains(p, assetMargin)).OrderBy(x => x.box.Area).Select(x => x.item).FirstOrDefault();
            if (asset is not null) return End(p, Kinds.Asset, asset.Id);

            var tee = segments.Query(p, teeDistance)
                .Where(x => x.item.pipe != pipeIndex && Vec2.DistanceToSegment(p, x.item.a, x.item.b) <= teeDistance)
                .Select(x => (int?)x.item.pipe).FirstOrDefault();
            if (tee is { } t) return End(p, Kinds.Tee, pipes[t].Draft.Id);

            var insert = inserts.Query(p, near)
                .Where(x => x.box.Contains(p, near)).OrderBy(x => x.box.Area).Select(x => x.item).FirstOrDefault();
            if (insert is not null) return End(p, Kinds.Insert, insert.Id);

            return End(p, Kinds.Open, null);
        }

        return pipes.Select((pipe, i) => (Resolve(i, pipe.Vertices[0]), Resolve(i, pipe.Vertices[^1]))).ToList();
    }

    public IReadOnlyDictionary<string, double> InlineRotations(IReadOnlyList<JoinedPipe> pipes, IReadOnlyList<ComponentDraft> components)
    {
        var segments = new List<(Vec2 a, Vec2 b)>();
        foreach (var p in pipes)
            for (var k = 1; k < p.Vertices.Count; k++) segments.Add((p.Vertices[k - 1], p.Vertices[k]));
        if (segments.Count == 0) return new Dictionary<string, double>();

        var cell = Math.Max(1e-6, components.Select(c => c.Bounds.Size).DefaultIfEmpty(1).Average() * 4);
        var grid = new SpatialGrid<int>(cell);
        for (var i = 0; i < segments.Count; i++) grid.Add(Bounds2.FromPoints([segments[i].a, segments[i].b])!.Value, i);

        var result = new Dictionary<string, double>();
        foreach (var c in components.Where(c => c.IsProxy))
        {
            var center = c.Bounds.Center;
            var tolerance = Math.Max(c.Bounds.Size * 0.25, 1e-6);
            var best = grid.Query(center, tolerance)
                .Select(x => (seg: segments[x.item], d: Vec2.DistanceToSegment(center, segments[x.item].a, segments[x.item].b)))
                .Where(x => x.d <= tolerance)
                .OrderBy(x => x.d)
                .FirstOrDefault();
            if (best.seg == default) continue;
            var dir = best.seg.b - best.seg.a;
            result[c.Id] = Math.Atan2(dir.Y, dir.X);
        }
        return result;
    }

    private static PipeEnd End(Vec2 p, string kind, string? connectsTo) => new() { Point = p.ToArray(), Kind = kind, ConnectsTo = connectsTo };
}
