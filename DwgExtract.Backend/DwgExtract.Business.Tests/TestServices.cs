using DwgExtract.Business;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace DwgExtract.Business.Tests;

internal static class TestServices
{
    public static ServiceProvider Create(Dictionary<string, string?>? settings = null)
    {
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(settings ?? []).Build();
        return new ServiceCollection().AddDwgExtractBusiness(configuration).BuildServiceProvider();
    }

    /// <summary>Busca un archivo subiendo desde la carpeta de salida (el DWG de prueba vive en la raíz del repositorio).</summary>
    public static string? FindUpwards(string fileName)
    {
        for (var dir = new DirectoryInfo(AppContext.BaseDirectory); dir is not null; dir = dir.Parent)
        {
            var candidate = Path.Combine(dir.FullName, fileName);
            if (File.Exists(candidate)) return candidate;
        }
        return null;
    }
}
