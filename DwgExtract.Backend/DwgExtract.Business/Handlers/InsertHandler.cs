using ACadSharp.Entities;
using DwgExtract.Business.Abstractions;
using DwgExtract.Business.Geometry;
using DwgExtract.Business.Models;

namespace DwgExtract.Business.Handlers;

/// <summary>
/// INSERT (instancia de bloque): el nombre del bloque ya identifica el símbolo. Los bloques de etiqueta
/// (p. ej. "Valve Label_block") no son componentes: sus atributos se asocian después al componente más cercano.
/// </summary>
public sealed class InsertHandler : IEntityHandler
{
    public int Priority => 50;

    public bool CanHandle(Entity entity, HandlerContext context) => entity is Insert;

    public void Handle(Entity entity, HandlerContext context)
    {
        var insert = (Insert)entity;
        var block = insert.Block;
        if (block is null)
        {
            context.CountUnhandled("INSERT (sin bloque)");
            return;
        }

        // Bloques dinámicos: la instancia apunta a un bloque anónimo; el nombre real está en Source
        var name = block.IsAnonymous || block.Name.StartsWith('*') ? block.Source?.Name : block.Name;
        var anonymous = string.IsNullOrEmpty(name) || name.StartsWith('*');
        var attributes = ReadAttributes(insert);
        var id = context.Id(insert);
        var layer = context.Layer(insert);

        if (!anonymous && context.IsLabelBlock(name!))
        {
            if (attributes.Count > 0)
                context.Labels.Add(new LabelDraft(id, layer, context.World(insert.InsertPoint, insert.Normal), attributes));
            AddAttributeTexts(insert, id, layer, context);
            return;
        }

        var geometry = new ShapeGeometry();
        EntityGeometry.Collect(insert, geometry, context.Placement);
        var bounds = geometry.GetBounds();
        if (bounds is null)
        {
            // Bloque vacío (o referencia externa no cargada): solo quedan sus textos
            context.CountUnhandled(anonymous ? "INSERT anónimo vacío" : $"INSERT vacío ({name})");
            AddAttributeTexts(insert, id, layer, context);
            return;
        }

        context.Components.Add(new ComponentDraft
        {
            Id = id,
            Source = "INSERT",
            Layer = layer,
            Color = context.Color(insert),
            Geometry = geometry,
            Bounds = bounds.Value,
            BlockName = anonymous ? null : name,
            Rotation = RotationOf(insert, context.Placement),
            Attributes = attributes,
            Tag = attributes.FirstOrDefault(a => a.Key.Contains("TAG", StringComparison.OrdinalIgnoreCase) && !string.IsNullOrWhiteSpace(a.Value)).Value,
            FlowDirection = FlowDirectionOf(insert, context.Placement),
        });
        AddAttributeTexts(insert, id, layer, context);
    }

    /// <summary>
    /// Sentido que marca el símbolo: la flecha (SOLID triangular) dibujada dentro del bloque, p. ej. la de una válvula
    /// check. Se lleva a ejes del dibujo con la transformación completa de la inserción (escala, también negativa:
    /// espejo; giro; normal) y la de los contenedores. Sin flecha, o con flechas que apuntan a lados distintos, null.
    /// </summary>
    public static Vec2? FlowDirectionOf(Insert insert) => FlowDirectionOf(insert, Placement.Identity);

    public static Vec2? FlowDirectionOf(Insert insert, Placement container)
    {
        var arrows = insert.Block.Entities.OfType<Solid>().Select(FlowArrow.FromSolid).OfType<FlowArrow>().ToList();
        if (arrows.Count == 0) return null;
        var local = arrows[0].Direction;
        if (arrows.Any(a => Vec2.Dot(a.Direction, local) < 0.9)) return null;
        var v = container.Then(Placement.OfInsert(insert)).ApplyVector(new CSMath.XYZ(local.X, local.Y, 0));
        var world = new Vec2(v.X, v.Y);
        var length = world.Length;
        return length < 1e-12 ? null : world * (1 / length);
    }

    /// <summary>
    /// Giro del símbolo en planta: el de la inserción (con normal -Z el sentido se invierte) más el del contenedor
    /// (invertido si el contenedor está espejado).
    /// </summary>
    private static double RotationOf(Insert insert, Placement container)
    {
        var own = Placement.CleanNormal(insert.Normal).Z < 0 ? Math.PI - insert.Rotation : insert.Rotation;
        if (container.IsIdentity || container.PlanSimilarity() is not var (_, mirrored, rotation)) return own;
        return rotation + (mirrored ? -own : own);
    }

    private static Dictionary<string, string> ReadAttributes(Insert insert)
    {
        var result = new Dictionary<string, string>();
        foreach (var a in insert.Attributes)
            if (!string.IsNullOrEmpty(a.Tag) && !result.ContainsKey(a.Tag))
                result[a.Tag] = a.Value ?? "";
        return result;
    }

    internal static void AddAttributeTexts(Insert insert, string id, string layer, HandlerContext context)
    {
        var i = 0;
        foreach (var a in insert.Attributes)
        {
            if (string.IsNullOrWhiteSpace(a.Value) || a.Height <= 0) continue;
            // El atributo ya está colocado (en el OCS de su normal); dentro de un contenedor falta llevarlo a mundo
            var (rotation, height) = context.WorldText(a.Rotation, a.Height, a.Normal);
            context.Texts.Add(new TextDto
            {
                Id = $"{id}.a{i++}",
                Layer = a.Layer is null ? layer : context.Layer(a),
                Text = a.Value.Trim(),
                Position = context.World(a.InsertPoint, a.Normal).ToArray(),
                Height = Math.Round(height, 4),
                Rotation = Math.Round(rotation, 6),
                // Con el dueño y el nombre del atributo, el cliente sabe que "12\"" es el DIAMETER del rótulo de una línea
                OwnerId = id,
                Attribute = string.IsNullOrWhiteSpace(a.Tag) ? null : a.Tag,
            });
        }
    }
}
