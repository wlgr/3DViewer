using System.Globalization;
using ACadSharp.Entities;
using ACadSharp.Objects;
using ACadSharp.XData;
using DwgExtract.Business.Abstractions;
using DwgExtract.Business.Models;
using DwgExtract.Business.Options;
using DwgExtract.Business.Plant;
using Microsoft.Extensions.Options;

namespace DwgExtract.Business.Services;

/// <summary>
/// Fichas de propiedades. Nombre de una tubería: tag de Plant sin los segmentos "?" → número o tag de su grupo de línea
/// → "diámetro especificación" → "capa · handle". De un componente: su tag → tag de Plant → símbolo → handle.
/// </summary>
public sealed class PropertySheetBuilder(IOptions<DwgExtractOptions> options) : IPropertySheetBuilder
{
    private const string GeneralTitle = "General";
    private const string PlantTitle = "Plant 3D";
    private const string ConnectionsTitle = "Conexiones";
    private const string AttributesTitle = "Atributos";
    private const string ExtendedTitle = "Datos extendidos (XData)";
    private const int MaxXDataValues = 40;

    private readonly HashSet<string> _ignoredApps = new(options.Value.IgnoredXDataApps, StringComparer.OrdinalIgnoreCase);

    public IReadOnlyDictionary<string, PropertySheet> Build(PropertySheetInput input)
    {
        var components = input.Components.ToDictionary(c => c.Id);
        var pipeNames = input.Pipes.ToDictionary(p => p.Id, p => PipeName(p.Id, p.Layer, input.Plant));
        var describe = new Describer(components, pipeNames, input.Plant);
        var pipesByAsset = PipesByAsset(input);
        var nozzlesByOwner = input.Components.Where(c => c.NozzleOf is not null).ToLookup(c => c.NozzleOf!, c => c.Id);

        var sheets = new Dictionary<string, PropertySheet>();
        foreach (var pipe in input.Pipes)
            sheets[pipe.Id] = PipeSheet(pipe, pipeNames[pipe.Id], input, describe);
        foreach (var line in input.Lines.Where(l => !l.Closed))
            sheets.TryAdd(line.Id, LineSheet(line, input));
        foreach (var component in input.Components)
            sheets[component.Id] = ComponentSheet(component, input, describe, pipesByAsset.GetValueOrDefault(component.Id) ?? [], [.. nozzlesByOwner[component.Id]]);
        return sheets;
    }

    private PropertySheet PipeSheet(PipeDto pipe, string name, PropertySheetInput input, Describer describe)
    {
        var entity = input.Entities.GetValueOrDefault(pipe.Id);
        var plant = input.Plant?.ByHandle(pipe.Id);
        var relations = input.Plant?.LineRelations(pipe.Id);

        var connections = new List<PropertyItem>();
        var empty = new List<string>();
        AddEnd("Inicio", relations?.Start, pipe.Start);
        AddEnd("Fin", relations?.End, pipe.End);
        if (relations is not null)
        {
            Add(connections, empty, $"En línea ({relations.Inline.Count})", string.Join("; ", relations.Inline.Select(describe.Handle)));
            if (relations.Nozzles.Count > 0) Add(connections, empty, "Boquillas", string.Join("; ", relations.Nozzles.Select(describe.Handle)));
            if (relations.LineGroup?.Get("LineNumber") is { } number) Add(connections, empty, "Número de línea", number);
        }

        return new PropertySheet
        {
            Name = name,
            Subtitle = Join(plant?.DisplayClass, pipe.Layer),
            Kind = PropertySheetKinds.Pipe,
            Sections = Sections(
                General(pipe.Id, pipe.Source, pipe.Layer, pipe.Color, entity, Length(pipe.Vertices), input),
                PlantSection(plant),
                new PropertySection { Title = ConnectionsTitle, Items = connections, Empty = empty },
                Extended(entity)),
        };

        // Extremo oficial de Plant; si Plant no lo tiene, el inferido por geometría
        void AddEnd(string label, IReadOnlyList<string>? official, PipeEnd geometric)
        {
            if (official is { Count: > 0 }) Add(connections, empty, label, string.Join("; ", official.Select(describe.Handle)));
            else Add(connections, empty, label, describe.GeometricEnd(geometric));
        }
    }

    private PropertySheet LineSheet(LineDto line, PropertySheetInput input)
    {
        var handle = BaseHandle(line.Id);
        var entity = input.Entities.GetValueOrDefault(handle);
        return new PropertySheet
        {
            Name = $"{line.Layer} · {line.Id}",
            Subtitle = entity?.ObjectName,
            Kind = PropertySheetKinds.Line,
            Sections = Sections(
                General(line.Id, entity?.ObjectName ?? "LINE", line.Layer, line.Color, entity, Length(line.Points), input),
                PlantSection(input.Plant?.ByHandle(handle)),
                Extended(entity)),
        };
    }

    private PropertySheet ComponentSheet(ComponentDto c, PropertySheetInput input, Describer describe, IReadOnlyList<string> pipes, IReadOnlyList<string> nozzles)
    {
        var entity = input.Entities.GetValueOrDefault(c.Id);
        var plant = input.Plant?.ByHandle(c.Id);
        var general = General(c.Id, c.Source, c.Layer, c.Color, entity, null, input);
        var extra = new List<PropertyItem>();
        if (c.SymbolLabel is not null)
        {
            // Bloque pegado (A$C…): el nombre legible y, aparte, el del bloque (para buscarlo en el DWG)
            extra.Add(new("Símbolo", c.SymbolLabel));
            if (c.Symbol is not null) extra.Add(new("Bloque", c.Symbol));
        }
        else if (c.Symbol is not null) extra.Add(new("Símbolo", c.Symbol));
        if (c.SymbolLabelSource is not null) extra.Add(new("Identificación", c.SymbolLabelSource));
        else if (c.Match is { } m) extra.Add(new("Identificación", m.Status == MatchStatus.Named ? "por nombre de bloque" : $"{m.Status} (d = {m.Distance.ToString("0.###", CultureInfo.InvariantCulture)})"));
        if (c.NominalSize is not null) extra.Add(new("Diámetro", c.NominalSize));

        var attributes = new List<PropertyItem>();
        var emptyAttributes = new List<string>();
        foreach (var (tag, value) in c.Attributes) Add(attributes, emptyAttributes, tag, value);

        var connectionItems = new List<PropertyItem>();
        if (pipes.Count > 0) connectionItems.Add(new($"Tuberías ({pipes.Count})", string.Join("; ", pipes.Select(describe.Handle))));
        if (nozzles.Count > 0) connectionItems.Add(new($"Boquillas del dibujo ({nozzles.Count})", string.Join("; ", nozzles.Select(describe.Handle))));
        if (c.NozzleOf is not null) connectionItems.Add(new("Boquilla de", describe.Handle(c.NozzleOf)));
        var connections = new PropertySection { Title = ConnectionsTitle, Items = connectionItems };

        return new PropertySheet
        {
            Name = describe.TagOf(c.Id) ?? c.SymbolLabel ?? c.Symbol ?? c.Id,
            Subtitle = Join(plant?.DisplayClass ?? c.SymbolLabel ?? c.Symbol, c.Layer),
            Kind = PropertySheetKinds.Component,
            Sections = Sections(
                general with { Items = [.. general.Items, .. extra] },
                PlantSection(plant),
                connections,
                new PropertySection { Title = AttributesTitle, Items = attributes, Empty = emptyAttributes },
                Extended(entity)),
        };
    }

    private static PropertySection General(string id, string source, string layer, string color, Entity? entity, double? length, PropertySheetInput input)
    {
        var items = new List<PropertyItem> { new("Handle", id), new("Origen", source), new("Capa", layer), new("Color", color) };
        if (LineTypeOf(entity) is { } lineType) items.Add(new("Tipo de línea", lineType));
        if (length is > 0)
        {
            var unit = UnitSymbol(input.Units);
            var text = length.Value.ToString("0.##", CultureInfo.InvariantCulture) + (unit.Length > 0 ? $" {unit}" : " (unidades del dibujo)");
            items.Add(new("Longitud", input.Schematic ? $"{text}, esquemática" : text));
        }
        return new PropertySection { Title = GeneralTitle, Items = items };
    }

    private static PropertySection? PlantSection(PlantObject? plant)
    {
        if (plant is null) return null;
        var items = new List<PropertyItem>();
        var empty = new List<string>();
        foreach (var p in plant.Properties) Add(items, empty, p.Label, p.Value);
        return new PropertySection { Title = PlantTitle, Items = items, Empty = empty };
    }

    /// <summary>XData por aplicación (menos las internas de AutoCAD) y XRecords del diccionario de extensión.</summary>
    private PropertySection? Extended(Entity? entity)
    {
        if (entity is null) return null;
        var items = new List<PropertyItem>();
        foreach (var (app, data) in entity.ExtendedData)
        {
            if (_ignoredApps.Contains(app.Name)) continue;
            var values = data.Records.Where(r => r is not ExtendedDataControlString).Select(r => Format(r.RawValue)).Where(v => v.Length > 0).Take(MaxXDataValues);
            items.Add(new(app.Name, string.Join(" | ", values)));
        }
        foreach (var record in entity.XDictionary?.OfType<XRecord>() ?? [])
        {
            var values = record.Entries.Select(e => Format(e.Value)).Where(v => v.Length > 0).Take(MaxXDataValues);
            items.Add(new(record.Name, string.Join(" | ", values)));
        }
        return new PropertySection { Title = ExtendedTitle, Items = items };
    }

    /// <summary>Tuberías por componente según las relaciones oficiales de Plant (inicio, fin, en línea y boquillas).</summary>
    private static Dictionary<string, List<string>> PipesByAsset(PropertySheetInput input)
    {
        var result = new Dictionary<string, List<string>>();
        if (input.Plant is null) return result;
        foreach (var pipe in input.Pipes)
        {
            if (input.Plant.LineRelations(pipe.Id) is not { } r) continue;
            foreach (var asset in r.Start.Concat(r.End).Concat(r.Inline).Concat(r.Nozzles).Distinct())
            {
                if (!result.TryGetValue(asset, out var list)) result[asset] = list = [];
                list.Add(pipe.Id);
            }
        }
        return result;
    }

    internal static string PipeName(string id, string layer, PlantData? plantData)
    {
        var plant = plantData?.ByHandle(id);
        var group = plantData?.LineRelations(id)?.LineGroup;
        return CleanTag(plant?.Get("Tag"))
               ?? CleanTag(group?.Get("LineNumber"))
               ?? CleanTag(group?.Get("Tag"))
               ?? Join(plant?.Get("Size"), plant?.Get("Spec"), " ")
               ?? $"{layer} · {id}";
    }

    /// <summary>Quita los segmentos sin valor ("?") que Plant deja en los tags: 4"-100HC01-?-? → 4"-100HC01.</summary>
    internal static string? CleanTag(string? tag)
    {
        if (string.IsNullOrWhiteSpace(tag)) return null;
        var cleaned = string.Join('-', tag.Split('-').Select(s => s.Trim()).Where(s => s.Length > 0 && s.Trim('?').Length > 0));
        return cleaned.Length > 0 ? cleaned : null;
    }

    private static string BaseHandle(string id) => id.Split('.')[0];

    private static IReadOnlyList<PropertySection> Sections(params PropertySection?[] sections) =>
        sections.OfType<PropertySection>().Where(s => s.Items.Count > 0 || s.Empty.Count > 0).ToList();

    private static void Add(List<PropertyItem> items, List<string> empty, string label, string? value)
    {
        if (string.IsNullOrWhiteSpace(value)) empty.Add(label);
        else items.Add(new(label, value.Trim()));
    }

    private static string? Join(string? a, string? b, string separator = " · ")
    {
        var parts = new[] { a, b }.Where(s => !string.IsNullOrWhiteSpace(s)).ToList();
        return parts.Count > 0 ? string.Join(separator, parts) : null;
    }

    private static string? LineTypeOf(Entity? entity)
    {
        try { return entity?.GetActiveLineType()?.Name; }
        catch { return null; }
    }

    private static double Length(IReadOnlyList<double[]> points) =>
        points.Zip(points.Skip(1), (a, b) => Math.Sqrt((b[0] - a[0]) * (b[0] - a[0]) + (b[1] - a[1]) * (b[1] - a[1]))).Sum();

    private static string UnitSymbol(string units) => units switch
    {
        "Meters" => "m", "Millimeters" => "mm", "Centimeters" => "cm", "Decimeters" => "dm", "Kilometers" => "km",
        "Inches" => "in", "Feet" => "ft", "Yards" => "yd", "Miles" => "mi",
        _ => "",
    };

    private static string Format(object? value) => value switch
    {
        null => "",
        byte[] bytes => $"(binario, {bytes.Length} bytes)",
        double d => d.ToString("G", CultureInfo.InvariantCulture),
        CSMath.XYZ p => FormattableString.Invariant($"({p.X:0.###}, {p.Y:0.###}, {p.Z:0.###})"),
        ACadSharp.CadObject o => o.Handle.ToString("X"),
        var v => Convert.ToString(v, CultureInfo.InvariantCulture)?.Trim() ?? "",
    };

    /// <summary>Texto de una entidad relacionada: "HA-597 · Gate Valve (6997)".</summary>
    private sealed class Describer(IReadOnlyDictionary<string, ComponentDto> components, IReadOnlyDictionary<string, string> pipeNames, PlantData? plant)
    {
        public string? TagOf(string handle) =>
            components.GetValueOrDefault(handle)?.Tag ?? CleanTag(plant?.ByHandle(handle)?.Get("Tag"));

        public string Handle(string handle)
        {
            if (pipeNames.TryGetValue(handle, out var pipe)) return $"{pipe} ({handle})";
            var kind = plant?.ByHandle(handle)?.DisplayClass ?? components.GetValueOrDefault(handle)?.Symbol;
            var text = Join(TagOf(handle), kind);
            return text is null ? handle : $"{text} ({handle})";
        }

        public string GeometricEnd(PipeEnd end) => end.Kind switch
        {
            "asset" => $"Equipo: {Handle(end.ConnectsTo ?? "?")} (geométrica)",
            "tee" => $"Te con {Handle(end.ConnectsTo ?? "?")} (geométrica)",
            "insert" => $"Bloque: {Handle(end.ConnectsTo ?? "?")} (geométrica)",
            _ => "Extremo libre (geométrica)",
        };
    }
}
