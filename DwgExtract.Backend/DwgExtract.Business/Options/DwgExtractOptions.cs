namespace DwgExtract.Business.Options;

/// <summary>Parámetros de extracción (sección "DwgExtract" de appsettings). Nada depende de un archivo concreto.</summary>
public sealed class DwgExtractOptions
{
    public const string SectionName = "DwgExtract";

    /// <summary>Tamaño máximo de archivo aceptado, en MB.</summary>
    public int MaxUploadMegabytes { get; set; } = 100;

    /// <summary>Minutos que un dibujo sin uso permanece en memoria.</summary>
    public int CacheSlidingMinutes { get; set; } = 240;

    /// <summary>Tolerancia fija de unión de tramos. Si es null se calcula: <see cref="GapToleranceFactor"/> × tamaño mediano de los componentes.</summary>
    public double? GapTolerance { get; set; }

    public double GapToleranceFactor { get; set; } = 1.2;

    /// <summary>Distancia de forma por debajo de la cual la coincidencia es exacta.</summary>
    public double ExactMatchThreshold { get; set; } = 0.05;

    /// <summary>Distancia de forma por debajo de la cual la coincidencia es dudosa (por encima: sin identificar).</summary>
    public double DoubtfulMatchThreshold { get; set; } = 100;

    /// <summary>ObjectName de las clases personalizadas que son líneas de proceso (sus tramos proxy se unen en tuberías).</summary>
    public List<string> PipeObjectNames { get; set; } = ["SLINE"];

    /// <summary>
    /// Las líneas de proceso inteligentes se dibujan en el sentido del flujo (Plant 3D genera sus tramos desde el inicio
    /// de la línea): sus extremos son salida (inicio) y entrada (fin) de los equipos.
    /// </summary>
    public bool PipeObjectsFollowFlow { get; set; } = true;

    /// <summary>Capas cuyos objetos personalizados son etiquetas generadas (sus textos se conservan, no son componentes).</summary>
    public List<string> AnnotationLayers { get; set; } = ["Annotation"];

    /// <summary>Fragmentos de nombre de bloque que identifican etiquetas o estilos, no símbolos.</summary>
    public List<string> LabelBlockPatterns { get; set; } = ["_block", "Style"];

    /// <summary>Regex (sin distinguir mayúsculas) de capas cuyas líneas se sugieren como tubería.</summary>
    public string PipeLayerPattern { get; set; } = "pipe|tuber|line|linea|línea|process|proceso|gas|agua|water|air|aire|vapor|steam|incendio|fire";

    /// <summary>Fracción mínima de extremos de línea que tocan un símbolo, otra línea de la capa o una tubería de otra capa para sugerirla como tubería por su geometría.</summary>
    public double PipeLayerMinConnectedEnds { get; set; } = 0.6;

    /// <summary>Fracción mínima de extremos de línea anclados a la red (tocan un símbolo o una tubería de otra capa) para sugerir la capa como tubería por su geometría.</summary>
    public double PipeLayerMinAnchoredEnds { get; set; } = 0.2;

    /// <summary>Regex (sin distinguir mayúsculas) de capas de instrumentos o señal: se sugieren con rol "signal".</summary>
    public string SignalLayerPattern { get; set; } = "instrument|señal|senal|signal|pneumat|neumat";

    /// <summary>Regex (sin distinguir mayúsculas) de símbolos o clases de Plant que son boquillas de un equipo.</summary>
    public string NozzlePattern { get; set; } = "nozzle|boquilla";

    /// <summary>Regex (sin distinguir mayúsculas) de capas que se sugieren ocultas.</summary>
    public string HiddenLayerPattern { get; set; } = "^defpoints$|noplot|no-plot|title|cajet|border|marco|viewport";

    /// <summary>Diccionario raíz donde Plant 3D guarda sus datos.</summary>
    public string PlantDictionary { get; set; } = "Autodesk_PNP";

    /// <summary>XRecord con la caché de datos de Plant 3D (SQLite comprimido con gzip).</summary>
    public string PlantCacheRecord { get; set; } = "PNP_CACHEBLOB2";

    /// <summary>Aplicaciones de XData que no se muestran como propiedades (datos internos de AutoCAD).</summary>
    public List<string> IgnoredXDataApps { get; set; } = ["ACAD", "AcDbBlockRepETag"];

    /// <summary>Máximo de segmentos por silueta enviada al frontend.</summary>
    public int MaxOutlineSegments { get; set; } = 600;

    /// <summary>
    /// Bloque contenedor por tamaño: su lado mayor es al menos esta fracción del lado mayor del dibujo principal. Un
    /// contenedor no es un componente: su contenido se dibuja como líneas, textos y símbolos sueltos.
    /// </summary>
    public double ContainerBlockMinSpanRatio { get; set; } = 0.25;

    /// <summary>Bloque contenedor por contenido: tiene al menos tantos bloques anidados.</summary>
    public int ContainerBlockMinNestedInserts { get; set; } = 20;

    /// <summary>Bloque contenedor por contenido: tiene al menos tantas entidades (sin contar definiciones de atributo).</summary>
    public int ContainerBlockMinEntities { get; set; } = 5000;

    /// <summary>
    /// Piezas sueltas: un objeto que no cabe en el núcleo del dibujo (percentiles 5–95 de los centros) ampliado este
    /// número de veces su lado mayor por cada lado no cuenta para los extents ni para decidir contenedores.
    /// </summary>
    public double OutlierSpanFactor { get; set; } = 1.0;

    /// <summary>Regex de un tag de equipo en los textos de un PDF: 16V-1001, P-101A, 16VRU-2491…</summary>
    public string PdfTagPattern { get; set; } = @"\d{0,3}[A-Z]{1,5}-\d{3,5}(?:[A-Z](?![A-Z.]))?";

    /// <summary>Un PDF con capas y tags de texto se lee como plano de planta si tiene al menos tantos trazos (o capas de áreas clasificadas).</summary>
    public int PdfPlotPlanMinPaths { get; set; } = 100_000;

    /// <summary>Distancia máxima de un tag al símbolo que nombra en un PDF, en puntos de una hoja de 1224 (tamaño B).</summary>
    public double PdfTagDistance { get; set; } = 25;

    /// <summary>Tamaño mínimo de un símbolo de PDF para recibir un tag de equipo (más pequeño es una válvula o un accesorio), en puntos de una hoja de 1224.</summary>
    public double PdfMinEquipmentSize { get; set; } = 7.5;
}
