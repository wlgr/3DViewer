namespace DwgExtract.Business.Exceptions;

/// <summary>El archivo no es un DWG, DXF o PDF que se pueda procesar (extensión, tamaño).</summary>
public sealed class UnsupportedDrawingException(string message) : Exception(message);

/// <summary>El archivo tiene la extensión correcta pero no se pudo leer (corrupto, versión no soportada…).</summary>
public sealed class DrawingReadException(string message, Exception? inner = null) : Exception(message, inner);
