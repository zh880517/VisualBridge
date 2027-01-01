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
}
