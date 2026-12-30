using System.Security.Cryptography;
using DwgExtract.Business.Abstractions;
using DwgExtract.Business.Exceptions;
using DwgExtract.Business.Models;
using DwgExtract.Business.Options;
using Microsoft.Extensions.Options;

namespace DwgExtract.Business.Services;

public sealed class DrawingService(
    IEnumerable<IDwgReader> readers,
    ISceneBuilder sceneBuilder,
    IDrawingRepository repository,
    IOptions<DwgExtractOptions> options) : IDrawingService
{
    private readonly DwgExtractOptions _options = options.Value;

    public async Task<DrawingSummary> UploadAsync(Stream content, string fileName, CancellationToken cancellationToken = default)
    {
        fileName = Path.GetFileName(fileName);
        var reader = readers.FirstOrDefault(r => r.Supports(fileName))
            ?? throw new UnsupportedDrawingException($"'{fileName}' no es un archivo .dwg, .dxf o .pdf.");

        // Copia en memoria: el lector necesita un stream con posición y el hash identifica el archivo
        var maxBytes = (long)_options.MaxUploadMegabytes * 1024 * 1024;
        using var buffer = new MemoryStream();
        await content.CopyToAsync(buffer, cancellationToken);
        if (buffer.Length == 0) throw new UnsupportedDrawingException("El archivo está vacío.");
        if (buffer.Length > maxBytes) throw new UnsupportedDrawingException($"El archivo supera {_options.MaxUploadMegabytes} MB.");

        buffer.Position = 0;
        var sha256 = Convert.ToHexString(await SHA256.HashDataAsync(buffer, cancellationToken)).ToLowerInvariant();
        var id = sha256[..16];

        var stored = repository.Get(id);
        if (stored is null)
        {
            buffer.Position = 0;
            var read = reader.Read(buffer, fileName);
            stored = new StoredDrawing(id, sceneBuilder.Build(read, fileName, sha256));
            repository.Save(stored);
        }
        return Summary(stored);
    }

    public DrawingSummary? GetSummary(string id) => repository.Get(id) is { } d ? Summary(d) : null;

    public DrawingScene? GetScene(string id) => repository.Get(id)?.Scene;

    public IReadOnlyList<ComponentGroupDto>? GetGroups(string id) => repository.Get(id)?.Scene.Groups;

    private static DrawingSummary Summary(StoredDrawing d) => new()
    {
        Id = d.Id,
        Source = d.Scene.Source,
        Counts = new DrawingCounts(d.Scene.Pipes.Count, d.Scene.Components.Count, d.Scene.Groups.Count, d.Scene.Lines.Count, d.Scene.Texts.Count),
    };
}
