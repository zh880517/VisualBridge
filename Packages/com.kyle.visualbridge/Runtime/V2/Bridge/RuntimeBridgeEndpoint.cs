#nullable enable

using System;
using System.Collections.Generic;
using System.Globalization;
using Newtonsoft.Json;
using VisualBridge.Protocol.Generated.VisualBridgeRuntimeBridge;

namespace VisualBridge.Runtime.V2.Bridge
{
    public interface IRuntimeBridgeTransport
    {
        void Send(string payload);

        void Close();
    }

    public sealed class RuntimeBridgeProtocolException : Exception
    {
        public RuntimeBridgeProtocolException(string code, string detail)
            : base(code + ": " + detail)
        {
            Code = code;
            Detail = detail;
        }

        public string Code { get; }

        public string Detail { get; }
    }

    public sealed class RuntimeBridgeEndpoint
    {
        public const int ProtocolVersion = 1;

        public const int CoreVersion = 1;

        private readonly IRuntimeBridgeTransport transport;
        private readonly string endpointId;
        private readonly string bootId;
        private readonly string contractHash;
        private readonly string connectType;
        private readonly string startedAt;
        private readonly IReadOnlyList<string> payloads;
        private readonly bool debugEnabled;
        private readonly int generation;
        private string? sessionId;

        public RuntimeBridgeEndpoint(
            IRuntimeBridgeTransport transport,
            string endpointId,
            string bootId,
            string contractHash,
            string connectType,
            string startedAt,
            IReadOnlyList<string> payloads,
            bool debugEnabled,
            int generation)
        {
            this.transport = transport ?? throw new ArgumentNullException(nameof(transport));
            this.endpointId = RequireText(endpointId, nameof(endpointId));
            this.bootId = RequireText(bootId, nameof(bootId));
            this.contractHash = RequireText(contractHash, nameof(contractHash));
            this.connectType = RequireText(connectType, nameof(connectType));
            this.startedAt = RequireText(startedAt, nameof(startedAt));
            this.payloads = payloads ?? throw new ArgumentNullException(nameof(payloads));
            this.debugEnabled = debugEnabled;
            if (generation < 0)
            {
                throw new ArgumentOutOfRangeException(nameof(generation));
            }

            this.generation = generation;
        }

        public bool IsConnected => sessionId != null;

        public WelcomeMessage AcceptHello(HelloMessage hello)
        {
            if (hello == null)
            {
                throw new ArgumentNullException(nameof(hello));
            }

            if (!string.Equals(hello.Type, "hello", StringComparison.Ordinal))
            {
                throw new RuntimeBridgeProtocolException("runtime.protocolViolation", "Expected a hello message.");
            }

            if (hello.ProtocolVersion != ProtocolVersion)
            {
                throw new RuntimeBridgeProtocolException("runtime.protocolVersionMismatch", "Runtime Bridge protocol version is unsupported.");
            }

            if (!string.Equals(hello.ContractHash, contractHash, StringComparison.Ordinal))
            {
                throw new RuntimeBridgeProtocolException("runtime.contractMismatch", "Contract hash does not match the endpoint.");
            }

            sessionId = endpointId + "#" + generation.ToString(CultureInfo.InvariantCulture);
            var welcome = new WelcomeMessage
            {
                Type = "welcome",
                ProtocolVersion = ProtocolVersion,
                BootId = bootId,
                ConnectType = connectType,
                DebugEnabled = debugEnabled,
                EndpointId = endpointId,
                Payloads = payloads,
                SessionId = sessionId,
                ContractHash = contractHash,
                Generation = generation,
                Resumed = false,
                StartedAt = startedAt,
            };
            transport.Send(JsonConvert.SerializeObject(welcome, Formatting.None));
            return welcome;
        }

        public void SendError(string code, string detail)
        {
            if (!IsConnected)
            {
                throw new InvalidOperationException("Runtime Bridge endpoint is not connected.");
            }

            var error = new ErrorMessage
            {
                Type = "error",
                Code = RequireText(code, nameof(code)),
                Detail = RequireText(detail, nameof(detail)),
            };
            transport.Send(JsonConvert.SerializeObject(error, Formatting.None));
        }

        public void Disconnect()
        {
            sessionId = null;
            transport.Close();
        }

        private static string RequireText(string value, string parameterName)
        {
            if (string.IsNullOrWhiteSpace(value))
            {
                throw new ArgumentException("Value is required.", parameterName);
            }

            return value;
        }
    }
}
