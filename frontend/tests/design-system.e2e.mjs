import assert from 'node:assert/strict'
import { button, mockWorkspace, saveScreen } from './review-fixture.mjs'

import { checkText, contrast } from './contrast.mjs'

async function geometry(control) {
  return control.evaluate(node => [node, ...node.querySelectorAll('svg')].map(element => {
    const { x, y, width, height } = element.getBoundingClientRect()
    const style = getComputedStyle(element)
    return { x, y, width, height, transitions: style.transitionDuration, animation: style.animationName }
  }))
}

async function stable(page, control) {
  await control.scrollIntoViewIfNeeded()
  await page.mouse.move(2, 2)
  const before = await geometry(control)
  await control.hover()
  await page.waitForTimeout(220)
  assert.deepEqual(await geometry(control), before, 'hover must not move the button or icon')
  await page.mouse.down()
  try {
    await page.waitForTimeout(180)
    assert.deepEqual(await geometry(control), before, 'press must not move the button or icon')
  } finally {
    await page.mouse.move(2, 2)
    await page.mouse.up()
  }
  for (const item of before) {
    assert.equal(item.animation, 'none')
    assert.equal(item.transitions, '0s', 'buttons must give immediate feedback')
  }
}

export default async function designSystem(page, prefix, output) {
  const { unexpected } = await mockWorkspace(page)
  await button(page, /平均分/).waitFor()
  await page.keyboard.press('Tab')
  const skip = page.getByRole('link', { name: '跳到主内容' })
  assert.equal(await skip.evaluate(node => node === document.activeElement), true, 'first tab is a skip link')
  await page.keyboard.press('Enter')
  assert.equal(await page.evaluate(() => document.activeElement.tagName), 'MAIN')
  await page.keyboard.press('Tab')
  assert.ok(await page.evaluate(() => {
    const style = getComputedStyle(document.activeElement)
    return document.activeElement.matches(':focus-visible') && style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2
  }), 'keyboard focus is visible')
  const primary = button(page, /投递纳管材料/)
  await checkText(page)
  for (const item of [primary, button(page, /系统登记簿/), button(page, /平均分/), button(page, /快览/)]) await stable(page, item)
  const colors = await page.evaluate(() => {
    const style = getComputedStyle(document.documentElement)
    const context = document.createElement('canvas').getContext('2d')
    const rgb = value => {
      context.fillStyle = value
      context.fillRect(0, 0, 1, 1)
      return [...context.getImageData(0, 0, 1, 1).data]
    }
    return Object.fromEntries(['canvas', 'card', 'ink', 'ink-soft', 'muted', 'faint', 'primary', 'ok', 'bad', 'warn', 'info']
      .map(key => [key, rgb(style.getPropertyValue('--color-' + key))]))
  })
  for (const name of ['ink', 'ink-soft', 'muted', 'faint', 'primary', 'ok', 'bad', 'warn', 'info']) {
    for (const bg of ['canvas', 'card']) assert.ok(contrast(colors[name], colors[bg]) >= 4.5, name + ' text contrast fails on ' + bg)
  }
  assert.equal(await page.evaluate(() => document.getAnimations().filter(a => a.effect.getTiming().iterations === Infinity).length), 0)
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' })
  for (const [width, height, font] of [
    [1920, 1080, 16], [1440, 900, 16], [1280, 720, 16], [768, 1024, 16],
    [844, 390, 16], [390, 844, 16], [375, 760, 16], [375, 760, 20],
  ]) {
    await page.setViewportSize({ width, height })
    await page.evaluate(size => { document.documentElement.style.fontSize = size + 'px' }, font)
    await page.waitForFunction(() => document.getAnimations().every(a => a.playState !== 'running'))
    const overflow = await page.evaluate(() => {
      const main = document.querySelector('main')
      return Math.max(main.scrollWidth - main.clientWidth, document.documentElement.scrollWidth - innerWidth)
    })
    assert.ok(overflow < 2, 'main content is clipped at ' + width + 'px: ' + overflow)
    if (width === 375) await checkText(page)
    await saveScreen(page, output, 'layout-' + width + '-' + font)
  }
  assert.deepEqual(unexpected, [])
}
