const assert = require('node:assert/strict')
const test = require('node:test')
const {readFileSync} = require('node:fs')
const {join} = require('node:path')
const vm = require('node:vm')

function fixture(listTips, {all = false, jars = false} = {}) {
  let exported, error, methods
  const client = {
    listTips,
    listJars: listTips,
    downloadJars(rows) {
      exported = rows
    },
    downloadTips(rows) {
      exported = rows
    }
  }
  const Vue = {
    createApp(options) {
      methods = options.methods
      return {use() {}, mount() {}}
    }
  }
  vm.runInNewContext(
    readFileSync(join(__dirname, '../../static/admin.js'), 'utf8'),
    {
      window: {createLNbitsExtensionClient: () => client},
      Vue,
      Quasar: {}
    }
  )
  const state = {
    selectedJar: all ? null : {id: 'jar'},
    jarsTable: {search: 'coffee'},
    tipsTable: {search: 'find'},
    showError(err) {
      error = err
    }
  }
  return async () => {
    await methods.exportTips.call(state, jars)
    assert.equal(state.exporting, false)
    return {exported, error}
  }
}

test('exports every filtered page for one jar', async () => {
  const run = fixture((id, opts) => {
    assert.equal(id, 'jar')
    assert.equal(opts.search, 'find')
    return {
      total: 101,
      tips: Array.from({length: opts.page === 1 ? 100 : 1}, (_, n) => ({
        id: String(n + (opts.page - 1) * 100),
        jarId: id
      }))
    }
  })
  const result = await run()
  assert.equal(result.error, undefined)
  assert.equal(result.exported.length, 101)
})

test('stops before download for mixed jars, duplicate rows and oversize lists', async () => {
  const row = {id: 'one', jarId: 'jar'}
  for (const response of [
    {total: 1, tips: [{...row, jarId: 'other'}]},
    {total: 2, tips: [row, row]},
    {total: 10001, tips: []}
  ]) {
    const result = await fixture(() => response)()
    assert.ok(result.error)
    assert.equal(result.exported, undefined)
  }
})

test('includes all jars when no tip filter is selected', async () => {
  const result = await fixture(
    (id, opts) => {
      assert.equal(id, undefined)
      assert.equal(opts.search, 'find')
      return {
        total: 2,
        tips: [
          {id: 'a', jarId: 'one'},
          {id: 'b', jarId: 'two'}
        ]
      }
    },
    {all: true}
  )()
  assert.equal(result.error, undefined)
  assert.equal(result.exported.length, 2)
})

test('jar exports use their own search and ignore the selected tip filter', async () => {
  const result = await fixture(
    opts => {
      assert.equal(opts.search, 'coffee')
      return {total: 1, jars: [{id: 'coffee'}]}
    },
    {jars: true}
  )()
  assert.equal(result.error, undefined)
  assert.equal(result.exported[0].id, 'coffee')
})
