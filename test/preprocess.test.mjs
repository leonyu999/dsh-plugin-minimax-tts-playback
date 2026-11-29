import { test } from 'node:test'
import assert from 'node:assert/strict'
import { preprocessMarkdown } from '../src/text.mjs'

test('spec scenario: reply containing a fenced code block', () => {
  const raw = '示例代码：\n```js\nconsole.log(1)\n```\n如上所示'
  assert.equal(preprocessMarkdown(raw), '示例代码：\n如上所示')
})

test('spec scenario: links and emphasis', () => {
  const raw = '请看 [文档](https://x.y) 中的 **重点** 部分'
  assert.equal(preprocessMarkdown(raw), '请看 文档 中的 重点 部分')
})

test('table rows are dropped entirely, including separator rows', () => {
  const raw = '结果如下：\n\n| 名称 | 值 |\n|---|---|\n| a | 1 |\n\n后续说明'
  assert.equal(preprocessMarkdown(raw), '结果如下：\n\n后续说明')
})

test('image references are dropped entirely', () => {
  const raw = '架构如图 ![架构图](https://x.y/a.png) 所示'
  assert.equal(preprocessMarkdown(raw), '架构如图  所示')
})

test('heading, blockquote, and list prefixes are removed', () => {
  const raw = '## 标题\n\n> 引用的一句话\n\n- 第一项\n* 第二项\n1. 第三项\n2) 第四项'
  assert.equal(
    preprocessMarkdown(raw),
    '标题\n\n引用的一句话\n\n第一项\n第二项\n第三项\n第四项',
  )
})

test('empty after cleaning: pure code reply', () => {
  assert.equal(preprocessMarkdown('```\ncode only\n```'), '')
  assert.equal(preprocessMarkdown('| a | b |\n|---|---|\n| 1 | 2 |'), '')
  assert.equal(preprocessMarkdown('![only an image](x.png)'), '')
  assert.equal(preprocessMarkdown(''), '')
  assert.equal(preprocessMarkdown('   \n\n  '), '')
})

test('paragraph breaks survive; 3+ newlines collapse', () => {
  assert.equal(preprocessMarkdown('第一段\n\n第二段'), '第一段\n\n第二段')
  assert.equal(preprocessMarkdown('第一段\n\n\n\n第二段'), '第一段\n\n第二段')
})

test('inline code keeps its content without backticks', () => {
  assert.equal(preprocessMarkdown('运行 `npm test` 即可'), '运行 npm test 即可')
})
