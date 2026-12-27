import { formatScore } from './format.js'

// 图中变化与页面展示的一位小数一致。按十分之一分做减法，避免出现负零。
const tenths = value => Math.round(Number(formatScore(value)) * 10)

export function scoreChange(points) {
  if (points.length < 2) return null
  return (tenths(points.at(-1).value) - tenths(points.at(-2).value)) / 10
}

// 三条有标值的网格线。取能包住全部得分的最小整五分间隔，至少展示 10 分跨度。
export function scoreAxis(points) {
  const values = points.map(point => tenths(point.value) / 10)
  const low = Math.floor(Math.min(...values) / 5) * 5
  const high = Math.ceil(Math.max(...values) / 5) * 5
  const step = Math.max(5, Math.ceil((high - low) / 10) * 5)
  const center = Math.round((low + high) / 10) * 5
  const min = Math.max(Math.min(0, low), Math.min(center - step, Math.max(100, high) - 2 * step))
  return [min + 2 * step, min + step, min]
}
