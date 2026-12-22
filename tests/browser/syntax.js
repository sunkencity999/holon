// Does every script the deck's pages carry parse as the JavaScript of 2017?
//
//   HOLON_ESPRIMA=<path to the esprima package> node tests/browser/syntax.js <file.html | file.js> ...
//
// The Android app shows the deck's own page in the phone's web view, and an old phone's web view
// is an old browser. esprima 4 reads the language up to 2017 and nothing newer, which makes it the
// gate: a `?.`, a `??` or an object spread stops it, with the file and the line.
// Exit 0 all parse / 1 something does not / 2 no parser.
const fs = require("fs");

let esprima;
try { esprima = require(process.env.HOLON_ESPRIMA || "esprima"); }
catch (e) { console.log("no esprima (HOLON_ESPRIMA names the package's folder)"); process.exit(2); }

let bad = 0, read = 0;
for (const file of process.argv.slice(2)) {
  const text = fs.readFileSync(file, "utf8");
  const parts = /\.js$/.test(file) ? [{ code: text, line: 1 }] : [];
  if (!parts.length) {
    const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/g;
    let m;
    while ((m = re.exec(text))) {
      if (/\bsrc=/.test(m[1]) || /type="application\/json"/.test(m[1])) continue;
      parts.push({ code: m[2], line: text.slice(0, m.index).split("\n").length });
    }
  }
  for (const part of parts) {
    read++;
    const code = part.code.replace(/__[A-Z_]+__/g, "null");        // the server's own placeholders
    try { esprima.parseScript(code, { tolerant: false }); }
    catch (e) {
      bad++;
      const at = e.lineNumber || 1;
      console.log(file.split(/[\\/]/).slice(-2).join("/") + ":" + (part.line + at - 1) + "  " + e.description +
                  "   | " + (code.split("\n")[at - 1] || "").trim().slice(0, 110));
    }
  }
}
console.log(bad ? bad + " of " + read + " scripts do not parse as the JavaScript of 2017" : "all " + read + " scripts parse as the JavaScript of 2017");
process.exit(bad ? 1 : 0);
