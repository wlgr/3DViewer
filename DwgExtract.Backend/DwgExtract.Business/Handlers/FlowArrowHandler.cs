using ACadSharp.Entities;
using DwgExtract.Business.Abstractions;
using DwgExtract.Business.Geometry;
using DwgExtract.Business.Models;

namespace DwgExtract.Business.Handlers;

/// <summary>
/// SOLID suelto en model space con forma de triángulo: una punta de flecha que marca el sentido del flujo sobre una
/// tubería. Los SOLID de cuatro vértices (rellenos de otro tipo) siguen sin procesarse.
/// </summary>
public sealed class FlowArrowHandler : IEntityHandler
{
    public int Priority => 40;

    public bool CanHandle(Entity entity, HandlerContext context) => entity is Solid solid && FlowArrow.FromSolid(solid) is not null;

    public void Handle(Entity entity, HandlerContext context)
    {
        var solid = (Solid)entity;
        var arrow = FlowArrow.FromSolid(solid)!.Value;
        // Vértices del SOLID en su OCS; dentro de un contenedor, además, en el espacio del bloque
        var tip = context.World(new CSMath.XYZ(arrow.Tip.X, arrow.Tip.Y, solid.FirstCorner.Z), solid.Normal);
        var baseMid = arrow.Tip - arrow.Direction * arrow.Length;
        var back = context.World(new CSMath.XYZ(baseMid.X, baseMid.Y, solid.FirstCorner.Z), solid.Normal);
        var direction = tip - back;
        var length = direction.Length;
        if (length < 1e-12) return;
        context.FlowArrows.Add(new FlowArrowDto
        {
            Id = context.Id(entity),
            Layer = context.Layer(entity),
            Tip = tip.ToArray(),
            Direction = (direction * (1 / length)).ToArray(6),
            Length = Math.Round(length, 4),
        });
    }
}
