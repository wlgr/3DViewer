using ACadSharp.Entities;
using DwgExtract.Business.Handlers;

namespace DwgExtract.Business.Abstractions;

/// <summary>
/// Convierte un tipo de entidad en elementos del borrador de escena (PROPUESTA §8.2).
/// Se registran por DI y se evalúan por prioridad descendente; el primero que acepta la entidad la procesa.
/// </summary>
public interface IEntityHandler
{
    int Priority { get; }
    bool CanHandle(Entity entity, HandlerContext context);
    void Handle(Entity entity, HandlerContext context);
}
