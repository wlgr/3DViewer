using ACadSharp;
using DwgExtract.Business.Plant;

namespace DwgExtract.Business.Abstractions;

/// <summary>Lee la caché de datos de Plant 3D incrustada en el DWG (si la hay).</summary>
public interface IPlantDataReader
{
    /// <summary>null si el dibujo no trae la caché. Nunca lanza: los errores se devuelven en <paramref name="warning"/>.</summary>
    PlantData? Read(CadDocument document, out string? warning);
}
