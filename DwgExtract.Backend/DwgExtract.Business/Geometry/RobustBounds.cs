namespace DwgExtract.Business.Geometry;

/// <summary>
/// Caja del dibujo principal sin piezas sueltas: un objeto olvidado a cientos de km (o con coordenadas corruptas) no
/// debe agrandar los extents, porque el encuadre, el origen local y la escala del visor dependen de ellos.
/// </summary>
public static class RobustBounds
{
    /// <summary>Con menos objetos no hay estadística: se usa la caja de todos.</summary>
    public const int MinItems = 10;

    /// <summary>
    /// Núcleo = percentiles 5–95 de los centros de las cajas (en X e Y por separado); su lado mayor es la escala. Se
    /// conservan las cajas que caben enteras en el núcleo ampliado <paramref name="spanFactor"/> veces esa escala por
    /// cada lado; las demás son atípicas. Devuelve la unión de las conservadas (o null si no hay cajas).
    /// </summary>
    public static Bounds2? Of(IReadOnlyList<Bounds2> boxes, double spanFactor, out int outliers)
    {
        outliers = 0;
        var valid = boxes.Where(IsFinite).ToList();
        outliers = boxes.Count - valid.Count;
        if (valid.Count == 0) return null;
        if (valid.Count < MinItems) return valid.Aggregate((a, b) => a.Union(b));

        var xs = valid.Select(b => b.Center.X).OrderBy(v => v).ToList();
        var ys = valid.Select(b => b.Center.Y).OrderBy(v => v).ToList();
        var core = new Bounds2(Percentile(xs, 0.05), Percentile(ys, 0.05), Percentile(xs, 0.95), Percentile(ys, 0.95));
        // Núcleo degenerado (todo alineado o en un punto): la escala la da el tamaño típico de los objetos
        var span = core.Size > 0 ? core.Size : Percentile(valid.Select(b => b.Size).OrderBy(v => v).ToList(), 0.5);
        if (!(span > 0)) span = 1;
        var margin = span * Math.Max(0, spanFactor);
        var limit = new Bounds2(core.MinX - margin, core.MinY - margin, core.MaxX + margin, core.MaxY + margin);

        Bounds2? result = null;
        foreach (var b in valid)
        {
            if (b.MinX >= limit.MinX && b.MinY >= limit.MinY && b.MaxX <= limit.MaxX && b.MaxY <= limit.MaxY)
                result = result is { } r ? r.Union(b) : b;
            else outliers++;
        }
        return result ?? core;
    }

    private static bool IsFinite(Bounds2 b) =>
        double.IsFinite(b.MinX) && double.IsFinite(b.MinY) && double.IsFinite(b.MaxX) && double.IsFinite(b.MaxY);

    private static double Percentile(IReadOnlyList<double> sorted, double q) =>
        sorted.Count == 0 ? 0 : sorted[Math.Clamp((int)Math.Round(q * (sorted.Count - 1)), 0, sorted.Count - 1)];
}
