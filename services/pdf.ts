import PDFDocument from 'pdfkit'
import { compare, usd, type Inputs } from '../shared/comparison'
export function document(title: string, lines: [string, string][]) {
  const doc = new PDFDocument({
    size: 'LETTER',
    margin: 54,
    bufferPages: true,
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
    .fill('#0b213f')
    .rect(0, 102, 612, 3)
    .fill('#c4974e')
    .fillColor('#f4cb86')
    .font('Helvetica-Bold')
    .fontSize(12)
    .text('OLD ALEX HUB   /   ORLANDO, FL', 54, 28)
    .fillColor('white')
    .font('Times-Roman')
    .fontSize(25)
    .text(title, 54, 55)
  doc.y = 135
  for (const [k, v] of lines) {
    const prominent = k === 'Payable' || k === 'Net savings'
    doc.font('Helvetica').fontSize(prominent ? 14 : 11)
    const height = doc.heightOfString(v, { width: 504, lineGap: 3 })
    const labelHeight = doc.font('Helvetica-Bold').fontSize(11).heightOfString(k, { width: 504 })
    if (doc.y + Math.min(height, 400) + labelHeight + 15 > 720) doc.addPage()
    if (prominent) doc.rect(54, doc.y, 3, 38).fill('#c4974e')
    const x = prominent ? 66 : 54
    doc
      .font('Helvetica-Bold')
      .fillColor('#29527c')
      .fontSize(11)
      .text(k, x, doc.y)
      .moveDown(0.3)
      .font(prominent ? 'Helvetica-Bold' : 'Helvetica')
      .fillColor('#14253e')
      .fontSize(prominent ? 14 : 11)
      .text(v, { lineGap: 3 })
      .moveDown(0.85)
  }
  const pages = doc.bufferedPageRange().count
  for (let i = 0; i < pages; i++) {
    doc.switchToPage(i)
    doc.moveTo(54, 748).lineTo(558, 748).strokeColor('#ccd5de').stroke()
    doc
      .font('Helvetica')
      .fontSize(9)
      .fillColor('#42566b')
      .text('Old Alex Hub, LLC     /     ' + title, 54, 758, { lineBreak: false })
      .text(i + 1 + ' / ' + pages, 510, 758, { lineBreak: false })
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
