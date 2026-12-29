namespace DwgExtract.Business.Models;

public sealed record DrawingSummary
{
    public required string Id { get; init; }
    public required SourceInfo Source { get; init; }
    public required DrawingCounts Counts { get; init; }
}

public sealed record DrawingCounts(int Pipes, int Components, int Groups, int Lines, int Texts);
