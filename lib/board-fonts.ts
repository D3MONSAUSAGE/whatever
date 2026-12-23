/**
 * E6: the bundled faces a board can use. Every face is a self-hosted TTF in assets/fonts
 * (SIL OFL 1.1; licence files sit next to them), served by /layout-studio/media/font/[name]
 * for the editor preview and loaded by resvg for the published PNG, so preview and TV match.
 * No third-party font CDN.
 *
 * Inter and Noto Serif are unchanged, so existing boards render byte-for-byte as before.
 * New faces apply only when an owner picks them for a board or in Brand Kit (new content).
 */
export const BOARD_FONT_IDS = ["inter", "noto-serif", "oswald", "montserrat", "bebas-neue", "lobster"] as const;
export type BoardFontId = (typeof BOARD_FONT_IDS)[number];

type FaceFile = { name: string; file: string; weight: number };
type FontSpec = {
  id: BoardFontId;
  family: string;
  label: string;
  /** Short hint shown next to the choice. */
  hint: string;
  files: FaceFile[];
  /**
   * Multiplier for the board's text-width estimate. Inter and Noto Serif stay at 1 (unchanged
   * renders). Montserrat is wider than the estimate, so long text truncates a little earlier
   * instead of overflowing its column.
   */
  widthScale: number;
};

export const BOARD_FONTS: readonly FontSpec[] = [
  { id: "inter", family: "Inter", label: "Inter", hint: "Clean and easy to read", widthScale: 1, files: [
    { name: "inter", file: "Inter-Regular.ttf", weight: 400 },
    { name: "inter-bold", file: "Inter-Bold.ttf", weight: 700 },
    { name: "inter-extrabold", file: "Inter-ExtraBold.ttf", weight: 800 },
  ] },
  { id: "noto-serif", family: "Noto Serif", label: "Noto Serif", hint: "Classic serif", widthScale: 1, files: [
    { name: "noto-serif", file: "NotoSerif-Regular.ttf", weight: 400 },
    { name: "noto-serif-bold", file: "NotoSerif-Bold.ttf", weight: 700 },
  ] },
  { id: "oswald", family: "Oswald", label: "Oswald", hint: "Tall and condensed", widthScale: 1, files: [
    { name: "oswald", file: "Oswald-Regular.ttf", weight: 400 },
    { name: "oswald-bold", file: "Oswald-Bold.ttf", weight: 700 },
  ] },
  { id: "montserrat", family: "Montserrat", label: "Montserrat", hint: "Wide and modern", widthScale: 1.1, files: [
    { name: "montserrat", file: "Montserrat-Regular.ttf", weight: 400 },
    { name: "montserrat-bold", file: "Montserrat-Bold.ttf", weight: 700 },
    { name: "montserrat-extrabold", file: "Montserrat-ExtraBold.ttf", weight: 800 },
  ] },
  { id: "bebas-neue", family: "Bebas Neue", label: "Bebas Neue", hint: "All capitals, bold signage", widthScale: 1, files: [
    { name: "bebas-neue", file: "BebasNeue-Regular.ttf", weight: 400 },
  ] },
  { id: "lobster", family: "Lobster", label: "Lobster", hint: "Friendly script", widthScale: 1, files: [
    { name: "lobster", file: "Lobster-Regular.ttf", weight: 400 },
  ] },
];

export function isBoardFont(value: unknown): value is BoardFontId {
  return typeof value === "string" && (BOARD_FONT_IDS as readonly string[]).includes(value);
}

export function boardFont(id: BoardFontId | null | undefined): FontSpec {
  return BOARD_FONTS.find((font) => font.id === id) ?? BOARD_FONTS[0];
}

/** Font route name → file in assets/fonts. */
export const FONT_FILES: Record<string, string> = Object.fromEntries(
  BOARD_FONTS.flatMap((font) => font.files.map((face) => [face.name, face.file])),
);

/** Every bundled TTF, for resvg. */
export const ALL_FONT_FILES: string[] = BOARD_FONTS.flatMap((font) => font.files.map((face) => face.file));

/** Width multiplier for a rendered family name (see widthScale). */
export function widthScaleForFamily(family: string): number {
  return BOARD_FONTS.find((font) => font.family === family)?.widthScale ?? 1;
}

/** Characters included in the browser WOFF2 subsets (assets/fonts/web): Latin, Latin-1, common punctuation, euro, trademark. */
export const BROWSER_FONT_SUBSET_RANGE = "U+0020-007E, U+00A0-00FF, U+2010-2027, U+20AC, U+2122";
/**
 * For each face, the characters the original TTF has beyond the subset. The TTF fallback is limited to exactly
 * these, so a character the font doesn't have at all (for example the full-width "＋" on the gallery's blank card)
 * never downloads the large TTF; the browser uses its own fallback font for it, as it did before.
 * Generated from assets/fonts/*.ttf with fontTools.
 */
export const BROWSER_FONT_TTF_RANGES: Record<string, string> = {
  'BebasNeue-Regular.ttf': 'U+D, U+100-17E, U+192, U+1FC-1FF, U+218-21B, U+237, U+2BC, U+2C6-2C7, U+2C9, U+2D8-2DD, U+300-304, U+306-308, U+30A-30C, U+312, U+326-328, U+335-338, U+394, U+3A9, U+3BC, U+3C0, U+1E02-1E03, U+1E0A-1E0B, U+1E1E-1E1F, U+1E40-1E41, U+1E56-1E57, U+1E60-1E61, U+1E6A-1E6B, U+1E80-1E85, U+1E9E, U+1EF2-1EF3, U+2002-2003, U+2007-2008, U+200B, U+2030, U+2039-203A, U+2044, U+2070, U+2074-2079, U+2080-2089, U+20B9, U+20BF, U+2113, U+2116-2117, U+2120, U+2126, U+212E, U+2153-2154, U+215B-215E, U+2202, U+2205-2206, U+220F, U+2211-2212, U+2215, U+2219-221A, U+221E, U+222B, U+2248, U+2260, U+2264-2265, U+25CA-25CB, U+E0FF, U+EFFD, U+F000, U+F8FF',
  'Inter-Bold.ttf': 'U+0, U+100-148, U+14A-1C3, U+1C5-254, U+256-269, U+26B-273, U+275, U+277-27B, U+27E-27F, U+282-284, U+286-28E, U+290, U+292-29A, U+29C-29E, U+2A0-2A4, U+2A6-304, U+306-30A, U+30C, U+30F, U+313, U+315, U+31B, U+323, U+326-328, U+32C, U+337-338, U+342-343, U+346-36F, U+374-376, U+37A-37F, U+384-38A, U+38C, U+38E-3A1, U+3A3-3D7, U+3DC-3DD, U+3F0-3F6, U+3F9-3FA, U+3FC-479, U+480-49D, U+4A0-4FF, U+52F, U+E3F, U+1D43, U+1D47-1D49, U+1D4D, U+1D4F-1D50, U+1D52, U+1D56-1D58, U+1D5B, U+1D62-1D65, U+1D9C, U+1DA0, U+1DBB, U+1DBF-1DF5, U+1DFC-1E9B, U+1E9D-1F15, U+1F18-1F1D, U+1F20-1F45, U+1F48-1F4D, U+1F50-1F57, U+1F59, U+1F5B, U+1F5D, U+1F5F-1F7D, U+1F80-1FB4, U+1FB6-1FC4, U+1FC6-1FD3, U+1FD6-1FDB, U+1FDD-1FEF, U+1FF2-1FF4, U+1FF6-1FFE, U+2000-200B, U+202F-2055, U+2057, U+205F, U+2070-2071, U+2074-208E, U+2090-209C, U+20A0-20AB, U+20AD-20AF, U+20B1-20B5, U+20B8-20BA, U+20BC-20BF, U+20DB-20DE, U+20E8, U+20F0, U+2100-2101, U+2103, U+2105-2106, U+2109, U+2113, U+2116-2117, U+211E-2121, U+2126, U+212A-212B, U+212E, U+2132, U+213B, U+214D, U+2150-217F, U+2183-2186, U+2189, U+2190-2199, U+21A9-21AA, U+21B0-21B1, U+21B3-21B5, U+21BA-21BB, U+21D0, U+21D2, U+21D4, U+21DE-21DF, U+21E4-21E5, U+21E7, U+21EA, U+2202, U+2205-2206, U+220F, U+2211-2212, U+221A, U+221E, U+222B, U+2236, U+2248, U+2260, U+2264-2265, U+2295-2298, U+2303-2305, U+2318, U+2325-2327, U+232B, U+2380, U+2387, U+238B, U+23CE-23CF, U+2423, U+2460-2468, U+24B6-24CF, U+24EA, U+25A0-25A2, U+25AA, U+25B2-25B3, U+25B6-25B7, U+25BA-25BD, U+25C0-25C1, U+25C4-25C7, U+25CA-25CB, U+25CF, U+25E6, U+25EF, U+2600, U+2605-2606, U+263C, U+2661, U+2665, U+26A0, U+2713, U+2717, U+2756, U+2764, U+2780-2788, U+27EF, U+27F5-27FA, U+2913, U+2A38, U+2B06, U+2B12-2B13, U+2B1C, U+2B24, U+2C7C, U+2C7F, U+2DFF, U+2E18, U+A69F, U+A7FF, U+A92E, U+E000, U+E002-E05E, U+E06A-E0BD, U+E0C8-E0CC, U+E0D7-E0E6, U+E0F3-E0F5, U+E106, U+E109-E10A, U+E10C-E10F, U+E111-E113, U+E117-E118, U+E121-E122, U+E124, U+E12A-E15E, U+E163, U+E1C3, U+E1D2-E2DC, U+EE01-EE07, U+EE09-EEE1, U+F6C3, U+FEFF, U+1F12F-1F149, U+1F16A-1F16B, U+1F850, U+1F852',
  'Inter-ExtraBold.ttf': 'U+0, U+100-148, U+14A-1C3, U+1C5-254, U+256-269, U+26B-273, U+275, U+277-27B, U+27E-27F, U+282-284, U+286-28E, U+290, U+292-29A, U+29C-29E, U+2A0-2A4, U+2A6-304, U+306-30A, U+30C, U+30F, U+313, U+315, U+31B, U+323, U+326-328, U+32C, U+337-338, U+342-343, U+346-36F, U+374-376, U+37A-37F, U+384-38A, U+38C, U+38E-3A1, U+3A3-3D7, U+3DC-3DD, U+3F0-3F6, U+3F9-3FA, U+3FC-479, U+480-49D, U+4A0-4FF, U+52F, U+E3F, U+1D43, U+1D47-1D49, U+1D4D, U+1D4F-1D50, U+1D52, U+1D56-1D58, U+1D5B, U+1D62-1D65, U+1D9C, U+1DA0, U+1DBB, U+1DBF-1DF5, U+1DFC-1E9B, U+1E9D-1F15, U+1F18-1F1D, U+1F20-1F45, U+1F48-1F4D, U+1F50-1F57, U+1F59, U+1F5B, U+1F5D, U+1F5F-1F7D, U+1F80-1FB4, U+1FB6-1FC4, U+1FC6-1FD3, U+1FD6-1FDB, U+1FDD-1FEF, U+1FF2-1FF4, U+1FF6-1FFE, U+2000-200B, U+202F-2055, U+2057, U+205F, U+2070-2071, U+2074-208E, U+2090-209C, U+20A0-20AB, U+20AD-20AF, U+20B1-20B5, U+20B8-20BA, U+20BC-20BF, U+20DB-20DE, U+20E8, U+20F0, U+2100-2101, U+2103, U+2105-2106, U+2109, U+2113, U+2116-2117, U+211E-2121, U+2126, U+212A-212B, U+212E, U+2132, U+213B, U+214D, U+2150-217F, U+2183-2186, U+2189, U+2190-2199, U+21A9-21AA, U+21B0-21B1, U+21B3-21B5, U+21BA-21BB, U+21D0, U+21D2, U+21D4, U+21DE-21DF, U+21E4-21E5, U+21E7, U+21EA, U+2202, U+2205-2206, U+220F, U+2211-2212, U+221A, U+221E, U+222B, U+2236, U+2248, U+2260, U+2264-2265, U+2295-2298, U+2303-2305, U+2318, U+2325-2327, U+232B, U+2380, U+2387, U+238B, U+23CE-23CF, U+2423, U+2460-2468, U+24B6-24CF, U+24EA, U+25A0-25A2, U+25AA, U+25B2-25B3, U+25B6-25B7, U+25BA-25BD, U+25C0-25C1, U+25C4-25C7, U+25CA-25CB, U+25CF, U+25E6, U+25EF, U+2600, U+2605-2606, U+263C, U+2661, U+2665, U+26A0, U+2713, U+2717, U+2756, U+2764, U+2780-2788, U+27EF, U+27F5-27FA, U+2913, U+2A38, U+2B06, U+2B12-2B13, U+2B1C, U+2B24, U+2C7C, U+2C7F, U+2DFF, U+2E18, U+A69F, U+A7FF, U+A92E, U+E000, U+E002-E05E, U+E06A-E0BD, U+E0C8-E0CC, U+E0D7-E0E6, U+E0F3-E0F5, U+E106, U+E109-E10A, U+E10C-E10F, U+E111-E113, U+E117-E118, U+E121-E122, U+E124, U+E12A-E15E, U+E163, U+E1C3, U+E1D2-E2DC, U+EE01-EE07, U+EE09-EEE1, U+F6C3, U+FEFF, U+1F12F-1F149, U+1F16A-1F16B, U+1F850, U+1F852',
  'Inter-Regular.ttf': 'U+0, U+100-148, U+14A-1C3, U+1C5-254, U+256-269, U+26B-273, U+275, U+277-27B, U+27E-27F, U+282-284, U+286-28E, U+290, U+292-29A, U+29C-29E, U+2A0-2A4, U+2A6-304, U+306-30A, U+30C, U+30F, U+313, U+315, U+31B, U+323, U+326-328, U+32C, U+337-338, U+342-343, U+346-36F, U+374-376, U+37A-37F, U+384-38A, U+38C, U+38E-3A1, U+3A3-3D7, U+3DC-3DD, U+3F0-3F6, U+3F9-3FA, U+3FC-479, U+480-49D, U+4A0-4FF, U+52F, U+E3F, U+1D43, U+1D47-1D49, U+1D4D, U+1D4F-1D50, U+1D52, U+1D56-1D58, U+1D5B, U+1D62-1D65, U+1D9C, U+1DA0, U+1DBB, U+1DBF-1DF5, U+1DFC-1E9B, U+1E9D-1F15, U+1F18-1F1D, U+1F20-1F45, U+1F48-1F4D, U+1F50-1F57, U+1F59, U+1F5B, U+1F5D, U+1F5F-1F7D, U+1F80-1FB4, U+1FB6-1FC4, U+1FC6-1FD3, U+1FD6-1FDB, U+1FDD-1FEF, U+1FF2-1FF4, U+1FF6-1FFE, U+2000-200B, U+202F-2055, U+2057, U+205F, U+2070-2071, U+2074-208E, U+2090-209C, U+20A0-20AB, U+20AD-20AF, U+20B1-20B5, U+20B8-20BA, U+20BC-20BF, U+20DB-20DE, U+20E8, U+20F0, U+2100-2101, U+2103, U+2105-2106, U+2109, U+2113, U+2116-2117, U+211E-2121, U+2126, U+212A-212B, U+212E, U+2132, U+213B, U+214D, U+2150-217F, U+2183-2186, U+2189, U+2190-2199, U+21A9-21AA, U+21B0-21B1, U+21B3-21B5, U+21BA-21BB, U+21D0, U+21D2, U+21D4, U+21DE-21DF, U+21E4-21E5, U+21E7, U+21EA, U+2202, U+2205-2206, U+220F, U+2211-2212, U+221A, U+221E, U+222B, U+2236, U+2248, U+2260, U+2264-2265, U+2295-2298, U+2303-2305, U+2318, U+2325-2327, U+232B, U+2380, U+2387, U+238B, U+23CE-23CF, U+2423, U+2460-2468, U+24B6-24CF, U+24EA, U+25A0-25A2, U+25AA, U+25B2-25B3, U+25B6-25B7, U+25BA-25BD, U+25C0-25C1, U+25C4-25C7, U+25CA-25CB, U+25CF, U+25E6, U+25EF, U+2600, U+2605-2606, U+263C, U+2661, U+2665, U+26A0, U+2713, U+2717, U+2756, U+2764, U+2780-2788, U+27EF, U+27F5-27FA, U+2913, U+2A38, U+2B06, U+2B12-2B13, U+2B1C, U+2B24, U+2C7C, U+2C7F, U+2DFF, U+2E18, U+A69F, U+A7FF, U+A92E, U+E000, U+E002-E05E, U+E06A-E0BD, U+E0C8-E0CC, U+E0D7-E0E6, U+E0F3-E0F5, U+E106, U+E109-E10A, U+E10C-E10F, U+E111-E113, U+E117-E118, U+E121-E122, U+E124, U+E12A-E15E, U+E163, U+E1C3, U+E1D2-E2DC, U+EE01-EE07, U+EE09-EEE1, U+F6C3, U+FEFF, U+1F12F-1F149, U+1F16A-1F16B, U+1F850, U+1F852',
  'Lobster-Regular.ttf': 'U+0, U+D, U+100-17F, U+18F, U+192, U+1A0-1A1, U+1AF-1B0, U+1B7, U+1CD-1DC, U+1E4-1EB, U+1EE-1EF, U+1F4-1F5, U+1FA-21B, U+21E-21F, U+237, U+259, U+292, U+2BB-2BC, U+2C6-2C7, U+2C9-2CB, U+2D8-2DD, U+300-304, U+306-30C, U+30F, U+311, U+31B, U+323-324, U+326-328, U+32E, U+331, U+335, U+394, U+3A9, U+3BC, U+3C0, U+400-45F, U+462-463, U+46A-46B, U+472-475, U+490-49D, U+4A0-4A5, U+4AA-4AB, U+4AE-4B1, U+4B6-4BB, U+4C0-4C2, U+4CB-4CC, U+4CF-4D9, U+4DC-4DF, U+4E2-4E9, U+4EE-4F9, U+51A-51D, U+524-525, U+1E0C-1E0D, U+1E20-1E21, U+1E24-1E25, U+1E2A-1E2B, U+1E36-1E37, U+1E42-1E47, U+1E5A-1E5B, U+1E60-1E63, U+1E6C-1E6D, U+1E80-1E85, U+1E8E-1E8F, U+1E92-1E93, U+1E97, U+1E9E, U+1EA0-1EF9, U+2030, U+2032-2033, U+2039-203A, U+2044, U+2052, U+2070, U+2074-2079, U+2080-2089, U+20A1, U+20A3-20A4, U+20A6, U+20A9, U+20AE, U+20B3-20B4, U+20B8-20BA, U+20BD, U+2116, U+2120, U+2126, U+212A-212B, U+212E, U+2153-2154, U+215B-215E, U+2202, U+2206, U+220F, U+2211-2212, U+2215, U+2219-221A, U+221E, U+222B, U+2248, U+2260, U+2264-2265, U+25CA, U+27E8-27E9, U+FB00-FB04',
  'Montserrat-Bold.ttf': 'U+0, U+D, U+100-183, U+186-18C, U+18E-194, U+196-1A1, U+1A4-1A6, U+1A9, U+1AC-1B9, U+1C0-1F5, U+1F8-220, U+222-223, U+226-233, U+237, U+23A-23E, U+241-251, U+253-254, U+256-259, U+25B-25C, U+25F-260, U+263-266, U+268-26C, U+26F, U+271-272, U+274-275, U+27D-27E, U+280, U+283, U+287-28C, U+28E, U+292, U+294-295, U+298, U+29D, U+2B0, U+2B7-2C1, U+2C6-2CC, U+2D7-2DD, U+2EC, U+2EE, U+2FB-2FC, U+300-304, U+306-30D, U+30F-313, U+315, U+31B, U+320, U+323-329, U+32D-332, U+334-338, U+34F, U+358, U+35C-35D, U+35F, U+361-362, U+394, U+39B, U+3A7, U+3A9, U+3BB-3BC, U+3C0, U+3C7, U+400-45F, U+462-463, U+46A-46B, U+472-475, U+48A-4FF, U+510-513, U+51A-51D, U+524-529, U+52E-52F, U+1D3A, U+1D43, U+1D49, U+1D4B, U+1D52-1D53, U+1D58, U+1D5B, U+1D7B, U+1D7D-1D7E, U+1D91, U+1DA4, U+1DB6, U+1DBB, U+1DBF, U+1DC4-1DCA, U+1E00-1E9B, U+1E9E, U+1EA0-1EF9, U+2007-200B, U+2030, U+2032-2033, U+2039-203A, U+2044, U+2052, U+2070-2071, U+2074-2079, U+207F-2089, U+20A1, U+20A3-20A4, U+20A6-20A7, U+20A9, U+20AB, U+20AD-20AE, U+20B1-20B2, U+20B4-20B5, U+20B8-20BA, U+20BC-20BD, U+20BF, U+2113, U+2116, U+2126, U+212A-212B, U+212E, U+2144, U+2153-2154, U+215B-215E, U+2183-2184, U+2190-2199, U+2202, U+2205-2206, U+220F, U+2211-2212, U+2215, U+2219-221A, U+221E, U+222B, U+2248, U+2260, U+2264-2265, U+24B6, U+24D0, U+25A0-25A1, U+25B2-25B3, U+25B6-25B7, U+25BC-25BD, U+25C0-25C1, U+25C6-25C7, U+25CA, U+25CC, U+27E8-27E9, U+2C60-2C66, U+2C6D-2C6F, U+2C72-2C73, U+A717-A71A, U+A726-A727, U+A740-A741, U+A789-A78D, U+A792-A793, U+A7A8-A7AB, U+A7AD-A7AE, U+A7B1-A7B9, U+A7C7-A7C8, U+A7CB-A7CD, U+A7DA-A7DC, U+AB53, U+FB01-FB02',
  'Montserrat-ExtraBold.ttf': 'U+0, U+D, U+100-183, U+186-18C, U+18E-194, U+196-1A1, U+1A4-1A6, U+1A9, U+1AC-1B9, U+1C0-1F5, U+1F8-220, U+222-223, U+226-233, U+237, U+23A-23E, U+241-251, U+253-254, U+256-259, U+25B-25C, U+25F-260, U+263-266, U+268-26C, U+26F, U+271-272, U+274-275, U+27D-27E, U+280, U+283, U+287-28C, U+28E, U+292, U+294-295, U+298, U+29D, U+2B0, U+2B7-2C1, U+2C6-2CC, U+2D7-2DD, U+2EC, U+2EE, U+2FB-2FC, U+300-304, U+306-30D, U+30F-313, U+315, U+31B, U+320, U+323-329, U+32D-332, U+334-338, U+34F, U+358, U+35C-35D, U+35F, U+361-362, U+394, U+39B, U+3A7, U+3A9, U+3BB-3BC, U+3C0, U+3C7, U+400-45F, U+462-463, U+46A-46B, U+472-475, U+48A-4FF, U+510-513, U+51A-51D, U+524-529, U+52E-52F, U+1D3A, U+1D43, U+1D49, U+1D4B, U+1D52-1D53, U+1D58, U+1D5B, U+1D7B, U+1D7D-1D7E, U+1D91, U+1DA4, U+1DB6, U+1DBB, U+1DBF, U+1DC4-1DCA, U+1E00-1E9B, U+1E9E, U+1EA0-1EF9, U+2007-200B, U+2030, U+2032-2033, U+2039-203A, U+2044, U+2052, U+2070-2071, U+2074-2079, U+207F-2089, U+20A1, U+20A3-20A4, U+20A6-20A7, U+20A9, U+20AB, U+20AD-20AE, U+20B1-20B2, U+20B4-20B5, U+20B8-20BA, U+20BC-20BD, U+20BF, U+2113, U+2116, U+2126, U+212A-212B, U+212E, U+2144, U+2153-2154, U+215B-215E, U+2183-2184, U+2190-2199, U+2202, U+2205-2206, U+220F, U+2211-2212, U+2215, U+2219-221A, U+221E, U+222B, U+2248, U+2260, U+2264-2265, U+24B6, U+24D0, U+25A0-25A1, U+25B2-25B3, U+25B6-25B7, U+25BC-25BD, U+25C0-25C1, U+25C6-25C7, U+25CA, U+25CC, U+27E8-27E9, U+2C60-2C66, U+2C6D-2C6F, U+2C72-2C73, U+A717-A71A, U+A726-A727, U+A740-A741, U+A789-A78D, U+A792-A793, U+A7A8-A7AB, U+A7AD-A7AE, U+A7B1-A7B9, U+A7C7-A7C8, U+A7CB-A7CD, U+A7DA-A7DC, U+AB53, U+FB01-FB02',
  'Montserrat-Regular.ttf': 'U+0, U+D, U+100-183, U+186-18C, U+18E-194, U+196-1A1, U+1A4-1A6, U+1A9, U+1AC-1B9, U+1C0-1F5, U+1F8-220, U+222-223, U+226-233, U+237, U+23A-23E, U+241-251, U+253-254, U+256-259, U+25B-25C, U+25F-260, U+263-266, U+268-26C, U+26F, U+271-272, U+274-275, U+27D-27E, U+280, U+283, U+287-28C, U+28E, U+292, U+294-295, U+298, U+29D, U+2B0, U+2B7-2C1, U+2C6-2CC, U+2D7-2DD, U+2EC, U+2EE, U+2FB-2FC, U+300-304, U+306-30D, U+30F-313, U+315, U+31B, U+320, U+323-329, U+32D-332, U+334-338, U+34F, U+358, U+35C-35D, U+35F, U+361-362, U+394, U+39B, U+3A7, U+3A9, U+3BB-3BC, U+3C0, U+3C7, U+400-45F, U+462-463, U+46A-46B, U+472-475, U+48A-4FF, U+510-513, U+51A-51D, U+524-529, U+52E-52F, U+1D3A, U+1D43, U+1D49, U+1D4B, U+1D52-1D53, U+1D58, U+1D5B, U+1D7B, U+1D7D-1D7E, U+1D91, U+1DA4, U+1DB6, U+1DBB, U+1DBF, U+1DC4-1DCA, U+1E00-1E9B, U+1E9E, U+1EA0-1EF9, U+2007-200B, U+2030, U+2032-2033, U+2039-203A, U+2044, U+2052, U+2070-2071, U+2074-2079, U+207F-2089, U+20A1, U+20A3-20A4, U+20A6-20A7, U+20A9, U+20AB, U+20AD-20AE, U+20B1-20B2, U+20B4-20B5, U+20B8-20BA, U+20BC-20BD, U+20BF, U+2113, U+2116, U+2126, U+212A-212B, U+212E, U+2144, U+2153-2154, U+215B-215E, U+2183-2184, U+2190-2199, U+2202, U+2205-2206, U+220F, U+2211-2212, U+2215, U+2219-221A, U+221E, U+222B, U+2248, U+2260, U+2264-2265, U+24B6, U+24D0, U+25A0-25A1, U+25B2-25B3, U+25B6-25B7, U+25BC-25BD, U+25C0-25C1, U+25C6-25C7, U+25CA, U+25CC, U+27E8-27E9, U+2C60-2C66, U+2C6D-2C6F, U+2C72-2C73, U+A717-A71A, U+A726-A727, U+A740-A741, U+A789-A78D, U+A792-A793, U+A7A8-A7AB, U+A7AD-A7AE, U+A7B1-A7B9, U+A7C7-A7C8, U+A7CB-A7CD, U+A7DA-A7DC, U+AB53, U+FB01-FB02',
  'NotoSerif-Bold.ttf': 'U+0, U+D, U+100-377, U+37A-37F, U+384-38A, U+38C, U+38E-3A1, U+3A3-3E1, U+3F0-52F, U+1AB0-1AC0, U+1C80-1C88, U+1D00-1DF9, U+1DFB-1F15, U+1F18-1F1D, U+1F20-1F45, U+1F48-1F4D, U+1F50-1F57, U+1F59, U+1F5B, U+1F5D, U+1F5F-1F7D, U+1F80-1FB4, U+1FB6-1FC4, U+1FC6-1FD3, U+1FD6-1FDB, U+1FDD-1FEF, U+1FF2-1FF4, U+1FF6-1FFE, U+2000-200F, U+2028-2064, U+2066-2071, U+2074-208E, U+2090-209C, U+20A0-20AB, U+20AD-20BF, U+20F0, U+2100-2121, U+2123-215F, U+2184, U+2189, U+25CC, U+2C60-2C7F, U+2DE0-2E52, U+A640-A69F, U+A700-A7BF, U+A7C2-A7CA, U+A7F5-A7FF, U+A92E, U+AB30-AB6B, U+FB00-FB06, U+FE00, U+FE20-FE2F, U+FEFF, U+FFFC-FFFD',
  'NotoSerif-Regular.ttf': 'U+0, U+D, U+100-377, U+37A-37F, U+384-38A, U+38C, U+38E-3A1, U+3A3-3E1, U+3F0-52F, U+1AB0-1AC0, U+1C80-1C88, U+1D00-1DF9, U+1DFB-1F15, U+1F18-1F1D, U+1F20-1F45, U+1F48-1F4D, U+1F50-1F57, U+1F59, U+1F5B, U+1F5D, U+1F5F-1F7D, U+1F80-1FB4, U+1FB6-1FC4, U+1FC6-1FD3, U+1FD6-1FDB, U+1FDD-1FEF, U+1FF2-1FF4, U+1FF6-1FFE, U+2000-200F, U+2028-2064, U+2066-2071, U+2074-208E, U+2090-209C, U+20A0-20AB, U+20AD-20BF, U+20F0, U+2100-2121, U+2123-215F, U+2184, U+2189, U+25CC, U+2C60-2C7F, U+2DE0-2E52, U+A640-A69F, U+A700-A7BF, U+A7C2-A7CA, U+A7F5-A7FF, U+A92E, U+AB30-AB6B, U+FB00-FB06, U+FE00, U+FE20-FE2F, U+FEFF, U+FFFC-FFFD',
  'Oswald-Bold.ttf': 'U+D, U+100-17F, U+18F, U+192, U+1A0-1A1, U+1AF-1B0, U+1B7, U+1C4-1CE, U+1D3-1D4, U+1E4-1EB, U+1EE-1EF, U+1F1-1F5, U+1FA-21B, U+21E-21F, U+22A-22D, U+230-233, U+237, U+259, U+292, U+2BB-2BC, U+2C6-2C7, U+2C9, U+2D8-2DD, U+300-304, U+306-30C, U+30F, U+311-312, U+31B, U+323-324, U+326-328, U+32E, U+331, U+335, U+3A0, U+3C0, U+400-45F, U+462-463, U+46A-46B, U+490-497, U+49A-49B, U+4A2-4A5, U+4AE-4B1, U+4BA-4BB, U+4C9-4CA, U+4D8-4D9, U+4E8-4E9, U+1E02-1E03, U+1E0A-1E0B, U+1E1E-1E1F, U+1E40-1E41, U+1E56-1E57, U+1E60-1E61, U+1E6A-1E6B, U+1E80-1E85, U+1E9E, U+1EA0-1EF9, U+2030, U+2032-2033, U+2039-203A, U+2044, U+2052, U+2074, U+20A1, U+20A3-20A4, U+20A6-20A7, U+20A9, U+20AB, U+20AD, U+20B1-20B2, U+20B5, U+20B9-20BA, U+20BC-20BD, U+2113, U+2116, U+212A-212B, U+212E, U+2202, U+2205, U+220F, U+2211-2212, U+2215, U+2219-221A, U+221E, U+222B, U+2248, U+2260, U+2264-2265, U+25CA, U+27E8-27E9, U+FB01-FB02',
  'Oswald-Regular.ttf': 'U+D, U+100-17F, U+18F, U+192, U+1A0-1A1, U+1AF-1B0, U+1B7, U+1C4-1CE, U+1D3-1D4, U+1E4-1EB, U+1EE-1EF, U+1F1-1F5, U+1FA-21B, U+21E-21F, U+22A-22D, U+230-233, U+237, U+259, U+292, U+2BB-2BC, U+2C6-2C7, U+2C9, U+2D8-2DD, U+300-304, U+306-30C, U+30F, U+311-312, U+31B, U+323-324, U+326-328, U+32E, U+331, U+335, U+3A0, U+3C0, U+400-45F, U+462-463, U+46A-46B, U+490-497, U+49A-49B, U+4A2-4A5, U+4AE-4B1, U+4BA-4BB, U+4C9-4CA, U+4D8-4D9, U+4E8-4E9, U+1E02-1E03, U+1E0A-1E0B, U+1E1E-1E1F, U+1E40-1E41, U+1E56-1E57, U+1E60-1E61, U+1E6A-1E6B, U+1E80-1E85, U+1E9E, U+1EA0-1EF9, U+2030, U+2032-2033, U+2039-203A, U+2044, U+2052, U+2074, U+20A1, U+20A3-20A4, U+20A6-20A7, U+20A9, U+20AB, U+20AD, U+20B1-20B2, U+20B5, U+20B9-20BA, U+20BC-20BD, U+2113, U+2116, U+212A-212B, U+212E, U+2202, U+2205, U+220F, U+2211-2212, U+2215, U+2219-221A, U+221E, U+222B, U+2248, U+2260, U+2264-2265, U+25CA, U+27E8-27E9, U+FB01-FB02',
};

/**
 * @font-face rules for the editor preview, from the same files the renderer uses.
 * A family with a single file covers every weight, so the browser never fakes a bold
 * that resvg would not draw (preview stays true to the TV).
 */
export function fontFaceCss(ids: readonly BoardFontId[] = BOARD_FONT_IDS): string {
  return BOARD_FONTS.filter((font) => ids.includes(font.id)).flatMap((font) => {
    const family = font.family.includes(" ") ? `"${font.family}"` : font.family;
    return font.files.map((face) => {
      const weight = font.files.length === 1 ? "100 900" : String(face.weight);
      // Browser previews use a Latin-subset WOFF2 (about 4% of the TTF). Characters outside that subset fall
      // back to the original full TTF through unicode-range, so every board still draws exactly as before.
      // The server-side PNG/TV renderer keeps reading the TTFs in assets/fonts directly.
      return [
        `@font-face { font-family: ${family}; src: url("/layout-studio/media/font/${face.name}.woff2") format("woff2"); font-weight: ${weight}; font-style: normal; font-display: swap; unicode-range: ${BROWSER_FONT_SUBSET_RANGE}; }`,
        `@font-face { font-family: ${family}; src: url("/layout-studio/media/font/${face.name}") format("truetype"); font-weight: ${weight}; font-style: normal; font-display: swap; unicode-range: ${BROWSER_FONT_TTF_RANGES[face.file]}; }`,
      ].join("\n");
    });
  }).join("\n");
}

export const FONT_CHOICE_ERROR = `Choose one of: ${BOARD_FONTS.map((font) => font.label).join(", ")}.`;
