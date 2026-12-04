using System.ComponentModel;
using System.Diagnostics;
using System.IO.Compression;
using System.Text;
using System.Xml;
using System.Xml.Linq;

namespace ChatbotApi.Services.Implementations;

public static class DocumentTextExtractor
{
    public const int MaximumBytes = 10 * 1024 * 1024;
    private const int MaximumCharacters = 300_000;
    private static readonly UTF8Encoding StrictUtf8 = new(false, true);

    public static async Task<IReadOnlyList<(int? Page, string Text)>> Extract(IFormFile file, CancellationToken cancellationToken)
    {
        var extension = Path.GetExtension(file.FileName).ToLowerInvariant();
        string[] accepted = extension switch
        {
            ".txt" => ["text/plain"],
            ".csv" => ["text/csv", "application/csv", "application/vnd.ms-excel", "text/plain"],
            ".docx" => ["application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
            ".pdf" => ["application/pdf"],
            ".png" => ["image/png"],
            ".jpg" or ".jpeg" => ["image/jpeg"],
            ".webp" => ["image/webp"],
            _ => []
        };
        if (file.Length is <= 0 or > MaximumBytes || accepted.Length == 0
            || !accepted.Contains(file.ContentType.Split(';')[0], StringComparer.OrdinalIgnoreCase))
            throw new InvalidDataException("Formato o tamaño no admitido. El límite es de 10 MB por archivo.");

        await using var input = file.OpenReadStream();
        byte[] header = new byte[Math.Min(12, (int)file.Length)];
        await input.ReadExactlyAsync(header, cancellationToken);
        input.Position = 0;
        bool valid = extension switch
        {
            ".pdf" => header.AsSpan().StartsWith("%PDF-"u8),
            ".docx" => header.AsSpan().StartsWith(new byte[] { 0x50, 0x4b, 3, 4 }),
            ".png" => header.AsSpan().StartsWith(new byte[] { 137, 80, 78, 71, 13, 10, 26, 10 }),
            ".jpg" or ".jpeg" => header.AsSpan().StartsWith(new byte[] { 255, 216, 255 }),
            ".webp" => header.Length == 12 && header.AsSpan().StartsWith("RIFF"u8) && header.AsSpan()[8..].StartsWith("WEBP"u8),
            _ => true
        };
        if (!valid) throw new InvalidDataException("El contenido no coincide con el formato indicado.");

        string text = extension switch
        {
            ".txt" or ".csv" => await ReadText(input, cancellationToken),
            ".docx" => ReadWord(input),
            _ => await ExtractWithTool(input, extension, cancellationToken)
        };
        if (text.Length > MaximumCharacters || text.Contains('\0'))
            throw new InvalidDataException("El documento supera el límite de texto extraíble o contiene datos inválidos.");

        var pages = extension == ".pdf" ? text.Split('\f') : [text];
        if (pages.Length > 201) throw new InvalidDataException("No se admiten documentos de más de 200 páginas.");
        var fragments = new List<(int?, string)>();
        for (int index = 0; index < pages.Length; index++)
        {
            var page = pages[index].Trim();
            for (int offset = 0; offset < page.Length;)
            {
                int end = Math.Min(offset + 1400, page.Length);
                if (end < page.Length)
                {
                    int space = page.LastIndexOfAny([' ', '\n', '\t'], end - 1, end - offset);
                    if (space > offset + 700) end = space + 1;
                    if (char.IsLowSurrogate(page[end])) end--;
                }
                var fragment = page[offset..end].Trim();
                if (fragment.Length > 0) fragments.Add((extension == ".pdf" ? index + 1 : null, fragment));
                offset = end;
            }
        }
        if (fragments.Count == 0)
            throw new InvalidDataException("No se encontró texto legible en el documento.");
        return fragments;
    }

    private static async Task<string> ReadText(Stream input, CancellationToken cancellationToken)
    {
        using var reader = new StreamReader(input, StrictUtf8, detectEncodingFromByteOrderMarks: false);
        return (await reader.ReadToEndAsync(cancellationToken)).TrimStart('\uFEFF');
    }

    private static string ReadWord(Stream input)
    {
        using var zip = new ZipArchive(input, ZipArchiveMode.Read);
        var part = zip.GetEntry("word/document.xml");
        if (part is null || part.Length > 2_000_000) throw new InvalidDataException("Documento DOCX inválido o demasiado grande.");
        using var xml = XmlReader.Create(part.Open(), new XmlReaderSettings
        {
            CloseInput = true, DtdProcessing = DtdProcessing.Prohibit, MaxCharactersInDocument = 2_000_000
        });
        XNamespace word = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
        return string.Join('\n', XDocument.Load(xml).Descendants(word + "p")
            .Select(paragraph => string.Concat(paragraph.Descendants(word + "t").Select(node => node.Value))));
    }

    private static async Task<string> ExtractWithTool(Stream input, string extension, CancellationToken cancellationToken)
    {
        var folder = Directory.CreateTempSubdirectory("viora-");
        try
        {
            string file = Path.Combine(folder.FullName, $"input{extension}");
            await using (var destination = File.Create(file))
                await input.CopyToAsync(destination, cancellationToken);

            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            timeout.CancelAfter(TimeSpan.FromSeconds(25));
            if (extension != ".pdf") return await Ocr(file, timeout.Token);
            string text = await RunExtractor("pdftotext", ["-enc", "UTF-8", file, "-"], timeout.Token);
            if (!string.IsNullOrWhiteSpace(text)) return text;

            // Scanned PDFs have no text layer. OCR at most ten rasterized pages under the same time budget.
            string prefix = Path.Combine(folder.FullName, "page");
            await RunExtractor("pdftoppm", ["-f", "1", "-l", "11", "-scale-to", "2200", "-png", file, prefix], timeout.Token);
            var pages = Directory.GetFiles(folder.FullName, "page-*.png").Order(StringComparer.Ordinal).ToArray();
            if (pages.Length > 10) throw new InvalidDataException("El OCR de PDF escaneados admite hasta 10 páginas.");
            var result = new StringBuilder();
            foreach (var page in pages)
            {
                result.Append((await Ocr(page, timeout.Token)).Replace('\f', '\n')).Append('\f');
                if (result.Length > MaximumCharacters) throw new InvalidDataException("Demasiado texto extraído.");
            }
            return result.ToString();
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            throw new InvalidDataException("Se agotó el tiempo de procesamiento del documento.");
        }
        catch (Win32Exception)
        {
            throw new NotSupportedException("El servidor no tiene instalado el extractor para este formato.");
        }
        finally
        {
            folder.Delete(recursive: true);
        }
    }

    private static Task<string> Ocr(string path, CancellationToken cancellationToken) =>
        RunExtractor("tesseract", [path, "stdout", "-l", "spa+eng"], cancellationToken);

    private static async Task<string> RunExtractor(string executable, string[] args, CancellationToken cancellationToken)
    {
        var start = new ProcessStartInfo(executable)
        {
            UseShellExecute = false, RedirectStandardOutput = true, RedirectStandardError = true
        };
        foreach (string argument in args) start.ArgumentList.Add(argument);
        using var process = Process.Start(start) ?? throw new NotSupportedException("Extractor no disponible.");
        var discardErrors = process.StandardError.BaseStream.CopyToAsync(Stream.Null, cancellationToken);
        try
        {
            var buffer = new char[4096];
            var text = new StringBuilder();
            int count;
            while ((count = await process.StandardOutput.ReadAsync(buffer.AsMemory(), cancellationToken)) > 0)
            {
                if (text.Length + count > MaximumCharacters) throw new InvalidDataException("Demasiado texto extraído.");
                text.Append(buffer, 0, count);
            }
            await Task.WhenAll(discardErrors, process.WaitForExitAsync(cancellationToken));
            if (process.ExitCode != 0) throw new InvalidDataException("No se pudo extraer texto del archivo.");
            return text.ToString();
        }
        finally
        {
            if (!process.HasExited)
            {
                try { process.Kill(entireProcessTree: true); }
                catch (InvalidOperationException) { }
                await process.WaitForExitAsync();
            }
            try { await discardErrors; }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested) { }
        }
    }
}
