using DwgExtract.Business.Geometry;

namespace DwgExtract.Business.Abstractions;

/// <summary>
/// OCR de un plano: los PDF exportados de CAD con fuentes SHX traen las letras como trazos, no como texto. La
/// implementación depende del sistema operativo; sin ninguna, el PDF se lee igual pero sin tags ni notas.
/// </summary>
public interface ITextRecognizer
{
    bool IsAvailable { get; }

    /// <summary>Lado máximo (px) de la imagen que admite.</summary>
    int MaxImageSize { get; }

    /// <param name="gray">Imagen en grises (0 = tinta, 255 = papel), por filas de arriba hacia abajo.</param>
    IReadOnlyList<RecognizedLine> Recognize(byte[] gray, int width, int height);
}

/// <summary>Renglón reconocido y su caja en píxeles de la imagen (Y hacia abajo).</summary>
public sealed record RecognizedLine(string Text, Bounds2 Box);

/// <summary>Sin OCR en este sistema.</summary>
public sealed class NoTextRecognizer : ITextRecognizer
{
    public bool IsAvailable => false;
    public int MaxImageSize => 0;
    public IReadOnlyList<RecognizedLine> Recognize(byte[] gray, int width, int height) => [];
}
