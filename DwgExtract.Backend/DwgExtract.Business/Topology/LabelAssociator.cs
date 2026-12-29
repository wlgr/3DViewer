using DwgExtract.Business.Handlers;

namespace DwgExtract.Business.Topology;

/// <summary>
/// Asocia cada etiqueta (bloque de anotación con atributos) al componente más cercano y copia su tag y diámetro
/// (PROPUESTA §7.5). Asociación simple por cercanía: no está validada contra la base de datos de Plant.
/// </summary>
public static class LabelAssociator
{
    public static void Associate(IReadOnlyList<LabelDraft> labels, IReadOnlyList<ComponentDraft> components, double searchRadius)
    {
        var candidates = components.Where(c => c.Bounds.Size <= searchRadius * 10).ToList();
        if (candidates.Count == 0) return;

        var pairs = new List<(LabelDraft label, ComponentDraft component, double distance)>();
        foreach (var label in labels)
        {
            var (tag, size) = Read(label.Attributes);
            if (tag is null && size is null) continue;
            var nearest = candidates
                .Select(c => (c, d: c.Bounds.Center.DistanceTo(label.Position)))
                .Where(x => x.d <= searchRadius)
                .OrderBy(x => x.d)
                .FirstOrDefault();
            if (nearest.c is not null) pairs.Add((label, nearest.c, nearest.d));
        }

        // La etiqueta más cercana gana si dos apuntan al mismo componente
        foreach (var (label, component, _) in pairs.OrderBy(p => p.distance))
        {
            var (tag, size) = Read(label.Attributes);
            if (component.Tag is null && tag is not null) component.Tag = tag;
            if (component.NominalSize is null && size is not null) component.NominalSize = size;
        }
    }

    private static (string? tag, string? size) Read(IReadOnlyDictionary<string, string> attributes)
    {
        string? Find(string key) => attributes
            .Where(a => a.Key.Contains(key, StringComparison.OrdinalIgnoreCase) && IsValue(a.Value))
            .Select(a => a.Value.Trim()).FirstOrDefault();

        var tag = Find("Tag");
        if (tag is null && Find("Type") is { } type && Find("LoopNumber") is { } loop)
            tag = $"{type}-{loop}";
        return (tag, Find("Size"));
    }

    // Plant deja "#(...)" o "?" cuando no pudo resolver la propiedad
    private static bool IsValue(string? value) =>
        !string.IsNullOrWhiteSpace(value) && !value.StartsWith("#(") && value.Trim() is not ("?" or ".");
}
