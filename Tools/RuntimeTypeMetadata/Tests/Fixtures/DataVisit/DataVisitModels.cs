using System.Collections.Generic;
using DataVisit;

namespace Fixture.DataVisit;

[DataVisitCatalog("game.action", 4)]
[DataVisitTypeId("game.action.damage")]
public sealed class DamageEvent
{
    [VisitField(1, 1)]
    public int Amount;

    [VisitDynamicField(2, 2)]
    public DamageChild? Child;

    [VisitField(3, 3)]
    public List<int> Values = new();
}

[DataVisitCatalog("game.action", 4)]
[DataVisitTypeId("game.action.child")]
public sealed class DamageChild
{
    [VisitField(1, 1)]
    public string Label = string.Empty;
}
