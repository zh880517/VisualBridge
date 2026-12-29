#nullable enable

using System;
using System.Collections.Generic;
using NUnit.Framework;
using Newtonsoft.Json.Linq;
using VisualBridge.Editor.V2.Bridge;
using VisualBridge.Editor.V2.Compilation;
using VisualBridge.Runtime.V2.Bridge;
using VisualBridge.Protocol.Generated.VisualBridgeRuntimeBridge;

namespace VisualBridge.Editor.Tests.V2
{
    public sealed class VisualBridgeV2ArchitectureTests
    {
        [Test]
        public void RuntimeEndpointRequiresMatchingContractAndEmitsWelcome()
        {
            var transport = new RecordingTransport();
            var endpoint = new RuntimeBridgeEndpoint(
                transport,
                "editor",
                "boot",
                "hash",
                "editor-player",
                "2026-12-29T00:00:00.000Z",
                Array.Empty<string>(),
                false,
                3);

            var welcome = endpoint.AcceptHello(new HelloMessage
            {
                Type = "hello",
                ProtocolVersion = RuntimeBridgeEndpoint.ProtocolVersion,
                ClientEndpointId = "vscode",
                ContractHash = "hash",
                Payloads = Array.Empty<string>(),
                Role = "client",
            });

            Assert.That(welcome.SessionId, Is.EqualTo("editor#3"));
            Assert.That(transport.Messages, Has.Count.EqualTo(1));
        }

        [Test]
        public void RuntimeEndpointRejectsContractMismatchAtBoundary()
        {
            var endpoint = new RuntimeBridgeEndpoint(
                new RecordingTransport(),
                "editor",
                "boot",
                "hash",
                "editor-player",
                "2026-12-29T00:00:00.000Z",
                Array.Empty<string>(),
                false,
                0);

            var exception = Assert.Throws<RuntimeBridgeProtocolException>(() => endpoint.AcceptHello(new HelloMessage
            {
                Type = "hello",
                ProtocolVersion = RuntimeBridgeEndpoint.ProtocolVersion,
                ClientEndpointId = "vscode",
                ContractHash = "other",
                Payloads = Array.Empty<string>(),
                Role = "client",
            }));

            Assert.That(exception!.Code, Is.EqualTo("runtime.contractMismatch"));
        }

        [Test]
        public void CompilationCoordinatorPreservesDeclaredModuleOrder()
        {
            var compiler = new RecordingCompiler();
            var coordinator = new UnityCompilationCoordinator(compiler);
            var plan = new UnityCompilationPlan("Products", new[]
            {
                new UnityModuleCompilation("graph", "graph.catalog", "graph.out"),
                new UnityModuleCompilation("table", "table.catalog", "table.out"),
            });

            var report = coordinator.Compile(plan);

            Assert.That(report.Results, Has.Count.EqualTo(2));
            Assert.That(compiler.Modules, Is.EqualTo(new[] { "graph", "table" }));
        }

        [Test]
        public void EditorBridgeSerializesStructuredRequestsAtBoundary()
        {
            var channel = new RecordingChannel();
            var session = new EditorBridgeSession(channel, "editor", "hash");
            session.Connect(1);

            session.SendOpen("request\"1", "Config/quoted\"document.vbgraph");
            session.SendReveal("reveal-1", "{\"kind\":\"node\",\"id\":\"n1\"}");

            var open = JObject.Parse(channel.Messages[0]);
            var reveal = JObject.Parse(channel.Messages[1]);
            Assert.That(open["requestId"]!.Value<string>(), Is.EqualTo("request\"1"));
            Assert.That(open["documentPath"]!.Value<string>(), Is.EqualTo("Config/quoted\"document.vbgraph"));
            Assert.That(reveal["reference"]!["kind"]!.Value<string>(), Is.EqualTo("node"));
        }

        private sealed class RecordingTransport : IRuntimeBridgeTransport
        {
            public List<string> Messages { get; } = new List<string>();

            public void Send(string payload) => Messages.Add(payload);

            public void Close()
            {
            }
        }

        private sealed class RecordingCompiler : IUnityModuleCompiler
        {
            public List<string> Modules { get; } = new List<string>();

            public UnityModuleCompilationResult Compile(UnityModuleCompilation module)
            {
                Modules.Add(module.ModuleId);
                return new UnityModuleCompilationResult(module.ModuleId, module.OutputPath, Array.Empty<string>());
            }
        }

        private sealed class RecordingChannel : IEditorBridgeChannel
        {
            public List<string> Messages { get; } = new List<string>();

            public void Send(string message) => Messages.Add(message);

            public void Close()
            {
            }
        }
    }
}
