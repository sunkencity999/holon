'use strict';
// One narrowly scoped OOXML operation. Never open external references, run
// workbook code or feed document strings into the model.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const {unzipSync, zipSync, strToU8} = require('fflate');
const {SaxesParser} = require('saxes');
const limit = 16 * 1024 * 1024;
function check(value, why) { if (!value) throw Error(why); }
function hash(data) { return crypto.createHash('sha256').update(data).digest('hex'); }
function read(file) {
  const stat = fs.lstatSync(file);
  check(stat.isFile() && stat.size <= limit && /\.xlsx$/i.test(file), 'Select a local .xlsx file under 16 MiB.');
  return fs.readFileSync(file);
}
function open(bytes) {
  let size = 0;
  const seen = new Set();
  const files = unzipSync(bytes, {filter:entry => {
    const key = entry.name.toLowerCase();
    size += entry.originalSize;
    check(size <= 48*1024*1024 && seen.size < 2048 && !seen.has(key) &&
      !/(^\/|\\|\.\.|vbaproject|_xmlsignatures|__proto__)/.test(key), 'Unsupported workbook package.');
    seen.add(key);
    return true;
  }});
  const charts = Object.keys(files).filter(k => /^xl\/charts\/chart\d+\.xml$/.test(k));
  check(charts.length === 1 && files['xl/workbook.xml'], 'Select a workbook with exactly one chart.');
  const name = charts[0], xml = new TextDecoder('utf-8',{fatal:true}).decode(files[name]);
  const parser = new SaxesParser({xmlns:true});
  const stack = [], nodes = [], formulas = [];
  parser.on('doctype', () => { throw Error('Unsupported chart declaration.'); });
  parser.on('opentag', tag => {
    const entry = {tag, start:xml.lastIndexOf('<',parser.position-1), parent:stack.at(-1), text:''};
    stack.push(entry);
    if (tag.uri === 'http://schemas.openxmlformats.org/drawingml/2006/chart') nodes.push(entry);
  });
  parser.on('text', text => { if (stack.length) stack.at(-1).text += text; });
  parser.on('closetag', () => {
    const node = stack.pop();
    node.end = parser.position;
    if (node.tag.local === 'f') formulas.push(node.text);
  });
  parser.write(xml).close();
  const groups = nodes.filter(n => n.parent?.tag.local === 'plotArea' && n.tag.local.endsWith('Chart'));
  const group = groups[0];
  check(groups.length === 1 && ['lineChart','barChart'].includes(group.tag.local) &&
        formulas.length && !formulas.some(f => /\[|\]/.test(f)), 'Only simple line and column charts with local cell references are supported.');
  const kind = group.tag.local === 'lineChart' ? 'Line' : 'Column';
  const attr = key => nodes.find(n => n.parent === group && n.tag.local === key)?.tag.attributes.val?.value;
  check(kind === 'Line' ? attr('grouping') === 'standard' :
    attr('barDir') === 'col' && attr('grouping') === 'clustered', 'Stacked and horizontal charts need manual review.');
  const sheets = Object.keys(files).filter(k => /^xl\/worksheets\/sheet\d+\.xml$/.test(k)).sort();
  check(sheets.length, 'Missing worksheet.');
  // Routines store a fingerprint only. A changed workbook, range or header
  // requires fresh review. No path, raw data, approval or pixel coordinates.
  const signature = hash(JSON.stringify([name,kind,formulas,...sheets.map(k => hash(files[k])),
    hash(files['xl/sharedStrings.xml'] || ''), hash(files['xl/workbook.xml'])]));
  return {files, name, xml, group, nodes, kind, formulas, signature};
}
function convert(input) {
  const {files,name,xml,group,nodes,kind,formulas} = input;
  const prefix = group.tag.prefix ? group.tag.prefix + ':' : '';
  const to = kind === 'Line' ? 'barChart' : 'lineChart';
  const drop = nodes.filter(n => (n.parent === group &&
      ['barDir','grouping','dropLines','hiLowLines','upDownBars','marker','smooth','gapWidth','overlap','serLines'].includes(n.tag.local)) ||
    (n.parent?.parent === group && n.parent.tag.local === 'ser' &&
      ['marker','pictureOptions','invertIfNegative','smooth','shape'].includes(n.tag.local)));
  const start = xml.indexOf('>',group.start)+1, end = xml.lastIndexOf('</',group.end-1);
  let body = xml.slice(start,end);
  for (const n of drop.reverse()) body = body.slice(0,n.start-start) + body.slice(n.end-start);
  const config = kind === 'Line' ? '<'+prefix+'barDir val="col"/><'+prefix+'grouping val="clustered"/>' :
    '<'+prefix+'grouping val="standard"/>';
  const changed = xml.slice(0,group.start) + '<' + prefix + to +
    xml.slice(group.start+1+group.tag.name.length,start) +
    config + body + '</'+prefix+to+'>' + xml.slice(group.end);
  const result = Buffer.from(zipSync({...files,[name]:strToU8(changed)}, {level:3}));
  const after = open(result);
  check(after.kind !== kind && JSON.stringify(formulas) === JSON.stringify(after.formulas) &&
    Object.keys(files).every(k => k === name || Buffer.from(files[k]).equals(after.files[k])),
    'Verification failed. No file written.');
  return result;
}
class Workbook {
  constructor() { this.epoch = 0; this.paused = false; }
  revoke(pause = true) { ++this.epoch; this.plan = null; this.paused = pause; }
  select(file) {
    this.revoke(false);
    if (this.file !== file) this.verified = null;
    this.file = null;
    const input = open(read(file));
    this.file = file;
    return {file:path.basename(file), kind:input.kind, ranges:input.formulas};
  }
  preview(saved, requested) {
    check(this.file && !this.paused, 'Select a workbook or resume first.');
    this.revoke(false);
    const source = read(this.file), input = open(source);
    if (saved) check(saved.signature === input.signature && saved.kind === input.kind, 'Input changed. Inspect and make a new preview.');
    const target = input.kind === 'Line' ? 'Column' : 'Line';
    if (requested !== undefined) {
      check(requested === target.toUpperCase(), 'No matching change. Check the chart type or preview by hand.');
    }
    const output = this.file.slice(0,-5) + ' - Holon ' + target + '.xlsx';
    check(!fs.existsSync(output), 'The output already exists. Move it before making another copy.');
    const bytes = convert(input);
    const id = crypto.randomUUID(), expires = Date.now()+60000;
    const stat = fs.statSync(this.file);
    this.plan = {id,mtime:stat.mtimeMs,size:stat.size,epoch:this.epoch,output,expires,revision:hash(source),bytes,
      routine:{signature:input.signature,kind:input.kind}};
    return {id,expires,kind:input.kind,target,output:path.basename(output),ranges:input.formulas};
  }
  apply(id) {
    const p = this.plan;
    this.plan = null;
    check(!this.paused && p && p.id === id && p.epoch === this.epoch && Date.now() < p.expires, 'Preview expired. Inspect again.');
    check(hash(read(this.file)) === p.revision, 'Source changed. Preview again.');
    fs.writeFileSync(p.output,p.bytes,{flag:'wx',mode:0o600});
    check(read(p.output).equals(p.bytes), 'Output uncertain. Inspect the copy before retrying.');
    this.verified = {file:p.output,revision:hash(p.bytes),routine:p.routine};
    return path.basename(p.output);
  }
  restore(trash) {
    const v = this.verified;
    check(!this.paused && v && hash(read(v.file)) === v.revision, 'Copy changed. Restore manually.');
    this.verified = null;
    return trash(v.file);
  }
}
module.exports = {Workbook,open,convert};
