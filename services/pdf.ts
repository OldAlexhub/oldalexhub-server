import PDFDocument from 'pdfkit'
import { compare, usd, type Inputs } from '../shared/comparison'
export function document(title: string, lines: [string, string][]) {
  const doc = new PDFDocument({
    size: 'LETTER',
    margin: 54,
    info: { Title: title, Author: 'Old Alex Hub, LLC' },
  })
  const chunks: Buffer[] = []
  const result = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (c) => chunks.push(c))
    doc.on('end', () => resolve(Buffer.concat(chunks)))
    doc.on('error', reject)
  })
  doc
    .rect(0, 0, 612, 105)
    .fill('#07111f')
    .fillColor('#85b7ff')
    .font('Helvetica-Bold')
    .fontSize(12)
    .text('OLD ALEX HUB   /   ORLANDO, FL', 54, 28)
    .fillColor('white')
    .fontSize(24)
    .text(title, 54, 55)
  doc.y = 135
  for (const [k, v] of lines) {
    if (doc.y > 655) doc.addPage()
    doc
      .font('Helvetica-Bold')
      .fillColor('#225fea')
      .fontSize(11)
      .text(k)
      .moveDown(0.3)
      .font('Helvetica')
      .fillColor('#14253e')
      .fontSize(11)
      .text(v, { lineGap: 3 })
      .moveDown(0.85)
  }
  doc.end()
  return result
}
export function report(inputs: Inputs) {
  const r = compare(inputs)
  return document('Build or buy | Illustrative estimate', [
    ['Comparison period', inputs.years + ' years. Amounts in US dollars. No binding quotation.'],
    ['Subscriptions / Custom ownership', usd(r.buy) + ' / ' + usd(r.build)],
    [
      'Net savings',
      usd(r.savings) +
        ' including ' +
        usd(r.labor) +
        ' labor benefit. Monthly operating savings ' +
        usd(r.monthly),
    ],
    ['Break-even', r.breakEven ? 'Month ' + r.breakEven : 'Not reached during this period'],
    [
      'Return on ownership cost',
      (r.roi == null ? 'N/A' : r.roi + '%') + '   |   Net present value ' + usd(r.npv),
    ],
    [
      'Cumulative subscriptions / ownership / net benefit',
      r.annual
        .slice(0, inputs.years)
        .map(
          (a) =>
            'Year ' + a.year + '     ' + [a.buy, a.build, a.savings].map(usd).join('     /     '),
        )
        .join('\n'),
    ],
    [
      'Assumptions',
      Object.entries(inputs)
        .map(([k, v]) => k + ' = ' + v)
        .join('   |   '),
    ],
  ])
}
