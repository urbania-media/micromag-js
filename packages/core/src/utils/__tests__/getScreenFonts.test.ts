import { describe, expect, test } from 'vitest';

import getScreenFonts from '../getScreenFonts';

const customFont = { type: 'custom', name: 'Screen Serif', media: { url: 'https://cdn.test/a' } };
const googleFont = { type: 'google', name: 'Roboto', variants: ['400', '700'] };

describe('getScreenFonts', () => {
    test('returns nothing without custom or Google fonts', () => {
        expect(getScreenFonts(null)).toEqual([]);
        expect(getScreenFonts({ id: '1', type: 'title' })).toEqual([]);
        expect(
            getScreenFonts({
                title: { body: 'Title', textStyle: { fontFamily: 'Arial' } },
                text: { body: 'Text', textStyle: { fontFamily: { name: 'Georgia' } } },
                description: { body: 'Text', textStyle: { fontFamily: { type: 'custom' } } },
            }),
        ).toEqual([]);
    });

    test('returns the fonts of the text styles as CSS font values, once each', () => {
        expect(
            getScreenFonts({
                id: '1',
                type: 'title',
                title: { body: 'Title', textStyle: { fontFamily: customFont } },
                subtitle: { body: 'Subtitle', textStyle: { fontFamily: customFont } },
                footer: {
                    callToAction: {
                        label: { body: 'More', textStyle: { fontFamily: googleFont } },
                    },
                },
                items: [{ description: { textStyle: { fontFamily: googleFont } } }],
            }),
        ).toEqual(['16px "Screen Serif"', '16px "Roboto"']);
    });

    test('adds the weight and the style of the text styles', () => {
        expect(
            getScreenFonts({
                title: {
                    textStyle: { fontFamily: customFont, fontStyle: { bold: true, italic: true } },
                },
                subtitle: { textStyle: { fontFamily: customFont, fontWeight: 300 } },
                // Like `getStyleFromText`, the weight wins over the bold style
                text: {
                    textStyle: {
                        fontFamily: customFont,
                        fontWeight: '900',
                        fontStyle: { bold: true },
                    },
                },
                description: { textStyle: { fontFamily: customFont, fontWeight: 'not-a-weight' } },
            }),
        ).toEqual([
            'italic bold 16px "Screen Serif"',
            '300 16px "Screen Serif"',
            '900 16px "Screen Serif"',
            '16px "Screen Serif"',
        ]);
    });

    test('adds the bold and the italic of a text with marks in its body', () => {
        expect(
            getScreenFonts({
                text: {
                    body: '<p>Some <strong>bold</strong> and <em class="x">italic</em></p>',
                    textStyle: { fontFamily: customFont },
                },
                // <br> and <img> are not marks
                title: { body: 'One<br>two <img src="a">', textStyle: { fontFamily: googleFont } },
            }),
        ).toEqual([
            '16px "Screen Serif"',
            'bold 16px "Screen Serif"',
            'italic 16px "Screen Serif"',
            '16px "Roboto"',
        ]);
    });

    test('escapes the name of the font', () => {
        expect(
            getScreenFonts({
                title: { textStyle: { fontFamily: { type: 'custom', name: 'My "Font"' } } },
            }),
        ).toEqual(['16px "My \\"Font\\""']);
    });
});
