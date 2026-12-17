#!/usr/bin/env python3
"""Regenerate the built-in 12px font from the pinned MaruMinya TTF.

Requires Pillow 12.3.0; the TTF is obtained separately from the project URL in
MARUMINYA-OFL.txt. Normal builds use the checked-in bitmap data, not Pillow.
Pass --preserve-existing to retain existing MaruMinya 1.500 kana glyphs while
adding new symbol glyphs from MaruMinyaM (2024-01-19).
"""
import argparse
import base64
import hashlib
from pathlib import Path
import re
from PIL import Image, ImageDraw, ImageFont

MARUMINYA_1500_SHA256 = 'b05f108a3433602545f1dcb8acef167aaf744965d8d9571045d5f2cdbe12f9e5'
MARUMINYA_M_SHA256 = '4236035940d5f46eae22fac213ff48819a86e10558d553c9e6b55ae4965e2ce1'

EXTRA_SYMBOL_CODES = [
    # Latin-1 symbols & units (6)
    0x00A5, 0x00A9, 0x00B0, 0x00B1, 0x00D7, 0x00F7,
    # Punctuation, emphasis & units (14)
    0x2014, 0x2015, 0x2018, 0x2019, 0x201C, 0x201D,
    0x2025, 0x2026, 0x203B, 0x203C, 0x2048, 0x2049,
    0x2103, 0x2116,
    # Roman numerals (10)
    *range(0x2160, 0x216A),
    # Arrows (15)
    *range(0x2190, 0x219A), 0x21D0, 0x21D1, 0x21D2, 0x21D3, 0x21D4,
    # Math operators (5)
    0x2212, 0x221E, 0x2260, 0x2266, 0x2267,
    # Circled numbers (11)
    *range(0x2460, 0x246A), 0x24EA,
    # Box drawing thin & thick (22)
    0x2500, 0x2501, 0x2502, 0x2503,
    0x250C, 0x250F, 0x2510, 0x2513,
    0x2514, 0x2517, 0x2518, 0x251B,
    0x251C, 0x2523, 0x2524, 0x252B,
    0x252C, 0x2533, 0x2534, 0x253B,
    0x253C, 0x254B,
    # Geometric shapes (11)
    0x25A0, 0x25A1, 0x25B2, 0x25B3, 0x25BC, 0x25BD,
    0x25C6, 0x25C7, 0x25CB, 0x25CE, 0x25CF,
    # Game, weather, music, card & dice icons (31)
    0x2600, 0x2601, 0x2602, 0x2603, 0x2605, 0x2606,
    0x2610, 0x2611, 0x2612, 0x2620, 0x2640, 0x2642,
    0x2660, 0x2661, 0x2662, 0x2663, 0x2664, 0x2665, 0x2666, 0x2667,
    0x266A, 0x266B, 0x266C, 0x266D, 0x266F,
    0x2680, 0x2681, 0x2682, 0x2683, 0x2684, 0x2685,
    # CJK symbols, brackets, iteration mark & wave dash (14)
    0x3005, 0x3006, 0x3007, 0x3008, 0x3009, 0x300A, 0x300B,
    0x300E, 0x300F, 0x3010, 0x3011, 0x3014, 0x3015, 0x301C,
    # Fullwidth ASCII & punctuation (0xFF01..0xFF5E)
    *range(0xFF01, 0xFF5F),
]

parser = argparse.ArgumentParser()
parser.add_argument('--preserve-existing', action='store_true')
parser.add_argument('ttf', type=Path)
args = parser.parse_args()

root = Path(__file__).resolve().parents[2]
path = args.ttf
digest = hashlib.sha256(path.read_bytes()).hexdigest()
expected_digests = {MARUMINYA_1500_SHA256}
if args.preserve_existing:
    expected_digests.add(MARUMINYA_M_SHA256)
assert digest in expected_digests, f'unexpected font version: {digest}'

font = ImageFont.truetype(str(path), 12)
missing = bytes(font.getmask('\u0378'))
kana_path = root / 'include/game_kana_font.h'
existing_kana = {
    int(code, 16): [int(v, 16) for v in values.split(', ')]
    for code, values in re.findall(r'^  \{0x([0-9a-f]+), \{([^}]+)\}\}', kana_path.read_text(), re.M)
}
kana_codes = sorted(set(existing_kana.keys()) | set(EXTRA_SYMBOL_CODES))
assert len(kana_codes) == 409, f'expected 409 kana/symbol entries, got {len(kana_codes)}'

def rows(code, width):
    char = chr(code)
    assert bytes(font.getmask(char)) != missing, f'missing U+{code:04X}'
    img = Image.new('L', (width, 12))
    ImageDraw.Draw(img).text((0, 12), char, font=font, fill=255, anchor='ls')
    return [sum((1 << (width - 1 - col)) for col in range(width) if img.getpixel((col, row)) >= 128) for row in range(12)]

kana = [
    (c, existing_kana[c] if (args.preserve_existing and c in existing_kana) else rows(c, 12))
    for c in kana_codes
]
comment = 'MaruMinya 1.500 (SIL OFL 1.1); see tools/fonts/MARUMINYA-OFL.txt.'
extra_comment = 'MaruMinyaM 2024-01-19 (Original License by hicc); see tools/fonts/MARUMINYAM-LICENSE.txt.'
header = '/* ' + comment + ' */\n#ifndef GAME_KANA_FONT_H\n#define GAME_KANA_FONT_H\n#include <stdint.h>\ntypedef struct { uint16_t codepoint; uint16_t rows[12]; } game_kana_glyph_t;\nstatic const game_kana_glyph_t game_kana_glyphs[] = {\n'
for c, data in kana:
    header += '  {0x%04x, {%s}}, /* %s */\n' % (c, ', '.join('0x%03x' % n for n in data), chr(c))
header += '};\n#define GAME_KANA_GLYPH_COUNT (sizeof(game_kana_glyphs) / sizeof(game_kana_glyphs[0]))\n#endif\n'
kana_path.write_text(header)

def format_js_map(var_name, map_comment, items):
    out = '  // ' + map_comment + '\n  const ' + var_name + ' = new Map([\n'
    for c, data in items:
        out += '    [0x%04x, [%s]], // %s\n' % (c, ', '.join('0x%03x' % n for n in data), chr(c))
    out += '  ]);'
    return out

kana_js = format_js_map('kanaGlyphs', comment, kana)

if not args.preserve_existing:
    ascii_glyphs = [(c, rows(c, 6)) for c in range(32, 127)]
    # EUC-JP rows B0-F4 encode the JIS X 0208 first and second kanji levels.
    kanji_codes = set()
    for high in range(0xb0, 0xf5):
        for low in range(0xa1, 0xff):
            try:
                kanji_codes.add(ord(bytes((high, low)).decode('euc_jp')))
            except UnicodeDecodeError:
                pass
    assert len(kanji_codes) == 6355
    kanji = [(c, rows(c, 12)) for c in sorted(kanji_codes)]
    header = '/* ' + comment + ' */\n#ifndef GAME_KANJI_FONT_H\n#define GAME_KANJI_FONT_H\n#include "game_kana_font.h"\nstatic const game_kana_glyph_t game_kanji_glyphs[] = {\n'
    for c, data in kanji:
        header += '  {0x%04x, {%s}}, /* %s */\n' % (c, ', '.join('0x%03x' % n for n in data), chr(c))
    header += '};\n#define GAME_KANJI_GLYPH_COUNT (sizeof(game_kanji_glyphs) / sizeof(game_kanji_glyphs[0]))\n#endif\n'
    (root / 'include/game_kanji_font.h').write_text(header)
    # Sorted 26-byte records: big-endian codepoint followed by 12 big-endian rows.
    packed = b''.join(c.to_bytes(2, 'big') + b''.join(n.to_bytes(2, 'big') for n in data) for c, data in kanji)
    encoded = base64.b64encode(packed).decode('ascii')
    kanji_js = '  // ' + comment + '\n  const kanjiGlyphData = Uint8Array.from(atob([\n'
    kanji_js += ''.join("    '%s',\n" % encoded[i:i+100] for i in range(0, len(encoded), 100))
    kanji_js += "  ].join('')), char => char.charCodeAt(0));"
    header = '/* ' + comment + ' */\n#ifndef GAME_ASCII_FONT_H\n#define GAME_ASCII_FONT_H\n#include <stdint.h>\nstatic const uint8_t game_ascii_glyphs[95][12] = {\n'
    for c, data in ascii_glyphs:
        header += '  {%s}, /* U+%04X */\n' % (', '.join('0x%02x' % n for n in data), c)
    header += '};\n#endif\n'
    (root / 'include/game_ascii_font.h').write_text(header)
    ascii_js = '  // ' + comment + '\n  const asciiGlyphs = [\n'
    for c, data in ascii_glyphs:
        ascii_js += '    [%s], // U+%04X\n' % (', '.join('0x%02x' % n for n in data), c)
    ascii_js += '  ];'
    for name in ('emulator/emulator.js', 'emulator/system-screen.js'):
        p = root / name
        source = p.read_text()
        if 'const kanaGlyphs' in source:
            source = re.sub(r'  // [^\n]+\n  const kanaGlyphs = new Map\(\[.*?\n  \]\);', lambda _: kana_js, source, count=1, flags=re.S)
            if 'const kanjiGlyphData' in source:
                source = re.sub(r'  // [^\n]+\n  const kanjiGlyphData = Uint8Array.from\(atob\(\[.*?\n  \]\.join\(\'\'\)\), char => char\.charCodeAt\(0\)\);', lambda _: kanji_js, source, count=1, flags=re.S)
            else:
                source = source.replace(kana_js, kana_js + '\n\n' + kanji_js, 1)
        source = re.sub(r'  // [^\n]+\n  const asciiGlyphs = \[.*?\n  \];', lambda _: ascii_js, source, count=1, flags=re.S)
        p.write_text(source)
else:
    p = root / 'emulator/emulator.js'
    source = p.read_text()
    base_match = re.search(r'const kanaGlyphs = new Map\(\[\n(.*?)\n  \]\);', source, re.S)
    base_codes = {int(c, 16) for c in re.findall(r'^    \[0x([0-9a-f]+),', base_match.group(1), re.M)} if base_match else set()
    base_items = [(c, data) for c, data in kana if c in base_codes]
    extra_items = [(c, data) for c, data in kana if c not in base_codes]
    base_js = format_js_map('kanaGlyphs', comment, base_items)
    extra_js = format_js_map('extraSymbolGlyphs', extra_comment, extra_items)
    source = re.sub(r'  // [^\n]+\n  const kanaGlyphs = new Map\(\[.*?\n  \]\);', lambda _: base_js, source, count=1, flags=re.S)
    if 'const extraSymbolGlyphs' in source:
        source = re.sub(r'  // [^\n]+\n  const extraSymbolGlyphs = new Map\(\[.*?\n  \]\);', lambda _: extra_js, source, count=1, flags=re.S)
    else:
        source = source.replace(base_js, base_js + '\n\n' + extra_js, 1)
    p.write_text(source)
