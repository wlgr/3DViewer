using ACadSharp.Entities;
using DwgExtract.Business.Abstractions;
using DwgExtract.Business.Geometry;
using DwgExtract.Business.Models;

namespace DwgExtract.Business.Handlers;

/// <summary>
/// TEXT y MTEXT (sin códigos de formato: MText.PlainText), y ATTDEF sueltos en model space: los que deja un bloque
/// explotado. Un ATTDEF suelto es un atributo sin bloque: su texto se muestra y queda pendiente de asociarse a su
/// componente (ver LooseAttributeAssociator).
/// </summary>
public sealed class TextHandler : IEntityHandler
{
    /// <summary>Valores que el dibujante deja en un ATTDEF cuando el dato real está en otro campo.</summary>
    private static readonly HashSet<string> Placeholders = ["", "-", "?", "."];

    public int Priority => 40;

    public bool CanHandle(Entity entity, HandlerContext context) =>
        entity is MText or AttributeDefinition || (entity is TextEntity && entity is not AttributeBase);

    public void Handle(Entity entity, HandlerContext context)
    {
        if (entity is AttributeDefinition definition)
        {
            HandleDefinition(definition, context);
            return;
        }
        // MTEXT guarda su punto en mundo; TEXT en el OCS de su normal
        var (text, position, height, rotation, normal) = entity switch
        {
            MText m => (m.PlainText, m.InsertPoint, m.Height, m.Rotation, (CSMath.XYZ?)null),
            TextEntity t => (t.Value, t.InsertPoint, t.Height, t.Rotation, t.Normal),
            _ => throw new InvalidOperationException()
        };
        if (string.IsNullOrWhiteSpace(text)) return;
        var (worldRotation, worldHeight) = context.WorldText(rotation, height, normal);
        context.Texts.Add(new TextDto
        {
            Id = context.Id(entity),
            Layer = context.Layer(entity),
            Text = text.Trim(),
            Position = context.World(position, normal).ToArray(),
            Height = Math.Round(worldHeight, 4),
            Rotation = Math.Round(worldRotation, 6),
        });
    }

    private static void HandleDefinition(AttributeDefinition definition, HandlerContext context)
    {
        if (ReadDefinition(definition.Tag, definition.Prompt, definition.Value) is not var (name, value)) return;
        var id = context.Id(definition);
        var position = context.World(definition.InsertPoint, definition.Normal);
        var (rotation, height) = context.WorldText(definition.Rotation, definition.Height, definition.Normal);
        var visible = !definition.Flags.HasFlag(AttributeFlags.Hidden) && definition.Height > 0;
        if (visible)
            context.Texts.Add(new TextDto
            {
                Id = id,
                Layer = context.Layer(definition),
                Text = value,
                Position = position.ToArray(),
                Height = Math.Round(height, 4),
                Rotation = Math.Round(rotation, 6),
                Attribute = name,
            });
        context.LooseAttributes.Add(new LooseAttribute(id, visible ? id : null, name, value, position, height));
    }

    /// <summary>
    /// Nombre y valor de un ATTDEF suelto. Lo habitual es el tag como nombre y el valor por defecto como valor; si el
    /// valor está vacío (o es un relleno como "-") y hay prompt, el dato está en el tag y el nombre en el prompt (así
    /// quedan los pozos de ACN-102-2: tag "LY-121", prompt "POZO_NO"). null si no hay ningún dato.
    /// </summary>
    public static (string name, string value)? ReadDefinition(string? tag, string? prompt, string? value)
    {
        tag = tag?.Trim() ?? "";
        prompt = prompt?.Trim() ?? "";
        value = value?.Trim() ?? "";
        if (tag.Length == 0) return null;
        if (!Placeholders.Contains(value)) return (tag, value);
        return prompt.Length > 0 ? (prompt, tag) : null;
    }
}
