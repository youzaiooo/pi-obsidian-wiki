import { createReadStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';

class InvalidJson extends Error {}

/** Validate and indent one JSON token at a time, including strings spanning stream chunks. */
export async function writeStructuredJson(original, output, signal) {
  await pipeline(createReadStream(original), async function* (chunks) {
    const utf8 = new TextDecoder('utf-8', { fatal: true });
    const frames = [{ type: 'root', state: 'value' }];
    let token = '';
    let inString = false;
    let escape = false;
    let unicode = 0;
    let primitive = '';
    let out = '# JSON\n\n';
    const indent = () => '  '.repeat(Math.min(frames.length - 1, 16));
    const fail = () => { throw new InvalidJson('JSON 结构无效'); };
    const takeValue = frame => { frame.state = 'next'; };
    function endPrimitive() {
      if (!primitive) return;
      if (!/^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)$/u.test(primitive)) fail();
      out += primitive;
      primitive = '';
    }
    function consume(char) {
      if (inString) {
        if (unicode) {
          if (!/^[0-9a-f]$/iu.test(char)) fail();
          unicode--;
        } else if (escape) {
          if (!'"\\/bfnrtu'.includes(char)) fail();
          if (char === 'u') unicode = 4;
          escape = false;
        } else if (char === '"') inString = false;
        else if (char === '\\') escape = true;
        else if (char < ' ') fail();
        out += char;
        return;
      }
      if (primitive) {
        if (!/[\s,\]}]/u.test(char)) {
          primitive += char;
          // Stream arbitrarily long JSON numbers with a finite-state validator below.
          if (!advancePrimitive(char)) fail();
          if (primitive.length > 128) { out += primitive; primitive = ''; token = 'number'; }
          return;
        }
        if (token === 'number') { if (!numericFinal()) fail(); out += primitive; primitive = ''; token = ''; }
        else endPrimitive();
      } else if (token === 'number') {
        if (!/[\s,\]}]/u.test(char)) {
          if (!advancePrimitive(char)) fail();
          out += char;
          return;
        }
        if (!numericFinal()) fail();
        token = '';
      }
      if (/^[ \r\n\t]$/u.test(char)) return;
      const frame = frames.at(-1);
      if ((char === '}' && frame.type === '{' || char === ']' && frame.type === '[') && ['empty', 'next'].includes(frame.state)) {
        frames.pop();
        out += frame.state === 'empty' ? char : '\n' + indent() + char;
        return;
      }
      if (char === ',' && frame.type !== 'root' && frame.state === 'next') {
        frame.state = frame.type === '{' ? 'key' : 'value';
        out += ',\n' + indent();
        return;
      }
      if (frame.type === '{' && (frame.state === 'empty' || frame.state === 'key')) {
        if (char !== '"') fail();
        if (frame.state === 'empty') out += '\n' + indent();
        frame.state = 'colon';
        inString = true;
        out += char;
        return;
      }
      if (frame.state === 'colon') {
        if (char !== ':') fail();
        frame.state = 'value';
        out += ': ';
        return;
      }
      if (frame.state !== 'value' && !(frame.type === '[' && frame.state === 'empty')) fail();
      if (frame.type === '[' && frame.state === 'empty') out += '\n' + indent();
      takeValue(frame);
      if (char === '{' || char === '[') {
        frames.push({ type: char, state: 'empty' });
        out += char;
      } else if (char === '"') {
        inString = true;
        out += char;
      } else if (/^[-0-9tfn]$/u.test(char)) {
        primitive = char;
        number = char === '-' ? 'sign' : char === '0' ? 'zero' : /^[1-9]$/u.test(char) ? 'int' : '';
      } else fail();
    }
    let number = '';
    const digit = value => value >= '0' && value <= '9';
    const numericFinal = () => ['zero', 'int', 'fraction', 'exponent'].includes(number);
    function advancePrimitive(char) {
      if (!number) return primitive.length <= 5;
      if (digit(char)) {
        if (number === 'zero') return false;
        if (number === 'sign') number = char === '0' ? 'zero' : 'int';
        if (number === 'dot') number = 'fraction';
        if (number === 'e' || number === 'e-sign') number = 'exponent';
        return true;
      }
      if (char === '.' && (number === 'zero' || number === 'int')) { number = 'dot'; return true; }
      if (/[eE]/u.test(char) && ['zero', 'int', 'fraction'].includes(number)) { number = 'e'; return true; }
      if ((char === '+' || char === '-') && number === 'e') { number = 'e-sign'; return true; }
      return false;
    }
    for await (const chunk of chunks) {
      signal?.throwIfAborted();
      for (const char of utf8.decode(chunk, { stream: true })) {
        consume(char);
        if (out.length >= 32 * 1024) { yield out; out = ''; }
      }
    }
    for (const char of utf8.decode()) consume(char);
    if (token === 'number') { if (!numericFinal()) fail(); out += primitive; }
    else endPrimitive();
    if (inString || frames.length !== 1 || frames[0].state !== 'next') fail();
    yield out + '\n';
  }, output, { signal });
}

export function isMalformedJson(error) { return error instanceof InvalidJson; }

// HTMLParser reads chunks and emits visible text without loading any linked resources.
export const HTML_EXTRACTOR = String.raw`
import codecs
import sys
from html.parser import HTMLParser

out = sys.stdout.buffer
blocked = {'script', 'style', 'template', 'noscript', 'iframe', 'object', 'svg', 'head'}
blocks = {'br', 'p', 'div', 'section', 'article', 'main', 'li', 'ul', 'ol', 'table', 'blockquote', 'pre', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'}

class Extract(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.skipped = []
        self.last = ''
        self.in_title = False
        self.seen_title = False
        self.tables = []
        self.list_types = []

    def emit(self, data):
        if data:
            out.write(data.encode('utf-8'))
            self.last = data[-1]

    def newline(self):
        if self.last and self.last != '\n':
            self.emit('\n')

    def handle_starttag(self, tag, attrs):
        if tag == 'title' and self.skipped == ['head'] and not self.seen_title:
            self.in_title = self.seen_title = True
            self.emit('# ')
            return
        if tag in blocked:
            self.skipped.append(tag)
        if self.skipped:
            return
        if tag in blocks:
            self.newline()
        if len(tag) == 2 and tag in ('h1', 'h2', 'h3', 'h4', 'h5', 'h6'):
            self.emit('#' * int(tag[1]) + ' ')
        elif tag in ('ol', 'ul'):
            self.list_types.append(tag)
        elif tag == 'li':
            self.emit('1. ' if self.list_types and self.list_types[-1] == 'ol' else '- ')
        elif tag == 'table':
            self.tables.append({'cells': 0, 'rows': 0, 'cell': False})
        elif tag == 'tr' and self.tables:
            self.newline()
            self.tables[-1]['cells'] = 0
            self.emit('| ')
        elif tag in ('td', 'th') and self.tables:
            self.tables[-1]['cells'] += 1
            self.tables[-1]['cell'] = True
        elif tag == 'blockquote':
            self.emit('> ')
        elif tag in ('b', 'strong', 'em', 'i'):
            self.emit('**' if tag in ('b', 'strong') else '*')
        elif tag == 'code':
            self.emit(chr(96))
        if tag in ('img', 'area'):
            alt = dict(attrs).get('alt')
            if alt:
                self.emit(alt)

    def handle_endtag(self, tag):
        if tag == 'title' and self.in_title:
            self.in_title = False
            self.newline()
            return
        if self.skipped:
            if tag in self.skipped:
                while self.skipped.pop() != tag:
                    pass
            return
        if tag == 'table' and self.tables:
            self.tables.pop()
        elif tag in ('ol', 'ul') and self.list_types:
            self.list_types.pop()
        elif tag in ('td', 'th') and self.tables:
            self.tables[-1]['cell'] = False
            self.emit(' | ')
        elif tag == 'tr' and self.tables:
            table = self.tables[-1]
            self.newline()
            if table['rows'] == 0 and table['cells']:
                self.emit('|')
                for _ in range(table['cells']):
                    self.emit(' --- |')
                self.newline()
            table['rows'] += 1
        if tag in blocks:
            self.newline()
        elif tag in ('b', 'strong', 'em', 'i'):
            self.emit('**' if tag in ('b', 'strong') else '*')
        elif tag == 'code':
            self.emit(chr(96))

    def handle_data(self, data):
        if not self.skipped or self.in_title:
            if self.tables and self.tables[-1]['cell']:
                data = data.replace('|', chr(92) + '|').replace('\r', ' ').replace('\n', ' ')
            self.emit(data)

parser = Extract()
decode = codecs.getincrementaldecoder('utf-8-sig')()
while chunk := sys.stdin.buffer.read(65536):
    parser.feed(decode.decode(chunk))
parser.feed(decode.decode(b'', final=True))
parser.close()
`;

// Expat processes bounded buffers, never expands user-defined entities or loads DTDs.
export const XML_EXTRACTOR = String.raw`
import sys
from xml.parsers import expat
p = expat.ParserCreate()
body = sys.stdout.buffer
section = {'p', 'div', 'section', 'article', 'li', 'h1', 'h2', 'h3', 'tr', 'blockquote', 'pre', 'br', 'title'}
p.CharacterDataHandler = lambda text: body.write(text.encode('utf-8'))
p.EndElementHandler = lambda name: body.write(b'\n') if name.lower().rsplit(':', 1)[-1] in section else None
p.StartDoctypeDeclHandler = lambda *args: sys.exit(65)
p.ExternalEntityRefHandler = lambda *args: 0
try:
    p.ParseFile(sys.stdin.buffer)
except expat.ExpatError:
    sys.exit(65)
`;
