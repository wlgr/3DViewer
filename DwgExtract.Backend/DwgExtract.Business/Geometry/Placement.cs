using ACadSharp.Entities;
using CSMath;

namespace DwgExtract.Business.Geometry;

/// <summary>
/// Transformación afín 3D (matriz 3×3 + traslación) que lleva coordenadas de un bloque o de un sistema de objeto (OCS)
/// a espacio mundo. Se calcula aquí y no con <c>Insert.Explode()</c> de ACadSharp, que deforma arcos con normal distinta
/// de +Z (radios de miles de km) y gira inserciones cuya normal es +Z con ruido numérico (p. ej. 1e-12).
/// </summary>
public readonly struct Placement
{
    // Columnas de la parte lineal (imágenes de los ejes X, Y, Z) y traslación
    private readonly XYZ _x, _y, _z, _t;

    private Placement(XYZ x, XYZ y, XYZ z, XYZ t) => (_x, _y, _z, _t) = (x, y, z, t);

    public static Placement Identity { get; } = new(XYZ.AxisX, XYZ.AxisY, XYZ.AxisZ, XYZ.Zero);

    /// <summary>Tolerancia por debajo de la cual una componente X/Y de una normal unitaria es ruido numérico.</summary>
    public const double NormalNoise = 1e-8;

    public bool IsIdentity => _x.Equals(XYZ.AxisX) && _y.Equals(XYZ.AxisY) && _z.Equals(XYZ.AxisZ) && _t.Equals(XYZ.Zero);

    public XYZ Apply(XYZ p) => new(
        _x.X * p.X + _y.X * p.Y + _z.X * p.Z + _t.X,
        _x.Y * p.X + _y.Y * p.Y + _z.Y * p.Z + _t.Y,
        _x.Z * p.X + _y.Z * p.Y + _z.Z * p.Z + _t.Z);

    public XYZ ApplyVector(XYZ v) => new(
        _x.X * v.X + _y.X * v.Y + _z.X * v.Z,
        _x.Y * v.X + _y.Y * v.Y + _z.Y * v.Z,
        _x.Z * v.X + _y.Z * v.Y + _z.Z * v.Z);

    /// <summary>Punto transformado, proyectado al plano XY del mundo.</summary>
    public Vec2 To2D(XYZ p) => Vec2.From(Apply(p));

    /// <summary>this ∘ inner: primero <paramref name="inner"/>, luego this.</summary>
    public Placement Then(Placement inner) =>
        new(ApplyVector(inner._x), ApplyVector(inner._y), ApplyVector(inner._z), Apply(inner._t));

    public static Placement Translation(XYZ t) => new(XYZ.AxisX, XYZ.AxisY, XYZ.AxisZ, t);

    public static Placement Linear(XYZ x, XYZ y, XYZ z) => new(x, y, z, XYZ.Zero);

    /// <summary>
    /// Normal unitaria sin ruido: si sus componentes X e Y son despreciables queda exactamente ±Z. Una normal nula o
    /// inválida se toma como +Z.
    /// </summary>
    public static XYZ CleanNormal(XYZ n)
    {
        var length = Math.Sqrt(n.X * n.X + n.Y * n.Y + n.Z * n.Z);
        if (!(length > 1e-12) || double.IsNaN(length)) return XYZ.AxisZ;
        n = new XYZ(n.X / length, n.Y / length, n.Z / length);
        return Math.Abs(n.X) < NormalNoise && Math.Abs(n.Y) < NormalNoise ? new XYZ(0, 0, n.Z < 0 ? -1 : 1) : n;
    }

    /// <summary>Sistema de coordenadas de objeto (algoritmo de eje arbitrario de AutoCAD) → mundo.</summary>
    public static Placement Ocs(XYZ normal)
    {
        var n = CleanNormal(normal);
        if (n.X == 0 && n.Y == 0) return n.Z > 0 ? Identity : Linear(new XYZ(-1, 0, 0), XYZ.AxisY, new XYZ(0, 0, -1));
        var ax = Math.Abs(n.X) < 1.0 / 64 && Math.Abs(n.Y) < 1.0 / 64 ? Cross(XYZ.AxisY, n) : Cross(XYZ.AxisZ, n);
        ax = Normalize(ax);
        var ay = Normalize(Cross(n, ax));
        return Linear(ax, ay, n);
    }

    /// <summary>
    /// Bloque → espacio del contenedor de una inserción: quita el punto base, escala, gira, desplaza al punto de
    /// inserción (que está en el OCS de la inserción) y pasa ese OCS a mundo. Con filas y columnas (MINSERT) desplaza
    /// además a la celda indicada.
    /// </summary>
    public static Placement OfInsert(Insert insert, int row = 0, int column = 0)
    {
        var basePoint = insert.Block?.BlockEntity?.BasePoint ?? XYZ.Zero;
        var (sin, cos) = Math.SinCos(insert.Rotation);
        var sx = insert.XScale == 0 ? 1 : insert.XScale;
        var sy = insert.YScale == 0 ? 1 : insert.YScale;
        var sz = insert.ZScale == 0 ? 1 : insert.ZScale;
        var cell = new XYZ(column * insert.ColumnSpacing, row * insert.RowSpacing, 0);
        // Rz · (celda + S · (p - base)) + punto de inserción
        var local = Translation(insert.InsertPoint)
            .Then(Linear(new XYZ(cos, sin, 0), new XYZ(-sin, cos, 0), XYZ.AxisZ))
            .Then(Translation(cell))
            .Then(Linear(new XYZ(sx, 0, 0), new XYZ(0, sy, 0), new XYZ(0, 0, sz)))
            .Then(Translation(new XYZ(-basePoint.X, -basePoint.Y, -basePoint.Z)));
        return Ocs(insert.Normal).Then(local);
    }

    /// <summary>Todas las celdas de una inserción (una sola salvo en MINSERT).</summary>
    public static IEnumerable<Placement> CellsOf(Insert insert)
    {
        var rows = Math.Clamp(insert.RowCount, (ushort)1, (ushort)1000);
        var columns = Math.Clamp(insert.ColumnCount, (ushort)1, (ushort)1000);
        for (var r = 0; r < rows; r++)
            for (var c = 0; c < columns; c++)
                yield return OfInsert(insert, r, c);
    }

    /// <summary>
    /// Cómo se ve en planta (XY del mundo) un plano local cuyos ejes son X e Y de esta transformación: si es una
    /// semejanza (ejes perpendiculares del mismo largo), su escala y si invierte el sentido de giro. null si deforma
    /// (escala no uniforme o plano inclinado): un círculo se vería como elipse.
    /// </summary>
    public (double scale, bool mirrored, double rotation)? PlanSimilarity(double tolerance = 1e-3)
    {
        var u = new Vec2(_x.X, _x.Y);
        var v = new Vec2(_y.X, _y.Y);
        var lu = u.Length;
        var lv = v.Length;
        if (lu < 1e-12 || lv < 1e-12) return null;
        if (Math.Abs(lu - lv) > tolerance * Math.Max(lu, lv)) return null;
        if (Math.Abs(Vec2.Dot(u, v)) > tolerance * lu * lv) return null;
        return (lu, Vec2.Cross(u, v) < 0, Math.Atan2(u.Y, u.X));
    }

    private static XYZ Cross(XYZ a, XYZ b) => new(a.Y * b.Z - a.Z * b.Y, a.Z * b.X - a.X * b.Z, a.X * b.Y - a.Y * b.X);

    private static XYZ Normalize(XYZ v)
    {
        var l = Math.Sqrt(v.X * v.X + v.Y * v.Y + v.Z * v.Z);
        return l > 0 ? new XYZ(v.X / l, v.Y / l, v.Z / l) : v;
    }
}
