using ACadSharp.Entities;
using DwgExtract.Business.Models;
using DwgExtract.Business.Plant;

namespace DwgExtract.Business.Abstractions;

/// <summary>Arma las fichas de propiedades: datos de la entidad, de Plant 3D (si los hay), conexiones, atributos y XData.</summary>
public interface IPropertySheetBuilder
{
    IReadOnlyDictionary<string, PropertySheet> Build(PropertySheetInput input);
}

/// <param name="Entities">Entidad de model space por handle (hex).</param>
/// <param name="Units">Unidades del dibujo (INSUNITS).</param>
/// <param name="Schematic">El dibujo es un esquema (P&amp;ID): las longitudes no son físicas.</param>
public sealed record PropertySheetInput(
    IReadOnlyDictionary<string, Entity> Entities,
    PlantData? Plant,
    IReadOnlyList<PipeDto> Pipes,
    IReadOnlyList<LineDto> Lines,
    IReadOnlyList<ComponentDto> Components,
    string Units,
    bool Schematic);
