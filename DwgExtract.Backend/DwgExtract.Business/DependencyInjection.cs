using DwgExtract.Business.Abstractions;
using DwgExtract.Business.Handlers;
using DwgExtract.Business.Matching;
using DwgExtract.Business.Options;
using DwgExtract.Business.Plant;
using DwgExtract.Business.Reading;
using DwgExtract.Business.Repositories;
using DwgExtract.Business.Services;
using DwgExtract.Business.Topology;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace DwgExtract.Business;

public static class DependencyInjection
{
    public static IServiceCollection AddDwgExtractBusiness(this IServiceCollection services, IConfiguration configuration)
    {
        services.Configure<DwgExtractOptions>(configuration.GetSection(DwgExtractOptions.SectionName));
        services.AddMemoryCache();

        services.AddSingleton<IDwgReader, AcadSharpDwgReader>();

        // Handlers: se evalúan por prioridad; para un producto nuevo (MEP, Civil 3D…) basta con registrar otro
        services.AddSingleton<IEntityHandler, PipeObjectHandler>();
        services.AddSingleton<IEntityHandler, InsertHandler>();
        services.AddSingleton<IEntityHandler, LineworkHandler>();
        services.AddSingleton<IEntityHandler, TextHandler>();
        services.AddSingleton<IEntityHandler, FlowArrowHandler>();
        services.AddSingleton<IEntityHandler, ProxyObjectHandler>();

        services.AddSingleton<IPlantDataReader, PlantDataReader>();
        services.AddSingleton<IPipeJoiner, PipeJoiner>();
        services.AddSingleton<IConnectivityService, ConnectivityService>();
        services.AddSingleton<IPipeLayerDetector, PipeLayerDetector>();
        services.AddSingleton<ILooseSymbolDetector, LooseSymbolDetector>();
        services.AddSingleton<ISymbolMatcher, SymbolMatcher>();
        services.AddSingleton<IComponentGrouper, ComponentGrouper>();
        services.AddSingleton<INozzleResolver, NozzleResolver>();
        services.AddSingleton<IPropertySheetBuilder, PropertySheetBuilder>();
        services.AddSingleton<IContainerBlockDetector, ContainerBlockDetector>();
        services.AddSingleton<ISceneBuilder, SceneBuilder>();

        services.AddSingleton<IDrawingRepository, InMemoryDrawingRepository>();
        services.AddSingleton<IFigureAssignmentRepository, InMemoryFigureAssignmentRepository>();

        services.AddSingleton<IDrawingService, DrawingService>();
        services.AddSingleton<IFigureAssignmentService, FigureAssignmentService>();
        return services;
    }
}
