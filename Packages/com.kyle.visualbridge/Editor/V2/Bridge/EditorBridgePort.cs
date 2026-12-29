#nullable enable

using System;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace VisualBridge.Editor.V2.Bridge
{
    public interface IEditorBridgeChannel
    {
        void Send(string message);

        void Close();
    }

    public sealed class EditorBridgeSession
    {
        private readonly IEditorBridgeChannel channel;
        private readonly string endpointId;
        private readonly string contractHash;
        private int generation;

        public EditorBridgeSession(IEditorBridgeChannel channel, string endpointId, string contractHash)
        {
            this.channel = channel ?? throw new ArgumentNullException(nameof(channel));
            this.endpointId = RequireText(endpointId, nameof(endpointId));
            this.contractHash = RequireText(contractHash, nameof(contractHash));
        }

        public bool IsConnected { get; private set; }

        public void Connect(int nextGeneration)
        {
            if (nextGeneration < 0)
            {
                throw new ArgumentOutOfRangeException(nameof(nextGeneration));
            }

            generation = nextGeneration;
            IsConnected = true;
        }

        public void SendOpen(string requestId, string documentPath)
        {
            EnsureConnected();
            channel.Send(JsonConvert.SerializeObject(new
            {
                type = "open",
                requestId = RequireText(requestId, nameof(requestId)),
                documentPath = RequireText(documentPath, nameof(documentPath)),
            }, Formatting.None));
        }

        public void SendReveal(string requestId, string referenceJson)
        {
            EnsureConnected();
            var reference = JToken.Parse(RequireText(referenceJson, nameof(referenceJson)));
            channel.Send(JsonConvert.SerializeObject(new
            {
                type = "reveal",
                requestId = RequireText(requestId, nameof(requestId)),
                reference,
            }, Formatting.None));
        }

        public void Disconnect()
        {
            IsConnected = false;
            channel.Close();
        }

        public int Generation => generation;

        public string EndpointId => endpointId;

        public string ContractHash => contractHash;

        private void EnsureConnected()
        {
            if (!IsConnected)
            {
                throw new InvalidOperationException("Editor Bridge session is not connected.");
            }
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
