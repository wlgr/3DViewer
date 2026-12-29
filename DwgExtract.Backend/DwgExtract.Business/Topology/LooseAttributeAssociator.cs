using DwgExtract.Business.Geometry;
using DwgExtract.Business.Handlers;
using DwgExtract.Business.Models;

namespace DwgExtract.Business.Topology;

/// <summary>
/// Atributos sueltos (ATTDEF de un bloque explotado o pegado como bloque nuevo): los que están juntos (a pocas alturas de
/// texto) son un mismo rótulo. Cada rótulo se asocia al componente más cercano que todavía no tenga esos atributos, a
/// menos de <c>searchRadius</c> de su caja: el componente recibe los atributos (p. ej. POZO_NO = "LY-121") y sus textos
/// quedan con él como dueño. Un rótulo sin componente cerca (p. ej. SEGMENT + DIAMETER junto a una línea) es un rótulo de
/// línea: sus textos comparten un dueño propio, como un bloque SEGMENTO sin geometría.
/// </summary>
public static class LooseAttributeAssociator
{
    /// <summary>Dos atributos sueltos son del mismo rótulo si están a menos de esto × su altura de texto.</summary>
    private const double SameLabelHeights = 5;

    public static void Associate(IReadOnlyList<LooseAttribute> attributes, IReadOnlyList<ComponentDraft> components, List<TextDto> texts, double searchRadius)
    {
        if (attributes.Count == 0) return;
        // Un atributo suelto es de un bloque que perdió los suyos (explotado o pegado como bloque nuevo): un bloque que ya
        // trae atributos tiene su rótulo y no recibe otro
        var candidates = components.Where(c => c.Bounds.Size <= searchRadius * 10 && c.Attributes.Count == 0).ToList();
        var owners = new Dictionary<string, string>(); // TextId → dueño

        // Pares rótulo–componente de más cercano a más lejano: cada rótulo va al primer componente libre que no tenga ya
        // esos atributos (si el más cercano ya tiene nombre, prueba con el siguiente)
        var labels = Labels(attributes);
        var pairs = new List<(int label, ComponentDraft component, double distance)>();
        for (var i = 0; i < labels.Count; i++)
            foreach (var c in candidates)
            {
                var d = labels[i].Min(a => DistanceToBox(a.Position, c.Bounds));
                if (d <= searchRadius) pairs.Add((i, c, d));
            }
        // Un componente puede recibir varios rótulos (su nombre y el de su línea) mientras no repitan un atributo
        var ownerOf = new string?[labels.Count];
        foreach (var (i, component, _) in pairs.OrderBy(p => p.distance))
        {
            if (ownerOf[i] is not null || labels[i].Any(a => component.Attributes.ContainsKey(a.Name))) continue;
            ownerOf[i] = component.Id;
            foreach (var a in labels[i]) component.Attributes.TryAdd(a.Name, a.Value);
        }
        for (var i = 0; i < labels.Count; i++)
            foreach (var a in labels[i])
                if (a.TextId is not null) owners[a.TextId] = ownerOf[i] ?? labels[i][0].Id;

        for (var i = 0; i < texts.Count; i++)
            if (owners.TryGetValue(texts[i].Id, out var owner)) texts[i] = texts[i] with { OwnerId = owner };
    }

    /// <summary>
    /// Grupos de atributos sueltos cercanos entre sí: se unen de los pares más cercanos a los más lejanos, y nunca dos
    /// grupos que repitan un atributo (un rótulo tiene un solo POZO_NO): así una fila de pozos no se encadena en uno.
    /// </summary>
    private static List<List<LooseAttribute>> Labels(IReadOnlyList<LooseAttribute> attributes)
    {
        var parent = Enumerable.Range(0, attributes.Count).ToArray();
        var names = attributes.Select(a => new HashSet<string>(StringComparer.OrdinalIgnoreCase) { a.Name }).ToArray();
        int Find(int i) => parent[i] == i ? i : parent[i] = Find(parent[i]);
        var reach = attributes.Max(a => a.Height) * SameLabelHeights;
        var grid = new SpatialGrid<int>(Math.Max(reach, 1e-6));
        for (var i = 0; i < attributes.Count; i++) grid.Add(attributes[i].Position, i);

        var pairs = new List<(int a, int b, double distance)>();
        for (var i = 0; i < attributes.Count; i++)
        {
            var near = Math.Max(attributes[i].Height, 1e-6) * SameLabelHeights;
            foreach (var (_, j) in grid.Query(attributes[i].Position, near))
            {
                var d = attributes[i].Position.DistanceTo(attributes[j].Position);
                if (j > i && d <= near) pairs.Add((i, j, d));
            }
        }
        foreach (var (a, b, _) in pairs.OrderBy(p => p.distance))
        {
            var (ra, rb) = (Find(a), Find(b));
            if (ra == rb || names[ra].Overlaps(names[rb])) continue;
            parent[rb] = ra;
            names[ra].UnionWith(names[rb]);
        }
        return Enumerable.Range(0, attributes.Count).GroupBy(Find).Select(g => g.Select(i => attributes[i]).ToList()).ToList();
    }

    private static double DistanceToBox(Vec2 p, Bounds2 b)
    {
        var dx = Math.Max(Math.Max(b.MinX - p.X, 0), p.X - b.MaxX);
        var dy = Math.Max(Math.Max(b.MinY - p.Y, 0), p.Y - b.MaxY);
        return Math.Sqrt(dx * dx + dy * dy);
    }
}
