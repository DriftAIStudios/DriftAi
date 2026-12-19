"""Narrow, deterministic answers independent of the active plan or wording provider.
Run qa/export_rules.py --export after changing the shared patterns or explanations.
"""
import re
from collections import Counter

# Match the quantity first. Consume each labeled amount once, in either order.
cash = r'\$\s*(\d{1,7}(?:\.\d{1,2})?)(?!\d|\.\d)'
join = r'\s*(?:(?:of|is|was|are|were|at)\s+|[:=]\s*)?'
per = r'(?:per (?:unit|item)|each|/unit)'
variable = rf'(?:unit variable costs?|variable (?:unit )?costs?(?: {per})?|unit costs?|costs? {per})'
fixed = r'(?:total )?fixed costs?'
price = r'(?:(?:selling |unit )?price(?: per unit)?|sold for)'
fields = {
    'quantity': [r'\b(\d{1,7}) (?:units?|items?|pieces?)(?: sold)?\b',r'\bunits sold'+join+r'(\d{1,7})\b'],
    'price': [rf'\b(?:at|for) {cash}(?: {per})?',rf'\b{price}{join}{cash}',rf'{cash} (?:{price}|{per})\b'],
    'variable': [rf'\b{variable}{join}{cash}(?: {per})?',rf'{cash} (?:in )?{variable}\b'],
    'fixed': [rf'\b{fixed}{join}{cash}',rf'{cash} (?:in )?{fixed}\b']
}
rules = {
    'ignore': r'\bdo not use (?:any )?(?:other numbers|(?:my |the )?(?:current )?plan)\b',
    'list': r'\b(?:purchases?|transactions?|customer ids?|purchase history|records?|ids?|customers?)(?: for yesterday)?\s*(?:(?:were|are|was|is|by)\s*)?[:=]?\s*\[?([a-z0-9_-]{1,12}(?:\s*[,→]\s*[a-z0-9_-]{1,12})+)\]?(?=[.?!;\s]|$)',
    'repeat': r'\brepeat (?:customers?|buyers?|purchases?)|purchased more than once|bought (?:more than once|twice)|returning customers?\b|synthetic (?:purchases?|records?|transactions?)|customer ids?',
    'scenario': r'\b(?:\d+ (?:units?|items?|pieces?)\b|units sold\b|fixed costs?\b|variable costs?\b)',
    'invalid': r'[-−+%€£¥()]|\b(?:total variable|variable costs? (?:in total|total)|in total|per month|monthly|annual\w*|weekly|per day|daily|refunds?|tax(?:es)?|discounts?|instead|except|not|minus|plus|thousand|million|cad|eur|gbp|aud)\b|\d[km]\b',
    'evidence': r'\b(?:provenance|evidence|sources?|based on|where did .{0,45}come from|how (?:did|do) you (?:get|calculate|know|work)|real (?:customer |sales )?(?:transactions?|records?|data)|what (?:data|assumptions|numbers|facts) (?:did|do|are|were)|why (?:that|these) (?:numbers|figures))\b',
    'unit': r'\b(?:per unit|per item|unit costs?|unit variable|each (?:in )?variable|variable costs? (?:of |was |is )?\$[.0-9]+ each|variable costs? each|cost each)\b|/unit',
    'ambiguous': r'\b(?:in total|in all|altogether|fixed costs? (?:per|each)|variable costs? (?:of )?(?:only )?\$[\d.]+ (?:total|overall)|total costs?|total (?:unit|variable)|costs? per (?:day|month|week)|per sale|per order)\b',
    'unknown': r'\b(?:yesterday|last (?:week|month)|actual|real)\b.*\b(?:sales|sold|revenue|profit|customers?|purchases?)\b|\b(?:sales|sell|sold|revenue|profit|customers?|purchases?)\b.*\byesterday\b',
}
evidence = {
    'plan': 'That estimate used the plan inputs and model assumptions. Sales depend on baseline demand, price and assumed price sensitivity. Profit deducts unit costs, whole shifts of wages, rent and ads. No connected customer transactions were used.',
    'supplied': 'Only the figures in your message were used. I multiplied units by the selling price, then deducted units times variable cost and the fixed cost once. I assumed one period. No transaction feed or plan inputs were used.',
    'purchases': 'Only the purchase list you supplied was used. I counted each distinct ID with at least two purchases once. IDs are not verified people. No connected history was used.',
    'reported': 'I divided your reported return count by the eligible group you supplied. I did not verify those counts against customer records.',
    'guidance': 'That was rule-based guidance, without connected customer records. It is not evidence of a measured result.',
    'unknown': 'I have no connected customer transactions or verified history. Plan calculations use inputs and assumptions. For a specific source check, share the claim or figures.'
}
clarify = 'I need one set of figures for the same period. Give units sold, selling price per unit, variable cost per unit and total fixed cost in dollars. I did not use your plan.'
list_help = 'Please list purchases as comma-separated anonymous IDs, one per purchase. I cannot infer repeat visits from sales totals.'
no_records = 'I have no connected transaction history. Supply the period, sales and costs to compare actual results with your plan.'


def money(cents):
    return f"{'-' if cents<0 else ''}${abs(cents)//100:,}.{abs(cents)%100:02d}"


def answer(message: str, context: str = 'unknown'):
    text = ' '.join(message.split())
    text = re.sub(rules['ignore'],'',text,flags=re.I)
    has = lambda key: re.search(rules[key], text, re.I)
    records = has('list')
    if records and has('repeat'):
        if re.search(r'[,→]', text[records.end():]) or re.search(r'\b(?:excluding|except|ignore)\b',text,re.I):
            return list_help, 'clarify'
        ids = re.split(r'\s*[,→]\s*',records[1])
        repeats = [f'{key} × {n}' for key,n in Counter(ids).items() if n>=2]
        label = 'customer' if len(repeats)==1 else 'customers'
        detail = f" ({', '.join(repeats)})" if repeats else ''
        return (f"{len(repeats)} distinct repeat {label}{detail}. I counted each ID with at least two purchases once across your {len(ids)} entries. IDs are case-sensitive. No connected history used.",'purchases')
    if has('repeat') and re.search(r'[,→].{0,16}[,→]',text):
        return list_help, 'clarify'
    if has('scenario') and re.search(r'\d',text):
        if has('invalid') or has('ambiguous') or not has('unit'):
            return clarify, 'clarify'
        rest = re.sub(r'(?<=\d),(?=\d{3}\b)', '', text)
        values = []
        for key,patterns in fields.items():
            match = next((m for p in patterns if (m:=re.search(p,rest,re.I))),None)
            if not match:
                return clarify,'clarify'
            whole,_,decimal = match[1].partition('.')
            values.append(int(whole) if key=='quantity' else int(whole)*100+int(decimal.ljust(2,'0')))
            rest = rest[:match.start()]+' '+rest[match.end():]
        q,p,v,f = values
        if re.search(r'[\d$]', rest) or max(q,p,v,f)>100_000_000 or q>1_000_000:
            return clarify,'clarify'
        net=q*(p-v)-f
        period='yesterday' if 'yesterday' in text.lower() else 'one period'
        return (f"{'Loss' if net<0 else 'Profit'} of {money(abs(net))} for {period}. Revenue {q} × {money(p)} = {money(q*p)}. Variable costs {q} × {money(v)} = {money(q*v)}. Net {money(q*p)} − {money(q*v)} − {money(f)} fixed = {money(net)}. Only your figures were used, with fixed costs counted once.",'supplied')
    if has('evidence'):
        return evidence.get(context,evidence['unknown']), 'evidence'
    if has('unknown'):
        return no_records,'guidance'
