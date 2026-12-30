using System.Text.Json;
using DwgExtract.Business.Abstractions;
using DwgExtract.Business.Exceptions;
using DwgExtract.Business.Models;
using Microsoft.AspNetCore.Http.HttpResults;

namespace DwgExtract.Backend.Endpoints;

public static class DrawingEndpoints
{
    public static RouteGroupBuilder MapDrawingEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/drawings").WithTags("Drawings").WithOpenApi();

        group.MapPost("/", Upload)
            .DisableAntiforgery()
            .WithSummary("Sube un .dwg, .dxf o .pdf vectorial, lo procesa y devuelve el resumen con el reporte de lectura");
        group.MapGet("/{id}", GetSummary).WithSummary("Resumen y reporte de lectura");
        group.MapGet("/{id}/scene", GetScene).WithSummary("Escena neutral (contrato JSON, schemaVersion 1)");
        group.MapGet("/{id}/groups", GetGroups).WithSummary("Grupos de componentes a los que se asigna una figura");
        group.MapGet("/{id}/assignments", GetAssignments).WithSummary("Asignación guardada o propuesta inicial");
        group.MapPut("/{id}/assignments", SaveAssignments).WithSummary("Guarda la asignación de figuras y roles de capa");
        group.MapGet("/{id}/assignments/export", ExportAssignments)
            .WithSummary("Descarga la asignación actual como archivo JSON para volver a aplicarla en otra importación");
        group.MapPost("/{id}/assignments/import", ImportAssignments)
            .WithSummary("Filtra un archivo de asignación contra este dibujo (no guarda): lo aplicable y lo descartado");
        return group;
    }

    private static readonly JsonSerializerOptions ExportJson = new(JsonSerializerDefaults.Web) { WriteIndented = true };

    private static async Task<Results<Ok<DrawingSummary>, ProblemHttpResult>> Upload(
        IFormFile file, IDrawingService drawings, CancellationToken cancellationToken)
    {
        try
        {
            await using var stream = file.OpenReadStream();
            return TypedResults.Ok(await drawings.UploadAsync(stream, file.FileName, cancellationToken));
        }
        catch (UnsupportedDrawingException ex)
        {
            return TypedResults.Problem(ex.Message, statusCode: StatusCodes.Status400BadRequest, title: "Archivo no soportado");
        }
        catch (DrawingReadException ex)
        {
            return TypedResults.Problem(ex.Message, statusCode: StatusCodes.Status422UnprocessableEntity, title: "No se pudo leer el dibujo");
        }
    }

    private static Results<Ok<DrawingSummary>, NotFound> GetSummary(string id, IDrawingService drawings) =>
        drawings.GetSummary(id) is { } summary ? TypedResults.Ok(summary) : TypedResults.NotFound();

    private static Results<Ok<DrawingScene>, NotFound> GetScene(string id, IDrawingService drawings) =>
        drawings.GetScene(id) is { } scene ? TypedResults.Ok(scene) : TypedResults.NotFound();

    private static Results<Ok<IReadOnlyList<ComponentGroupDto>>, NotFound> GetGroups(string id, IDrawingService drawings) =>
        drawings.GetGroups(id) is { } groups ? TypedResults.Ok(groups) : TypedResults.NotFound();

    private static Results<Ok<FigureAssignment>, NotFound> GetAssignments(string id, IFigureAssignmentService assignments) =>
        assignments.Get(id) is { } assignment ? TypedResults.Ok(assignment) : TypedResults.NotFound();

    private static Results<Ok<FigureAssignment>, NotFound, ProblemHttpResult> SaveAssignments(
        string id, FigureAssignment assignment, IFigureAssignmentService assignments)
    {
        try
        {
            return assignments.Save(id, assignment) is { } saved ? TypedResults.Ok(saved) : TypedResults.NotFound();
        }
        catch (ArgumentException ex)
        {
            return TypedResults.Problem(ex.Message, statusCode: StatusCodes.Status400BadRequest, title: "Asignación inválida");
        }
    }

    private static Results<FileContentHttpResult, NotFound> ExportAssignments(string id, IFigureAssignmentService assignments)
    {
        if (assignments.Export(id) is not { } file) return TypedResults.NotFound();
        var name = Path.GetFileNameWithoutExtension(file.Drawing?.FileName);
        return TypedResults.File(JsonSerializer.SerializeToUtf8Bytes(file, ExportJson), "application/json",
            $"{(string.IsNullOrWhiteSpace(name) ? "dibujo" : name)}.asignacion.json");
    }

    private static Results<Ok<AssignmentImportResult>, NotFound, ProblemHttpResult> ImportAssignments(
        string id, AssignmentFile file, IFigureAssignmentService assignments)
    {
        try
        {
            return assignments.ResolveImport(id, file) is { } result ? TypedResults.Ok(result) : TypedResults.NotFound();
        }
        catch (ArgumentException ex)
        {
            return TypedResults.Problem(ex.Message, statusCode: StatusCodes.Status400BadRequest, title: "Archivo de asignación inválido");
        }
    }
}
