/**
 * 词组练习库构建脚本：基于 RIME98 词库与《现代汉语常用词表》词频分层提取常用词。
 *
 * 用法：tsx scripts/build-words.ts
 *
 * 输入（scripts/sources/）：
 *   - wubi98_ci.dict.yaml   RIME98 词组码表（text\tcode\tweight[\tstem]）
 *   - wubi98.dict.yaml      RIME98 单字码表（用于校验词组 98 编码）
 *   - common-words.tsv      《现代汉语常用词表（草案）》词频表（频序号 / 词语 / 专名分类）
 *
 * 规则：
 *   - 只取纯汉字二/三/四字词；按《现代汉语常用词表》频序号升序分层
 *   - 剔除专名（人名/地名）与黑名单词，按词去重
 *   - 各词长先按词频排序，再取频序区间（0 基半开区间）：
 *       二字词 [3000, 5000) → 2000 词（10 关 × 200）
 *       三字词 [1000, 2000) → 1000 词（5 关 × 200）
 *       四字词 [1000, 2000) → 1000 词（5 关 × 200）
 *   - 逐词校验 98 词库编码符合五笔词组取码规则（二 AaAbBaBb / 三 AaBaCaCb / 四 AaBaCaZa）
 *
 * 输出（src/data/generated/）：
 *   - words.json   可直接导入练习器的 JSON：{ words2, words3, words4, codes }
 *   - words.tsv    带 98 编码、词频序与关卡归属的 TSV（可直接导入/审查）
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SOURCES = resolve(ROOT, 'scripts/sources')
const OUT_ROOT = resolve(ROOT, 'src/data/generated')

const PURE_HAN = /^[\u4e00-\u9fff]+$/

/**
 * 词组黑名单（在原有 top 词审查基础上，补充当前频段候选中的不雅/敏感/专名化词）。
 * 判定标准：无通用教学价值、商业品牌、不雅/敏感/政治争议词。
 */
export const WORD_BLACKLIST: readonly string[] = [
  // 商业品牌/专名
  '百度',
  '新浪',
  '淘宝',
  '雅虎',
  '诺基亚',
  '爱立信',
  '富士通',
  '摩托罗拉',
  '卡巴斯基',
  '阿尔卡特',
  '奥林巴斯',
  '纳斯达克',
  '可口可乐',
  '麦当劳',
  '英特尔',
  '阿里巴巴',
  // 日本企业形态，非中文通用词
  '株式会社',
  // 不当/敏感词
  '靖国神社',
  '花花公子',
  '番号',
  '色情',
  '赌博',
  '尸体',
  '贿赂',
  '婚外恋',
  '洋鬼子',
  '独裁者',
  '多党制',
]

type WordLength = 2 | 3 | 4

interface FrequencyEntry {
  /** 《现代汉语常用词表》频序号（越小越常用） */
  rank: number
  /** 是否专名（人名 / 地名） */
  proper: boolean
}

interface DictWord {
  text: string
  code: string
  weight: number
}

interface WordLibraryItem {
  text: string
  code: string
  length: WordLength
  rank: number
  level: string
}

/** 各词长的词频分层区间（0 基半开区间，按该词长词频升序后的下标） */
const BAND: Record<WordLength, { start: number; end: number }> = {
  2: { start: 3000, end: 5000 },
  3: { start: 1000, end: 2000 },
  4: { start: 1000, end: 2000 },
}

/** 每关词数（与 stages.ts 的 S5 关卡划分保持一致） */
const WORDS_PER_LEVEL = 200

/** TSV 表头（UTF-8，无 BOM） */
const TSV_HEADER = 'word\tcode\tlength\trank\tlevel'

/** 解析《现代汉语常用词表》TSV：词 → 最小频序号 / 是否专名 */
function parseFrequency(): Map<string, FrequencyEntry> {
  const text = readFileSync(resolve(SOURCES, 'common-words.tsv'), 'utf8').replace(/^\uFEFF/, '')
  const lines = text.split(/\r?\n/)
  const header = (lines[0] ?? '').split('\t')
  const rankIdx = header.indexOf('频序号')
  const wordIdx = header.indexOf('词语')
  const properIdx = header.indexOf('专名分类')
  if (rankIdx < 0 || wordIdx < 0 || properIdx < 0) {
    throw new Error('common-words.tsv 缺少必要列（频序号 / 词语 / 专名分类）')
  }
  const result = new Map<string, FrequencyEntry>()
  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i]
    if (!line) continue
    const cols = line.split('\t')
    const word = (cols[wordIdx] ?? '').normalize('NFC')
    if (!PURE_HAN.test(word)) continue
    const len = [...word].length
    if (len < 2 || len > 4) continue
    const rank = Number(cols[rankIdx])
    if (!Number.isFinite(rank) || rank <= 0) continue
    const proper = (cols[properIdx] ?? '').trim().length > 0
    const prev = result.get(word)
    if (!prev || rank < prev.rank) result.set(word, { rank, proper })
  }
  return result
}

/** 解析 RIME98 单字码表，返回 字 → 全码（取最长编码，同长度保留权重高者） */
function parseSingleCodes(): Map<string, string> {
  const text = readFileSync(resolve(SOURCES, 'wubi98.dict.yaml'), 'utf8')
  const lines = text.split(/\r?\n/)
  const best = new Map<string, { code: string; weight: number }>()
  let inBody = false
  for (const line of lines) {
    if (!inBody) {
      if (line.trim() === '...') inBody = true
      continue
    }
    if (!line || line.startsWith('#')) continue
    const cols = line.split('\t')
    if (cols.length < 2) continue
    const ch = cols[0]
    if ([...ch].length !== 1) continue
    const code = cols[1]
    if (!/^[a-z]+$/.test(code)) continue
    const weight = Number(cols[2]) || 0
    const prev = best.get(ch)
    const better =
      !prev ||
      code.length > prev.code.length ||
      (code.length === prev.code.length && weight > prev.weight)
    if (better) best.set(ch, { code, weight })
  }
  const result = new Map<string, string>()
  for (const [ch, entry] of best) result.set(ch, entry.code)
  return result
}

/** 解析 RIME98 词组码表，按词长分组并去重（同词保留权重最高条目） */
function parseWordDict(): Map<WordLength, Map<string, DictWord>> {
  const text = readFileSync(resolve(SOURCES, 'wubi98_ci.dict.yaml'), 'utf8')
  const lines = text.split(/\r?\n/)
  const result: Map<WordLength, Map<string, DictWord>> = new Map([
    [2, new Map()],
    [3, new Map()],
    [4, new Map()],
  ])
  let inBody = false
  for (const line of lines) {
    if (!inBody) {
      if (line.trim() === '...') inBody = true
      continue
    }
    if (!line || line.startsWith('#')) continue
    const cols = line.split('\t')
    if (cols.length < 3) continue
    const word = cols[0].normalize('NFC')
    if (!PURE_HAN.test(word)) continue
    const len = [...word].length
    if (len < 2 || len > 4) continue
    const code = cols[1]
    if (!/^[a-z]+$/.test(code)) continue
    const weight = Number(cols[2]) || 0
    const bucket = result.get(len as WordLength)
    if (!bucket) continue
    const prev = bucket.get(word)
    if (!prev || weight > prev.weight) bucket.set(word, { text: word, code, weight })
  }
  return result
}

/** 按五笔词组规则计算期望全码（与 RIME encoder rules 一致） */
function expectedWordCode(word: string, charCodes: Map<string, string>): string | null {
  const full: string[] = []
  for (const ch of word) {
    const code = charCodes.get(ch)
    if (!code || code.length < 2) return null
    full.push(code)
  }
  if (full.length === 2) return `${full[0].slice(0, 2)}${full[1].slice(0, 2)}`
  if (full.length === 3) return `${full[0][0]}${full[1][0]}${full[2].slice(0, 2)}`
  if (full.length === 4) return `${full[0][0]}${full[1][0]}${full[2][0]}${full[3][0]}`
  return null
}

/** 构建分层词库并返回 JSON 数据与 TSV 文本 */
function buildLibrary(): {
  json: {
    words2: string[]
    words3: string[]
    words4: string[]
    codes: Record<string, string>
  }
  tsv: string
  summary: string
} {
  const frequency = parseFrequency()
  const charCodes = parseSingleCodes()
  const dict = parseWordDict()
  const blacklist = new Set(WORD_BLACKLIST)
  const words: Record<WordLength, string[]> = { 2: [], 3: [], 4: [] }
  const codes: Record<string, string> = {}
  const tsvRows: string[] = [TSV_HEADER]
  const summaryParts: string[] = []

  for (const length of [2, 3, 4] as const) {
    const bucket = dict.get(length)
    if (!bucket) throw new Error(`缺少 ${length} 字词码表`)
    const candidates: { word: string; code: string; rank: number }[] = []
    const invalid: string[] = []

    for (const entry of bucket.values()) {
      const freq = frequency.get(entry.text)
      if (!freq || freq.proper || blacklist.has(entry.text)) continue
      const expected = expectedWordCode(entry.text, charCodes)
      if (!expected || entry.code !== expected) {
        invalid.push(`${entry.text}(${entry.code}，期望 ${expected ?? '无'})`)
        continue
      }
      candidates.push({ word: entry.text, code: entry.code, rank: freq.rank })
    }
    if (invalid.length > 0) {
      throw new Error(
        `${length} 字词编码校验失败 ${invalid.length} 条：${invalid.slice(0, 10).join('；')}`,
      )
    }

    candidates.sort((a, b) => a.rank - b.rank || (a.word < b.word ? -1 : a.word > b.word ? 1 : 0))
    const { start, end } = BAND[length]
    if (candidates.length < end) {
      throw new Error(`${length} 字词候选不足：${candidates.length}（需要 ${end}）`)
    }
    if ((end - start) % WORDS_PER_LEVEL !== 0) {
      throw new Error(`${length} 字词分层数量不是 ${WORDS_PER_LEVEL} 的整数倍`)
    }
    const selected = candidates.slice(start, end)
    const list = words[length]
    for (const [index, item] of selected.entries()) {
      const levelNo = Math.floor(index / WORDS_PER_LEVEL) + 1
      const level = `s5-words${length}-${levelNo}`
      list.push(item.word)
      codes[item.word] = item.code
      const row: WordLibraryItem = {
        text: item.word,
        code: item.code,
        length,
        rank: item.rank,
        level,
      }
      tsvRows.push(`${row.text}\t${row.code}\t${row.length}\t${row.rank}\t${row.level}`)
    }
    summaryParts.push(
      `${length} 字词 ${list.length}（频序区间 [${start}, ${end})，词频序 ${selected[0].rank}–${selected[selected.length - 1].rank}）`,
    )
  }

  return {
    json: { words2: words[2], words3: words[3], words4: words[4], codes },
    tsv: `${tsvRows.join('\n')}\n`,
    summary: summaryParts.join('；'),
  }
}

function build(): void {
  const { json, tsv, summary } = buildLibrary()
  mkdirSync(OUT_ROOT, { recursive: true })
  writeFileSync(resolve(OUT_ROOT, 'words.json'), JSON.stringify(json), 'utf8')
  writeFileSync(resolve(OUT_ROOT, 'words.tsv'), tsv, 'utf8')
  console.log(`[build-words] ${summary}；编码校验通过；黑名单 ${WORD_BLACKLIST.length}`)
}

function main(): void {
  build()
}

// 供 verify-data.ts 导入黑名单时，避免执行构建逻辑
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
