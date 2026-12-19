import pytest
from pydantic import ValidationError
from models import CalendarEventCreate, CalendarEventUpdate, Inputs
from engine import simulate
from templates import TEMPLATES

@pytest.mark.parametrize('model',[CalendarEventCreate,CalendarEventUpdate])
@pytest.mark.parametrize('date,title',[('2026-02-29','Test'),('2026-13-01','Test'),('2028-02-29','  ')])
def test_invalid_event(model,date,title):
    with pytest.raises(ValidationError):
        model(date=date,title=title)

def test_exact_threshold():
    inputs=next(iter(TEMPLATES.values()))['inputs'].model_dump()
    inputs.update(avg_price=.3,unit_cost=.2,monthly_rent=30,hourly_wage=0,daily_ad_spend=0)
    assert simulate(Inputs(**inputs))['break_even_units']==10
