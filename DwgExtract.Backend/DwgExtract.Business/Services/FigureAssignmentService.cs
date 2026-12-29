using DwgExtract.Business.Abstractions;
using DwgExtract.Business.Models;

namespace DwgExtract.Business.Services;

public sealed class FigureAssignmentService(IDrawingRepository drawings, IFigureAssignmentRepository assignments) : IFigureAssignmentService
{
    private const int MaxFigureIdLength = 200;

    public FigureAssignment? Get(string drawingId)
    {
        var scene = drawings.Get(drawingId)?.Scene;
        if (scene is null) return null;
        if (assignments.Get(drawingId) is { } saved) return saved;

        // Propuesta inicial: lo que el usuario eligió para los mismos grupos en otros dibujos de la sesión
        var library = assignments.GetLibrary();
        return new FigureAssignment
        {
            Groups = scene.Groups.Where(g => library.ContainsKey(g.Key)).ToDictionary(g => g.Key, g => library[g.Key]),
            LayerRoles = scene.Layers.ToDictionary(l => l.Name, l => l.SuggestedRole),
            LinetypeRoles = scene.Linetypes.ToDictionary(t => t.Name, t => t.SuggestedRole),
        };
    }

    public FigureAssignment? Save(string drawingId, FigureAssignment assignment)
    {
        var scene = drawings.Get(drawingId)?.Scene;
        if (scene is null) return null;

        var groupKeys = scene.Groups.Select(g => g.Key).ToHashSet();
        var componentIds = scene.Components.Select(c => c.Id).ToHashSet();
        var layers = scene.Layers.Select(l => l.Name).ToHashSet();
        var linetypes = scene.Linetypes.Select(t => t.Name).ToHashSet(StringComparer.OrdinalIgnoreCase);

        Check(assignment.Groups.Keys.Where(k => !groupKeys.Contains(k)), "Grupos desconocidos");
        Check(assignment.Overrides.Keys.Where(k => !componentIds.Contains(k)), "Componentes desconocidos");
        Check(assignment.LayerRoles.Keys.Where(k => !layers.Contains(k)), "Capas desconocidas");
        Check(assignment.LayerRoles.Where(r => !LayerRoles.IsValid(r.Value)).Select(r => $"{r.Key}={r.Value}"), "Roles de capa inválidos");
        Check(assignment.LinetypeRoles.Keys.Where(k => !linetypes.Contains(k)), "Tipos de línea desconocidos");
        Check((assignment.ClosedGroups ?? []).Where(k => !groupKeys.Contains(k)), "Grupos de válvulas cerradas desconocidos");
        Check(assignment.LinetypeRoles.Where(r => !LinetypeRoles.IsValid(r.Value)).Select(r => $"{r.Key}={r.Value}"), "Roles de tipo de línea inválidos");
        Check(assignment.Groups.Values.Concat(assignment.Overrides.Values).Where(f => !IsValidFigure(f)), "Figuras inválidas");
        if (assignment.LineLabels is { } tags && !tags.IsValid())
            throw new ArgumentException($"Atributos de rótulo inválidos: hasta {LineLabelTags.MaxTags} por tipo, sin vacíos ni de más de {LineLabelTags.MaxTagLength} caracteres");

        var normalized = new FigureAssignment
        {
            Groups = new Dictionary<string, string>(assignment.Groups),
            Overrides = new Dictionary<string, string>(assignment.Overrides),
            // Las capas que no vengan conservan el rol sugerido
            LayerRoles = scene.Layers.ToDictionary(l => l.Name, l => assignment.LayerRoles.GetValueOrDefault(l.Name, l.SuggestedRole)),
            // Igual con los tipos de línea: los que no vengan conservan el sugerido (punteado = no es tubería)
            LinetypeRoles = scene.Linetypes.ToDictionary(t => t.Name, t => RoleOf(assignment.LinetypeRoles, t.Name) ?? t.SuggestedRole),
            ClosedGroups = assignment.ClosedGroups?.Distinct().ToList(),
            LineLabels = assignment.LineLabels?.Copy(),
        };
        assignments.Save(drawingId, normalized);
        assignments.UpdateLibrary(normalized.Groups);
        return normalized;
    }

    public AssignmentFile? Export(string drawingId)
    {
        var source = drawings.Get(drawingId)?.Scene.Source;
        if (source is null || Get(drawingId) is not { } assignment) return null;
        return new AssignmentFile
        {
            Drawing = new AssignmentFileDrawing(source.FileName, source.Sha256),
            Groups = new Dictionary<string, string>(assignment.Groups),
            Overrides = new Dictionary<string, string>(assignment.Overrides),
            LayerRoles = new Dictionary<string, string>(assignment.LayerRoles),
            LinetypeRoles = new Dictionary<string, string>(assignment.LinetypeRoles),
            ClosedGroups = assignment.ClosedGroups is null ? null : [.. assignment.ClosedGroups],
            LineLabels = assignment.LineLabels?.Copy(),
        };
    }

    public AssignmentImportResult? ResolveImport(string drawingId, AssignmentFile file)
    {
        if (file.Kind != AssignmentFile.FileKind)
            throw new ArgumentException("El archivo no es una configuración de asignación de figuras.");
        if (file.SchemaVersion is < 1 or > AssignmentFile.CurrentSchemaVersion)
            throw new ArgumentException($"Versión de archivo no soportada ({file.SchemaVersion}); se admite hasta la {AssignmentFile.CurrentSchemaVersion}.");

        var scene = drawings.Get(drawingId)?.Scene;
        if (scene is null) return null;

        var groupKeys = scene.Groups.Select(g => g.Key).ToHashSet();
        var componentIds = scene.Components.Select(c => c.Id).ToHashSet();
        var layers = scene.Layers.Select(l => l.Name).ToHashSet();
        var linetypes = scene.Linetypes.Select(t => t.Name).ToHashSet(StringComparer.OrdinalIgnoreCase);

        // Las figuras inválidas se descartan junto con su entrada: un archivo editado a mano no bloquea el resto
        var groups = Split(file.Groups, (k, v) => groupKeys.Contains(k) && IsValidFigure(v));
        var overrides = Split(file.Overrides, (k, v) => componentIds.Contains(k) && IsValidFigure(v));
        var roles = Split(file.LayerRoles, (k, v) => layers.Contains(k) && LayerRoles.IsValid(v));
        var linetypeRoles = Split(file.LinetypeRoles, (k, v) => linetypes.Contains(k) && LinetypeRoles.IsValid(v));
        var lineLabels = file.LineLabels is { } tags && tags.IsValid() ? tags.Copy() : null;

        return new AssignmentImportResult
        {
            Assignment = new FigureAssignment { Groups = groups.Kept, Overrides = overrides.Kept, LayerRoles = roles.Kept, LinetypeRoles = linetypeRoles.Kept, LineLabels = lineLabels,
                // Las de grupos que no existen en este dibujo se descartan sin aviso: son una marca, no una figura
                ClosedGroups = file.ClosedGroups?.Where(groupKeys.Contains).Distinct().ToList() },
            SameDrawing = string.Equals(file.Drawing?.Sha256, scene.Source.Sha256, StringComparison.OrdinalIgnoreCase),
            SourceFileName = file.Drawing?.FileName,
            DiscardedGroups = groups.Discarded.Select(e => e.Key).ToList(),
            DiscardedOverrides = overrides.Discarded.Select(e => e.Key).ToList(),
            DiscardedLayerRoles = roles.Discarded.Select(e => $"{e.Key}={e.Value}").ToList(),
            DiscardedLinetypeRoles = linetypeRoles.Discarded.Select(e => $"{e.Key}={e.Value}").ToList(),
            DiscardedLineLabels = file.LineLabels is not null && lineLabels is null,
        };
    }

    private static (Dictionary<string, string> Kept, List<KeyValuePair<string, string>> Discarded) Split(
        Dictionary<string, string>? entries, Func<string, string, bool> applies)
    {
        var kept = new Dictionary<string, string>();
        var discarded = new List<KeyValuePair<string, string>>();
        foreach (var entry in entries ?? [])
        {
            if (applies(entry.Key, entry.Value)) kept[entry.Key] = entry.Value;
            else discarded.Add(entry);
        }
        return (kept, discarded);
    }

    private static string? RoleOf(Dictionary<string, string> roles, string linetype) =>
        roles.FirstOrDefault(r => r.Key.Equals(linetype, StringComparison.OrdinalIgnoreCase)).Value;

    private static bool IsValidFigure(string? figure) => !string.IsNullOrWhiteSpace(figure) && figure.Length <= MaxFigureIdLength;

    private static void Check(IEnumerable<string> invalid, string message)
    {
        var list = invalid.Take(10).ToList();
        if (list.Count > 0) throw new ArgumentException($"{message}: {string.Join(", ", list)}");
    }
}
