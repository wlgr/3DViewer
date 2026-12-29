using DwgExtract.Business.Handlers;
using DwgExtract.Business.Models;
using DwgExtract.Business.Topology;

namespace DwgExtract.Business.Abstractions;

/// <summary>Conectividad geométrica inferida (PROPUESTA §6.4) y orientación de componentes en línea (§7.4 a).</summary>
public interface IConnectivityService
{
    /// <summary>Qué toca cada extremo: asset → te → insert → abierto.</summary>
    IReadOnlyList<(PipeEnd start, PipeEnd end)> Connect(IReadOnlyList<JoinedPipe> pipes, IReadOnlyList<ComponentDraft> components, double gapTolerance);

    /// <summary>Ángulo del tramo de tubería que pasa por el centro de cada componente; null si ninguno.</summary>
    IReadOnlyDictionary<string, double> InlineRotations(IReadOnlyList<JoinedPipe> pipes, IReadOnlyList<ComponentDraft> components);
}
