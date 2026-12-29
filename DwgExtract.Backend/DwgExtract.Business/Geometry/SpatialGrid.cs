namespace DwgExtract.Business.Geometry;

/// <summary>Índice espacial de rejilla uniforme para búsquedas de cercanía (evita O(n²)).</summary>
public sealed class SpatialGrid<T>
{
    private readonly double _cell;
    private readonly Dictionary<(long, long), List<(Bounds2 box, T item)>> _cells = [];

    public SpatialGrid(double cellSize) => _cell = cellSize > 1e-9 ? cellSize : 1;

    // Cajas que ocuparían demasiadas celdas (p. ej. un cajetín): se revisan siempre
    private readonly List<(Bounds2 box, T item)> _large = [];
    private const long MaxCellsPerItem = 4_096;

    public void Add(Bounds2 box, T item)
    {
        if (CellCount(box) > MaxCellsPerItem) { _large.Add((box, item)); return; }
        foreach (var key in Keys(box))
        {
            if (!_cells.TryGetValue(key, out var list)) _cells[key] = list = [];
            list.Add((box, item));
        }
    }

    public void Add(Vec2 point, T item) => Add(new Bounds2(point.X, point.Y, point.X, point.Y), item);

    /// <summary>Elementos cuya caja toca la caja de búsqueda (centro ± radio). Sin duplicados.</summary>
    public IEnumerable<(Bounds2 box, T item)> Query(Vec2 center, double radius)
    {
        var area = new Bounds2(center.X - radius, center.Y - radius, center.X + radius, center.Y + radius);
        var seen = new HashSet<T>();
        var candidates = CellCount(area) > MaxCellsPerItem
            ? _cells.Values.SelectMany(l => l)
            : Keys(area).SelectMany(k => _cells.TryGetValue(k, out var l) ? l : []);
        foreach (var entry in candidates.Concat(_large))
            if (entry.box.MaxX >= area.MinX && entry.box.MinX <= area.MaxX && entry.box.MaxY >= area.MinY && entry.box.MinY <= area.MaxY
                && seen.Add(entry.item))
                yield return entry;
    }

    private long CellCount(Bounds2 b) =>
        ((long)Math.Floor(b.MaxX / _cell) - (long)Math.Floor(b.MinX / _cell) + 1) * ((long)Math.Floor(b.MaxY / _cell) - (long)Math.Floor(b.MinY / _cell) + 1);

    private IEnumerable<(long, long)> Keys(Bounds2 b)
    {
        long x0 = (long)Math.Floor(b.MinX / _cell), x1 = (long)Math.Floor(b.MaxX / _cell);
        long y0 = (long)Math.Floor(b.MinY / _cell), y1 = (long)Math.Floor(b.MaxY / _cell);
        for (var x = x0; x <= x1; x++)
            for (var y = y0; y <= y1; y++)
                yield return (x, y);
    }
}
