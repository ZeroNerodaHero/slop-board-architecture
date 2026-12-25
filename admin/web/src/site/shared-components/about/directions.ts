const RTL = /[\u0590-\u08ff\u200f\ufb1d-\ufdff\ufe70-\ufefc\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/u;
const MIXES = /[\u0590-\u08ff\u200e\u200f\u202a-\u202e\u2066-\u2069\ufb1d-\ufdff\ufe70-\ufefc\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/u;
const MARK = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/;
const JOINED_LETTER = /[\u0cbf\u0cc6\u214f\u{110bd}\u{110cd}\u{11a07}\u{11a08}\u{11c3f}\u{13430}-\u{1343f}]/u;
const NEUTRAL = /(?!\u070f)[\p{Mn}\p{Me}\p{Cf}\p{Cc}\u0606-\u060a\u060c\u060e\u060f\u066a\u06de\u06e9\ufd3e\ufd3f]/u;
const RTL_NUMBER = /[\u0660-\u0669\u{10d30}-\u{10d39}\u0600-\u0605\u066b\u066c\u06dd\u0890\u0891\u08e2\u{10e60}-\u{10e7e}]/u;
const DIGIT =
  /[0-9\u06f0-\u06f9\u00b2\u00b3\u00b9\u2070\u2074-\u2079\u2080-\u2089\u2488-\u249b\uff10-\uff19\u{102e1}-\u{102fb}\u{1d7ce}-\u{1d7ff}\u{1f100}-\u{1f10a}\u{1fbf0}-\u{1fbf9}]/u;
const SIGN_LETTER =
  /[\p{L}\p{Mc}\p{Nl}\u2336-\u237a\u2395\u249c-\u24e9\u26ac\u2800-\u28ff\u{1f110}-\u{1f12e}\u{1f130}-\u{1f169}\u{1f170}-\u{1f1ac}\u{1f1e6}-\u{1f202}\u{1f210}-\u{1f23b}\u{1f240}-\u{1f248}\u{1f250}\u{1f251}]/u;
const SIGN = /[ -\u02ff\u0370-\u0385\u2000-\u2bff\u2e00-\u303f\ufe10-\ufe6f\uff00-\uffff\u{1f000}-\u{1fbff}]/u;

const ARABIC = /(?=\p{L}|\u061c)[\u0600-\u07bf\u0860-\u08ff\ufb50-\ufdff\ufe70-\ufefc]/u;
const HEBREW = /[\u05d0-\u05ea]/;
const WORDED = /[\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const EASY = /[^\u0530-\u1fff\ua000-\uabff\ufb1d-\ufdff\ufe70-\ufefc\u{10000}-\u{1ffff}]/u;
const JOINT = /^[,./:\u00a0\u060c\u202f\u2044]$/;
const PLUS = /^[+-]$/;

type Side = '' | 'left' | 'right' | 'digit' | 'number' | 'mark';

function sideOf(c: string, last: Side): Side {
  if (MARK.test(c)) return 'mark';
  if (DIGIT.test(c)) return last === 'left' ? 'left' : 'digit';
  if (RTL.test(c)) return RTL_NUMBER.test(c) ? 'number' : NEUTRAL.test(c) ? '' : 'right';
  if (JOINED_LETTER.test(c)) return 'left';
  if (NEUTRAL.test(c) || (SIGN.test(c) && !SIGN_LETTER.test(c))) return '';
  return 'left';
}

function dearness(before: string, between: string, c: string): number {
  if (WORDED.test(before) || WORDED.test(c)) return 3;
  const easy = between === '' && ((HEBREW.test(before) && EASY.test(c)) || (HEBREW.test(c) && EASY.test(before)));
  return easy ? 0 : 1;
}

export function turnReader(): { read: (c: string) => number; end: () => void; line: () => void; dear: () => number } {
  let arabic = false;
  let tail = false;
  let dear = 0;
  let before = '';
  let last: Side = '';
  let between = '';
  const end = () => {
    if (last !== '') tail = between !== '' && (last === 'right' || last === 'number');
    last = '';
    between = '';
  };
  return {
    end,
    line: () => {
      end();
      tail = false;
    },
    dear: () => dear,
    read: (c) => {
      const plain = sideOf(c, last);
      const side = plain === 'digit' && arabic ? 'number' : plain;
      if (side === '') {
        if (between.length < 2) between += c;
        return 0;
      }
      if (tail && (side === 'left' || side === 'mark')) dear += dearness(before, ',', c);
      tail = false;
      let turns = 0;
      if (last !== '' && (side !== last || side === 'mark')) turns = 1;
      else if ((side === 'digit' || side === 'number') && between !== '' && !JOINT.test(between) && !(side === 'digit' && PLUS.test(between))) turns = 2;
      if (turns > 0) dear += turns * dearness(before, between, c);
      before = c;
      if (side === 'left' || side === 'right' || side === 'mark') arabic = ARABIC.test(c);
      last = side;
      between = '';
      return turns;
    }
  };
}

export const mixes = (text: string): boolean => MIXES.test(text);
