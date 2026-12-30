using System.Text.RegularExpressions;

namespace DwgExtract.Business.Reading.Pdf;

/// <summary>
/// Tags de equipo dentro de un renglón leído por OCR. Las letras de trazo confunden 1 con l o I y 0 con O, y dejan espacios
/// después del primer dígito ("1 6V-lOOl"): se corrigen solo si el resultado es un tag, para no alterar las notas.
/// </summary>
public static class TagText
{
    public static IReadOnlyList<string> Find(string text, Regex tag)
    {
        var result = new List<string>();
        foreach (var part in Compact(text).Split('/', StringSplitOptions.RemoveEmptyEntries))
        {
            // Lista abreviada: 16P-3545/46/47
            if (result.Count > 0 && Regex.IsMatch(part, @"^\d{1,3}$") && Regex.IsMatch(result[^1], @"\d$"))
            {
                result.Add(result[^1][..^part.Length] + part);
                continue;
            }
            // …o por su letra: AP-7403A/B/C/D
            if (result.Count > 0 && part.Length == 1 && char.IsLetter(part[0]))
            {
                var number = result[^1].TrimEnd([.. "ABCDEFGHIJKLMNOPQRSTUVWXYZ"]);
                // "AF-7402/C/D": el primero es solo el número común, no otro equipo
                if (result.Count == 1 && number == result[0]) result.Clear();
                result.Add(number + part);
                continue;
            }
            var match = tag.Match(part);
            if (!match.Success) match = tag.Match(Fix(part));
            if (match.Success && !result.Contains(match.Value)) result.Add(match.Value);
        }
        return result;
    }

    /// <summary>El renglón con sus tags corregidos: "1 6V-lOOl" → "16V-1001"; si no es una lista de tags, igual.</summary>
    public static string Clean(string text, Regex tag)
    {
        var parts = Compact(text).Split('/', StringSplitOptions.RemoveEmptyEntries);
        var tags = Find(text, tag);
        return parts.Length > 0 && tags.Count == parts.Length && parts.Select((p, i) => p.Length - tags[i].Length).All(extra => extra <= 1)
            ? string.Join("/", tags)
            : text.Trim();
    }

    /// <summary>
    /// Corrige los tags mal leídos con los demás del plano: el mismo equipo suele aparecer varias veces (en el diagrama y en
    /// la lista de equipos). Un número que solo corresponde a un tag bien formado toma ese tag: "IN-1002" → "16V-1002".
    /// Los bien formados empiezan como la mayoría.
    /// </summary>
    public static void Repair(List<PlanText> texts, Regex tag)
    {
        var all = texts.SelectMany(t => Find(t.Text, tag)).ToList();
        var prefix = all.Select(t => string.Concat(t.TakeWhile(char.IsDigit))).GroupBy(p => p).OrderByDescending(g => g.Count()).FirstOrDefault();
        if (prefix is null || prefix.Count() < 0.5 * all.Count) return;
        bool WellFormed(string t) => string.Concat(t.TakeWhile(char.IsDigit)) == prefix.Key;
        var byNumber = all.Where(WellFormed).Distinct().ToLookup(t => t[(t.IndexOf('-') + 1)..]);
        // Una V leída como IN, si el mismo número existe con V: "16IN-1002" → "16V-1002"
        for (var i = 0; i < texts.Count; i++)
            if (Find(texts[i].Text, tag) is [var one] && one.StartsWith(prefix.Key + "IN-") && one.Replace("IN-", "V-") is var fixedTag && all.Contains(fixedTag))
                texts[i] = texts[i] with { Text = fixedTag };

        for (var i = 0; i < texts.Count; i++)
        {
            var found = Find(texts[i].Text, tag);
            // Perdió el comienzo del número: 6V-1501 con los demás en 16
            if (found is [var cut] && prefix.Key.Length > 0 && string.Concat(cut.TakeWhile(char.IsDigit)) is { Length: > 0 } digits && digits != prefix.Key && prefix.Key.EndsWith(digits))
            {
                texts[i] = texts[i] with { Text = prefix.Key + cut[digits.Length..] };
                continue;
            }
            var match = Regex.Match(Compact(texts[i].Text), @"-(\d{3,5}[A-Z]?)$");
            if (match.Success && found.Count <= 1 && !found.Any(WellFormed) && match.Index <= 6 && byNumber[match.Groups[1].Value].ToList() is [var known])
                texts[i] = texts[i] with { Text = known };
        }
    }

    private static string Compact(string text) =>
        Regex.Replace(text.ToUpperInvariant(), @"\s+", "").Replace('—', '-').Replace('–', '-').Replace('¯', '-').Replace(@"\/", "V");

    private static string Fix(string part)
    {
        part = Regex.Replace(part, @"^(\d{2})[1I](?=-\d)", "$1T");
        part = part.Replace("1)", "P").Replace('?', 'P').Replace("1<", "K");
        part = Regex.Replace(part, @"(?<=[-\dLIO])[LI]|[LI](?=\d)", "1");
        return Regex.Replace(part, @"(?<=[-\d])O|O(?=\d)", "0");
    }
}
