using ACadSharp;

namespace DwgExtract.Business.Abstractions;

/// <summary>Lee un archivo de plano (DWG o DXF con ACadSharp, PDF vectorial con PdfPig) y lo entrega como un documento de CAD.</summary>
public interface IDwgReader
{
    bool Supports(string fileName);

    /// <exception cref="Exceptions.DrawingReadException">El archivo no se pudo interpretar.</exception>
    DwgReadResult Read(Stream stream, string fileName);
}

public sealed record DwgReadResult(CadDocument Document, IReadOnlyList<string> Notifications)
{
    /// <summary>Producto que generó el archivo; null si se deduce del documento.</summary>
    public string? Producer { get; init; }
    /// <summary>Plano de planta: los equipos ya vienen identificados y las líneas sueltas no son símbolos ni tuberías.</summary>
    public bool IsPlotPlan { get; init; }
}
