using System.Text.RegularExpressions;
using DwgExtract.Business.Abstractions;
using DwgExtract.Business.Geometry;
using DwgExtract.Business.Models;
using DwgExtract.Business.Options;
using DwgExtract.Business.Plant;
using Microsoft.Extensions.Options;

namespace DwgExtract.Business.Topology;

/// <summary>
/// Una boquilla es un componente cuyo símbolo (o clase de Plant) coincide con <see cref="DwgExtractOptions.NozzlePattern"/>.
/// Su equipo sale de AssetOwnership de Plant; si no, es el componente bastante más grande cuya caja la contiene o la toca
/// (el más cercano y, en empate, el más chico). Su dirección es la normal del lado de esa caja donde está: no depende de
/// cómo se dibujó el bloque.
/// </summary>
public sealed class NozzleResolver(IOptions<DwgExtractOptions> options) : INozzleResolver
{
    /// <summary>El equipo debe medir al menos esto × la boquilla: una válvula vecina no es su dueña.</summary>
    private const double MinOwnerRatio = 1.5;

    private readonly Regex _nozzle = new(options.Value.NozzlePattern, RegexOptions.IgnoreCase);

    public IReadOnlyDictionary<string, NozzleInfo> Resolve(IReadOnlyList<ComponentDto> components, PlantData? plant)
    {
        var byId = components.ToDictionary(c => c.Id);
        var nozzles = components.Where(c => IsNozzle(c, plant)).ToList();
        var nozzleIds = nozzles.Select(n => n.Id).ToHashSet();
        var owners = components.Where(c => !nozzleIds.Contains(c.Id)).ToList();

        var result = new Dictionary<string, NozzleInfo>();
        foreach (var nozzle in nozzles)
        {
            var center = new Vec2(nozzle.Position[0], nozzle.Position[1]);
            var owner = plant?.OwnerOf(nozzle.Id) is { } plantOwner && byId.TryGetValue(plantOwner, out var o) && !nozzleIds.Contains(o.Id)
                ? o
                : owners
                    .Where(c => c.Size >= nozzle.Size * MinOwnerRatio)
                    .Select(c => (c, d: DistanceToBox(center, c.Bbox)))
                    .Where(x => x.d <= nozzle.Size)
                    .OrderBy(x => x.d)
                    .ThenBy(x => (x.c.Bbox[2] - x.c.Bbox[0]) * (x.c.Bbox[3] - x.c.Bbox[1]))
                    .Select(x => x.c)
                    .FirstOrDefault();
            if (owner is not null) result[nozzle.Id] = new NozzleInfo(owner.Id, SideNormal(center, owner.Bbox));
        }
        return result;
    }

    private bool IsNozzle(ComponentDto c, PlantData? plant) =>
        (c.Symbol is not null && _nozzle.IsMatch(c.Symbol)) || (plant?.IsA(c.Id, "Nozzles") ?? false);

    /// <summary>0 dentro de la caja; si no, la distancia al borde.</summary>
    internal static double DistanceToBox(Vec2 p, double[] bbox)
    {
        var dx = Math.Max(Math.Max(bbox[0] - p.X, 0), p.X - bbox[2]);
        var dy = Math.Max(Math.Max(bbox[1] - p.Y, 0), p.Y - bbox[3]);
        return Math.Sqrt(dx * dx + dy * dy);
    }

    /// <summary>Normal hacia afuera del lado de la caja más cercano al punto (o del lado que sobrepasa, si está afuera).</summary>
    internal static double[] SideNormal(Vec2 p, double[] bbox)
    {
        var sides = new (double distance, double[] normal)[]
        {
            (p.X - bbox[0], [-1, 0]),
            (bbox[2] - p.X, [1, 0]),
            (p.Y - bbox[1], [0, -1]),
            (bbox[3] - p.Y, [0, 1]),
        };
        return sides.MinBy(s => s.distance).normal; // afuera de un lado la distancia es negativa: gana ese lado
    }
}
