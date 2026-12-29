using ACadSharp.Entities;
using DwgExtract.Business.Abstractions;
using DwgExtract.Business.Geometry;
using DwgExtract.Business.Models;

namespace DwgExtract.Business.Handlers;

/// <summary>
/// Cualquier objeto personalizado (ACPPASSET de Plant, objetos de MEP, Civil 3D…) con gráficos proxy se convierte
/// en un componente "caja negra" con su silueta. Es el respaldo que garantiza que nada desaparezca en silencio.
/// En capas de anotación, o si el proxy solo trae texto, se conservan sus textos.
/// </summary>
public sealed class ProxyObjectHandler : IEntityHandler
{
    public int Priority => 10;

    public bool CanHandle(Entity entity, HandlerContext context) => entity is UnknownEntity;

    public void Handle(Entity entity, HandlerContext context)
    {
        var u = (UnknownEntity)entity;
        var layer = context.Layer(u);
        if (!u.HasProxyGeometries || u.ProxyGeometries.Count == 0)
        {
            context.CountUnhandled($"{u.ObjectName} (sin gráficos proxy)");
            return;
        }

        var geometry = EntityGeometry.Map(EntityGeometry.FromProxy(u.ProxyGeometries), context.Placement);
        var bounds = geometry.GetBounds();
        if (context.IsAnnotationLayer(layer) || bounds is null)
        {
            AddTexts(u, layer, context);
            return;
        }

        context.Components.Add(new ComponentDraft
        {
            Id = context.Id(u),
            Source = u.ObjectName,
            Layer = layer,
            Color = context.Color(u),
            Geometry = geometry,
            Bounds = bounds.Value,
        });
    }

    private static void AddTexts(UnknownEntity u, string layer, HandlerContext context)
    {
        var i = 0;
        foreach (var (text, position, height, rotation) in EntityGeometry.ProxyTexts(u.ProxyGeometries))
        {
            context.Texts.Add(new TextDto
            {
                Id = $"{context.Id(u)}.{i++}",
                Layer = layer,
                Text = text,
                Position = context.World(new CSMath.XYZ(position.X, position.Y, 0)).ToArray(),
                Height = Math.Round(height, 4),
                Rotation = Math.Round(rotation, 6),
            });
        }
        // Las etiquetas de Plant suelen traer solo el marco; el texto real está en los bloques *_block
        if (i == 0) context.CountUnhandled($"{u.ObjectName} (anotación sin texto)");
    }
}
