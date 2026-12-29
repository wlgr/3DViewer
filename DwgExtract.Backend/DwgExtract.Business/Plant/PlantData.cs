using System.Globalization;
using DwgExtract.Business.Plant.Sqlite;

namespace DwgExtract.Business.Plant;

/// <summary>Una propiedad de un objeto de Plant: columna de una tabla de su cadena de clases y su valor (vacío = sin valor).</summary>
public sealed record PlantProperty(string Table, string Column, string Label, string Value);

/// <summary>Objeto de Plant 3D enlazado a una entidad del DWG.</summary>
public sealed record PlantObject(long Id, string Handle, string ClassName, string? DisplayClass, IReadOnlyList<PlantProperty> Properties)
{
    /// <summary>Valor no vacío de una columna (la tabla más específica gana).</summary>
    public string? Get(string column) =>
        Properties.LastOrDefault(p => p.Column.Equals(column, StringComparison.OrdinalIgnoreCase) && p.Value.Length > 0)?.Value;
}

/// <summary>Relaciones oficiales de una línea de Plant (extremos y elementos en línea, como handles del DWG).</summary>
public sealed record PlantLineRelations(
    IReadOnlyList<string> Start,
    IReadOnlyList<string> End,
    IReadOnlyList<string> Inline,
    IReadOnlyList<string> Nozzles,
    PlantObject? LineGroup);

/// <summary>
/// Caché de datos de Plant 3D que viaja dentro del DWG (diccionario Autodesk_PNP → PNP_CACHEBLOB2: un SQLite comprimido).
/// PnPDataLinks enlaza cada handle del DWG con su fila: <c>RowId</c> es el PnPID del objeto. Los datos de un objeto
/// están repartidos en la cadena de herencia de su clase (PnPTables.BaseTable), p. ej. Primary → PipeLines → Lines →
/// EngineeringItems → PnPBase.
/// </summary>
public sealed class PlantData
{
    private const string RootTable = "PnPBase";
    private static readonly HashSet<string> SkippedColumns = new(["PnPID", "AcquisitionProperties", "FlagValue"], StringComparer.OrdinalIgnoreCase);

    private readonly SqliteDatabase _db;
    private readonly Dictionary<string, long> _idByHandle = new(StringComparer.OrdinalIgnoreCase);
    private readonly Dictionary<long, string> _handleById = [];
    private readonly Dictionary<long, string> _classById = [];
    private readonly Dictionary<string, string> _baseTable = new(StringComparer.OrdinalIgnoreCase);
    private readonly HashSet<(string Table, string Column)> _hidden = [];
    private readonly Dictionary<(string Table, string Column), string> _labels = [];
    private readonly Dictionary<string, Dictionary<long, IReadOnlyDictionary<string, object?>>> _rows = new(StringComparer.OrdinalIgnoreCase);
    private readonly Dictionary<long, PlantObject?> _objects = [];

    internal PlantData(SqliteDatabase db)
    {
        _db = db;
        foreach (var link in Rows("PnPDataLinks"))
        {
            if (AsLong(link, "RowId") is not { } id || AsLong(link, "DwgHandleLow") is not { } low) continue;
            var handle = (((AsLong(link, "DwgHandleHigh") ?? 0) << 32) | (low & 0xFFFFFFFF)).ToString("X");
            _idByHandle.TryAdd(handle, id);
            _handleById.TryAdd(id, handle);
        }
        foreach (var row in Rows(RootTable))
            if (AsLong(row, "PnPID") is { } id && AsString(row, "PnPClassName") is { Length: > 0 } cls) _classById[id] = cls;
        foreach (var row in Rows("PnPTables"))
            if (AsString(row, "TableName") is { } table && AsString(row, "BaseTable") is { Length: > 0 } baseTable) _baseTable[table] = baseTable;
        foreach (var row in Rows("PnPProperties"))
            if (IsTrue(row, "IsSystem") && AsString(row, "TableName") is { } t && AsString(row, "PropertyName") is { } c) _hidden.Add((t, c));
        foreach (var row in Rows("PnPColumnAttributes"))
        {
            if (AsString(row, "TableName") is not { } t || AsString(row, "ColumnName") is not { } c) continue;
            switch (AsString(row, "AttributeName")?.ToUpperInvariant())
            {
                case "DISPLAYNAME" when AsString(row, "AttributeValue") is { Length: > 0 } label: _labels[(t, c)] = label; break;
                case "ISHIDDEN" when IsTrue(row, "AttributeValue"): _hidden.Add((t, c)); break;
            }
        }
    }

    public int LinkCount => _idByHandle.Count;

    public PlantObject? ByHandle(string handle) => _idByHandle.TryGetValue(handle, out var id) ? ById(id) : null;

    public PlantLineRelations? LineRelations(string handle)
    {
        if (!_idByHandle.TryGetValue(handle, out var line)) return null;
        var group = Related("PipeLineGroupRelationship", "PipeLine", line, "PipeLineGroup").FirstOrDefault();
        return new PlantLineRelations(
            Handles("LineStartAsset", "Line", line, "Asset"),
            Handles("LineEndAsset", "Line", line, "Asset"),
            Handles("LineInlineAsset", "Line", line, "Asset"),
            Handles("LineNozzle", "Line", line, "Nozzle"),
            group is { } g ? ById(g) : null);
    }

    /// <summary>Equipo dueño de un objeto (p. ej. de una boquilla) según AssetOwnership, como handle; null si no tiene.</summary>
    public string? OwnerOf(string handle) =>
        _idByHandle.TryGetValue(handle, out var id)
            ? Related("AssetOwnership", "Owned", id, "Owner").Select(owner => _handleById.GetValueOrDefault(owner)).FirstOrDefault(h => h is not null)
            : null;

    /// <summary>La clase del objeto, o alguna de las que hereda, se llama así (p. ej. "Nozzles" para una FlangedNozzle).</summary>
    public bool IsA(string handle, string table)
    {
        if (!_idByHandle.TryGetValue(handle, out var id) || !_classById.TryGetValue(id, out var cls)) return false;
        var depth = 0;
        for (string? t = cls; t is not null && !t.Equals(RootTable, StringComparison.OrdinalIgnoreCase) && depth++ < 32; t = _baseTable.GetValueOrDefault(t))
            if (t.Equals(table, StringComparison.OrdinalIgnoreCase)) return true;
        return false;
    }

    private PlantObject? ById(long id)
    {
        if (_objects.TryGetValue(id, out var cached)) return cached;
        PlantObject? result = null;
        if (_classById.TryGetValue(id, out var cls))
        {
            // De lo general (PnPBase excluida) a lo específico, como las muestra Plant
            var chain = new List<string>();
            for (string? t = cls; t is not null && !t.Equals(RootTable, StringComparison.OrdinalIgnoreCase) && chain.Count < 32; t = _baseTable.GetValueOrDefault(t))
                chain.Insert(0, t);
            var properties = new List<PlantProperty>();
            foreach (var table in chain.Where(_db.HasTable))
            {
                var row = RowsById(table).GetValueOrDefault(id);
                foreach (var column in _db.ColumnsOf(table))
                {
                    if (SkippedColumns.Contains(column) || _hidden.Contains((table, column))) continue;
                    properties.Add(new PlantProperty(table, column, _labels.GetValueOrDefault((table, column)) ?? Humanize(column), Format(row?.GetValueOrDefault(column))));
                }
            }
            var display = properties.LastOrDefault(p => p.Column.Equals("ClassName", StringComparison.OrdinalIgnoreCase) && p.Value.Length > 0)?.Value;
            result = new PlantObject(id, _handleById.GetValueOrDefault(id) ?? "", cls, display, properties);
        }
        _objects[id] = result;
        return result;
    }

    private IReadOnlyList<string> Handles(string table, string ownColumn, long id, string otherColumn) =>
        Related(table, ownColumn, id, otherColumn).Select(other => _handleById.GetValueOrDefault(other)).OfType<string>().ToList();

    private IEnumerable<long> Related(string table, string ownColumn, long id, string otherColumn) =>
        _db.HasTable(table)
            ? RowsById(table).Values.Where(r => AsLong(r, ownColumn) == id).Select(r => AsLong(r, otherColumn)).OfType<long>()
            : [];

    private Dictionary<long, IReadOnlyDictionary<string, object?>> RowsById(string table)
    {
        if (_rows.TryGetValue(table, out var rows)) return rows;
        rows = [];
        foreach (var row in _db.ReadTable(table))
            if (AsLong(row, "PnPID") is { } id) rows.TryAdd(id, row);
        return _rows[table] = rows;
    }

    private IEnumerable<IReadOnlyDictionary<string, object?>> Rows(string table) => _db.HasTable(table) ? _db.ReadTable(table) : [];

    private static long? AsLong(IReadOnlyDictionary<string, object?> row, string column) => row.GetValueOrDefault(column) switch
    {
        long l => l,
        double d => (long)d,
        string s when long.TryParse(s, NumberStyles.Integer, CultureInfo.InvariantCulture, out var l) => l,
        _ => null,
    };

    private static string? AsString(IReadOnlyDictionary<string, object?> row, string column) => row.GetValueOrDefault(column) switch
    {
        null or byte[] => null,
        var v => Convert.ToString(v, CultureInfo.InvariantCulture),
    };

    private static bool IsTrue(IReadOnlyDictionary<string, object?> row, string column) => row.GetValueOrDefault(column) switch
    {
        long l => l != 0,
        string s => s.Equals("true", StringComparison.OrdinalIgnoreCase) || s == "1",
        _ => false,
    };

    private static string Format(object? value) => value switch
    {
        null or byte[] => "",
        double d => d.ToString("G", CultureInfo.InvariantCulture),
        var v => Convert.ToString(v, CultureInfo.InvariantCulture)?.Trim() ?? "",
    };

    /// <summary>"DesignPressure" → "Design Pressure" cuando Plant no trae nombre visible.</summary>
    private static string Humanize(string column) =>
        string.Concat(column.Select((c, i) => i > 0 && char.IsUpper(c) && !char.IsUpper(column[i - 1]) ? " " + c : c.ToString()));
}
