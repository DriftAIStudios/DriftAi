import asyncio
import pytest
import bots, llm
from templates import TEMPLATES

@pytest.mark.parametrize('role',['auto',*bots.BOTS])
@pytest.mark.parametrize('message',[
 'How could I improve customer retention without changing prices?',
 'Customer retention. How would I measure that? Keep prices fixed.',
 'What about discounts? No price changes.',
 'Improve repeat visits but leave pricing alone.',
 'Could you email my customers?',
 'How much revenue did we actually earn last month?'])
def test_constraints(role,message,monkeypatch):
    monkeypatch.setenv('LLM_PROVIDER','gemini')
    async def forbidden(*a): pytest.fail('should never offer generated conflicting actions')
    monkeypatch.setattr(llm,'ask',forbidden)
    a,source=asyncio.run(bots.chat(role,message,TEMPLATES['cafe']['inputs']))
    assert source=='guidance' and not a.quick_actions
    assert '$' not in a.reply and 'sticker shock' not in a.reply
    if 'retention' in message:
        assert 'no repeat-visit data' in a.reply
        assert 'Keep prices fixed' in a.reply
        if role=='auto':assert a.bot_id=='cx_bot'
    if 'measure' in message:assert 'Divide' in a.reply
