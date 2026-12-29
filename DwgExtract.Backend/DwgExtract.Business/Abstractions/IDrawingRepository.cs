using DwgExtract.Business.Models;

namespace DwgExtract.Business.Abstractions;

public interface IDrawingRepository
{
    StoredDrawing? Get(string id);
    void Save(StoredDrawing drawing);
}

public sealed record StoredDrawing(string Id, DrawingScene Scene);
