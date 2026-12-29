using ACadSharp.Entities;
using DwgExtract.Business.Geometry;

namespace DwgExtract.Business.Abstractions;

/// <summary>
/// Decide si un INSERT es un contenedor (un bloque que agrupa media planta: soportes, un área, un dibujo pegado como
/// bloque) y no un símbolo. Un contenedor no es un componente: su contenido se recorre como si estuviera en model space.
/// </summary>
public interface IContainerBlockDetector
{
    /// <param name="insert">La inserción.</param>
    /// <param name="worldBounds">Caja de la inserción en espacio mundo.</param>
    /// <param name="drawingBounds">Caja del dibujo principal (sin piezas sueltas lejanas).</param>
    bool IsContainer(Insert insert, Bounds2 worldBounds, Bounds2 drawingBounds);
}
