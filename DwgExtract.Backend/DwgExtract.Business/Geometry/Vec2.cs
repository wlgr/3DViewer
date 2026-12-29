using CSMath;

namespace DwgExtract.Business.Geometry;

public readonly record struct Vec2(double X, double Y)
{
    public static Vec2 From(XYZ p) => new(p.X, p.Y);
    public static Vec2 From(XY p) => new(p.X, p.Y);

    public static Vec2 operator +(Vec2 a, Vec2 b) => new(a.X + b.X, a.Y + b.Y);
    public static Vec2 operator -(Vec2 a, Vec2 b) => new(a.X - b.X, a.Y - b.Y);
    public static Vec2 operator *(Vec2 a, double k) => new(a.X * k, a.Y * k);

    public double Length => Math.Sqrt(X * X + Y * Y);
    public double DistanceTo(Vec2 o) => (this - o).Length;

    public static double Cross(Vec2 a, Vec2 b) => a.X * b.Y - a.Y * b.X;
    public static double Dot(Vec2 a, Vec2 b) => a.X * b.X + a.Y * b.Y;

    public double[] ToArray(int decimals = 4) => [Math.Round(X, decimals), Math.Round(Y, decimals)];

    /// <summary>Distancia del punto p al segmento ab.</summary>
    public static double DistanceToSegment(Vec2 p, Vec2 a, Vec2 b)
    {
        var ab = b - a;
        var len2 = Dot(ab, ab);
        var t = len2 > 0 ? Math.Clamp(Dot(p - a, ab) / len2, 0, 1) : 0;
        return p.DistanceTo(a + ab * t);
    }
}

public readonly record struct Segment2(Vec2 A, Vec2 B)
{
    public double Length => A.DistanceTo(B);
}

public readonly record struct ArcPrim(Vec2 Center, double Radius, double StartAngle, double Sweep);

public readonly record struct CirclePrim(Vec2 Center, double Radius);

public readonly record struct Bounds2(double MinX, double MinY, double MaxX, double MaxY)
{
    public double Width => MaxX - MinX;
    public double Height => MaxY - MinY;
    public double Size => Math.Max(Width, Height);
    public double Area => Width * Height;
    public Vec2 Center => new((MinX + MaxX) / 2, (MinY + MaxY) / 2);

    public bool Contains(Vec2 p, double margin = 0) =>
        p.X >= MinX - margin && p.X <= MaxX + margin && p.Y >= MinY - margin && p.Y <= MaxY + margin;

    public Bounds2 Union(Bounds2 o) =>
        new(Math.Min(MinX, o.MinX), Math.Min(MinY, o.MinY), Math.Max(MaxX, o.MaxX), Math.Max(MaxY, o.MaxY));

    public double[] ToArray(int decimals = 4) =>
        [Math.Round(MinX, decimals), Math.Round(MinY, decimals), Math.Round(MaxX, decimals), Math.Round(MaxY, decimals)];

    public static Bounds2? FromPoints(IEnumerable<Vec2> points)
    {
        double minX = double.MaxValue, minY = double.MaxValue, maxX = double.MinValue, maxY = double.MinValue;
        var any = false;
        foreach (var p in points)
        {
            if (!double.IsFinite(p.X) || !double.IsFinite(p.Y)) continue;
            any = true;
            minX = Math.Min(minX, p.X); minY = Math.Min(minY, p.Y);
            maxX = Math.Max(maxX, p.X); maxY = Math.Max(maxY, p.Y);
        }
        return any ? new Bounds2(minX, minY, maxX, maxY) : null;
    }
}
