using System.Collections.Concurrent;
using DwgExtract.Business.Abstractions;
using DwgExtract.Business.Models;

namespace DwgExtract.Business.Repositories;

/// <summary>Asignaciones y biblioteca de la sesión en memoria. Se pierden al reiniciar el backend.</summary>
public sealed class InMemoryFigureAssignmentRepository : IFigureAssignmentRepository
{
    private readonly ConcurrentDictionary<string, FigureAssignment> _assignments = new();
    private readonly ConcurrentDictionary<string, string> _library = new();

    public FigureAssignment? Get(string drawingId) => _assignments.TryGetValue(drawingId, out var a) ? Copy(a) : null;

    public void Save(string drawingId, FigureAssignment assignment) => _assignments[drawingId] = Copy(assignment);

    public IReadOnlyDictionary<string, string> GetLibrary() => new Dictionary<string, string>(_library);

    public void UpdateLibrary(IReadOnlyDictionary<string, string> groupFigures)
    {
        foreach (var (key, figure) in groupFigures) _library[key] = figure;
    }

    private static FigureAssignment Copy(FigureAssignment a) => new()
    {
        Groups = new Dictionary<string, string>(a.Groups),
        Overrides = new Dictionary<string, string>(a.Overrides),
        LayerRoles = new Dictionary<string, string>(a.LayerRoles),
        LinetypeRoles = new Dictionary<string, string>(a.LinetypeRoles),
        ClosedGroups = a.ClosedGroups is null ? null : [.. a.ClosedGroups],
        LineLabels = a.LineLabels?.Copy(),
    };
}
