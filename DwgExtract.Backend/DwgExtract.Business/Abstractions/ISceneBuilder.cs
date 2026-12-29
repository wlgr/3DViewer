using DwgExtract.Business.Models;

namespace DwgExtract.Business.Abstractions;

/// <summary>Construye la escena neutral a partir de un documento leído.</summary>
public interface ISceneBuilder
{
    DrawingScene Build(DwgReadResult read, string fileName, string sha256);
}
