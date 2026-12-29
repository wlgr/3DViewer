using DwgExtract.Business.Models;

namespace DwgExtract.Business.Abstractions;

public interface IFigureAssignmentRepository
{
    FigureAssignment? Get(string drawingId);
    void Save(string drawingId, FigureAssignment assignment);

    /// <summary>Figura elegida por última vez para cada groupKey, en cualquier dibujo (biblioteca de la sesión).</summary>
    IReadOnlyDictionary<string, string> GetLibrary();
    void UpdateLibrary(IReadOnlyDictionary<string, string> groupFigures);
}
