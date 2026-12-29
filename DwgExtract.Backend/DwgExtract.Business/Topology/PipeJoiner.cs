using DwgExtract.Business.Abstractions;
using DwgExtract.Business.Geometry;
using DwgExtract.Business.Handlers;

namespace DwgExtract.Business.Topology;

public sealed record JoinedPipe(PipeDraft Draft, IReadOnlyList<Vec2> Vertices, bool Branched, int UnusedPieces);

/// <summary>Portado de prototipos/02-ExtraccionLineas (L33-73), con la tolerancia como parámetro.</summary>
public sealed class PipeJoiner : IPipeJoiner
{
    public JoinedPipe? Join(PipeDraft pipe, double gapTolerance)
    {
        var segs = pipe.Pieces;
        if (segs.Count == 0) return null;

        var ends = segs.SelectMany((s, i) => new[] { new End(i, 0, s[0]), new End(i, 1, s[^1]) }).ToList();
        var free = ends.Where(e => !ends.Any(o => o.Seg != e.Seg && o.Pt.DistanceTo(e.Pt) <= gapTolerance)).ToList();

        // Recorrido desde el primer extremo libre: añadir el tramo y saltar al extremo no usado más cercano dentro de la tolerancia
        var route = new List<Vec2>();
        var used = new HashSet<int>();
        var cur = free.Count > 0 ? free[0] : ends[0];
        while (true)
        {
            used.Add(cur.Seg);
            var s = segs[cur.Seg];
            var ordered = cur.Which == 0 ? s : Enumerable.Reverse(s);
            foreach (var p in ordered)
                if (route.Count == 0 || route[^1].DistanceTo(p) > 1e-6) route.Add(p);
            var tail = route[^1];
            var next = ends.Where(e => !used.Contains(e.Seg)).OrderBy(e => e.Pt.DistanceTo(tail)).FirstOrDefault();
            if (next is null || next.Pt.DistanceTo(tail) > gapTolerance) break;
            cur = next;
        }

        // Quitar vértices colineales: los huecos (válvulas, cruces, guiones) quedan puenteados
        var clean = new List<Vec2> { route[0] };
        for (var i = 1; i < route.Count - 1; i++)
        {
            var a = clean[^1]; var b = route[i]; var c = route[i + 1];
            if (Math.Abs(Vec2.Cross(b - a, c - b)) > 1e-6) clean.Add(b);
        }
        if (route.Count > 1) clean.Add(route[^1]);

        // Los puntos aislados marcan el extremo real: extender si está alineado y hacia afuera
        if (clean.Count >= 2)
        {
            Extend(clean, 0, 1, pipe.Dots, gapTolerance);
            Extend(clean, clean.Count - 1, clean.Count - 2, pipe.Dots, gapTolerance);
        }

        // Plant genera los tramos de una línea desde su inicio hasta su fin (el sentido del flujo): el recorrido empieza
        // en el extremo más cercano al primer tramo
        if (clean.Count >= 2 && DistanceToPiece(clean[^1], segs[0]) < DistanceToPiece(clean[0], segs[0]) - 1e-9)
            clean.Reverse();

        return new JoinedPipe(pipe, clean, Branched: free.Count != 2, UnusedPieces: segs.Count - used.Count);
    }

    private static void Extend(List<Vec2> clean, int idx, int neighbour, List<Vec2> dots, double gapTolerance)
    {
        var e = clean[idx];
        var n = clean[neighbour];
        var outward = e - n;
        Vec2? best = null;
        var bestD = double.MaxValue;
        foreach (var p in dots)
        {
            var d = p.DistanceTo(e);
            if (d <= 1e-6 || d > gapTolerance || d >= bestD) continue;
            if (Math.Abs(Vec2.Cross(outward, p - e)) >= 1e-3 * Math.Max(1, outward.Length)) continue;
            if (Vec2.Dot(p - e, outward) <= 0) continue;
            best = p;
            bestD = d;
        }
        if (best is { } b) clean[idx] = b;
    }

    private static double DistanceToPiece(Vec2 p, IReadOnlyList<Vec2> piece) =>
        piece.Zip(piece.Skip(1), (a, b) => DistanceToSegment(p, a, b)).DefaultIfEmpty(piece.Count > 0 ? p.DistanceTo(piece[0]) : double.MaxValue).Min();

    private static double DistanceToSegment(Vec2 p, Vec2 a, Vec2 b)
    {
        var ab = b - a;
        var l2 = Vec2.Dot(ab, ab);
        var t = l2 > 0 ? Math.Clamp(Vec2.Dot(p - a, ab) / l2, 0, 1) : 0;
        return p.DistanceTo(a + ab * t);
    }

    private sealed record End(int Seg, int Which, Vec2 Pt);
}
