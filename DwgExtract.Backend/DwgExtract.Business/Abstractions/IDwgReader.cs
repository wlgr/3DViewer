using ACadSharp;

namespace DwgExtract.Business.Abstractions;

/// <summary>Lee un archivo DWG o DXF. Encapsula la librería de lectura (hoy ACadSharp).</summary>
public interface IDwgReader
{
    bool Supports(string fileName);

    /// <exception cref="Exceptions.DrawingReadException">El archivo no se pudo interpretar.</exception>
    DwgReadResult Read(Stream stream, string fileName);
}

public sealed record DwgReadResult(CadDocument Document, IReadOnlyList<string> Notifications);
