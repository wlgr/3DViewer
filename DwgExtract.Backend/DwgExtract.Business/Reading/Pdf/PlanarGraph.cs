using DwgExtract.Business.Geometry;

namespace DwgExtract.Business.Reading.Pdf;

/// <summary>
/// Los trazos partidos donde se tocan o se cruzan: nodos, aristas y caras (los contornos cerrados mínimos). Con las caras
/// se distingue un símbolo, que es un contorno pequeño, de la tubería que llega a él.
/// </summary>
public sealed class PlanarGraph
{
    public List<Vec2> Nodes { get; } = [];
    /// <summary>Arista: sus nodos y el trazo original del que sale.</summary>
    public List<(int A, int B, int Source)> Edges { get; } = [];
    /// <summary>Aristas de cada nodo.</summary>
    public List<List<int>> Incident { get; } = [];

    private readonly double _tolerance;
    private readonly Dictionary<(long, long), List<int>> _cells = [];

    public PlanarGraph(IReadOnlyList<Segment2> segments, double tolerance)
    {
        _tolerance = tolerance;
        var grid = new SpatialGrid<int>(tolerance * 100);
        for (var i = 0; i < segments.Count; i++) grid.Add(BoxOf(segments[i]), i);

        var known = new HashSet<(int, int)>();
        for (var i = 0; i < segments.Count; i++)
        {
            var s = segments[i];
            var direction = s.B - s.A;
            var length = s.Length;
            var cuts = new List<double> { 0, 1 };
            var box = BoxOf(s);
            foreach (var (_, j) in grid.Query(box.Center, box.Size / 2 + tolerance))
            {
                if (j == i) continue;
                var o = segments[j];
                // Extremos del otro trazo que caen sobre este
                foreach (var p in new[] { o.A, o.B })
                {
                    var t = Vec2.Dot(p - s.A, direction) / (length * length);
                    if (t > 0 && t < 1 && (s.A + direction * t).DistanceTo(p) <= tolerance) cuts.Add(t);
                }
                // Cruce franco
                var other = o.B - o.A;
                var cross = Vec2.Cross(direction, other);
                if (Math.Abs(cross) < 1e-9 * length * o.Length) continue;
                var u = Vec2.Cross(o.A - s.A, other) / cross;
                var v = Vec2.Cross(o.A - s.A, direction) / cross;
                if (u > 0 && u < 1 && v > 0 && v < 1) cuts.Add(u);
            }
            cuts.Sort();
            var previous = NodeAt(s.A);
            foreach (var t in cuts.Skip(1))
            {
                var node = NodeAt(t >= 1 ? s.B : s.A + direction * t);
                if (node == previous) continue;
                if (known.Add((Math.Min(previous, node), Math.Max(previous, node))))
                {
                    Incident[previous].Add(Edges.Count);
                    Incident[node].Add(Edges.Count);
                    Edges.Add((previous, node, i));
                }
                previous = node;
            }
        }
    }

    public double Length(int edge) => Nodes[Edges[edge].A].DistanceTo(Nodes[Edges[edge].B]);
    public int Other(int edge, int node) => Edges[edge].A == node ? Edges[edge].B : Edges[edge].A;
    /// <summary>Dirección unitaria de la arista saliendo de <paramref name="node"/>.</summary>
    public Vec2 Direction(int edge, int node)
    {
        var d = Nodes[Other(edge, node)] - Nodes[node];
        return d * (1 / d.Length);
    }

    /// <summary>Caras interiores: sus aristas y nodos en orden (antihorario).</summary>
    public IEnumerable<(List<int> Edges, List<int> Nodes)> Faces()
    {
        // En cada nodo, las aristas por ángulo; la cara a la izquierda sigue por la anterior en ese orden
        var order = Incident.Select((edges, n) => edges.OrderBy(e => { var d = Direction(e, n); return Math.Atan2(d.Y, d.X); }).ToList()).ToList();
        var visited = new HashSet<(int edge, int from)>();
        for (var e = 0; e < Edges.Count; e++)
            foreach (var from in new[] { Edges[e].A, Edges[e].B })
            {
                if (visited.Contains((e, from))) continue;
                var (edges, nodes) = (new List<int>(), new List<int>());
                var (edge, node) = (e, from);
                while (visited.Add((edge, node)))
                {
                    edges.Add(edge);
                    nodes.Add(node);
                    node = Other(edge, node);
                    var around = order[node];
                    edge = around[(around.IndexOf(edge) - 1 + around.Count) % around.Count];
                }
                if (SignedArea(nodes) > 0) yield return (edges, nodes);
            }
    }

    private double SignedArea(List<int> nodes)
    {
        double area = 0;
        for (var i = 0; i < nodes.Count; i++) area += Vec2.Cross(Nodes[nodes[i]] - Nodes[nodes[0]], Nodes[nodes[(i + 1) % nodes.Count]] - Nodes[nodes[0]]);
        return area / 2;
    }

    private int NodeAt(Vec2 p)
    {
        var (cx, cy) = ((long)Math.Floor(p.X / _tolerance), (long)Math.Floor(p.Y / _tolerance));
        for (var x = cx - 1; x <= cx + 1; x++)
            for (var y = cy - 1; y <= cy + 1; y++)
                if (_cells.TryGetValue((x, y), out var near))
                    foreach (var n in near)
                        if (Nodes[n].DistanceTo(p) <= _tolerance) return n;
        if (!_cells.TryGetValue((cx, cy), out var cell)) _cells[(cx, cy)] = cell = [];
        cell.Add(Nodes.Count);
        Nodes.Add(p);
        Incident.Add([]);
        return Nodes.Count - 1;
    }

    private static Bounds2 BoxOf(Segment2 s) => Bounds2.FromPoints([s.A, s.B])!.Value;
}
