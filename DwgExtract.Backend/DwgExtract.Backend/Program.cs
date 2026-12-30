using DwgExtract.Backend.Endpoints;
using DwgExtract.Business;
using DwgExtract.Business.Options;
using Microsoft.AspNetCore.Http.Features;

var builder = WebApplication.CreateBuilder(args);

#if WINDOWS
builder.Services.AddSingleton<DwgExtract.Business.Abstractions.ITextRecognizer, DwgExtract.Ocr.Windows.WindowsTextRecognizer>();
#endif
builder.Services.AddDwgExtractBusiness(builder.Configuration);
builder.Services.AddProblemDetails();
builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen();

// Límite de subida (DwgExtract:MaxUploadMegabytes), con margen para el resto del multipart
var maxUploadBytes = (builder.Configuration.GetValue<int?>($"{DwgExtractOptions.SectionName}:MaxUploadMegabytes") ?? 100) * 1024L * 1024L;
builder.Services.Configure<FormOptions>(o => o.MultipartBodyLengthLimit = maxUploadBytes + 1024 * 1024);
builder.WebHost.ConfigureKestrel(o => o.Limits.MaxRequestBodySize = maxUploadBytes + 1024 * 1024);

const string FrontendCors = "frontend";
var allowedOrigins = builder.Configuration.GetSection("Cors:AllowedOrigins").Get<string[]>() ?? ["http://localhost:4200"];
builder.Services.AddCors(o => o.AddPolicy(FrontendCors, p =>
{
    // En desarrollo, cualquier puerto de localhost (ng serve cambia de puerto si el 4200 está ocupado)
    if (builder.Environment.IsDevelopment())
        p.SetIsOriginAllowed(origin => Uri.TryCreate(origin, UriKind.Absolute, out var uri) && uri.IsLoopback);
    else
        p.WithOrigins(allowedOrigins);
    p.AllowAnyHeader().AllowAnyMethod();
}));

var app = builder.Build();

app.UseExceptionHandler();
if (app.Environment.IsDevelopment())
{
    app.UseSwagger();
    app.UseSwaggerUI();
}
else
{
    app.UseHttpsRedirection();
}

app.UseCors(FrontendCors);
app.MapDrawingEndpoints();

app.Run();
