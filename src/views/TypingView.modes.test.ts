import { mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { loadArticles, loadWords } from '@/data/loader'
import { useFreeText } from '@/composables/useFreeText'
import { useSave } from '@/composables/useSave'
import TypingView from './TypingView.vue'

const routeRef = vi.hoisted(() => ({ params: { id: 's6-marathon-essay' } }))
const routerMock = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }))

vi.mock('vue-router', () => ({
  useRoute: () => routeRef,
  useRouter: () => routerMock,
}))

const { unlockStage, resetAll, getLevelResult, getTypingProgress } = useSave()
const { setFreeText } = useFreeText()

let wrapper: VueWrapper | null = null

beforeAll(async () => {
  // 预加载数据：避免假定时器下真实动态 import 尚未完成导致等待超时
  await Promise.all([loadArticles(), loadWords()])
})

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
  localStorage.clear()
  resetAll()
  routerMock.push.mockClear()
  routerMock.replace.mockClear()
  routeRef.params.id = 's6-marathon-essay'
  unlockStage('s6')
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

async function waitFor(cond: () => boolean, label: string): Promise<void> {
  const step = 10
  for (let waited = 0; waited <= 10000; waited += step) {
    if (cond()) return
    await nextTick()
    await vi.advanceTimersByTimeAsync(step)
  }
  throw new Error(`等待超时：${label}`)
}

function targetChars(view: VueWrapper): string[] {
  return view.findAll('.tv-char').map((node) => node.text())
}

function feed(view: VueWrapper, text: string): void {
  const vm = view.vm as unknown as { feed: (value: string) => void }
  vm.feed(text)
}

describe('TypingView 挑战模式（S6）', () => {
  it('耐力长跑：打完全篇后按速度与正确率达标并记录段位', async () => {
    const view = mount(TypingView)
    wrapper = view
    await waitFor(() => view.findAll('.tv-char').length >= 300, '文章目标加载')

    const chars = targetChars(view)
    expect(chars.length).toBeGreaterThan(300)

    // 首字启动计时，10 秒后一次性完成剩余文本：速度远高于 70 字/分
    feed(view, chars[0])
    await nextTick()
    await vi.advanceTimersByTimeAsync(10000)
    feed(view, chars.slice(1).join(''))
    await nextTick()

    expect(view.find('.result').exists()).toBe(true)
    expect(view.find('.result__pass--ok').exists()).toBe(true)
    expect(view.find('.result__pass--ok').text()).toBe('达标')

    const result = getLevelResult('s6-marathon-essay')
    expect(result?.passed).toBe(true)
    expect(result?.bestSpeed).toBeGreaterThan(70)
    expect(result?.rank).toBe('S')
  })

  it('无尽词流：累计错误达到上限后自动结算', async () => {
    routeRef.params.id = 's6-endless'
    const view = mount(TypingView)
    wrapper = view
    await waitFor(() => view.findAll('.tv-char').length >= 1000, '词流目标加载')

    // 词流中不含「龘」字，连续 10 次错误即触发结束
    feed(view, '龘'.repeat(10))
    await nextTick()

    expect(view.find('.result').exists()).toBe(true)
    expect(view.find('.result__pass--fail').exists()).toBe(true)
    expect(view.find('.result').text()).toContain('无尽词流结束')
    expect(getLevelResult('s6-endless')?.passed).toBe(false)
  }, 20000)

  it('逐段提速：首段达标后短暂提示并进入下一段', async () => {
    routeRef.params.id = 's6-speedup-classic'
    const view = mount(TypingView)
    wrapper = view
    await waitFor(() => view.findAll('.tv-char').length > 0, '第一段加载')
    expect(view.find('.typing__mode').text()).toContain('第 1/')

    const chars = targetChars(view)
    feed(view, chars[0])
    await nextTick()
    await vi.advanceTimersByTimeAsync(1000)
    feed(view, chars.slice(1).join(''))
    await nextTick()

    expect(view.find('.typing__banner').text()).toContain('第 1 段达标')
    await vi.advanceTimersByTimeAsync(1200)
    await nextTick()
    expect(view.find('.typing__mode').text()).toContain('第 2/')
  })

  it('毕业综合：第一段达标后进入第二段', async () => {
    routeRef.params.id = 's6-gauntlet'
    const view = mount(TypingView)
    wrapper = view
    await waitFor(() => view.findAll('.tv-char').length > 0, '第一段加载')
    expect(view.find('.typing__mode').text()).toContain('第 1/3 段')

    const chars = targetChars(view)
    feed(view, chars[0])
    await nextTick()
    await vi.advanceTimersByTimeAsync(1000)
    feed(view, chars.slice(1).join(''))
    await nextTick()

    expect(view.find('.typing__banner').text()).toContain('第 1 段达标')
    await vi.advanceTimersByTimeAsync(1200)
    await nextTick()
    expect(view.find('.typing__mode').text()).toContain('第 2/3 段')
  })

  it('限时冲刺：首次提交启动倒计时，超时自动结算', async () => {
    routeRef.params.id = 's6-sprint-poem'
    const view = mount(TypingView)
    wrapper = view
    await waitFor(() => view.findAll('.tv-char').length >= 1000, '冲刺目标加载')

    const chars = targetChars(view)
    const startedAt = Date.now()
    feed(view, chars[0])
    await nextTick()
    expect(view.find('.typing__mode').text()).toContain('剩余')

    // 直接把系统时间拨到 180 秒后，再触发一次 100ms 刷新（避免逐帧跑完 1800 次）
    vi.setSystemTime(startedAt + 180001)
    await vi.advanceTimersByTimeAsync(100)
    await nextTick()

    expect(view.find('.result').exists()).toBe(true)
    expect(view.find('.result__pass--fail').exists()).toBe(true)
    expect(view.find('.result').text()).toContain('限时冲刺结束')
    expect(getLevelResult('s6-sprint-poem')?.passed).toBe(false)
  }, 20000)

  it('常用二字词200/三字词200/四字词200：词间空格分隔、流式排布且每组 10 词按切片取词', async () => {
    unlockStage('s5')
    const words = await loadWords()
    const cases = [
      { id: 's5-words2-1', size: 2, pool: words.words2.slice(0, 200) },
      { id: 's5-words3-1', size: 3, pool: words.words3.slice(0, 200) },
      { id: 's5-words4-1', size: 4, pool: words.words4.slice(0, 200) },
    ]
    for (const item of cases) {
      routeRef.params.id = item.id
      const view = mount(TypingView)
      wrapper = view
      await waitFor(
        () => view.findAll('.tv-char').length === 10 * item.size,
        `${item.id} 第一组加载`,
      )

      // 词组以空格分隔，10 词一组共 9 个分隔符；流式布局而非 10 列网格
      expect(view.findAll('.tv-punct'), item.id).toHaveLength(9)
      expect(view.find('.typing__target--words').exists(), item.id).toBe(true)
      expect(view.find('.typing__target--flow').exists(), item.id).toBe(true)
      expect(view.find('.typing__target--grid').exists(), item.id).toBe(false)
      expect(view.find('.typing__mode').text(), item.id).toContain('每组 10 词')

      const chars = targetChars(view)
      const allowed = new Set(item.pool)
      for (let offset = 0; offset < chars.length; offset += item.size) {
        const word = chars.slice(offset, offset + item.size).join('')
        expect(allowed.has(word), `${item.id} 词组 ${word}`).toBe(true)
      }

      // 首组达标写入进度
      feed(view, chars[0])
      await nextTick()
      await vi.advanceTimersByTimeAsync(1000)
      feed(view, chars.slice(1).join(''))
      await nextTick()
      expect(view.find('.typing__banner').text(), item.id).toContain('达标')
      expect(getTypingProgress(item.id)?.groupIndex, item.id).toBe(1)

      wrapper?.unmount()
      wrapper = null
    }
  }, 20000)

  it('自由模式：完成后显示结算面板且不展示达标徽章', async () => {
    routeRef.params.id = 'free'
    setFreeText('自由测试', '跟打器自由练习测试')
    const view = mount(TypingView)
    wrapper = view
    await waitFor(() => view.findAll('.tv-char').length > 0, '自由文本加载')

    const chars = targetChars(view)
    feed(view, chars.join(''))
    await nextTick()

    expect(view.find('.result').exists()).toBe(true)
    expect(view.find('.result').text()).toContain('自由练习完成')
    // 自由模式不传 passed，不显示达标/未达标徽章
    expect(view.find('.result__pass').exists()).toBe(false)
  })
})
