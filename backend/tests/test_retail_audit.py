from templates import TEMPLATES
from engine import simulate

def test_retail_three_benchmarks():
    a=TEMPLATES["retail_shop"]["inputs"]
    b=a.model_copy(update={"avg_price":41.8})
    base,trial=simulate(a),simulate(b)
    assert (base['demand'],base['net_daily_profit'])==(51,493)
    assert (trial['demand'],trial['net_daily_profit'])==(41,458.8)
    assert round(trial['net_daily_profit']-base['net_daily_profit'],2)==-34.2
    assert (trial['optimal_price'],trial['optimal_daily_profit'],trial['drift_gap'])==(35.68,524.8,-66)
    assert trial['next_test']==dict(price=37.89,net_daily_profit=506.28,daily_gain=47.48)
    # Independent cent sweep for this fixture, including whole shifts.
    def net(c):
        q=round((48+.5*40**.5)*(c/3800)**-2.4)
        return ((c-1900)*q-12800*max(1,(q+29)//30)-22000,c)
    assert max(map(net,range(1900,9501)))==(52480,3568)
    assert max(map(net,range(3762,4599)))==(50628,3789)
