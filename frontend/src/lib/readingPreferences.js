export const preferenceKey = Symbol('readingPreferences')
export const fontSizes = [14, 16, 18, 20, 24]

function clean(input) {
  return { fontSize: fontSizes.includes(input?.fontSize) ? input.fontSize : 16, wrap: input?.wrap === true }
}

export function readingPreferences(username) {
  const key = 'reading:v1:' + username
  return {
    load() {
      try { return clean(JSON.parse(localStorage.getItem(key))) }
      catch { return clean() }
    },
    save(value) {
      try { localStorage.setItem(key, JSON.stringify(clean(value))) }
      catch { /* Storage may be disabled. The workspace still keeps its preferences. */ }
    },
  }
}
