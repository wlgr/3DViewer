using System.Runtime.InteropServices.WindowsRuntime;
using DwgExtract.Business.Abstractions;
using DwgExtract.Business.Geometry;
using Windows.Globalization;
using Windows.Graphics.Imaging;
using Windows.Media.Ocr;

namespace DwgExtract.Ocr.Windows;

/// <summary>OCR de Windows. Todo se procesa en el equipo: el plano no sale a ningún servicio.</summary>
public sealed class WindowsTextRecognizer : ITextRecognizer
{
    private readonly OcrEngine? _engine = CreateEngine();

    public bool IsAvailable => _engine is not null;
    public int MaxImageSize => (int)OcrEngine.MaxImageDimension;

    public IReadOnlyList<RecognizedLine> Recognize(byte[] gray, int width, int height)
    {
        if (_engine is null) return [];
        using var bitmap = SoftwareBitmap.CreateCopyFromBuffer(gray.AsBuffer(), BitmapPixelFormat.Gray8, width, height);
        var result = _engine.RecognizeAsync(bitmap).AsTask().GetAwaiter().GetResult();
        return result.Lines.Select(line => new RecognizedLine(
            line.Text,
            line.Words.Select(w => new Bounds2(w.BoundingRect.Left, w.BoundingRect.Top, w.BoundingRect.Right, w.BoundingRect.Bottom)).Aggregate((a, b) => a.Union(b)))).ToList();
    }

    /// <summary>El idioma del usuario o, si no tiene OCR (una cuenta de servicio), cualquiera instalado: los tags no dependen del idioma.</summary>
    private static OcrEngine? CreateEngine()
    {
        try
        {
            return OcrEngine.TryCreateFromUserProfileLanguages()
                ?? OcrEngine.AvailableRecognizerLanguages.Select(l => OcrEngine.TryCreateFromLanguage(new Language(l.LanguageTag))).FirstOrDefault(e => e is not null);
        }
        catch (Exception) { return null; } // ediciones de Windows Server sin el componente de OCR
    }
}
