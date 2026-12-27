import assert from 'node:assert/strict'

const luma = rgb => {
  const [r, g, b] = rgb.slice(0, 3).map(x => x / 255).map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
  return r * 0.2126 + g * 0.7152 + b * 0.0722
}
export const contrast = (a, b) => (Math.max(luma(a), luma(b)) + 0.05) / (Math.min(luma(a), luma(b)) + 0.05)

// Check the final cascaded colors in the opaque workspace, including translucent
// badges. The canvas resolves the browser's rgb, color() and oklch() syntaxes.
export async function checkText(page, selector = null) {
  const samples = await page.evaluate(selector => {
    const context = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
    const normalize = color => {
      context.clearRect(0, 0, 1, 1)
      context.fillStyle = color
      context.fillRect(0, 0, 1, 1)
      return [...context.getImageData(0, 0, 1, 1).data]
    }
    const blend = (color, bg) => bg.map((v, i) => v + (color[i] - v) * (color[3] / 255))
    const samples = []
    function check(element, surface) {
      if (element.matches(':disabled,[aria-disabled="true"],.sr-only,svg,script,style')) return
      const style = getComputedStyle(element)
      if (style.display === 'none' || style.visibility === 'hidden') return
      const bg = blend(normalize(style.backgroundColor), surface)
      const text = [...element.childNodes].find(n => n.nodeType === Node.TEXT_NODE && n.textContent.trim())
      if (text && (!selector || element.closest(selector)) && element.getClientRects().length > 0) {
        samples.push({ label: text.textContent.trim().slice(0, 18), color: blend(normalize(style.color), bg), bg, size: parseFloat(style.fontSize) })
      }
      for (const child of element.children) check(child, bg)
    }
    check(document.body, [255, 255, 255])
    return samples
  }, selector)
  assert.ok(samples.length > (selector ? 0 : 15), `No visible text found for ${selector}`)
  for (const sample of samples) {
    const ratio = contrast(sample.color, sample.bg)
    assert.ok(sample.size >= 12, sample.label + ' is only ' + sample.size + 'px')
    assert.ok(ratio >= (sample.size >= 24 ? 3 : 4.5), sample.label + ' contrast ' + ratio.toFixed(2))
  }
}
