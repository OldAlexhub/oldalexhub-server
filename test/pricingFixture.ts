import {prepare} from '../services/pricingPolicy'
import {defaults} from '../services/pricingEngine'
// Fictional amounts for isolated publication and usage tests only.
export function reviewed(){
 const p=prepare(defaults)
 p.offer.reviewed=true
 for(const s of p.offer.solutions)Object.assign(s,{deliveryCost:150,researchCost:60,included:'A test workflow',assumptions:'Private test reserve'})
 for(const list of p.offer.services)for(const s of list)Object.assign(s,{increment:.25,rollover:'No rollover',storage:20,transfer:100,storageRate:2,transferRate:3,backup:'Daily',ssl:'Managed',recovery:'Restore snapshot',costs:[1,0,0,0,0,0,0,0,0]})
 for(const key of Object.keys(p.offer.terms))Object.assign(p.offer.terms,{[key]:'See approved test terms'})
 for(const row of Object.values(p.offer.extras))Object.assign(row,{handling:'Direct',method:'Supplier invoice',unit:'Invoice',trigger:'On request',allowance:'None'})
 return p
}
