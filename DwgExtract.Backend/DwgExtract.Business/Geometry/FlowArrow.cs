using ACadSharp.Entities;

namespace DwgExtract.Business.Geometry;

/// <summary>
/// Punta de flecha dibujada como un triángulo relleno (SOLID): la punta es el vértice opuesto al lado más corto y la
/// dirección va del medio de ese lado (la base) a la punta.
/// </summary>
public readonly record struct FlowArrow(Vec2 Tip, Vec2 Direction, double Length)
{
    /// <summary>Flecha de un SOLID de tres vértices (el cuarto repite uno); null si es un cuadrilátero o degenerado.</summary>
    public static FlowArrow? FromSolid(Solid solid)
    {
        var corners = new[] { solid.FirstCorner, solid.SecondCorner, solid.ThirdCorner, solid.FourthCorner }.Select(Vec2.From).ToList();
        var distinct = new List<Vec2>();
        foreach (var c in corners)
            if (distinct.All(d => d.DistanceTo(c) > 1e-9)) distinct.Add(c);
        if (distinct.Count != 3) return null;
        return FromTriangle(distinct[0], distinct[1], distinct[2]);
    }

    public static FlowArrow? FromTriangle(Vec2 a, Vec2 b, Vec2 c)
    {
        // Lado más corto = base; su vértice opuesto = punta
        var sides = new[] { (tip: c, p: a, q: b), (tip: a, p: b, q: c), (tip: b, p: c, q: a) };
        var (tip, p, q) = sides.OrderBy(s => s.p.DistanceTo(s.q)).First();
        var mid = (p + q) * 0.5;
        var direction = tip - mid;
        var length = direction.Length;
        // Una punta casi equilátera no indica sentido
        if (length < 1e-9 || length < p.DistanceTo(q) * 0.75) return null;
        return new FlowArrow(tip, direction * (1 / length), length);
    }
}
