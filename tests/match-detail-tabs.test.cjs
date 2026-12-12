'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

// Run the actual navigation and event handlers without constructing a match,
// publishing a pick or opening an authenticated account.
const file = require.resolve('../src/pages/MatchDetail.tsx');
const ast = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const bindings = new Map();
let nav, panel;
function visit(node) {
  if (ts.isVariableDeclaration(node) && node.initializer) {
    bindings.set(node.name.getText(ast), node.initializer.getText(ast));
  }
  if (ts.isJsxElement(node)) {
    const attributes = node.openingElement.attributes.getText(ast);
    if (attributes.includes('role="tablist"')) nav = node;
    if (attributes.includes('role="tabpanel"')) panel = node;
  }
  ts.forEachChild(node, visit);
}
visit(ast);
assert(nav && panel && nav.end <= panel.getStart(ast));
const names = ['detailTabOrder', 'detailTabId', 'detailPanelId', 'handleRovingTabKeyDown',
  'translations', 't', 'detailTabItems', 'activateTab'];
const declarations = names.map(name => {
  assert(bindings.has(name), name);
  return 'const ' + name + ' = ' + bindings.get(name) + ';';
});
const body = `module.exports = (language, activeTab, setActiveTab, document, window) => {
  ${declarations.join('\n')}
  return [${nav.getText(ast)}, ${panel.openingElement.getText(ast)}${panel.closingElement.getText(ast)}];
}`;
const compiled = { exports: {} };
vm.runInNewContext(ts.transpileModule(body, { compilerOptions: {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX
} }).outputText, { module: compiled, exports: compiled.exports, require });

function mount({ initial = 'overview', language = 'zh', scrolled = false } = {}) {
  let active = initial;
  const events = [];
  const panelElement = {
    getBoundingClientRect: () => ({ top: scrolled ? -800 : 315 }),
    scrollIntoView: options => events.push('scroll:' + options.block),
  };
  const doc = { getElementById(id) {
    if (id === 'match-detail-panel') return panelElement;
    return { parentElement: { getBoundingClientRect: () => ({ bottom: 300 }) },
      focus: () => events.push('focus:' + id) };
  } };
  const [tabs, section] = compiled.exports(language, active, key => { active = key; }, doc, { requestAnimationFrame: fn => fn() });
  const buttons = Array.from(tabs.props.children, item => item.props);
  const selected = buttons.filter(row => row['aria-selected']);
  assert.equal(selected.length, 1);
  assert.equal(section.props['aria-labelledby'], selected[0].id);
  assert(buttons.every(row => row.role === 'tab' && row['aria-controls'] === section.props.id));
  assert(buttons.every(row => row.tabIndex === (row === selected[0] ? 0 : -1)));
  return { buttons, selected: selected[0], events, active: () => active };
}

test('detail tabs provide separate history and settlement views in both languages', () => {
  const zh = mount({ initial: 'history' });
  assert.deepEqual(zh.buttons.map(row => row.children), ['分析', '赔率', '阵容', '历史', '复盘']);
  assert.equal(zh.selected.children, '复盘');
  zh.buttons[3].onClick();
  assert.equal(zh.active(), 'form');
  assert.deepEqual(zh.events, []);
  assert.equal(mount({ initial: 'form', language: 'en' }).selected.children, 'Form');
});

test('detail tabs rotate by keyboard, with Home and End and a single focus target', () => {
  for (const [start, key, next] of [
    ['overview', 'ArrowLeft', 'history'], ['history', 'ArrowRight', 'overview'],
    ['evidence', 'ArrowRight', 'form'], ['form', 'End', 'history'], ['form', 'Home', 'overview'],
  ]) {
    const view = mount({ initial: start });
    let prevented = false;
    view.selected.onKeyDown({ key, preventDefault() { prevented = true; } });
    assert(prevented);
    assert.equal(view.active(), next);
    assert.deepEqual(view.events, ['focus:match-detail-tab-' + next]);
  }
});

test('a sticky tab switches deep content back to its start without jumping on reselect', () => {
  const view = mount({ scrolled: true });
  view.selected.onClick();
  assert.deepEqual(view.events, []);
  view.buttons[1].onClick();
  assert.equal(view.active(), 'probability');
  assert.deepEqual(view.events, ['scroll:start']);
});
