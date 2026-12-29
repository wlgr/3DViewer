using DwgExtract.Business.Models;

namespace DwgExtract.Business.Abstractions;

public interface IDrawingService
{
    /// <exception cref="Exceptions.UnsupportedDrawingException">Extensión no soportada o archivo vacío.</exception>
    /// <exception cref="Exceptions.DrawingReadException">El archivo no se pudo interpretar.</exception>
    Task<DrawingSummary> UploadAsync(Stream content, string fileName, CancellationToken cancellationToken = default);

    DrawingSummary? GetSummary(string id);
    DrawingScene? GetScene(string id);
    IReadOnlyList<ComponentGroupDto>? GetGroups(string id);
}
