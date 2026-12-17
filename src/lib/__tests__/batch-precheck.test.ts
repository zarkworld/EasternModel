import { describe, it, expect } from 'vitest'
import { detectBulkTask, bulkPrecheckNote } from '../batch-precheck'

describe('detectBulkTask — bulk instructions get a precheck, ordinary ones do not', () => {
  it('the measured failure: 爬取全部作品+逐部磁力', () => {
    const d = detectBulkTask('爬取全部作品，逐部找磁力链接')
    expect(d.isBulk).toBe(true)
    expect(d.signals).toContain('全部')
    expect(d.signals).toContain('逐部')
    expect(d.estimateHint).toContain('只读盘点')
    expect(d.estimateHint).toContain('全量/抽样/分批')
    expect(d.estimateHint).toContain('checkpoint')
  })

  it('scope over a collection, Chinese', () => {
    expect(detectBulkTask('把这个文件夹里所有文件都重命名').isBulk).toBe(true)
    expect(detectBulkTask('每个视频都生成一份字幕清单').isBulk).toBe(true)
    expect(detectBulkTask('批量下载列表里的链接').isBulk).toBe(true)
  })

  it('scope over a collection, English', () => {
    expect(detectBulkTask('Download all the files in this list').isBulk).toBe(true)
    expect(detectBulkTask('For each entry, fetch its link').isBulk).toBe(true)
    expect(detectBulkTask('Process every video one by one').isBulk).toBe(true)
  })

  it('an explicit large count over a collection', () => {
    expect(detectBulkTask('处理这 200 个文件').isBulk).toBe(true)
    expect(detectBulkTask('处理这 3 个文件').isBulk).toBe(false)
  })

  it('ordinary instructions stay clean', () => {
    expect(detectBulkTask('帮我写一个排序函数').isBulk).toBe(false)
    expect(detectBulkTask('这个文件全部读完，总结一下').isBulk).toBe(false)
    expect(detectBulkTask('所有人都同意这个方案吗').isBulk).toBe(false)
    expect(detectBulkTask('all good, ship it').isBulk).toBe(false)
    expect(detectBulkTask('').isBulk).toBe(false)
    expect(detectBulkTask('   ').signals).toEqual([])
  })

  it('bulkPrecheckNote is the injection line or null', () => {
    expect(bulkPrecheckNote('逐个检查目录里的文件')).toContain('疑似批量')
    expect(bulkPrecheckNote('今天天气怎么样')).toBeNull()
  })
})
