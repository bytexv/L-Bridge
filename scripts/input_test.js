// Run with Node 20+ from the repo root. In-memory files and mock chooser only.
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { test } = require('node:test');
const source = require('node:fs').readFileSync('web/inputs.js', 'utf8');
function setup() {
  const element = () => ({
    value: '',
    insertAdjacentHTML() {},
    focus() {},
    setSelectionRange() {},
    addEventListener() {},
    classList: { remove() {} },
  });
  const controls = {};
  const form = {
    elements: { root: element(), prompt: element(), mode: { value: 'read' } },
    addEventListener() {},
    querySelector(s) {
      return (controls[s] ??= element());
    },
  };
  const requests = [];
  const api = async (route, data) => {
    requests.push(route);
    return data.browse ? { cancelled: true } : data;
  };
  vm.runInNewContext(source + '\nmountInputs(form)', { TextDecoder, TextEncoder, api, form });
  return { form, controls, requests };
}
const tick = () => new Promise((resolve) => setImmediate(resolve));
test('Open and drop share validation and preserve draft, settings and folder', async () => {
  for (const action of ['open', 'drop']) {
    const { form, controls, requests } = setup();
    const { prompt, root, mode } = form.elements;
    prompt.value = 'Draft';
    root.value = '/existing';
    const picker = controls['#goal-file'];
    const select = async (files) => {
      if (action === 'open') {
        picker.files = files;
        picker.onchange();
      } else form.ondrop({ preventDefault() {}, target: prompt, dataTransfer: { files, items: [] } });
      await tick();
    };
    const valid = new File(['Review 資料'], 'goal 日.txt');
    await select([valid]);
    assert.equal(prompt.value, 'Draft\n\nReview 資料');
    picker.oncancel();
    for (const files of [
      [valid],
      [valid, valid],
      [new File(['x'.repeat(32001)], 'large')],
      [new File(['secret'], '.env')],
      [new File(['\0'], 'binary')],
      [new File([Uint8Array.of(255)], 'invalid')],
      [new File([], 'empty')],
    ]) {
      await select(files);
      assert.equal(prompt.value, 'Draft\n\nReview 資料');
    }
    assert.equal(root.value, '/existing');
    assert.equal(mode.value, 'read');
    assert.deepEqual(requests, []);
  }
});
test('folder drops require a path or native picker, no creation on selection', async () => {
  const { form, controls, requests } = setup();
  const drop = (items) =>
    form.ondrop({
      preventDefault() {},
      dataTransfer: { items, files: [], getData: () => '/Example 空' },
    });
  drop([{ webkitGetAsEntry: () => ({ isDirectory: true }) }]);
  assert.equal(requests.length, 0);
  drop([]);
  await tick();
  await controls['#browse-folder'].onclick();
  assert.equal(form.elements.root.value, '/Example 空');
  assert.deepEqual(requests, ['workspace-input', 'workspace-input']);
});
