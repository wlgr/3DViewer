using System.IO.Compression;
using ACadSharp;
using ACadSharp.Objects;
using DwgExtract.Business.Abstractions;
using DwgExtract.Business.Options;
using DwgExtract.Business.Plant.Sqlite;
using Microsoft.Extensions.Options;

namespace DwgExtract.Business.Plant;

/// <summary>
/// Extrae la base SQLite de Plant 3D del DWG: diccionario raíz <see cref="DwgExtractOptions.PlantDictionary"/> →
/// XRecord <see cref="DwgExtractOptions.PlantCacheRecord"/>, cuyos fragmentos byte[] juntos forman un gzip.
/// </summary>
public sealed class PlantDataReader(IOptions<DwgExtractOptions> options) : IPlantDataReader
{
    private static readonly byte[] GzipMagic = [0x1F, 0x8B];
    private readonly DwgExtractOptions _options = options.Value;

    public PlantData? Read(CadDocument document, out string? warning)
    {
        warning = null;
        try
        {
            return ExtractDatabase(document, _options) is { } sqlite ? new PlantData(new SqliteDatabase(sqlite)) : null;
        }
        catch (Exception ex) when (ex is InvalidDataException or NotSupportedException or KeyNotFoundException or
                                       ArgumentException or IndexOutOfRangeException or OverflowException or FormatException)
        {
            warning = $"No se pudieron leer los datos de Plant 3D del dibujo ({ex.Message}); se usan solo los datos geométricos.";
            return null;
        }
    }

    /// <summary>Bytes del archivo SQLite de la caché; null si el dibujo no la trae.</summary>
    internal static byte[]? ExtractDatabase(CadDocument document, DwgExtractOptions options)
    {
        if (Find(document.RootDictionary, options.PlantDictionary) is not CadDictionary plant ||
            Find(plant, options.PlantCacheRecord) is not XRecord record)
            return null;

        using var compressed = new MemoryStream();
        foreach (var entry in record.Entries)
            if (entry.Value is byte[] chunk) compressed.Write(chunk);
        if (compressed.Length < 2 || !compressed.GetBuffer().AsSpan(0, 2).SequenceEqual(GzipMagic))
            throw new InvalidDataException("el bloque no es un gzip");

        compressed.Position = 0;
        using var gzip = new GZipStream(compressed, CompressionMode.Decompress);
        using var sqlite = new MemoryStream();
        gzip.CopyTo(sqlite);
        return sqlite.ToArray();
    }

    private static NonGraphicalObject? Find(CadDictionary dictionary, string name) =>
        dictionary.FirstOrDefault(e => e.Name.Equals(name, StringComparison.OrdinalIgnoreCase));
}
