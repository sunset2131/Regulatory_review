import { parseReading } from './evidenceMarkdown'
import { openArchive } from './readingArchive'

self.onmessage = async ({ data }) => {
  try {
    const result = data.archive
      ? openArchive(new Uint8Array(await data.archive.arrayBuffer()), data.requestId)
      : parseReading(data)
    self.postMessage(result)
  } catch (error) {
    self.postMessage({ error: data.archive ? '图文包无法排版，请尝试纯文字阅读或预览原文件。' : error.message })
  }
}
