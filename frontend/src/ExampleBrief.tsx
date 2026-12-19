import {ArrowRight,ArrowDownRight,ArrowUpRight,Equal} from 'lucide-react'
import {outcome,round} from './fallbackEngine'
import {SHORT_ROLE,usd} from './ui'
import BotAvatar from './BotAvatar'
import type {Simulation,Template,Bot,BotId} from './types'

type Props={panel:'brief'|'compare'|'review';template:Template;base:Simulation;result:Simulation;price:number;bots:Bot[];specialist:Bot;select:(id:BotId)=>void;compare:()=>void}
const signed=(v:number)=>(v>0?'+':'')+usd(v)
export default function ExampleBrief({panel,template,base,result:r,price,bots,specialist,select,compare}:Props){
  const i=template.inputs
  const diff=round(r.net_daily_profit-base.net_daily_profit,2)
  const same=price===i.avg_price
  const Trend=diff===0?Equal:diff>0?ArrowUpRight:ArrowDownRight
  const next=r.next_test
  const capacity=r.workers_needed*i.capacity_per_worker
  const noAds=outcome({...i,avg_price:price,daily_ad_spend:0})
  const stress=outcome({...i,avg_price:price},round(.8*r.demand))
  const cards:Record<BotId,[string,string,string,string]>={
    finance_bot:['Daily profit',usd(r.net_daily_profit),usd(r.daily_revenue)+' revenue less '+usd(r.total_daily_cost)+' in modeled costs. Each sale contributes '+usd(price-i.unit_cost)+' before shifts, rent and ads.','Check whether fees or waste are missing from unit cost.'],
    analyst_bot:['Daily sales',String(r.demand),'At the original price, the model expects '+base.demand+' sales. The response to price uses an assumed sensitivity of '+i.price_elasticity+'.','Compare similar weekdays to see how much volume actually changes.'],
    marketing_bot:['Modeled change from ads',signed(round(r.net_daily_profit-noAds.net_daily_profit,2)),usd(i.daily_ad_spend)+' in daily ads adds '+(r.demand-noAds.demand)+' modeled sales versus no ads. The difference includes the ad bill and any extra shifts.','Check whether the added sales came from the campaign before increasing spend.'],
    ops_bot:['Spare capacity',capacity-r.demand+' sales',r.workers_needed+(r.workers_needed===1?' shift covers ':' shifts cover ')+capacity+' sales at '+i.capacity_per_worker+' per shift. Sale '+(capacity+1)+' adds '+usd(i.hourly_wage*i.shift_hours)+' in wages.','Check the busiest hour against the roster. A daily total can hide a queue.'],
    risk_bot:['Daily profit if sales fall 20%',usd(stress.net_daily_profit),'With '+stress.demand+' sales, the model pays for '+stress.workers+(stress.workers===1?' shift.':' shifts.')+' If the roster is fixed, costs could stay higher.','Check which shifts can actually be cancelled.'],
    supply_chain_bot:['Daily supply bill',usd(r.daily_variable_cost),r.demand+' sales at '+usd(i.unit_cost)+' each. A ten-cent increase per sale would cost another '+usd(r.demand*.1)+' a day at this volume.','Check delivery fees and waste against the supplier quote.'],
    cx_bot:['Capacity in use',Math.round(100*r.demand/capacity)+'%',r.demand+' sales out of '+capacity+' available. This measures workload. The example has no wait times or repeat-visit records.','Record peak wait times and repeat visits before drawing conclusions about loyalty.'],
    cfo_bot:['Change in daily profit',signed(diff),same?'This is the original price. Pick a different scene to see the trade-off.':usd(price)+' gives '+usd(r.net_daily_profit)+' a day versus '+usd(base.net_daily_profit)+' at '+usd(i.avg_price)+'. '+(r.workers_needed===base.workers_needed?'Staffing stays the same.':'The shift count changes from '+base.workers_needed+' to '+r.workers_needed+'.'),'Check the sales assumption and staffing cost together before testing a price.']
  }
  const [metric,value,why,check]=cards[specialist.bot_id]
  const fiction=<div className="brief-origin">Fictional {template.name.toLowerCase()} · Local model · {usd(price)} / {template.unit}</div>
  if(panel==='brief')return <>
    <div className="role-head"><BotAvatar bot={specialist} size={72}/><div><small>Simulated team brief</small><h2 id="case-title">{specialist.role}</h2></div></div>
    {fiction}
    <section className="brief-result" aria-live="polite"><span>{metric}</span><strong>{value}</strong><p>{why}</p></section>
    <h3>What to check</h3><p>{check}</p>
    <details><summary>Other perspectives</summary><div className="brief-roles">
      {bots.map(b=><button key={b.bot_id} aria-pressed={b===specialist} onClick={()=>select(b.bot_id)}>{SHORT_ROLE[b.bot_id]}</button>)}
    </div></details>
    <button className="brief-link" onClick={compare}>Compare prices <ArrowRight size={15}/></button>
  </>
  return <>
    <h2 id="case-title">{panel==='compare'?'Price comparison':'Seven-day review'}</h2>{fiction}
    <section className="brief-result">
      <span>{panel==='review'?'Profit change over seven identical days':'Daily profit change from baseline'}</span>
      <strong><Trend aria-hidden size={30}/>{signed(round(diff*(panel==='review'?7:1),2))}</strong>
      {same?<p>You're at the original price. Choose another price in the simulator to see a difference.</p>:
        panel==='review'?<p>{signed(diff)} per day × 7. This assumes the same sales and costs each day.</p>:
        <p>{base.demand} → {r.demand} sales per day · {base.workers_needed===r.workers_needed?'Same staffing':base.workers_needed+' → '+r.workers_needed+' shifts'}</p>}
    </section>
    {panel==='compare'?<>
      <div className="price-pair"><div>Original · {usd(i.avg_price)}<b>{usd(base.net_daily_profit)}/day</b></div><div>Selected · {usd(price)}<b>{usd(r.net_daily_profit)}/day</b></div></div>
      <details className="bench"><summary>Drift Gap and nearby prices</summary>
        <h3>Wider search · {usd(i.baseline_price*.5)} to {usd(i.baseline_price*2.5)}</h3>
        <p>Highest profit of {usd(r.optimal_daily_profit)}/day at {usd(r.optimal_price)}. Drift Gap = {usd(r.net_daily_profit)} − {usd(r.optimal_daily_profit)} = {usd(r.drift_gap)}/day.</p>
        <h3>Nearby test · within 10% of {usd(price)}</h3>
        <p>{usd(next.price)} gives {usd(next.net_daily_profit)}/day, a change of {signed(next.daily_gain)}. Both searches assume the same costs per unit, capacity and ad spend. Demand is estimated.</p>
      </details>
    </>:<>
      <h3>What to check after a week</h3>
      <ol><li>Compare average daily sales with the model’s {r.demand} at {usd(price)}.</li><li>Check if {r.workers_needed} {r.workers_needed===1?'shift':'shifts'} covered the busiest hours.</li><li>Subtract actual costs and compare with the previous week.</li></ol>
      <small>Illustration only. No sales were recorded or events scheduled.</small>
    </>}
  </>
}
