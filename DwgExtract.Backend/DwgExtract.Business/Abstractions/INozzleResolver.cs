using DwgExtract.Business.Models;
using DwgExtract.Business.Plant;

namespace DwgExtract.Business.Abstractions;

/// <summary>Identifica las boquillas dibujadas sobre los equipos: a qué equipo pertenecen y hacia dónde salen.</summary>
public interface INozzleResolver
{
    /// <summary>Por id de boquilla: su equipo y su dirección hacia afuera (unitaria, ejes del dibujo).</summary>
    IReadOnlyDictionary<string, NozzleInfo> Resolve(IReadOnlyList<ComponentDto> components, PlantData? plant);
}

public sealed record NozzleInfo(string OwnerId, double[] Direction);
