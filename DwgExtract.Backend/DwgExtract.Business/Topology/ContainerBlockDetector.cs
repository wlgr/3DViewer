using ACadSharp.Entities;
using DwgExtract.Business.Abstractions;
using DwgExtract.Business.Geometry;
using DwgExtract.Business.Options;
using Microsoft.Extensions.Options;

namespace DwgExtract.Business.Topology;

/// <summary>
/// Un símbolo es pequeño frente al dibujo y tiene pocas piezas. Es contenedor el bloque que cumple cualquiera de estas
/// condiciones (umbrales en <see cref="DwgExtractOptions"/>): ocupa una fracción grande del dibujo, contiene muchos
/// bloques anidados o tiene muchísimas entidades.
/// </summary>
public sealed class ContainerBlockDetector(IOptions<DwgExtractOptions> options) : IContainerBlockDetector
{
    private readonly DwgExtractOptions _options = options.Value;

    public bool IsContainer(Insert insert, Bounds2 worldBounds, Bounds2 drawingBounds)
    {
        var block = insert.Block;
        if (block is null) return false;
        if (drawingBounds.Size > 0 && worldBounds.Size >= _options.ContainerBlockMinSpanRatio * drawingBounds.Size) return true;

        var nested = 0;
        var drawable = 0;
        foreach (var e in block.Entities)
        {
            if (e is AttributeDefinition) continue;
            drawable++;
            if (e is Insert) nested++;
        }
        return nested >= _options.ContainerBlockMinNestedInserts || drawable >= _options.ContainerBlockMinEntities;
    }
}
