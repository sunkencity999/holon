const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const {zipSync,strToU8} = require('fflate');
const {Workbook,open,convert} = require('./workbook.cjs');
function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'holon-'));
  t.after(() => fs.rmSync(dir,{force:true,recursive:true}));
  const file = path.join(dir,'battery.xlsx');
  const data = zipSync({'xl/workbook.xml':strToU8('<workbook/>'),
    'xl/worksheets/sheet1.xml':strToU8('<worksheet/>'),
    'xl/charts/chart1.xml':strToU8('<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart><c:plotArea><c:lineChart><c:grouping val="standard"/><c:ser><c:marker/><c:val><c:numRef><c:f>Sheet1!B1:B8</c:f></c:numRef></c:val></c:ser></c:lineChart></c:plotArea></c:chart></c:chartSpace>')});
  fs.writeFileSync(file,data);
  const w = new Workbook();
  assert.equal(w.select(file).kind,'Line');
  return {file,w,data:Buffer.from(data)};
}
test('preview, verify, repeat, restore and reject duplicate approval', t => {
  const {file,w,data} = setup(t);
  const preview = w.preview();
  assert.equal(fs.readdirSync(path.dirname(file)).length,1);
  w.apply(preview.id);
  const copy = fs.readFileSync(w.verified.file);
  assert.equal(open(copy).kind,'Column');
  assert.equal(open(convert(open(copy))).kind,'Line');
  assert.deepEqual(fs.readFileSync(file),data);
  assert.throws(() => w.apply(preview.id));
  const saved = w.verified.routine;
  w.restore(f => fs.unlinkSync(f));
  assert.throws(() => w.preview({...saved,signature:'changed'}));
  assert.notEqual(w.preview(saved).id,preview.id);
});
test('pause, supersession, expiry, changed input and output collision', t => {
  const {w,file} = setup(t);
  const old = w.preview();
  const superseded = w.preview();
  w.revoke();
  assert.throws(() => w.apply(superseded.id));
  assert.throws(() => w.preview());
  w.select(file);
  w.preview();
  assert.throws(() => w.apply(old.id));
  const p = w.preview();
  w.plan.expires = 0;
  assert.throws(() => w.apply(p.id));
  const next = w.preview(), target = w.plan.output;
  fs.writeFileSync(target,'mine');
  assert.throws(() => w.apply(next.id));
  assert.equal(fs.readFileSync(target,'utf8'),'mine');
  fs.unlinkSync(target);
  const last = w.preview();
  fs.appendFileSync(file,'new');
  assert.throws(() => w.apply(last.id));
  assert.ok(!fs.existsSync(target));
});
test('never discard a changed copy', t => {
  const {w} = setup(t);
  w.apply(w.preview().id);
  fs.appendFileSync(w.verified.file,'new');
  assert.throws(() => w.restore(() => assert.fail()), /Copy changed/);
});

test('model output can only name the supported target and cannot approve a write', t => {
  const {w,file} = setup(t);
  for (const output of ['APPLY','LINE','REVIEW','COLUMN then send']) {
    assert.throws(() => w.preview(undefined,output));
    assert.equal(w.plan,null);
  }
  assert.equal(w.preview(undefined,'COLUMN').target,'Column');
  assert.equal(fs.readdirSync(path.dirname(file)).length,1);
});
