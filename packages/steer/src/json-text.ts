export interface JsonMember {
  key: string;
  start: number;
  value: JsonNode;
}

export type JsonNode =
  | { kind: 'object'; start: number; end: number; members: JsonMember[] }
  | { kind: 'array'; start: number; end: number; items: JsonNode[] }
  | { kind: 'scalar'; start: number; end: number; value: unknown };

interface Parsed<T> {
  node: T;
  next: number;
}

const WHITESPACE = new Set([' ', '\t', '\n', '\r']);

const skip = (text: string, at: number): number => {
  let index = at;
  while (index < text.length && WHITESPACE.has(text[index] ?? '')) index += 1;
  return index;
};

const consume = (text: string, at: number, char: string): number => {
  if (text[at] !== char) {
    throw new Error(`expected "${char}" at offset ${at}`);
  }
  return at + 1;
};

const stringEnd = (text: string, at: number): number => {
  let index = at + 1;
  while (index < text.length) {
    const char = text[index];
    if (char === '\\') index += 2;
    else if (char === '"') return index + 1;
    else index += 1;
  }
  throw new Error(`unterminated string at offset ${at}`);
};

const SCALAR_END = /[\s,\]}]/;

const scalarEnd = (text: string, at: number): number => {
  if (text[at] === '"') return stringEnd(text, at);
  let index = at;
  while (index < text.length && !SCALAR_END.test(text[index] ?? '')) {
    index += 1;
  }
  return index;
};

const parseScalar = (text: string, at: number): Parsed<JsonNode> => {
  const end = scalarEnd(text, at);
  const value: unknown = JSON.parse(text.slice(at, end));
  return { node: { kind: 'scalar', start: at, end, value }, next: end };
};

const parseObject = (text: string, at: number): Parsed<JsonNode> => {
  const members: JsonMember[] = [];
  let index = skip(text, at + 1);
  while (text[index] !== '}') {
    if (members.length > 0) index = skip(text, consume(text, index, ','));
    const keyEnd = stringEnd(text, index);
    const key = JSON.parse(text.slice(index, keyEnd)) as string;
    const colon = skip(text, consume(text, skip(text, keyEnd), ':'));
    const value = parseValue(text, colon);
    members.push({ key, start: index, value: value.node });
    index = skip(text, value.next);
  }
  return {
    node: { kind: 'object', start: at, end: index + 1, members },
    next: index + 1,
  };
};

const parseArray = (text: string, at: number): Parsed<JsonNode> => {
  const items: JsonNode[] = [];
  let index = skip(text, at + 1);
  while (text[index] !== ']') {
    if (items.length > 0) index = skip(text, consume(text, index, ','));
    const item = parseValue(text, index);
    items.push(item.node);
    index = skip(text, item.next);
  }
  return {
    node: { kind: 'array', start: at, end: index + 1, items },
    next: index + 1,
  };
};

const parseValue = (text: string, at: number): Parsed<JsonNode> => {
  if (text[at] === '{') return parseObject(text, at);
  if (text[at] === '[') return parseArray(text, at);
  return parseScalar(text, at);
};

export const parseJsonText = (text: string): JsonNode => {
  JSON.parse(text);
  return parseValue(text, skip(text, 0)).node;
};

export const memberOf = (
  node: JsonNode,
  key: string,
): JsonMember | undefined => {
  if (node.kind !== 'object') return undefined;
  return node.members.findLast((member) => member.key === key);
};

export interface Span {
  start: number;
  end: number;
}

export const childSpans = (node: JsonNode): Span[] => {
  if (node.kind === 'object') {
    return node.members.map((member) => ({
      start: member.start,
      end: member.value.end,
    }));
  }
  if (node.kind === 'array') {
    return node.items.map((item) => ({ start: item.start, end: item.end }));
  }
  return [];
};

const LEADING = /^[ \t]*/;

export const lineIndent = (text: string, at: number): string => {
  const lineStart = text.lastIndexOf('\n', at - 1) + 1;
  return LEADING.exec(text.slice(lineStart, at))?.[0] ?? '';
};

const FIRST_INDENT = /\n([ \t]+)\S/;

export const indentUnit = (text: string): string =>
  FIRST_INDENT.exec(text)?.[1] ?? '  ';

const splice = (
  text: string,
  start: number,
  end: number,
  insert = '',
): string => `${text.slice(0, start)}${insert}${text.slice(end)}`;

export const insertChild = (
  text: string,
  container: JsonNode,
  serialized: string,
): string => {
  const unit = indentUnit(text);
  const outer = lineIndent(text, container.start);
  const inner = `${outer}${unit}`;
  const body = serialized.split('\n').join(`\n${inner}`);
  const spans = childSpans(container);
  const last = spans.at(-1);
  if (last === undefined) {
    const at = container.start + 1;
    return splice(text, at, at, `\n${inner}${body}\n${outer}`);
  }
  return splice(text, last.end, last.end, `,\n${inner}${body}`);
};

export const removeChild = (
  text: string,
  container: JsonNode,
  index: number,
): string => {
  const spans = childSpans(container);
  const target = spans[index];
  if (target === undefined) return text;
  const previous = spans[index - 1];
  const following = spans[index + 1];
  if (following !== undefined) {
    return splice(text, target.start, following.start);
  }
  if (previous !== undefined) return splice(text, previous.end, target.end);
  const open = container.start + 1;
  const closing = `\n${lineIndent(text, container.start)}`;
  let end = target.end;
  if (text.startsWith(closing, end)) end += closing.length;
  return splice(text, open, end);
};

export const serialize = (value: unknown, unit: string): string =>
  JSON.stringify(value, null, unit);
