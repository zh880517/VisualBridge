using DataVisit;

namespace VisualBridge.Generated.DataVisit
{
    [DataVisitCatalog("fixture.datavisit", 7)]
    [DataVisitTypeId("fixture.datavisit.damage")]
    public sealed class DamageEvent
    {
        [VisitField(1, 1)]
        public int Amount;

        [VisitField(2, 2)]
        public string Label = string.Empty;
    }

    // 此文件是 metadata/ledger 的派生物，不能作为 Authoring 文档编辑。
    public static class DataVisitVerticalSliceRegistry
    {
        public const int DamageWireTypeId = 263;
        public const string SchemaHash = "sha256:fixture-datavisit-schema-v1";
        private static bool initialized;

        public static void Init()
        {
            if (initialized)
                return;
            initialized = true;
            DataVisitRegistry.RegisterManifest("fixture.datavisit", SchemaHash);
            TypeVisitClassT<DamageEvent>.Register(DamageWireTypeId, VisitDamageEvent);
        }

        private static void VisitDamageEvent(IVisitier visitier, uint tag, string name, uint flag, ref DamageEvent value)
        {
            visitier.Visit(1, nameof(value.Amount), 1, ref value.Amount);
            visitier.Visit(2, nameof(value.Label), 2, ref value.Label);
        }
    }
}
