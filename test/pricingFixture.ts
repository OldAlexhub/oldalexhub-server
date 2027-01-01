import { prepare, upgrade } from '../services/pricingPolicy'
import { defaults } from '../services/pricingEngine'
// Fictional amounts for isolated publication and usage tests only.
export function reviewed() {
  const p = prepare(defaults)
  p.offer.reviewed = true
  p.offer.independentIncrement = 0.25
  for (const s of p.offer.solutions)
    Object.assign(s, {
      deliveryCost: 150,
      researchCost: 60,
      included: 'A test workflow',
      assumptions: 'Private test reserve',
    })
  for (const list of p.offer.services)
    for (const s of list)
      Object.assign(s, {
        increment: 0.25,
        rollover: 'No rollover',
        storage: 20,
        transfer: 100,
        storageRate: 2,
        transferRate: 3,
        backup: 'Daily',
        ssl: 'Managed',
        recovery: 'Restore snapshot',
        costs: [1, 0, 0, 0, 0, 0, 0, 0, 0],
      })
  for (const key of Object.keys(p.offer.terms))
    Object.assign(p.offer.terms, { [key]: 'See approved test terms' })
  for (const row of Object.values(p.offer.extras))
    Object.assign(row, {
      handling: 'Direct',
      method: 'Supplier invoice',
      unit: 'Invoice',
      trigger: 'On request',
      allowance: 'None',
    })
  return p
}
export function approvedRelease() {
  const p = upgrade(reviewed())
  const r = p.offer.release!
  p.offer.reviewed = true
  r.capacity = 120
  r.reserve.fill(0)
  for (const feature of r.items) {
    feature.scope = 'Example'
    feature.hours = 0.1
  }
  for (const [i, list] of p.offer.services.entries())
    for (const v of list) {
      Object.assign(v, {
        response: 'By agreement',
        availability: 'By agreement',
        monitoring: 'Test',
        retention: 'Test',
      })
      if (!i) v.costs.fill(0)
    }
  return p
}
