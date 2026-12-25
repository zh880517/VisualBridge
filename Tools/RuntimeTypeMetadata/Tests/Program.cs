using System.Diagnostics;
using System.Security.Cryptography;
using VisualBridge.RuntimeTypeMetadata;

if (args.Length != 2) throw new ArgumentException("Expected fixture assembly and output directory.");
var output = args[1];
Directory.CreateDirectory(output);
var generator = new MetadataGenerator();
var first = generator.Generate(args[0], output);
var bytes = first.ToDictionary(path => path, File.ReadAllBytes);
generator.Generate(args[0], output);
foreach (var pair in bytes)
{
    if (!pair.Value.SequenceEqual(File.ReadAllBytes(pair.Key))) throw new InvalidOperationException("Generator output is not deterministic.");
}
if (first.Count == 0) throw new InvalidOperationException("Generator emitted no metadata.");
Console.WriteLine($"Generated {first.Count} metadata file(s).");
