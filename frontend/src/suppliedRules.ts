// Generated from backend/supplied.py by qa/export_rules.py
export default {
  "fields": {
    "quantity": [
      "\\b(\\d{1,7}) (?:units?|items?|pieces?)(?: sold)?\\b",
      "\\bunits sold\\s*(?:(?:of|is|was|are|were|at)\\s+|[:=]\\s*)?(\\d{1,7})\\b"
    ],
    "price": [
      "\\b(?:at|for) \\$\\s*(\\d{1,7}(?:\\.\\d{1,2})?)(?!\\d|\\.\\d)(?: (?:per (?:unit|item)|each|/unit))?",
      "\\b(?:(?:selling |unit )?price(?: per unit)?|sold for)\\s*(?:(?:of|is|was|are|were|at)\\s+|[:=]\\s*)?\\$\\s*(\\d{1,7}(?:\\.\\d{1,2})?)(?!\\d|\\.\\d)",
      "\\$\\s*(\\d{1,7}(?:\\.\\d{1,2})?)(?!\\d|\\.\\d) (?:(?:(?:selling |unit )?price(?: per unit)?|sold for)|(?:per (?:unit|item)|each|/unit))\\b"
    ],
    "variable": [
      "\\b(?:unit variable costs?|variable (?:unit )?costs?(?: (?:per (?:unit|item)|each|/unit))?|unit costs?|costs? (?:per (?:unit|item)|each|/unit))\\s*(?:(?:of|is|was|are|were|at)\\s+|[:=]\\s*)?\\$\\s*(\\d{1,7}(?:\\.\\d{1,2})?)(?!\\d|\\.\\d)(?: (?:per (?:unit|item)|each|/unit))?",
      "\\$\\s*(\\d{1,7}(?:\\.\\d{1,2})?)(?!\\d|\\.\\d) (?:in )?(?:unit variable costs?|variable (?:unit )?costs?(?: (?:per (?:unit|item)|each|/unit))?|unit costs?|costs? (?:per (?:unit|item)|each|/unit))\\b"
    ],
    "fixed": [
      "\\b(?:total )?fixed costs?\\s*(?:(?:of|is|was|are|were|at)\\s+|[:=]\\s*)?\\$\\s*(\\d{1,7}(?:\\.\\d{1,2})?)(?!\\d|\\.\\d)",
      "\\$\\s*(\\d{1,7}(?:\\.\\d{1,2})?)(?!\\d|\\.\\d) (?:in )?(?:total )?fixed costs?\\b"
    ]
  },
  "rules": {
    "ignore": "\\bdo not use (?:any )?(?:other numbers|(?:my |the )?(?:current )?plan)\\b",
    "list": "\\b(?:purchases?|transactions?|customer ids?|purchase history|records?|ids?|customers?)(?: for yesterday)?\\s*(?:(?:were|are|was|is|by)\\s*)?[:=]?\\s*\\[?([a-z0-9_-]{1,12}(?:\\s*[,→]\\s*[a-z0-9_-]{1,12})+)\\]?(?=[.?!;\\s]|$)",
    "repeat": "\\brepeat (?:customers?|buyers?|purchases?)|purchased more than once|bought (?:more than once|twice)|returning customers?\\b|synthetic (?:purchases?|records?|transactions?)|customer ids?",
    "scenario": "\\b(?:\\d+ (?:units?|items?|pieces?)\\b|units sold\\b|fixed costs?\\b|variable costs?\\b)",
    "invalid": "[-−+%€£¥()]|\\b(?:total variable|variable costs? (?:in total|total)|in total|per month|monthly|annual\\w*|weekly|per day|daily|refunds?|tax(?:es)?|discounts?|instead|except|not|minus|plus|thousand|million|cad|eur|gbp|aud)\\b|\\d[km]\\b",
    "evidence": "\\b(?:provenance|evidence|sources?|based on|where did .{0,45}come from|how (?:did|do) you (?:get|calculate|know|work)|real (?:customer |sales )?(?:transactions?|records?|data)|what (?:data|assumptions|numbers|facts) (?:did|do|are|were)|why (?:that|these) (?:numbers|figures))\\b",
    "unit": "\\b(?:per unit|per item|unit costs?|unit variable|each (?:in )?variable|variable costs? (?:of |was |is )?\\$[.0-9]+ each|variable costs? each|cost each)\\b|/unit",
    "ambiguous": "\\b(?:in total|in all|altogether|fixed costs? (?:per|each)|variable costs? (?:of )?(?:only )?\\$[\\d.]+ (?:total|overall)|total costs?|total (?:unit|variable)|costs? per (?:day|month|week)|per sale|per order)\\b",
    "unknown": "\\b(?:yesterday|last (?:week|month)|actual|real)\\b.*\\b(?:sales|sold|revenue|profit|customers?|purchases?)\\b|\\b(?:sales|sell|sold|revenue|profit|customers?|purchases?)\\b.*\\byesterday\\b"
  },
  "evidence": {
    "plan": "That estimate used the plan inputs and model assumptions. Sales depend on baseline demand, price and assumed price sensitivity. Profit deducts unit costs, whole shifts of wages, rent and ads. No connected customer transactions were used.",
    "supplied": "Only the figures in your message were used. I multiplied units by the selling price, then deducted units times variable cost and the fixed cost once. I assumed one period. No transaction feed or plan inputs were used.",
    "purchases": "Only the purchase list you supplied was used. I counted each distinct ID with at least two purchases once. IDs are not verified people. No connected history was used.",
    "reported": "I divided your reported return count by the eligible group you supplied. I did not verify those counts against customer records.",
    "guidance": "That was rule-based guidance, without connected customer records. It is not evidence of a measured result.",
    "unknown": "I have no connected customer transactions or verified history. Plan calculations use inputs and assumptions. For a specific source check, share the claim or figures."
  },
  "clarify": "I need one set of figures for the same period. Give units sold, selling price per unit, variable cost per unit and total fixed cost in dollars. I did not use your plan.",
  "list_help": "Please list purchases as comma-separated anonymous IDs, one per purchase. I cannot infer repeat visits from sales totals.",
  "no_records": "I have no connected transaction history. Supply the period, sales and costs to compare actual results with your plan."
}
