import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { dragBounds } from '../src/panel-resize'

const panel = { x: 400, y: 60, width: 480, height: 700 }
const display = { x: 0, y: 30, width: 1440, height: 900 }

test('side and bottom grips resize only their respective axis', () => {
  assert.deepEqual(dragBounds(panel, display, 'right', 90, 60), { ...panel, width: 570 })
  assert.deepEqual(dragBounds(panel, display, 'bottom', 90, 60), { ...panel, height: 760 })
})

test('corner grips resize both axes and respect screen limits', () => {
  assert.deepEqual(
    dragBounds(panel, display, 'bottom-left', -500, 300),
    { x: 0, y: 60, width: 880, height: 870 }
  )
})
