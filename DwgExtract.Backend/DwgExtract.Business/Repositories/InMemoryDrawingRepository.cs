using DwgExtract.Business.Abstractions;
using DwgExtract.Business.Options;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Options;

namespace DwgExtract.Business.Repositories;

/// <summary>Escenas en memoria con vencimiento deslizante. Se pierden al reiniciar el backend.</summary>
public sealed class InMemoryDrawingRepository(IMemoryCache cache, IOptions<DwgExtractOptions> options) : IDrawingRepository
{
    private readonly TimeSpan _sliding = TimeSpan.FromMinutes(options.Value.CacheSlidingMinutes);

    public StoredDrawing? Get(string id) => cache.TryGetValue(Key(id), out StoredDrawing? drawing) ? drawing : null;

    public void Save(StoredDrawing drawing) =>
        cache.Set(Key(drawing.Id), drawing, new MemoryCacheEntryOptions { SlidingExpiration = _sliding });

    private static string Key(string id) => $"drawing:{id}";
}
