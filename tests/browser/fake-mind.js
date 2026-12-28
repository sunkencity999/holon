// A model server that says what it is told to, for the checks that drive a deck's
// page: OpenAI-style, streamed, on 127.0.0.1.
//
// What the person "says" decides what it does:
//   !confirm                  asks to delete a file (a step the deck asks about first)
//   !long                     answers at length, with things that do not wrap
//   !tool <name> <json>       takes one step with that tool and those arguments
//   anything else             is echoed back, a word at a time
//
// After a step it answers "That is done.", and keeps what the step returned in
// server.results, newest last, so a check can read what a tool really said.
//
// It also serves two pages for the deck to read: /plain (words in the page as
// sent) and /built (words a script writes after the page has loaded).
const http = require("http");

const LONG = [
  "## A long answer\n\n", "Here is a list:\n\n", "- one thing\n", "- another thing, with `code` in it\n\n",
  "```\n", "a_line_of_code_that_is_much_longer_than_any_phone_is_wide = some_function(with_many, arguments_that, go_on_and_on, and_on)\n", "```\n\n",
  "And an address nobody could break: https://example.com/a/very/long/path/that/keeps/going/and/going/and/going/without/a/single/space/in/it/anywhere\n\n",
  "The end.",
];

const PLAIN = "<!doctype html><title>Plain page</title><body><h1>Plain page</h1><p>" +
  "These words were in the page as it was sent. ".repeat(12) + "</p></body>";
const BUILT = "<!doctype html><title>Built page</title><body><div id=\"app\"></div><script>" +
  "setTimeout(function () { document.getElementById('app').textContent = 'These words were written by a script: ' + (6 * 7) + '. ' + " +
  "'The page as sent had none of them. '.repeat(14); }, 120);</script></body>";

// The shell is longer than the finished article. Its link arrives after
// the normal settling interval, and the sidebar is outside the selection.
const LATE = '<!doctype html><title>Late</title><body><nav>Other stories</nav>' +
  '<main aria-busy="true">' + 'Please wait. '.repeat(60) + '</main><script>' +
  'setTimeout(function(){var n=document.querySelector("main");n.removeAttribute("aria-busy");' +
  'n.innerHTML=\'<p id="news"><a href="/reef">Reef update</a><a hidden href="/hidden">Hidden</a></p>\';},1600);' +
  '</script></body>';

function fakeMind(host) {
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => body += d);
    req.on("end", () => {
      if (req.method === "GET" && /\/models$/.test(req.url)) {
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ data: [{ id: "fake-mind" }, { id: "another-mind" }] }));
      }
      if (req.method === "GET" && req.url === "/plain") { res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }); return res.end(PLAIN); }
      if (req.method === "GET" && req.url === "/late") { res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }); return res.end(LATE); }
      if (req.method === "GET" && req.url === "/built") { res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }); return res.end(BUILT); }
      if (req.method !== "POST" || !/\/chat\/completions$/.test(req.url)) { res.writeHead(404); return res.end("{}"); }
      server.auth = req.headers.authorization || "";          // the key the deck sent with its last request, for a check that one is kept
      const asked = JSON.parse(body || "{}");
      const messages = asked.messages || [];
      server.tools = (asked.tools || []).map((t) => (t.function || t).name);
      server.system = String(((messages.find((m) => m.role === "system") || {}).content) || "");      // what the mind was told before anything was said
      const last = messages[messages.length - 1] || {};
      const said = [...messages].reverse().find((m) => m.role === "user");
      const text = said ? (typeof said.content === "string" ? said.content : JSON.stringify(said.content)) : "";
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      const send = (o) => res.write("data: " + JSON.stringify(o) + "\n\n");
      const end = (reason) => {
        send({ choices: [{ delta: {}, finish_reason: reason }], usage: { prompt_tokens: 42, completion_tokens: 7 } });
        res.write("data: [DONE]\n\n"); res.end();
      };
      const step = (name, args) => {
        send({ choices: [{ delta: { tool_calls: [{ index: 0, id: "call_" + Date.now(), type: "function", function: { name, arguments: JSON.stringify(args) } }] } }] });
        return end("tool_calls");
      };
      if (last.role === "user" && Array.isArray(last.content)) {
        const frame = last.content.find(x=>x.type==="image_url");
        server.photo = frame && /^data:image\/jpeg;base64,\/9j\//.test(frame.image_url.url);
        send({choices:[{delta:{content:server.photo?"Reviewed photo received.":"Image missing."}}]});
        return end("stop");
      }
      if (last.role === "tool") {
        server.results.push(typeof last.content === "string" ? last.content : JSON.stringify(last.content));
        send({ choices: [{ delta: { content: "That is done." } }] });
        return end("stop");
      }
      if (server.observations && server.system.includes('Holon Web Pilot')) {
        server.observations.push(text);
        const result=server.observations.length===1 ? {action:'down'} : {action:'done',text:'Example observation complete'};
        send({choices:[{delta:{content:JSON.stringify(result)}}]});
        return end('stop');
      }
      if (text.includes("!confirm")) return step("file_delete", { path: "notes/old-plan.txt" });
      const tool = /!tool\s+(\w+)\s*(\{.*\})?/s.exec(text);
      if (tool) {
        let args = {};
        try { args = JSON.parse(tool[2] || "{}"); } catch { /* said badly: no arguments */ }
        return step(tool[1], args);
      }
      const pieces = text.includes("!long") ? LONG : ["echo: ", ...text.split(" ").map((w) => w + " ")];
      let i = 0;
      const next = () => { if (i < pieces.length) { send({ choices: [{ delta: { content: pieces[i++] } }] }); setTimeout(next, 15); } else end("stop"); };
      next();
    });
  });
  server.results = [];
  server.tools = [];
  server.auth = "";
  server.system = "";
  return new Promise((res) => server.listen(0, host || "127.0.0.1", () => res(server)));
}

module.exports = { fakeMind };
