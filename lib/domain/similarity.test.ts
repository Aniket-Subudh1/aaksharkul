import { describe, expect, it } from 'vitest';
import { jaccard, shingles, similarPairs, tokens } from './similarity';

const program = `#include <stdio.h>
int main(void) {
  int a, b, total;
  scanf("%d %d", &a, &b);
  total = a + b;
  printf("%d\\n", total);
  return 0;
}`;

describe('similarity', () => {
  it('ignores comments, case and spacing', () => {
    expect(tokens('int  A = 1; // the count\n/* note */ RETURN a;')).toEqual(['int', 'a', '1', 'return', 'a']);
  });

  // RES-06: a vowel sign, a joined letter or a dot under a letter is a part of its word, in every script.
  it.each([
    ['प्रकाश संश्लेषण, क्लोरोफिल।', ['प्रकाश', 'संश्लेषण', 'क्लोरोफिल']],
    ['ଉଦ୍ଭିଦର ପତ୍ର ସବୁଜ।', ['ଉଦ୍ଭିଦର', 'ପତ୍ର', 'ସବୁଜ']],
    ['ஒளிச்சேர்க்கை என்றால் என்ன?', ['ஒளிச்சேர்க்கை', 'என்றால்', 'என்ன']],
    ['résumé e\u0301tude', ['résumé', 'étude']],
    // The same word typed with and without a joiner, and a letter with its dot typed apart.
    ['क्\u200dया क्या', ['क्या', 'क्या']],
    ['\u0921\u093c \u095c', ['\u0921\u093c', '\u0921\u093c']],
  ])('keeps the words of %s whole', (text, words) => {
    expect(tokens(text)).toEqual(words);
  });

  it('measures the overlap of three-token shingles', () => {
    expect(jaccard(shingles(['a', 'b', 'c', 'd']), shingles(['a', 'b', 'c', 'e']))).toBeCloseTo(1 / 3);
    expect(jaccard(new Set(), new Set())).toBe(0);
  });

  it('pairs a copy with its spacing and comments changed, and not a different program', () => {
    const copy = `// my solution\n${program.replace(/  /g, '\t').toUpperCase()}`;
    const other = `#include <stdio.h>
int main(void) {
  long x; long y;
  if (scanf("%ld%ld", &x, &y) != 2) return 1;
  for (long i = 0; i < y; i++) x++;
  printf("sum is %ld\\n", x);
  return 0;
}`;
    expect(
      similarPairs([
        { id: 'a', text: program },
        { id: 'b', text: copy },
        { id: 'c', text: other },
      ]),
    ).toEqual([{ a: 'a', b: 'b', score: 1 }]);
  });

  it('finds two alike answers in Hindi, and not two different ones', () => {
    const copied =
      'प्रकाश संश्लेषण वह क्रिया है जिसमें हरे पौधे सूर्य के प्रकाश की उपस्थिति में कार्बन डाइऑक्साइड और जल से अपना भोजन बनाते हैं और ऑक्सीजन छोड़ते हैं। यह क्रिया पत्तियों के क्लोरोफिल में होती है।';
    const own =
      'हरे पौधे अपना भोजन स्वयं बनाते हैं। पत्तियों का क्लोरोफिल सूर्य से ऊर्जा लेता है, जड़ें मिट्टी से पानी लाती हैं और हवा से कार्बन डाइऑक्साइड आती है; इनसे शर्करा बनती है और ऑक्सीजन बाहर निकलती है।';
    expect(
      similarPairs([
        { id: 'a', text: copied },
        { id: 'b', text: copied.replace('।', ',').replace('हरे पौधे', 'हरे  पौधे') },
        { id: 'c', text: own },
      ]),
    ).toEqual([{ a: 'a', b: 'b', score: 1 }]);
    // Words that differ in a vowel sign alone are different words: 20 of them, none shared.
    const signs = (sign: string) =>
      Array.from({ length: 20 }, (_, i) => `${'कखगघचछजझटठडढतथदधपफबभ'[i]}${sign}`).join(' ');
    expect(
      similarPairs([
        { id: 'a', text: signs('ा') },
        { id: 'b', text: signs('ी') },
      ]),
    ).toEqual([]);
  });

  it('never compares answers shorter than 20 tokens', () => {
    expect(
      similarPairs([
        { id: 'a', text: 'print(1)' },
        { id: 'b', text: 'print(1)' },
      ]),
    ).toEqual([]);
    // Seven words in Hindi, however many signs they carry.
    const short = 'प्रकाश संश्लेषण क्लोरोफिल में होने वाली क्रिया';
    expect(
      similarPairs([
        { id: 'a', text: short },
        { id: 'b', text: short },
      ]),
    ).toEqual([]);
  });
});
