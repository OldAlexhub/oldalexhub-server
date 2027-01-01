import {z} from 'zod'
import {Decimal as D} from 'decimal.js'
import {company,dimensions,tiers,blank,quote,allocate,complexity,money,floorPrice} from './pricingEngine'
import {type Catalog,annual,prices,table,extras,ownership,triggers} from './pricingPolicy'
import {compare,sample,usd} from '../shared/comparison'
import {milestones} from '../shared/proposal'
import {fail,digest} from '../middleware/security'

const count=z.number().int().nonnegative()
const cash=z.number().nonnegative().max(1e7).multipleOf(.01)
const expense=cash.optional()
export const questions=[
 'How many departments will use it?', 'Connections to existing systems', 'Data storage and structure',
 'Moving historical records', 'Automated workflows', 'Advanced analytics or AI','Special security controls',
 'Custom reports', 'Different permission levels','Continuous availability','Regulatory requirements','Deployment and employee training'
]
export const levels=['Basic','Standard','Advanced','Complex','Mission Critical']
export const expenseLabels={
 hosting:'External hosting',maintenance:'Internal maintenance',engineering:'External engineering',other:'Other monthly costs',
 training:'Additional training',migration:'Additional data migration',setup:'Setup outside scope',vendor:'One-time third-party expenses',future:'Future development at month 12'
}
export const selections=z.strictObject({
 version:count.positive().optional(),tier:count.max(5).optional(),company:company.strict().optional(),
 solution:count.max(29).nullable().default(3),answers:z.array(count.max(5)).length(12).default(()=>Array(12).fill(0)),
 investment:expense,credit:z.boolean().default(true),creditLimit:expense,
 plan:count.max(2).default(1),years:z.literal([1,3,5,10]).default(5),
 current:expense,escalation:cash.max(50).default(0),increase:cash.max(50).default(0),
 hosting:expense,maintenance:expense,engineering:expense,other:expense,training:expense,migration:expense,setup:expense,vendor:expense,future:expense,
 extraHours:cash.max(744).default(0),storage:cash.max(1e6).default(0),bandwidth:cash.max(1e6).default(0)
})
export type Selection=z.infer<typeof selections>
export function catalog(p:Catalog,version:number,preview:boolean){
 return {version,preview,tiers,ownership,bounds:p.bounds,questions,levels,expenses:expenseLabels,minimumInputs:p.minimumInputs,
 consultation:p.consultationMinutes,warranty:p.warrantyDays,creditDays:p.creditDays,creditPercent:p.offer.creditPercent,
 terms:p.offer.terms,solutions:p.offer.solutions.map(s=>s.name),rates:prices(p)}
}
export function creditCap(p:Catalog|{offer?:Catalog['offer']},paid:number){
 return money(new D(paid).mul(p.offer?.creditPercent??100).div(100))
}

function operating(p:Catalog,tier:number,i:number,a:Selection,initial:number|null){
 const s=i?p.offer.services[i-1][tier]:null
 const monthly=prices(p)[tier].monthly[i]
 const unknown:string[]=[]
 const external=(keys:(keyof typeof expenseLabels)[])=>keys.map(k=>{
 if(a[k]===undefined)unknown.push(expenseLabels[k])
 return a[k]??0
 })
 const expenses=external(['other','engineering',...(!i?['maintenance' as const]:[]),...(i!==2?['hosting' as const]:[])])
 const externalMonthly=money(D.sum(...expenses))
 const [training,migration,setup,vendor,future]=external(['training','migration','setup','vendor','future'])
 const oneTimeExtras=money(D.sum(training,migration,setup,vendor))
 const oneTime=initial===null?null:money(D.add(initial,oneTimeExtras))
 const usage=(n:number,limit:number|null,rate:number|null,label:string)=>{
 if(i!==2||!n||(limit!==null&&n<=limit))return 0
 if(limit===null||rate===null){unknown.push(label);return null}
 return money(D.sub(n,limit).mul(rate))
 }
 const disk=usage(a.storage,s?.storage??null,s?.storageRate??null,'Storage overage')
 const transfer=usage(a.bandwidth,s?.transfer??null,s?.transferRate??null,'Bandwidth overage')
 const hours=D.max(0,D.sub(a.extraHours,s?.hours??0))
 const increment=s?.increment
 if(hours.gt(0)&&(!increment||s?.rollover))unknown.push('Engineering billing increments or rollover may affect cost')
 const engineering=money((increment?hours.div(increment).ceil().mul(increment):hours).mul(s?.additional??p.offer.independentRate))
 const additional=money(D.sum(engineering,disk??0,transfer??0))
 const oah=money(D.add(monthly,additional))
 const total=money(D.add(oah,externalMonthly))
 const calculate=(implementation:number,maintenance:number,development:number)=>compare({...sample,implementation,maintenance,future:development,years:a.years,monthly:a.current??0,increase:a.increase,operatingIncrease:a.escalation})
 const own=oneTime===null?null:calculate(oneTime,total,future)
 const fees=initial===null?null:calculate(initial,oah,0)
 const comparison=own?.annual.map((row,j)=>({year:row.year,cost:row.build,oah:fees!.annual[j].build,current:a.current===undefined?null:row.buy,savings:a.current===undefined?null:row.savings}))??[]
 return {name:ownership[i],monthly,annual:annual(monthly),disk,transfer,engineering,additional,oah,oahAnnual:annual(oah),
 externalMonthly,externalAnnual:annual(externalMonthly),total,annualTotal:annual(total),oneTime,oneTimeExtras,unknown,comparison,
 savings:a.current===undefined?null:own?.savings??null,operatingSavings:a.current===undefined?null:own?.monthly??null,breakEven:a.current===undefined?null:own?.breakEven??null}
}

export function calculate(p:Catalog,version:number,raw:unknown,preview=false){
 const a=selections.parse(raw)
 if(a.version!==undefined&&a.version!==version)fail(409,'Pricing changed. Refresh to use the latest prices.')
 if((a.company===undefined)===(a.tier===undefined))fail(400,'Choose a size or enter your company measures.')
 const used=dimensions.filter(k=>a.company?.[k]!==undefined)
 if(a.company&&used.length<Math.max(2,p.minimumInputs))fail(400,'Provide at least '+Math.max(2,p.minimumInputs)+' measures.')
 const c=a.company??Object.fromEntries(dimensions.map((k,i)=>[k,a.tier?p.bounds[i][a.tier-1]:i===0?0:1]))
 const category=a.solution===null?null:p.offer.solutions[a.solution]
 if(a.solution!==null&&!category)fail(400,'Choose an available solution.')
 const ratings=a.answers.map(v=>v||1)
 const q=quote({...blank,company:c,ratings,researchAdjustment:category?.scopeAdjustment??0,
 researchCost:category?.researchCost??0},p,version)
 const {tier,level,research}=q
 const scale=(v:number)=>money(new D(v).mul(q.size!).mul(q.complexityMultiplier))
 const floor=category?floorPrice(category.deliveryCost??0,p.developmentMargin):0
 const low=category?Math.max(scale(category.low),floor):null
 const high=category?.high?Math.max(scale(category.high),floor):null
 if(a.investment!==undefined&&(low===null||a.investment<low||(high!==null&&a.investment>high)))fail(400,'Choose an investment inside the estimated range.')
 const gross=a.investment??low
 const eligible=creditCap(p,research)
 const applied=gross!==null&&a.credit?Math.min(eligible,a.creditLimit??eligible,money(D.sub(gross,floor))):0
 const balance=gross===null?null:money(D.sub(gross,applied))
 const initial=balance===null?null:money(D.add(balance,research))
 const schedule=gross===null?[]:allocate(gross,applied,0,p.milestones).map((r,i)=>({...r,name:milestones[i],trigger:triggers[i]}))
 const options=ownership.map((_,i)=>operating(p,tier,i,a,initial))
 const chosen=options[a.plan]
 const difference=options.map(v=>chosen.oneTime===null?null:money(D.sub(v.comparison[a.years-1].cost,chosen.comparison[a.years-1].cost)))
 const summary={version,preview,tier,classification:tiers[tier],used,solution:category?.name??'Custom or Unclassified Project',included:category?.included,complexity:levels[level],
 low,high,gross,research,eligible,applied,balance,initial,schedule,options,difference,
 services:table(p,tier),extras:extras(p,tier),selection:a}
 return {...summary,reference:'OAH-'+version+'-'+digest(JSON.stringify(summary)).slice(0,10).toUpperCase()}
}
export type Calculation=ReturnType<typeof calculate>
export const disclaimer='This document is a preliminary estimate based on the information provided. Final pricing is confirmed following an agreed assessment of project requirements.'
export const scaleNames=['Not sure','None / basic','Limited','Standard','Advanced','Extensive']
export function scheduleText(rows:ReturnType<typeof allocate>){
 return rows.map((r,i)=>milestones[i]+' ('+r.percent+'%) · '+triggers[i]+'\nGross '+usd(r.gross)+'   Credit '+usd(r.credit)+'   Discount '+usd(r.discount)+'   Due '+usd(r.due)+'   Balance '+usd(r.remaining)).join('\n\n')
}
export function rangeText(r:Calculation){
 return r.low===null?'Scope assessment required':r.high===null?'From '+usd(r.low):usd(r.low)+' to '+usd(r.high)
}
