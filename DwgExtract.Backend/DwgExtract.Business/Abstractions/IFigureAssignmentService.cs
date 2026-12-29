using DwgExtract.Business.Models;

namespace DwgExtract.Business.Abstractions;

public interface IFigureAssignmentService
{
    /// <summary>
    /// Asignación guardada del dibujo; si no hay, una propuesta inicial con las figuras de la biblioteca de la sesión
    /// y los roles de capa sugeridos. null si el dibujo no existe.
    /// </summary>
    FigureAssignment? Get(string drawingId);

    /// <summary>Valida contra la escena y guarda. Devuelve la asignación normalizada; null si el dibujo no existe.</summary>
    /// <exception cref="ArgumentException">Grupo, componente o rol de capa desconocidos.</exception>
    FigureAssignment? Save(string drawingId, FigureAssignment assignment);

    /// <summary>Asignación actual (la de <see cref="Get"/>) como archivo descargable. null si el dibujo no existe.</summary>
    AssignmentFile? Export(string drawingId);

    /// <summary>
    /// Filtra un archivo exportado contra la escena del dibujo: devuelve lo aplicable y lo descartado, sin guardar.
    /// null si el dibujo no existe.
    /// </summary>
    /// <exception cref="ArgumentException">No es un archivo de asignación o su versión no está soportada.</exception>
    AssignmentImportResult? ResolveImport(string drawingId, AssignmentFile file);
}
