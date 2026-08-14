import React from 'react'
import { act } from 'react-dom/test-utils'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { usePolling } from '../../src/hooks/usePolling'

// 轻量 renderHook：不引入 @testing-library（离线环境），用 react-dom 直接挂载。
// Probe 是模块级稳定组件，rerender 只换 props，避免组件类型变化导致 remount。
interface ProbeProps<Props> {
  hook: (props: Props) => void
  props: Props
}

function Probe<Props>({ hook, props }: ProbeProps<Props>) {
  hook(props)
  return null
}

function renderHook<Props>(hook: (props: Props) => void, initialProps: Props) {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root: Root = createRoot(container)
  let props: Props = initialProps

  const render = () => {
    root.render(React.createElement(Probe, { hook, props }))
  }

  act(() => {
    render()
  })

  return {
    rerender: (nextProps: Props) => {
      props = nextProps
      act(() => {
        render()
      })
    },
    unmount: () => {
      act(() => {
        root.unmount()
      })
      container.remove()
    }
  }
}

describe('usePolling', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('runs the task immediately and then on every interval', async () => {
    const task = vi.fn(async () => {})
    renderHook(() => usePolling(task, 1000), undefined)

    // 立即执行一次
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(task).toHaveBeenCalledTimes(1)

    // 每个间隔再执行
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000)
    })
    expect(task).toHaveBeenCalledTimes(2)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000)
    })
    expect(task).toHaveBeenCalledTimes(4)
  })

  it('schedules the next run after the task completes, not in parallel', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const task = vi.fn(async () => {
      await gate
    })
    renderHook(() => usePolling(task, 1000), undefined)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(task).toHaveBeenCalledTimes(1)
    // 任务挂起中（gate 未释放），间隔 1s 到期也不会并发触发
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000)
    })
    expect(task).toHaveBeenCalledTimes(1)
    // 释放 gate → 任务完成 → 调度下一个 → 再过一个间隔执行
    await act(async () => {
      release()
      await Promise.resolve()
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000)
    })
    expect(task).toHaveBeenCalledTimes(2)
  })

  it('keeps polling after the task throws', async () => {
    const task = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValue(undefined)
    renderHook(() => usePolling(task, 1000), undefined)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000)
    })
    expect(task).toHaveBeenCalledTimes(2)
  })

  it('uses the latest task closure on every run', async () => {
    const first = vi.fn(async () => {})
    const second = vi.fn(async () => {})
    const { rerender } = renderHook((task: () => Promise<void>) => usePolling(task, 1000), first)
    rerender(second)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000)
    })
    expect(second).toHaveBeenCalledTimes(1)
    expect(first).toHaveBeenCalledTimes(1) // 只有首次是旧闭包
  })

  it('stops polling on unmount', async () => {
    const task = vi.fn(async () => {})
    const { unmount } = renderHook(() => usePolling(task, 1000), undefined)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    unmount()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000)
    })
    expect(task).toHaveBeenCalledTimes(1)
  })

  it('restarts the schedule when the interval changes', async () => {
    const task = vi.fn(async () => {})
    const { rerender } = renderHook((interval: number) => usePolling(task, interval), 1000)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    // interval 变化 → effect 重启 → 立即执行一次（第 2 次）并按新间隔调度
    rerender(500)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500)
    })
    expect(task).toHaveBeenCalledTimes(3)
  })
})
