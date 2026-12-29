using DwgExtract.Business.Handlers;
using DwgExtract.Business.Models;

namespace DwgExtract.Business.Abstractions;

/// <summary>Agrupa los componentes por tipo: es la unidad a la que el usuario asigna una figura.</summary>
public interface IComponentGrouper
{
    /// <summary>Clave estable entre dibujos (block:, symbol:, shape:, proxy:).</summary>
    string GroupKeyOf(ComponentDraft component);

    IReadOnlyList<ComponentGroupDto> Group(IReadOnlyList<ComponentDraft> components, IReadOnlyList<ComponentDto> dtos);
}
