/**
 * Vitest 测试环境初始化。
 * Node 25+ 在未提供 --localstorage-file 时会在 globalThis 上暴露返回 undefined 的 localStorage，
 * 且 jsdom 的 window.localStorage 也会受其影响；这里在缺失时回填一个内存版 Storage，
 * 让测试正常读写/清理存档（浏览器运行时不受影响）。
 */
class MemoryStorage implements Storage {
  private readonly store = new Map<string, string>()

  get length(): number {
    return this.store.size
  }

  clear(): void {
    this.store.clear()
  }

  getItem(key: string): string | null {
    return this.store.get(key) ?? null
  }

  key(index: number): string | null {
    return [...this.store.keys()][index] ?? null
  }

  removeItem(key: string): void {
    this.store.delete(key)
  }

  setItem(key: string, value: string): void {
    this.store.set(key, String(value))
  }
}

if (typeof globalThis.localStorage === 'undefined') {
  Object.defineProperty(globalThis, 'localStorage', {
    value: new MemoryStorage(),
    configurable: true,
  })
}
