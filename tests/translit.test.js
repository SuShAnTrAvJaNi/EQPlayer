/* Unit tests for the Hindi script switch. */
const assert = require('assert');
require('../lyrics/translit.js');
const T = globalThis.LyricsTranslit;

assert.strictEqual(T.convert('तुम ही हो', 'en'), 'Tum hi ho');
assert.strictEqual(T.convert('मेरा दिल करता है', 'en'), 'Mera dil karta hai');
assert.strictEqual(T.convert('tum hi ho', 'hi'), 'तुम ही हो');
assert.strictEqual(T.convert('mera dil karta hai', 'hi'), 'मेरा दिल करता है');
assert.strictEqual(T.convert('I love you and you know it', 'hi'), 'I love you and you know it');
assert.strictEqual(T.detect(['तुम ही हो']), 'hi');
assert.strictEqual(T.detect(['Tum hi ho', 'ab tum hi ho', 'meri aashiqui']), 'en');
assert.strictEqual(T.detect(['I love you', 'to the moon and back', 'do not let me go']), null);
console.log('ok  translit');
