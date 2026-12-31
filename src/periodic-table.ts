// Periodic table — the single source of truth for element data
// (the TypeScript mirror of AsciiChem::PeriodicTable). Consumed by the
// linter checks (element validation, isotope sanity, valence) and the
// identifier validators (InChI formula layer, SMILES element tokens).
//
// Adding a field (e.g. atomic mass consumers) is one column on
// Element and populating it across ELEMENTS — no other code changes.

export interface Element {
  readonly symbol: string;
  readonly atomicNumber: number;
  readonly maxValence: number;
}

// Subset covering the elements chemistry most commonly deals with.
// Adding more elements is one line per element; the linter picks them
// up automatically.
const ELEMENTS: Record<string, Element> = {
  // Period 1
  H: { symbol: "H", atomicNumber: 1, maxValence: 1 },
  He: { symbol: "He", atomicNumber: 2, maxValence: 0 },
  // Period 2
  Li: { symbol: "Li", atomicNumber: 3, maxValence: 1 },
  Be: { symbol: "Be", atomicNumber: 4, maxValence: 2 },
  B: { symbol: "B", atomicNumber: 5, maxValence: 3 },
  C: { symbol: "C", atomicNumber: 6, maxValence: 4 },
  N: { symbol: "N", atomicNumber: 7, maxValence: 3 },
  O: { symbol: "O", atomicNumber: 8, maxValence: 2 },
  F: { symbol: "F", atomicNumber: 9, maxValence: 1 },
  Ne: { symbol: "Ne", atomicNumber: 10, maxValence: 0 },
  // Period 3
  Na: { symbol: "Na", atomicNumber: 11, maxValence: 1 },
  Mg: { symbol: "Mg", atomicNumber: 12, maxValence: 2 },
  Al: { symbol: "Al", atomicNumber: 13, maxValence: 3 },
  Si: { symbol: "Si", atomicNumber: 14, maxValence: 4 },
  P: { symbol: "P", atomicNumber: 15, maxValence: 5 },
  S: { symbol: "S", atomicNumber: 16, maxValence: 6 },
  Cl: { symbol: "Cl", atomicNumber: 17, maxValence: 1 },
  Ar: { symbol: "Ar", atomicNumber: 18, maxValence: 0 },
  // Period 4 (common)
  K: { symbol: "K", atomicNumber: 19, maxValence: 1 },
  Ca: { symbol: "Ca", atomicNumber: 20, maxValence: 2 },
  Sc: { symbol: "Sc", atomicNumber: 21, maxValence: 3 },
  Ti: { symbol: "Ti", atomicNumber: 22, maxValence: 4 },
  V: { symbol: "V", atomicNumber: 23, maxValence: 5 },
  Cr: { symbol: "Cr", atomicNumber: 24, maxValence: 6 },
  Mn: { symbol: "Mn", atomicNumber: 25, maxValence: 7 },
  Fe: { symbol: "Fe", atomicNumber: 26, maxValence: 6 },
  Co: { symbol: "Co", atomicNumber: 27, maxValence: 4 },
  Ni: { symbol: "Ni", atomicNumber: 28, maxValence: 4 },
  Cu: { symbol: "Cu", atomicNumber: 29, maxValence: 4 },
  Zn: { symbol: "Zn", atomicNumber: 30, maxValence: 2 },
  Ga: { symbol: "Ga", atomicNumber: 31, maxValence: 3 },
  Ge: { symbol: "Ge", atomicNumber: 32, maxValence: 4 },
  As: { symbol: "As", atomicNumber: 33, maxValence: 3 },
  Se: { symbol: "Se", atomicNumber: 34, maxValence: 2 },
  Br: { symbol: "Br", atomicNumber: 35, maxValence: 1 },
  Kr: { symbol: "Kr", atomicNumber: 36, maxValence: 0 },
  // Period 5 (common)
  Rb: { symbol: "Rb", atomicNumber: 37, maxValence: 1 },
  Sr: { symbol: "Sr", atomicNumber: 38, maxValence: 2 },
  Y: { symbol: "Y", atomicNumber: 39, maxValence: 3 },
  Zr: { symbol: "Zr", atomicNumber: 40, maxValence: 4 },
  Nb: { symbol: "Nb", atomicNumber: 41, maxValence: 5 },
  Mo: { symbol: "Mo", atomicNumber: 42, maxValence: 6 },
  Tc: { symbol: "Tc", atomicNumber: 43, maxValence: 6 },
  Ru: { symbol: "Ru", atomicNumber: 44, maxValence: 6 },
  Rh: { symbol: "Rh", atomicNumber: 45, maxValence: 6 },
  Pd: { symbol: "Pd", atomicNumber: 46, maxValence: 4 },
  Ag: { symbol: "Ag", atomicNumber: 47, maxValence: 4 },
  Cd: { symbol: "Cd", atomicNumber: 48, maxValence: 2 },
  In: { symbol: "In", atomicNumber: 49, maxValence: 3 },
  Sn: { symbol: "Sn", atomicNumber: 50, maxValence: 4 },
  Sb: { symbol: "Sb", atomicNumber: 51, maxValence: 3 },
  Te: { symbol: "Te", atomicNumber: 52, maxValence: 2 },
  I: { symbol: "I", atomicNumber: 53, maxValence: 1 },
  Xe: { symbol: "Xe", atomicNumber: 54, maxValence: 0 },
  // Period 6 (common)
  Cs: { symbol: "Cs", atomicNumber: 55, maxValence: 1 },
  Ba: { symbol: "Ba", atomicNumber: 56, maxValence: 2 },
  W: { symbol: "W", atomicNumber: 74, maxValence: 6 },
  Pt: { symbol: "Pt", atomicNumber: 78, maxValence: 4 },
  Au: { symbol: "Au", atomicNumber: 79, maxValence: 6 },
  Hg: { symbol: "Hg", atomicNumber: 80, maxValence: 2 },
  Tl: { symbol: "Tl", atomicNumber: 81, maxValence: 3 },
  Pb: { symbol: "Pb", atomicNumber: 82, maxValence: 4 },
  Bi: { symbol: "Bi", atomicNumber: 83, maxValence: 3 },
  // Period 7 (common)
  U: { symbol: "U", atomicNumber: 92, maxValence: 6 },
};

// IUPAC 2021 standard atomic weights (isotope-averaged) for the most
// common elements.
export const ATOMIC_MASSES: Record<string, number> = {
  H: 1.008, He: 4.0026,
  Li: 6.94, Be: 9.0122, B: 10.81, C: 12.011,
  N: 14.007, O: 15.999, F: 18.998, Ne: 20.18,
  Na: 22.99, Mg: 24.305, Al: 26.982, Si: 28.085,
  P: 30.974, S: 32.06, Cl: 35.45, Ar: 39.948,
  K: 39.098, Ca: 40.078, Sc: 44.956, Ti: 47.867,
  V: 50.942, Cr: 51.996, Mn: 54.938, Fe: 55.845,
  Co: 58.933, Ni: 58.693, Cu: 63.546, Zn: 65.38,
  Ga: 69.723, Ge: 72.63, As: 74.922, Se: 78.971,
  Br: 79.904, Kr: 83.798,
  Rb: 85.468, Sr: 87.62, Ag: 107.87, Cd: 112.41,
  Sn: 118.71, I: 126.9, Xe: 131.29,
  Cs: 132.91, Ba: 137.33, Au: 196.97, Hg: 200.59,
  Pb: 207.2, Bi: 208.98, U: 238.03,
};

// Monoisotopic (most abundant natural isotope) masses in Da — exact
// mass calculations for unlabelled elements (asciichem-ruby#352).
// NIST/CIAAW nuclide masses, 6-8 significant decimals.
export const MONOISOTOPIC_MASSES: Record<string, number> = {
  H: 1.00782503223, He: 4.00260325413,
  Li: 7.0160034366, Be: 9.012183065, B: 11.00930536,
  C: 12.0, N: 14.00307400443, O: 15.99491461957,
  F: 18.99840316273, Ne: 19.9924401762,
  Na: 22.989769282, Mg: 23.985041697, Al: 26.98153853,
  Si: 27.97692653465, P: 30.97376199842, S: 31.9720711744,
  Cl: 34.968852682, Ar: 39.9623831237,
  K: 38.9637064864, Ca: 39.962590863, Sc: 44.95590828,
  Ti: 47.94794198, V: 50.94395704, Cr: 51.94050623,
  Mn: 54.93804391, Fe: 55.93493633, Co: 58.93319429,
  Ni: 57.93534241, Cu: 62.92959772, Zn: 63.92914201,
  Ga: 68.9255735, Ge: 73.92117776, As: 74.92159457,
  Se: 79.9165218, Br: 78.9183376, Kr: 83.9114977282,
  Rb: 84.9117897379, Sr: 87.9056125, Ag: 106.9050916,
  Cd: 113.90336509, Sn: 119.90220163, I: 126.9044719,
  Xe: 131.9041550856, Cs: 132.905451961, Ba: 137.905247,
  Au: 196.96656879, Hg: 201.9706434, Pb: 207.9766525,
  Bi: 208.9803987, U: 238.05078826,
};

// Exact nuclide masses (Da) for common isotopes, keyed by element
// symbol then mass number string — isotope-aware exact mass (`^14C`).
// An isotope outside this table falls back to its nominal mass number
// (documented approximation).
export const NUCLIDE_MASSES: Record<string, Record<string, number>> = {
  H: { "1": 1.00782503223, "2": 2.01410177812, "3": 3.01604928199 },
  He: { "3": 3.01602932265, "4": 4.00260325413 },
  Li: { "6": 6.0151228874, "7": 7.0160034366 },
  B: { "10": 10.01293695, "11": 11.00930536 },
  C: { "12": 12.0, "13": 13.00335483507, "14": 14.0032419884 },
  N: { "14": 14.00307400443, "15": 15.00010889888 },
  O: { "16": 15.99491461957, "17": 16.9991317565, "18": 17.99915961286 },
  F: { "19": 18.99840316273 },
  Na: { "23": 22.989769282 },
  Mg: { "24": 23.985041697, "25": 24.985836976, "26": 25.982592968 },
  Al: { "27": 26.98153853 },
  Si: { "28": 27.97692653465, "29": 28.9764946649, "30": 29.973770136 },
  P: { "31": 30.97376199842 },
  S: { "32": 31.9720711744, "33": 32.9714589098, "34": 33.967867004, "36": 35.96708071 },
  Cl: { "35": 34.968852682, "37": 36.965902602 },
  K: { "39": 38.9637064864, "40": 39.963998166, "41": 40.9618252579 },
  Ca: {
    "40": 39.962590863, "42": 41.95861783, "43": 42.95876644,
    "44": 43.95548156, "46": 45.953689, "48": 47.95252276,
  },
  Fe: { "54": 53.93960899, "56": 55.93493633, "57": 56.93539284, "58": 57.93327443 },
  Cu: { "63": 62.92959772, "65": 64.9277897 },
  Zn: { "64": 63.92914201, "66": 65.92603381, "67": 66.92712775, "68": 67.92484455 },
  Br: { "79": 78.9183376, "81": 80.9162897 },
  Ag: { "107": 106.9050916, "109": 108.9047553 },
  I: { "127": 126.9044719 },
  Pb: { "206": 205.9744653, "207": 206.9758969, "208": 207.9766525 },
  U: { "235": 235.0439299, "238": 238.05078826 },
};

export function element(symbol: string): Element | undefined {
  return ELEMENTS[symbol];
}

export function known(symbol: string): boolean {
  return symbol in ELEMENTS;
}

export function atomicNumber(symbol: string): number | undefined {
  return element(symbol)?.atomicNumber;
}

export function maxValence(symbol: string): number | undefined {
  return element(symbol)?.maxValence;
}

export function atomicMass(symbol: string): number | undefined {
  return ATOMIC_MASSES[symbol];
}

export function monoisotopicMass(symbol: string): number | undefined {
  return MONOISOTOPIC_MASSES[symbol];
}

export function nuclideMass(symbol: string, massNumber: string): number | undefined {
  return NUCLIDE_MASSES[symbol]?.[massNumber];
}

export function symbols(): string[] {
  return Object.keys(ELEMENTS);
}
