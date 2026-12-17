import { afterEach, describe, expect, it } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { strToU8, zipSync } from 'fflate'
import { extractText, importTextFile } from '../src/main/services/text-import'

const directories: string[] = []

async function temporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'qrtool-text-'))
  directories.push(directory)
  return directory
}

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) =>
      rm(directory, { recursive: true, force: true })
    )
  )
})

describe('text import', () => {
  it.each(['md', 'markdown', 'json'])('keeps literal %s text and indentation', async (suffix) => {
    const file = path.join(await temporaryDirectory(), 'sample.' + suffix)
    const content = suffix === 'json' ? '{\n  "label": "示例"\n}\n' : '# 标题\n  **原文** 🧪\n'
    await writeFile(file, content)
    expect((await extractText(file)).text).toBe(content)
  })

  it.each(['txt', 'docx', 'odt'])('reports the %s limit without passing a truncated document to the UI', async (suffix) => {
    const file = path.join(await temporaryDirectory(), 'limit.' + suffix)
    for (const size of [50_000, 50_001]) {
      const text = 'A'.repeat(size)
      const bytes = suffix === 'txt' ? strToU8(text) : zipSync(suffix === 'odt'
        ? { 'content.xml': strToU8('<text:p>' + text + '</text:p>') }
        : { 'word/document.xml': strToU8('<w:p><w:r><w:t>' + text + '</w:t></w:r></w:p>') })
      await writeFile(file, bytes)
      const result = await importTextFile(file)
      expect(result.chars).toBe(size)
      expect(result.tooLong).toBe(size > 50_000)
      expect(result.ok).toBe(!result.tooLong)
      expect(result.text).toBe(result.ok ? text : '')
    }
  })

  it.each(['docx', 'odt'])('rejects malformed %s archives and incomplete XML', async (suffix) => {
    const file = path.join(await temporaryDirectory(), 'bad.' + suffix)
    await writeFile(file, 'invalid archive')
    expect((await extractText(file)).ok).toBe(false)
    await writeFile(file, zipSync(suffix === 'odt'
      ? { 'content.xml': strToU8('<text:p>partial') }
      : { 'word/document.xml': strToU8('<w:p><w:r><w:t>partial') }))
    expect((await extractText(file)).ok).toBe(false)
  })

  it('reads UTF-8 plain text and normalizes line endings', async () => {
    const directory = await temporaryDirectory()
    const file = path.join(directory, 'sample.txt')
    await writeFile(file, '\ufeff第一行\r\n第二行', 'utf8')
    const result = await extractText(file)
    expect(result.ok).toBe(true)
    expect(result.text).toBe('第一行\n第二行')
  })

  it('preserves leading and trailing whitespace when importing content', async () => {
    const directory = await temporaryDirectory()
    const file = path.join(directory, 'whitespace.txt')
    await writeFile(file, '  原始文本\r\n保留空白  \n ', 'utf8')
    const result = await extractText(file)
    expect(result.ok).toBe(true)
    expect(result.text).toBe('  原始文本\n保留空白  \n ')
  })

  it('rejects a whitespace-only document without treating it as QR content', async () => {
    const directory = await temporaryDirectory()
    const file = path.join(directory, 'empty.txt')
    await writeFile(file, '  \r\n\t ', 'utf8')
    const result = await extractText(file)
    expect(result.ok).toBe(false)
    expect(result.message).toContain('内容为空')
  })

  it('extracts every docx run and paragraph', async () => {
    const directory = await temporaryDirectory()
    const file = path.join(directory, 'sample.docx')
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
      <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:body>
          <w:p><w:r><w:t>第一段</w:t></w:r></w:p>
          <w:p><w:r><w:t>第二</w:t></w:r><w:r><w:t>段</w:t></w:r></w:p>
        </w:body>
      </w:document>`
    await writeFile(file, zipSync({ 'word/document.xml': strToU8(xml) }))
    const result = await extractText(file)
    expect(result.ok).toBe(true)
    expect(result.text).toBe('第一段\n第二段')
  })

  it('extracts ODT paragraphs', async () => {
    const directory = await temporaryDirectory()
    const file = path.join(directory, 'sample.odt')
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
      <office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"
        xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0">
        <office:body><office:text>
          <text:p>第一段</text:p>
          <text:p>第二段</text:p>
        </office:text></office:body>
      </office:document-content>`
    await writeFile(file, zipSync({ 'content.xml': strToU8(xml) }))
    const result = await extractText(file)
    expect(result.ok).toBe(true)
    expect(result.text).toBe('第一段\n第二段')
  })

  it('strips RTF controls', async () => {
    const directory = await temporaryDirectory()
    const file = path.join(directory, 'sample.rtf')
    await writeFile(file, '{\\rtf1\\ansi Hello\\par World}', 'latin1')
    const result = await extractText(file)
    expect(result.ok).toBe(true)
    expect(result.text).toBe('Hello\nWorld')
  })

  it('uses RTF control delimiters without inserting extra spaces or treating pard as a newline', async () => {
    const directory = await temporaryDirectory()
    const file = path.join(directory, 'tabs.rtf')
    await writeFile(file, '{\\rtf1\\ansi\\pard A\\tab B\\line C\\par\\pard D}', 'latin1')
    expect((await extractText(file)).text).toBe('A\tB\nC\nD')
  })

  it('preserves DOCX tabs, line breaks, empty paragraphs and mixed hyperlinks in document order', async () => {
    const directory = await temporaryDirectory()
    const file = path.join(directory, 'format.docx')
    const xml = '<w:document><w:body><w:p><w:r><w:t>A</w:t><w:tab/><w:t>B</w:t><w:br/><w:t>C</w:t></w:r>' +
      '<w:hyperlink><w:r><w:t>D</w:t></w:r></w:hyperlink><w:r><w:t>E &amp; F</w:t></w:r></w:p>' +
      '<w:p/><w:p><w:r><w:t xml:space="preserve"> G </w:t></w:r></w:p></w:body></w:document>'
    await writeFile(file, zipSync({ 'word/document.xml': strToU8(xml) }))
    expect((await extractText(file)).text).toBe('A\tB\nCDE & F\n\n G ')
  })

  it('keeps ODT mixed runs, headings, explicit spaces and line breaks in order', async () => {
    const directory = await temporaryDirectory()
    const file = path.join(directory, 'format.odt')
    const xml = '<office:document-content><office:body><office:text><text:h>标题</text:h>' +
      '<text:p>A<text:span>B</text:span>C<text:s text:c="3"/>D<text:line-break/>E<text:tab/>F</text:p>' +
      '</office:text></office:body></office:document-content>'
    await writeFile(file, zipSync({ 'content.xml': strToU8(xml) }))
    expect((await extractText(file)).text).toBe('标题\nABC   D\nE\tF')
  })

  it('limits only the extracted body and skips large unrelated archive entries', async () => {
    const directory = await temporaryDirectory()
    const file = path.join(directory, 'format.docx')
    const large = new Uint8Array(16 * 1024 * 1024 + 1)
    const document = strToU8('<w:document><w:p><w:r><w:t>ok</w:t></w:r></w:p></w:document>')
    await writeFile(file, zipSync({ 'word/document.xml': document, 'word/media/photo.png': large }))
    expect((await extractText(file)).text).toBe('ok')
    await writeFile(file, zipSync({ 'word/document.xml': large }))
    expect((await extractText(file)).message).toContain('正文过大')
  })

  it('refuses unbounded XML spaces and custom document entities', async () => {
    const directory = await temporaryDirectory()
    const file = path.join(directory, 'invalid.odt')
    for (const xml of [
      '<text:p>start<text:s text:c="99999999999"/></text:p>',
      '<!DOCTYPE text [<!ENTITY data "content">]><text:p>&data;</text:p>'
    ]) {
      await writeFile(file, zipSync({ 'content.xml': strToU8(xml) }))
      expect((await extractText(file)).ok).toBe(false)
    }
  })

  it('rejects unsupported files', async () => {
    const directory = await temporaryDirectory()
    const file = path.join(directory, 'sample.exe')
    await writeFile(file, 'x')
    const result = await extractText(file)
    expect(result.ok).toBe(false)
    expect(result.message).toContain('暂不支持')
  })
})

