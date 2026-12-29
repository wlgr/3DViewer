using DwgExtract.Business.Handlers;
using DwgExtract.Business.Topology;

namespace DwgExtract.Business.Abstractions;

/// <summary>Une los tramos sueltos de una línea de proceso en un recorrido con esquinas (PROPUESTA §6.3).</summary>
public interface IPipeJoiner
{
    /// <returns>null si la línea no tiene tramos con longitud.</returns>
    JoinedPipe? Join(PipeDraft pipe, double gapTolerance);
}
