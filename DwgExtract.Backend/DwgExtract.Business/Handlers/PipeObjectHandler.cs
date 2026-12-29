using ACadSharp.Entities;
using ACadSharp.Entities.ProxyGraphics;
using DwgExtract.Business.Abstractions;
using DwgExtract.Business.Geometry;

namespace DwgExtract.Business.Handlers;

/// <summary>
/// Líneas de proceso inteligentes (Plant 3D P&amp;ID: SLINE = AcPpLineSegment). Llegan partidas en tramos de 2 puntos
/// dentro de sus gráficos proxy; aquí solo se recogen, la unión la hace <see cref="IPipeJoiner"/>.
/// </summary>
public sealed class PipeObjectHandler : IEntityHandler
{
    public int Priority => 100;

    public bool CanHandle(Entity entity, HandlerContext context) =>
        entity is UnknownEntity u && context.Options.PipeObjectNames.Contains(u.ObjectName, StringComparer.OrdinalIgnoreCase);

    public void Handle(Entity entity, HandlerContext context)
    {
        var u = (UnknownEntity)entity;
        var polylines = u.ProxyGeometries.OfType<ProxyPolyline>().Select(p => p.Points.Select(q => context.World(q)).ToList()).Where(p => p.Count > 0).ToList();
        if (polylines.Count == 0)
        {
            context.CountUnhandled($"{u.ObjectName} (sin gráficos proxy)");
            return;
        }
        context.Pipes.Add(new PipeDraft
        {
            Id = context.Id(u),
            Source = u.ObjectName,
            Layer = context.Layer(u),
            Color = context.Color(u),
            Pieces = polylines.Where(p => p.Count >= 2 && p[0].DistanceTo(p[^1]) > 1e-6).ToList(),
            Dots = polylines.Where(p => p[0].DistanceTo(p[^1]) <= 1e-6).Select(p => p[0]).ToList(),
        });
    }
}
