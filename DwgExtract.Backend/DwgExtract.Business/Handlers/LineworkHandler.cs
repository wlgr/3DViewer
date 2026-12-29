using ACadSharp.Entities;
using DwgExtract.Business.Abstractions;
using DwgExtract.Business.Geometry;
using DwgExtract.Business.Models;

namespace DwgExtract.Business.Handlers;

/// <summary>LINE, LWPOLYLINE (bulges discretizados), POLYLINE, ARC, CIRCLE, ELLIPSE y SPLINE sueltos en model space.</summary>
public sealed class LineworkHandler : IEntityHandler
{
    public int Priority => 40;

    public bool CanHandle(Entity entity, HandlerContext context) =>
        entity is Line or LwPolyline or Polyline2D or Polyline3D or Arc or Circle or Ellipse or Spline;

    public void Handle(Entity entity, HandlerContext context)
    {
        var paths = EntityGeometry.Paths(entity, context.Placement, discretizeRound: true) ?? [];
        var id = context.Id(entity);
        var linetype = HandlerContext.LinetypeOf(entity);
        var i = 0;
        foreach (var (points, closed) in paths)
        {
            // Tramos de longitud 0 (puntos sueltos) no aportan nada al dibujo
            if (points.Count < 2 || points.All(p => p.DistanceTo(points[0]) < 1e-9)) continue;
            context.Lines.Add(new LineDto
            {
                Id = paths.Count == 1 ? id : $"{id}.{i}",
                Layer = context.Layer(entity),
                Color = context.Color(entity),
                Points = points.Select(p => p.ToArray()).ToList(),
                Closed = closed,
                Linetype = linetype,
            });
            i++;
        }
    }
}
