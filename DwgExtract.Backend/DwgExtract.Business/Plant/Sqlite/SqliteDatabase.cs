using System.Buffers.Binary;
using System.Text;

namespace DwgExtract.Business.Plant.Sqlite;

/// <summary>
/// Lector mínimo de solo lectura del formato de archivo SQLite 3 (https://www.sqlite.org/fileformat2.html), sin
/// dependencias: recorre los B-tree de tablas (no usa índices). Alcanza para la caché de Plant 3D que viaja dentro del
/// DWG. Solo UTF-8; las tablas WITHOUT ROWID se rechazan.
/// </summary>
internal sealed class SqliteDatabase
{
    private static readonly byte[] Magic = "SQLite format 3\0"u8.ToArray();
    private const int FileHeaderSize = 100;
    private const byte InteriorTablePage = 0x05;
    private const byte LeafTablePage = 0x0D;

    private readonly byte[] _data;
    private readonly int _pageSize;
    private readonly int _usableSize;
    private readonly Dictionary<string, TableSchema> _tables = new(StringComparer.OrdinalIgnoreCase);

    public SqliteDatabase(byte[] data)
    {
        if (data.Length < FileHeaderSize || !data.AsSpan(0, Magic.Length).SequenceEqual(Magic))
            throw new InvalidDataException("No es un archivo SQLite 3.");
        var pageSize = BinaryPrimitives.ReadUInt16BigEndian(data.AsSpan(16));
        _pageSize = pageSize == 1 ? 65536 : pageSize;
        _usableSize = _pageSize - data[20];
        var encoding = BinaryPrimitives.ReadUInt32BigEndian(data.AsSpan(56));
        if (encoding is not (0 or 1)) throw new NotSupportedException($"Codificación de texto SQLite no soportada ({encoding}); solo UTF-8.");
        _data = data;

        // sqlite_master: type, name, tbl_name, rootpage, sql
        foreach (var (_, values) in ReadBTree(1))
        {
            if (values.Count < 5 || values[0] as string != "table" || values[1] is not string name || values[4] is not string sql) continue;
            _tables[name] = TableSchema.Parse(name, sql, Convert.ToInt32(values[3]));
        }
    }

    public IReadOnlyCollection<string> Tables => _tables.Keys;

    public bool HasTable(string name) => _tables.ContainsKey(name);

    public IReadOnlyList<string> ColumnsOf(string table) =>
        _tables.TryGetValue(table, out var schema) ? schema.Columns : throw new KeyNotFoundException($"La tabla {table} no existe.");

    /// <summary>Filas de la tabla como columna → valor (long, double, string, byte[] o null).</summary>
    public IEnumerable<IReadOnlyDictionary<string, object?>> ReadTable(string table)
    {
        if (!_tables.TryGetValue(table, out var schema)) throw new KeyNotFoundException($"La tabla {table} no existe.");
        if (schema.WithoutRowId) throw new NotSupportedException($"La tabla {table} es WITHOUT ROWID.");
        foreach (var (rowId, values) in ReadBTree(schema.RootPage))
        {
            var row = new Dictionary<string, object?>(schema.Columns.Count, StringComparer.OrdinalIgnoreCase);
            for (var i = 0; i < schema.Columns.Count; i++)
                row[schema.Columns[i]] = i == schema.RowIdAlias ? rowId : i < values.Count ? values[i] : null; // filas viejas tras ADD COLUMN
            yield return row;
        }
    }

    private IEnumerable<(long RowId, List<object?> Values)> ReadBTree(int rootPage)
    {
        var pending = new Stack<int>();
        pending.Push(rootPage);
        var visited = new HashSet<int>();
        while (pending.Count > 0)
        {
            var page = pending.Pop();
            if (!visited.Add(page)) throw new InvalidDataException($"Ciclo en el B-tree (página {page}).");
            var pageStart = PageOffset(page);
            var header = pageStart + (page == 1 ? FileHeaderSize : 0);
            var type = _data[header];
            var cellCount = BinaryPrimitives.ReadUInt16BigEndian(_data.AsSpan(header + 3));
            var pointers = header + (type == InteriorTablePage ? 12 : 8);

            if (type == InteriorTablePage)
            {
                // Hijos de derecha a izquierda en la pila para devolver las filas en orden de rowid
                pending.Push((int)BinaryPrimitives.ReadUInt32BigEndian(_data.AsSpan(header + 8)));
                for (var i = cellCount - 1; i >= 0; i--)
                {
                    var cell = pageStart + BinaryPrimitives.ReadUInt16BigEndian(_data.AsSpan(pointers + 2 * i));
                    pending.Push((int)BinaryPrimitives.ReadUInt32BigEndian(_data.AsSpan(cell)));
                }
            }
            else if (type == LeafTablePage)
            {
                for (var i = 0; i < cellCount; i++)
                {
                    var cell = pageStart + BinaryPrimitives.ReadUInt16BigEndian(_data.AsSpan(pointers + 2 * i));
                    var payloadSize = ReadVarint(cell, out var n1);
                    var rowId = ReadVarint(cell + n1, out var n2);
                    yield return (rowId, ParseRecord(ReadPayload(cell + n1 + n2, payloadSize)));
                }
            }
            else
            {
                throw new InvalidDataException($"Página {page}: tipo de B-tree {type:X2} inesperado en una tabla.");
            }
        }
    }

    /// <summary>Carga útil de una celda de hoja de tabla, juntando las páginas de overflow si las hay.</summary>
    private byte[] ReadPayload(int offset, long payloadSize)
    {
        var maxLocal = _usableSize - 35;
        if (payloadSize <= maxLocal) return _data.AsSpan(offset, (int)payloadSize).ToArray();

        var minLocal = (_usableSize - 12) * 32 / 255 - 23;
        var k = minLocal + (int)((payloadSize - minLocal) % (_usableSize - 4));
        var local = k <= maxLocal ? k : minLocal;

        var payload = new byte[payloadSize];
        _data.AsSpan(offset, local).CopyTo(payload);
        var written = local;
        var next = (int)BinaryPrimitives.ReadUInt32BigEndian(_data.AsSpan(offset + local));
        while (written < payloadSize)
        {
            if (next == 0) throw new InvalidDataException("Cadena de overflow incompleta.");
            var pageStart = PageOffset(next);
            var chunk = (int)Math.Min(_usableSize - 4, payloadSize - written);
            _data.AsSpan(pageStart + 4, chunk).CopyTo(payload.AsSpan(written));
            written += chunk;
            next = (int)BinaryPrimitives.ReadUInt32BigEndian(_data.AsSpan(pageStart));
        }
        return payload;
    }

    private static List<object?> ParseRecord(byte[] record)
    {
        var headerSize = ReadVarint(record, 0, out var n);
        var types = new List<long>();
        for (var p = n; p < headerSize;)
        {
            types.Add(ReadVarint(record, p, out var m));
            p += m;
        }

        var values = new List<object?>(types.Count);
        var offset = (int)headerSize;
        foreach (var type in types)
        {
            switch (type)
            {
                case 0: values.Add(null); break;
                case >= 1 and <= 6:
                    var size = type switch { 1 => 1, 2 => 2, 3 => 3, 4 => 4, 5 => 6, _ => 8 };
                    values.Add(ReadSigned(record.AsSpan(offset, size)));
                    offset += size;
                    break;
                case 7:
                    values.Add(BitConverter.Int64BitsToDouble(BinaryPrimitives.ReadInt64BigEndian(record.AsSpan(offset))));
                    offset += 8;
                    break;
                case 8: values.Add(0L); break;
                case 9: values.Add(1L); break;
                case >= 12 when type % 2 == 0:
                    var blob = (int)(type - 12) / 2;
                    values.Add(record.AsSpan(offset, blob).ToArray());
                    offset += blob;
                    break;
                case >= 13:
                    var text = (int)(type - 13) / 2;
                    values.Add(Encoding.UTF8.GetString(record, offset, text));
                    offset += text;
                    break;
                default: throw new InvalidDataException($"Tipo serie SQLite reservado ({type}).");
            }
        }
        return values;
    }

    private static long ReadSigned(ReadOnlySpan<byte> bytes)
    {
        long value = (sbyte)bytes[0]; // extensión de signo desde el byte más significativo
        for (var i = 1; i < bytes.Length; i++) value = (value << 8) | bytes[i];
        return value;
    }

    private long ReadVarint(int offset, out int length) => ReadVarint(_data, offset, out length);

    /// <summary>Varint de SQLite: hasta 9 bytes, big-endian, 7 bits por byte salvo el noveno (8 bits).</summary>
    internal static long ReadVarint(byte[] data, int offset, out int length)
    {
        long value = 0;
        for (var i = 0; i < 8; i++)
        {
            var b = data[offset + i];
            value = (value << 7) | (long)(b & 0x7F);
            if ((b & 0x80) == 0)
            {
                length = i + 1;
                return value;
            }
        }
        length = 9;
        return (value << 8) | data[offset + 8];
    }

    private int PageOffset(int page)
    {
        var offset = (long)(page - 1) * _pageSize;
        if (page < 1 || offset + _pageSize > _data.Length) throw new InvalidDataException($"Página {page} fuera del archivo.");
        return (int)offset;
    }

    /// <summary>Columnas de una tabla a partir de su CREATE TABLE.</summary>
    private sealed record TableSchema(string Name, int RootPage, IReadOnlyList<string> Columns, int RowIdAlias, bool WithoutRowId)
    {
        private static readonly string[] ConstraintKeywords = ["CONSTRAINT", "PRIMARY", "UNIQUE", "CHECK", "FOREIGN"];

        public static TableSchema Parse(string name, string sql, int rootPage)
        {
            var open = sql.IndexOf('(');
            var close = sql.LastIndexOf(')');
            if (open < 0 || close <= open) return new TableSchema(name, rootPage, [], -1, false);
            var withoutRowId = sql[(close + 1)..].Contains("WITHOUT", StringComparison.OrdinalIgnoreCase);

            var columns = new List<string>();
            var types = new List<string>();
            var inlinePk = new List<int>();
            var tablePk = new List<string>();
            foreach (var definition in SplitTopLevel(sql[(open + 1)..close]))
            {
                var def = definition.Trim();
                if (def.Length == 0) continue;
                var first = ReadIdentifier(def, out var rest);
                if (ConstraintKeywords.Contains(first, StringComparer.OrdinalIgnoreCase) && !IsQuoted(def))
                {
                    if (def.Contains("PRIMARY", StringComparison.OrdinalIgnoreCase) && def.IndexOf('(') is var p and >= 0)
                        tablePk.AddRange(SplitTopLevel(def[(p + 1)..def.LastIndexOf(')')]).Select(c => ReadIdentifier(c.Trim(), out _)));
                    continue;
                }
                columns.Add(first);
                // Tipo declarado: lo que sigue al nombre hasta la primera restricción de columna
                var type = string.Join(' ', rest.Split(' ', StringSplitOptions.RemoveEmptyEntries)
                    .TakeWhile(w => !IsColumnConstraint(w)));
                types.Add(type.Trim());
                if (rest.Contains("PRIMARY KEY", StringComparison.OrdinalIgnoreCase)) inlinePk.Add(columns.Count - 1);
            }

            var pk = inlinePk.Count > 0 ? inlinePk : tablePk.Select(c => columns.FindIndex(x => x.Equals(c, StringComparison.OrdinalIgnoreCase))).ToList();
            var alias = !withoutRowId && pk.Count == 1 && pk[0] >= 0 && types[pk[0]].Equals("INTEGER", StringComparison.OrdinalIgnoreCase) ? pk[0] : -1;
            return new TableSchema(name, rootPage, columns, alias, withoutRowId);
        }

        private static bool IsColumnConstraint(string word) =>
            word.ToUpperInvariant() is "CONSTRAINT" or "PRIMARY" or "NOT" or "NULL" or "UNIQUE" or "CHECK" or "DEFAULT" or "COLLATE" or "REFERENCES" or "GENERATED" or "AS";

        private static bool IsQuoted(string def) => def[0] is '"' or '`' or '[' or '\'';

        /// <summary>Primer identificador (con o sin comillas) y el resto del texto.</summary>
        private static string ReadIdentifier(string text, out string rest)
        {
            if (text.Length > 0 && (text[0] is '"' or '`' or '[' or '\''))
            {
                var closing = text[0] == '[' ? ']' : text[0];
                var end = text.IndexOf(closing, 1);
                if (end < 0) end = text.Length - 1;
                rest = text[(end + 1)..];
                return text[1..end];
            }
            var space = text.IndexOfAny([' ', '\t', '\n', '\r', '(']);
            rest = space < 0 ? "" : text[space..];
            return space < 0 ? text : text[..space];
        }

        /// <summary>Separa por comas de primer nivel (fuera de paréntesis y comillas).</summary>
        private static IEnumerable<string> SplitTopLevel(string text)
        {
            var depth = 0;
            char? quote = null;
            var start = 0;
            for (var i = 0; i < text.Length; i++)
            {
                var c = text[i];
                if (quote is not null)
                {
                    if (c == quote) quote = null;
                    continue;
                }
                switch (c)
                {
                    case '"' or '`' or '\'': quote = c; break;
                    case '[': quote = ']'; break;
                    case '(': depth++; break;
                    case ')': depth--; break;
                    case ',' when depth == 0:
                        yield return text[start..i];
                        start = i + 1;
                        break;
                }
            }
            yield return text[start..];
        }
    }
}
