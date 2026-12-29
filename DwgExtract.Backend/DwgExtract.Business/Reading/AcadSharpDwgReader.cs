using ACadSharp;
using ACadSharp.IO;
using DwgExtract.Business.Abstractions;
using DwgExtract.Business.Exceptions;

namespace DwgExtract.Business.Reading;

/// <summary>Lectura con ACadSharp, sin AutoCAD (PROPUESTA §5.1).</summary>
public sealed class AcadSharpDwgReader : IDwgReader
{
    public bool Supports(string fileName) => Extension(fileName) is ".dwg" or ".dxf";

    public DwgReadResult Read(Stream stream, string fileName)
    {
        var notifications = new List<string>();
        void OnNotification(object sender, NotificationEventArgs e)
        {
            if (e.NotificationType != NotificationType.None) notifications.Add($"{e.NotificationType}: {e.Message}");
        }

        try
        {
#pragma warning disable CS0618 // IgnoreProxyGraphics está marcado [Obsolete]; sin él se pierden los objetos de Plant (PROPUESTA §12)
            CadDocument document = Extension(fileName) == ".dxf"
                ? DxfReader.Read(stream, new DxfReaderConfiguration
                {
                    Failsafe = true,
                    KeepUnknownEntities = true,
                    KeepUnknownNonGraphicalObjects = true,
                    IgnoreProxyGraphics = false,
                }, OnNotification)
                : DwgReader.Read(stream, new DwgReaderConfiguration
                {
                    Failsafe = true,                       // no abortar por objetos corruptos o desconocidos
                    KeepUnknownEntities = true,            // conservar clases no soportadas (Plant, MEP…)
                    KeepUnknownNonGraphicalObjects = true,
                    IgnoreProxyGraphics = false,           // ¡clave! por defecto descarta los gráficos proxy
                }, OnNotification);
#pragma warning restore CS0618
            return new DwgReadResult(document, notifications);
        }
        catch (Exception ex)
        {
            throw new DrawingReadException($"No se pudo leer '{fileName}': {ex.Message}", ex);
        }
    }

    private static string Extension(string fileName) => Path.GetExtension(fileName).ToLowerInvariant();
}
